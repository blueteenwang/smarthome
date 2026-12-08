const test=require('node:test'),assert=require('node:assert/strict');
const {createCameraLivePool}=require('../lib/services/camera-live-pool');
const {createCameraRoutes}=require('../lib/routes/camera');
const {createMediaRoutes}=require('../lib/routes/media');

function setup(t){
  const registry={cameras:[
    {id:'synthetic-a',source:'rtsp',url:'rtsp://synthetic.invalid/private-source-a',primary:true,enabled:true},
    {id:'synthetic-b',source:'ha',haEntityId:'camera.synthetic_b',primary:false,enabled:true},
  ],primary(){return this.cameras.find(c=>c.primary&&c.enabled!==false)||null;}};
  const config={homeAssistant:{url:'http://synthetic-ha.invalid',token:'fixture-private-token'}};
  let startedAt=10,running=false;
  const forbidden=()=>{throw Error('status must not capture or create transport')};
  const hub={status:()=>({running,startedAt,healthy:false,completeFrames:0,frameAgeMs:null})};
  const pool=createCameraLivePool({CameraRegistry:registry,MediaHub:hub,config,dataDir:'/tmp/synthetic-unused-camera-status',
    spawn:forbidden,exec:forbidden,execFile:forbidden,proxyHaCameraStream:forbidden,readHaCameraFrame:forbidden,
    haCameraStreamStatus:()=>({running,startedAt,healthy:false,completeFrames:0,frameAgeMs:null})});
  t.after(()=>pool.stop());
  return {registry,config,hub,pool,restart(){startedAt++;running=!running;}};
}
const generation=(f,id='synthetic-a')=>f.pool.status(id).sourceGeneration;
const opaque=value=>assert.match(value,/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);

async function invoke(route,pathname){
  let body,code;const res={writeHead(value){code=value},end(value){body=JSON.parse(value)}};
  await route.handle({method:'GET',account:{role:'admin'}},res,new URL(pathname,'http://synthetic.invalid'));
  assert.equal(code,200);return body;
}

test('generation is random opaque source identity, stable across polling and stream restarts without capture',t=>{
  const f=setup(t),g=generation(f);opaque(g);opaque(generation(f,'synthetic-b'));
  for(let i=0;i<5;i++){f.restart();assert.equal(generation(f),g);assert.equal(f.pool.primaryStatus().sourceGeneration,g);}
  const other=setup(t);assert.notEqual(generation(other),g);
  assert.notEqual(generation(f,'synthetic-b'),g);
  assert.doesNotMatch(JSON.stringify(f.pool.status('synthetic-a')),/private-source-a|rtsp:|synthetic\.invalid/);
  assert.doesNotMatch(JSON.stringify(f.pool.status('synthetic-b')),/fixture-private-token|synthetic-ha|camera\.synthetic/);
});

test('RTSP replacement, HA endpoint/token/entity and source changes rotate only affected identities',t=>{
  const f=setup(t);let a=generation(f),b=generation(f,'synthetic-b');
  f.registry.cameras[0].url='rtsp://synthetic.invalid/replaced';assert.notEqual(generation(f),a);a=generation(f);
  assert.equal(generation(f,'synthetic-b'),b);
  for(const change of [()=>{f.config.homeAssistant.token='fixture-replaced-token'},()=>{f.config.homeAssistant.url='http://synthetic-next.invalid'},()=>{f.registry.cameras[1].haEntityId='camera.synthetic_next'}]){
    change();assert.notEqual(generation(f,'synthetic-b'),b);b=generation(f,'synthetic-b');assert.equal(generation(f),a);
  }
  Object.assign(f.registry.cameras[0],{source:'ha',haEntityId:'camera.synthetic_a'});assert.notEqual(generation(f),a);
});

test('primary switches, disable/enable and deletion/re-add cannot reuse old generation',t=>{
  const f=setup(t),a=generation(f),b=generation(f,'synthetic-b');
  f.registry.cameras[0].primary=false;f.registry.cameras[1].primary=true;f.pool.sync();
  assert.notEqual(generation(f),a);assert.notEqual(generation(f,'synthetic-b'),b);
  let current=generation(f,'synthetic-b');f.registry.cameras[1].enabled=false;
  assert.throws(()=>generation(f,'synthetic-b'),/unavailable/);assert.equal(f.pool.primaryStatus(),null);
  f.registry.cameras[1].enabled=true;assert.notEqual(generation(f,'synthetic-b'),current);
  current=generation(f);const camera=f.registry.cameras.shift();f.pool.sync();f.registry.cameras.push(camera);
  assert.notEqual(generation(f),current);
});

test('selected and primary status routes expose the same generation for RTSP and HA',async t=>{
  const f=setup(t),cameraRoutes=createCameraRoutes({CameraRegistry:f.registry,LiveCameras:f.pool});
  const media=createMediaRoutes({MediaHub:f.hub,LiveCameras:f.pool}).find(r=>r.name==='ANY /api/media/status');
  const selected=cameraRoutes.find(r=>r.name==='camera.selected-live'),ha=cameraRoutes.find(r=>r.name==='camera.ha-status');
  assert.equal((await invoke(selected,'/api/cameras/synthetic-a/status')).sourceGeneration,(await invoke(media,'/api/media/status')).sourceGeneration);
  f.registry.cameras[0].primary=false;f.registry.cameras[1].primary=true;
  assert.equal(ha.matches({},'/api/media/status'),true);
  assert.equal((await invoke(selected,'/api/cameras/synthetic-b/status')).sourceGeneration,(await invoke(ha,'/api/media/status')).sourceGeneration);
  f.registry.cameras[1].enabled=false;
  assert.equal((await invoke(media,'/api/media/status')).sourceGeneration,null);
});

test('legacy media fixture without pool retains its original status contract',async()=>{
  const original={running:false,healthy:false};
  const route=createMediaRoutes({MediaHub:{status:()=>original}}).find(r=>r.name==='ANY /api/media/status');
  assert.deepEqual(await invoke(route,'/api/media/status'),original);assert.equal('sourceGeneration'in original,false);
});
