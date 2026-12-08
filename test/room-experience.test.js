const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),{randomUUID}=require('node:crypto');
const {createRoomExperience}=require('../lib/services/room-experience'),{roomContext,normalizeViews,viewState}=require('../lib/room-view-model');
const layout={rooms:[{id:'living',name:'Fixture living',points:[{x:0,z:0},{x:4,z:0},{x:4,z:4}],decor:{reconstruction:{items:[{name:'Fixture sofa',kind:'sofa',x:1,z:1}]}}},{id:'study',name:'Fixture study',points:[]}],devices:[{entityId:'light.fixture',roomId:'living'}]};
const catalog={devices:[{entity_id:'light.fixture',state:'off',attributes:{friendly_name:'Fixture lamp'}},{entity_id:'light.other',attributes:{friendly_name:'Other lamp'}}]};
const images=[{id:'photo-one'},{id:'photo-two'}];const objectId='living::observed_0';
const anchor=(extra={})=>({objectId,entityId:'light.fixture',x:.3,y:.4,visible:true,confidence:.95,evidence:'Fixture visible lamp',...extra});
const view=(id,anchors,usable=true)=>({photoId:id,quality:{usable},anchors});
const pause=()=>new Promise(r=>setImmediate(r));
async function ready(service,status){for(let i=0;i<100;i++){if(service.get('living',catalog).job?.status===status)return;await pause()}throw Error('fixture deadline')}
function fixture(t,request){const dataDir=fs.mkdtempSync(path.join(os.tmpdir(),'room-view-'));t.after(()=>fs.rmSync(dataDir,{recursive:true,force:true}));const records=[],calls=[];
 const options={dataDir,store:{get:()=>structuredClone(layout)},photos:{list:id=>id==='living'?images:[],image:()=>Buffer.from('synthetic')},config:{ai:{model:'fixture-configured',baseUrl:'https://fixture.example.invalid/chat'}},TokenUsage:{recordFromResponse(...v){records.push(v)}},getCameras:()=>[{id:'fixture-camera',name:'Fixture camera',primary:true,configured:true,url:'private-not-exposed'}],request:async(url,opts)=>{calls.push(JSON.parse(opts.body));return request?request(opts):new Response(JSON.stringify({choices:[{finish_reason:'stop',message:{content:JSON.stringify({views:[view('photo-1',[anchor({objectId:'object-1',entityId:'device-1'})]),view('photo-2',[anchor({objectId:'object-1',entityId:'device-1',x:.8,confidence:.7})])]})}}]}))}};
 return {service:createRoomExperience(options),options,records,calls};}
test('photo coordinates reject invented devices, malformed positions, low confidence and unusable frames',()=>{
 const context=roomContext(layout,'living',catalog);const result=normalizeViews({views:[view('photo-one',[anchor(),anchor({entityId:'light.other'}),anchor({x:NaN}),anchor({confidence:.4})]),view('photo-two',[anchor()],false),view('invented',[anchor()])]},images.map(p=>p.id),context);
 assert.equal(result.length,2);assert.equal(result[0].anchors.length,1);assert.equal(result[1].anchors.length,0);assert.equal(result[0].anchors[0].verified,false);
 assert.equal(viewState({analysis:{context:'old',views:result}},images,context).views.length,0);
});
test('configured model analyzes all angles once, persists preferences and binds only allowed room devices',async t=>{
 const f=fixture(t);const id=randomUUID();f.service.start('living',{requestId:id,catalog,consent:true,contextToken:f.service.get('living',catalog).contextToken});f.service.start('living',{requestId:id,catalog,consent:true,contextToken:f.service.get('living',catalog).contextToken});await ready(f.service,'ready');
 assert.equal(f.calls.length,1);assert.equal(f.calls[0].model,'fixture-configured');assert.equal(f.calls[0].messages[0].content.filter(v=>v.type==='image_url').length,2);assert.equal(f.records[0][1],'room_photo_alignment');
 assert.equal(f.service.get('living',catalog).views[1].anchors[0].verified,false);assert.equal(f.service.bind('living',{entityId:'light.fixture',photoId:'photo-two',contextToken:f.service.get('living',catalog).contextToken},catalog).views[1].anchors[0].verified,true);
 assert.throws(()=>f.service.bind('living',{objectId,entityId:'light.other',contextToken:f.service.get('living',catalog).contextToken},catalog),/本空间/);assert.throws(()=>f.service.preferences('study',{photoId:'photo-one'}),/照片不存在/);
 f.service.preferences('living',{photoId:'photo-two',mode:'photo',cameraId:'fixture-camera'});const reloaded=createRoomExperience(f.options).get('living',catalog);assert.equal(reloaded.preferences.photoId,'photo-two');assert.equal(reloaded.camera.primary,true);assert.equal(JSON.stringify(reloaded).includes('private-not-exposed'),false);assert.equal(reloaded.needsAnalysis,false);
 f.service.bind('living',{objectId,entityId:'light.fixture',contextToken:f.service.get('living',catalog).contextToken},catalog);assert.equal(f.service.get('living',catalog).views[1].anchors[0].verified,true);
});
test('failed alignment retains previous photos and permits retry; cancellation stops pending model',async t=>{
 let failed=true;const f=fixture(t,async()=>{if(failed)return new Response('{}',{status:503});return new Response(JSON.stringify({choices:[{message:{content:JSON.stringify({views:[view('photo-1',[anchor({objectId:'object-1',entityId:'device-1'})])]})}}]}))});
 f.service.start('living',{requestId:randomUUID(),catalog,consent:true,contextToken:f.service.get('living',catalog).contextToken});await ready(f.service,'failed');assert.equal(f.service.get('living',catalog).photos.length,2);failed=false;f.service.start('living',{requestId:randomUUID(),catalog,consent:true,contextToken:f.service.get('living',catalog).contextToken});await ready(f.service,'ready');
 const c=fixture(t,opts=>new Promise((resolve,reject)=>opts.signal.addEventListener('abort',()=>reject(Error('aborted')))));c.service.start('living',{requestId:randomUUID(),catalog,consent:true,contextToken:c.service.get('living',catalog).contextToken});c.service.cancel('living');await ready(c.service,'cancelled');assert.equal(c.service.get('living',catalog).views.length,0);
});
test('an existing camera space identifier supplies a default without overriding an explicit unbound preference',t=>{
 const f=fixture(t);f.options.getCameras=()=>[{id:'fixture-camera',name:'Fixture camera',primary:true,configured:true,enabled:true,spaceId:'living'}];
 const service=createRoomExperience(f.options);assert.equal(service.get('living',catalog).camera.id,'fixture-camera');assert.equal(service.get('study',catalog).camera,null);service.preferences('living',{cameraId:null});assert.equal(service.get('living',catalog).camera,null);
});

test('camera choices expose exact HA linkage without private stream credentials',t=>{
 const f=fixture(t);f.options.getCameras=()=>[{id:'synthetic-video',name:'Synthetic camera',configured:true,source:'rtsp',haEntityId:'camera.synthetic_link',url:'rtsp://private-fixture.invalid/path',token:'private-fixture-token',spaceId:'living'}];
 const result=createRoomExperience(f.options).get('living',catalog),camera=result.cameras[0];
 assert.equal(camera.haEntityId,'camera.synthetic_link');assert.equal(camera.id,'synthetic-video');assert.equal(camera.url,undefined);assert.equal(camera.token,undefined);assert.doesNotMatch(JSON.stringify(result),/private-fixture/);
});
