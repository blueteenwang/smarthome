import test from 'node:test';
import assert from 'node:assert/strict';
import {RoomExperience} from '../home3d/room-experience.mjs';
import {RoomLiveView} from '../home3d/room-live.mjs';
import {mediaPinGroups} from '../home3d/display-policy.mjs';
import DeviceModel from '../device-model.js';
function node(){return {children:[],dataset:{},style:{},attributes:{},classList:{add(){}},append(...items){this.children.push(...items)},replaceChildren(){this.children=[]},setAttribute(k,v){this.attributes[k]=v}}}
function fixture(t){
 const old={document:globalThis.document,DeviceModel:globalThis.DeviceModel};globalThis.document={hidden:false,createElement:node};globalThis.DeviceModel=DeviceModel;t.after(()=>Object.assign(globalThis,old));
 const ids=['light.synthetic_a','light.synthetic_b','light.synthetic_c','fan.synthetic_d'],calls=[],host=Object.create(RoomExperience.prototype);
 Object.assign(host,{roomId:'synthetic-room',cameraId:'synthetic-camera-a',photoId:'synthetic-photo',active:true,mode:'photo',state:{objects:[],deviceIds:ids},app:{edit:false,controlBusy:new Set(),catalog:{devices:ids.map(entity_id=>({entity_id,state:'off',attributes:{friendly_name:entity_id}}))},openControl:(...args)=>calls.push(args)},selection:null,selectAnchor(){},updateStates(){}});
 const pins=node();pins.parentElement={clientWidth:1000,clientHeight:500};return{host,pins,calls,anchors:ids.map((entityId,i)=>({entityId,x:i<3?.2+i*.02:.8,y:i<3?.3:.7,origin:'user',verified:true}))};
}
test('dense markers cluster by screen distance without rewriting device identity, coordinates or state',t=>{
 const f=fixture(t),original=JSON.stringify(f.anchors),groups=mediaPinGroups(f.anchors,1000,500);
 assert.deepEqual(groups.map(group=>group.indices),[[0,1,2],[3]]);assert.equal(JSON.stringify(f.anchors),original);
 assert.equal(mediaPinGroups(f.anchors,4000,2000).length,4,'zooming in separates the screen-space markers');
 f.host.renderPins(f.pins,f.anchors);assert.equal(f.pins.children.length,2);assert.match(f.pins.children[0].attributes['aria-label'],/展开附近3盏灯/);assert.equal(f.calls.length,0);
 f.pins.children[0].onclick();assert.equal(f.calls.length,0,'expanding a cluster never actuates the group');
 const list=f.pins.children.find(child=>child.className==='rx-pin-group-list');assert.equal(list.children.length,3);
 list.children[1].onclick({detail:0});assert.deepEqual(f.calls,[[f.anchors[1].entityId,{quick:true}]]);assert.equal(JSON.stringify(f.anchors),original);
});
test('camera-bound metadata from another lens never grants controls even when entity and pixel coordinates coincide',t=>{
 const f=fixture(t),anchor=f.anchors[0],view=Object.create(RoomLiveView.prototype);Object.assign(view,{host:{...f.host,active:true,mode:'live',overlayEditor:{active:false}},camera:{id:'synthetic-camera-a'},running:true,showingLive:true,playbackAt:Date.now(),lastCheck:Date.now(),validated:{cameraId:'synthetic-camera-b',status:'ready',captureReady:true,anchors:[anchor]}});
 assert.equal(view.canControlAnchor(anchor),false);view.validated.cameraId='synthetic-camera-a';assert.equal(view.canControlAnchor(anchor),true);
});
test('a stale cluster expander from the previous camera cannot reinsert old markers into the new picture',t=>{
 const f=fixture(t);f.host.renderPins(f.pins,f.anchors,{source:'video'});const oldExpand=f.pins.children[0];f.host.cameraId='synthetic-camera-b';f.pins.replaceChildren();oldExpand.onclick();assert.equal(f.pins.children.length,0);assert.equal(f.calls.length,0);
});
test('video paths keep selected camera explicit for prepare, anchoring and cancel instead of global primary',()=>{
 const view=Object.create(RoomLiveView.prototype);Object.assign(view,{camera:{id:'synthetic-camera-b'},host:{path:s=>'/api/home3d/rooms/synthetic-room/experience'+s}});
 assert.equal(view.videoPath(),'/api/home3d/rooms/synthetic-room/experience/video?cameraId=synthetic-camera-b');assert.equal(view.videoPath('/cancel'),'/api/home3d/rooms/synthetic-room/experience/video/cancel?cameraId=synthetic-camera-b');
});

