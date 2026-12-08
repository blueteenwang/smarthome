const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const Layout=require('../home-layout-model');
const {createHomeLayoutStore}=require('../lib/services/home-layout-store');
const {createRoomVideo}=require('../lib/services/room-video');
const pixels=Array.from({length:768},(_,i)=>30+(i*17)%180);
function fixture(t){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'synthetic-multi-camera-review-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 const store=createHomeLayoutStore({dataDir:dir});store.load();store.save(Layout.schematic([{id:'synthetic-space',name:'Synthetic shared room'}]),0);const roomId=store.get().rooms[0].id;
 const cameras=['a','b'].map((suffix,index)=>({id:'synthetic-camera-'+suffix,name:'Synthetic camera '+suffix,enabled:true,configured:true,primary:index===0,spaceId:'synthetic-space',spaceReferences:['synthetic-space'],source:'rtsp',url:'rtsp://synthetic.invalid/'+suffix}));
 const catalog={devices:[{entity_id:'light.synthetic',state:'off',attributes:{friendly_name:'Synthetic lamp'},space:{id:'synthetic-space',provenance:'ha-area'}}]};
 let time=10000,modelCalls=0;const frameReads=[];
 const service=createRoomVideo({dataDir:dir,store,photos:{list:()=>[]},config:{},TokenUsage:{recordFromResponse(){}},getCameras:()=>cameras,readFrame:cameraId=>{frameReads.push(cameraId);return{jpeg:Buffer.from('synthetic-'+cameraId+'-'+time),healthy:true,at:time}},checkQuality:async()=>({usable:true}),signature:async()=>pixels,request:async()=>{modelCalls++;throw Error('No model call permitted')},now:()=>time});t.after(()=>service.stop());
 const get=id=>service.get(roomId,id,catalog),mark=(cameraId,state,point={x:.2,y:.3})=>service.anchor(roomId,{entityId:'light.synthetic',...point,contextToken:state.overlayToken,markerRevision:state.markerRevision},{cameraId,catalog});
 return{dir,store,service,roomId,cameras,catalog,get,mark,frameReads,advance:()=>time++,calls:()=>modelCalls};
}
test('same-room nonprimary cameras keep separate coordinates and survive A/B/A selection without losing either saved record',async t=>{
 const f=fixture(t),[a,b]=f.cameras;
 let A=await f.mark(a.id,await f.get(a.id),{x:.2,y:.3});let B=await f.mark(b.id,await f.get(b.id),{x:.75,y:.6});
 assert.equal(A.anchors[0].x,.2);assert.equal(B.anchors[0].x,.75);for(const id of [a.id,b.id,a.id,b.id]){const state=await f.get(id);assert.equal(state.status,'ready');assert.equal(state.anchors[0].x,id===a.id ? .2 : .75);assert.equal(state.anchors[0].origin,'user');}
 assert.ok(f.frameReads.includes(b.id));assert.equal(f.calls(),0);assert.equal(JSON.stringify(await f.get(b.id)).includes('rtsp://'),false);
 // The persisted records must retain both confirmations without replacing the first.
 const files=fs.readdirSync(path.join(f.dir,'home3d-data')).filter(name=>name.startsWith('room-video-'));
 const stored=files.map(name=>fs.readFileSync(path.join(f.dir,'home3d-data',name),'utf8')).join('');assert.ok(stored.includes('0.75'));assert.ok(stored.includes('0.2'));
});
test('camera-bound overlay tokens cannot write another camera even with the same frame and entity',async t=>{
 const f=fixture(t),[a,b]=f.cameras,A=await f.get(a.id),B=await f.get(b.id);assert.ok(A.overlayToken);assert.ok(B.overlayToken);assert.notEqual(A.overlayToken,B.overlayToken);
 await assert.rejects(f.mark(b.id,A),error=>error.status===409||error.statusCode===409);
 await f.mark(a.id,A);assert.equal((await f.get(b.id)).anchors.length,0);assert.equal((await f.get(a.id)).anchors.length,1);assert.equal(f.calls(),0);
});
test('removing B cannot erase A and changing A source cannot invalidate B',async t=>{
 const f=fixture(t),[a,b]=f.cameras;await f.mark(a.id,await f.get(a.id));let B=await f.mark(b.id,await f.get(b.id),{x:.7,y:.6});
 await f.service.anchor(f.roomId,{entityId:'light.synthetic',remove:true,contextToken:B.overlayToken,markerRevision:B.markerRevision},{cameraId:b.id,catalog:f.catalog});assert.equal((await f.get(b.id)).anchors.length,0);assert.equal((await f.get(a.id)).anchors[0].x,.2);
 B=await f.mark(b.id,await f.get(b.id),{x:.65,y:.6});a.url='rtsp://synthetic.invalid/replaced-a';f.advance();assert.equal((await f.get(a.id)).anchors.length,0);assert.equal((await f.get(b.id)).anchors[0].x,.65);assert.equal(f.calls(),0);
});
test('revoked authority rejects nonprimary writes before storing a new point',async t=>{
 const f=fixture(t),b=f.cameras[1],state=await f.get(b.id);let checks=0;
 await assert.rejects(f.service.anchor(f.roomId,{entityId:'light.synthetic',x:.7,y:.6,contextToken:state.overlayToken,markerRevision:state.markerRevision},{cameraId:b.id,catalog:f.catalog,assertAuthorized(){checks++;throw Object.assign(Error('Synthetic revoked'),{status:403})}}),error=>error.status===403);
 assert.ok(checks>0);assert.equal((await f.get(b.id)).anchors.length,0);assert.equal(f.calls(),0);
});