test('actual selected HA stream loses authorization, closes upstream and discards frame without affecting an authorized second lens',async t=>{
 const {default:http}=await import('node:http'),{default:fs}=await import('node:fs'),{default:os}=await import('node:os'),{default:path}=await import('node:path');
 const {createHaClient}=await import('../lib/adapters/ha-client.js'),{createCameraLivePool}=await import('../lib/services/camera-live-pool.js'),{createCameraRoutes}=await import('../lib/routes/camera.js');
 const responses=new Set(),upstreams=new Set(),jpeg=Buffer.from([255,216,11,255,217]),dir=fs.mkdtempSync(path.join(os.tmpdir(),'synthetic-camera-withdraw-review-'));
 const ha=http.createServer((req,res)=>{res.writeHead(200,{'Content-Type':'multipart/x-mixed-replace; boundary=synthetic'});res.flushHeaders();responses.add(res);const send=()=>res.write(Buffer.concat([Buffer.from('--synthetic\r\nContent-Type: image/jpeg\r\n\r\n'),jpeg,Buffer.from('\r\n')]));send();const tick=setInterval(send,15);res.on('close',()=>{clearInterval(tick);responses.delete(res)})});await new Promise(resolve=>ha.listen(0,'127.0.0.1',resolve));
 const config={camera:{},homeAssistant:{url:'http://127.0.0.1:'+ha.address().port,token:'synthetic-review-token'}},adapter=createHaClient({config,cameraUpstreams:upstreams}),cameras=['a','b'].map((suffix,index)=>({id:'synthetic-'+suffix,source:'ha',haEntityId:'camera.synthetic_'+suffix,primary:index===0,enabled:true}));
 let allowA=true;const pool=createCameraLivePool({CameraRegistry:{cameras},config,dataDir:dir,...adapter,authorizationIntervalMs:5,canStream:req=>req.url.includes('synthetic-b')||allowA}),route=createCameraRoutes({CameraRegistry:{cameras},LiveCameras:pool})[0];
 const server=http.createServer((req,res)=>{req.account={role:'admin'};route.handle(req,res,new URL(req.url,'http://synthetic.invalid'))});await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const abortA=new AbortController(),abortB=new AbortController();t.after(async()=>{abortA.abort();abortB.abort();pool.stop();for(const stream of upstreams)stream.destroy();for(const res of responses)res.end();server.closeAllConnections();ha.closeAllConnections();await Promise.all([new Promise(resolve=>server.close(resolve)),new Promise(resolve=>ha.close(resolve))]);fs.rmSync(dir,{recursive:true,force:true})});
 const base='http://127.0.0.1:'+server.address().port,a=await fetch(base+'/api/cameras/synthetic-a/live',{signal:abortA.signal}),b=await fetch(base+'/api/cameras/synthetic-b/live',{signal:abortB.signal}),ra=a.body.getReader(),rb=b.body.getReader();assert.ok(Buffer.from((await ra.read()).value).includes(jpeg));assert.ok(Buffer.from((await rb.read()).value).includes(jpeg));assert.equal(upstreams.size,2);
 allowA=false;for(let attempt=0;attempt<100&&upstreams.size!==1;attempt++)await new Promise(resolve=>setTimeout(resolve,5));assert.equal(upstreams.size,1);assert.equal(pool.readFrame('synthetic-a'),null);assert.equal(pool.readFrame('synthetic-b').healthy,true);assert.equal(responses.size,1);
 abortB.abort();await rb.cancel().catch(()=>{});await ra.cancel().catch(()=>{});for(let attempt=0;attempt<100&&upstreams.size;attempt++)await new Promise(resolve=>setTimeout(resolve,5));assert.equal(upstreams.size,0);assert.equal(responses.size,0);
});
