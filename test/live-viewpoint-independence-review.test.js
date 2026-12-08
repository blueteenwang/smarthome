const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {fixedViewSimilarity:viewSimilarity}=require('../lib/view-signature');
const {createRoomVideo}=require('../lib/services/room-video');
const W=32,H=24;
// Synthetic room raster with fixed structural edges, surface texture, window,
// table and sofa. Transformations model scene changes, not implementation math.
function roomRaster(){return Array.from({length:W*H},(_,i)=>{
 const x=i%W,y=Math.floor(i/W),grain=(x*31+y*13+x*y*7)%23;
 let value=70+grain;
 if(x<2||x>29||y<2||y>21)value=175+grain;
 if(x>=24&&x<=29&&y>=3&&y<=10)value=140+((x+y)%2)*25;
 if(x>=10&&x<=22&&y>=11&&y<=17)value=110+grain;
 if(x>=3&&x<=9&&y>=14&&y<=19)value=35+grain;
 if(x>=15&&x<=17&&y>=4&&y<=9)value=205+grain;
 return value;
});}
const pixel=(r,x,y)=>x<0||x>=W||y<0||y>=H?20:r[y*W+x];
const translate=r=>r.map((_,i)=>pixel(r,i%W-4,Math.floor(i/W)-3));
const rotate=r=>r.map((_,i)=>{const x=i%W,y=Math.floor(i/W);return pixel(r,Math.round(15.5+(y-11.5)),Math.round(11.5-(x-15.5)))});
const crop=r=>r.map((_,i)=>pixel(r,Math.round(5+(i%W)*.68),Math.round(4+Math.floor(i/W)*.65)));
const mirror=r=>r.map((_,i)=>pixel(r,W-1-i%W,Math.floor(i/W)));
const lampAndMotion=r=>r.map((v,i)=>{const x=i%W,y=Math.floor(i/W);if(x>=20&&x<=23&&y>=12&&y<=19)return 25+(i*11)%160;if(x<14&&y>12)return Math.min(255,v+52);return v;});

test('independent viewpoint: uniform and local illumination plus a small moving object retain the same fixed room',()=>{
 const original=roomRaster();
 for(const [label,raster] of [['gain/offset',original.map(v=>Math.round(v*.75+18))],['lamp and local motion',lampAndMotion(original)]])
  assert.ok(viewSimilarity(original,raster)>=.72,label+' must not force a user to re-place all fixed device markers');
});
test('independent viewpoint: displaced, rotated, cropped, mirrored, unrelated or blank frames never authorize old positions',()=>{
 const original=roomRaster();
 for(const [label,raster] of [['translation',translate(original)],['rotation',rotate(original)],['crop and zoom',crop(original)],['mirror',mirror(original)],['contrast inversion',original.map(v=>255-v)],['black',Array(W*H).fill(0)],['flat gray',Array(W*H).fill(120)]])
  assert.ok(viewSimilarity(original,raster)<.72,label+' is not evidence that the old pixel location still identifies a device');
});
test('independent viewpoint: low-texture walls, smooth gradients and malformed signatures cannot authorize pixel positions',()=>{
 const smooth=Array.from({length:W*H},(_,i)=>30+(i%W)*3+Math.floor(i/W)*2);
 assert.equal(viewSimilarity(smooth,smooth),0,'a smooth wall does not prove a fixed camera');
 for(const bad of [Array(768).fill(NaN),Array(768).fill(300),[],null])assert.equal(viewSimilarity(roomRaster(),bad),0);
});
function fixture(t){
 const dataDir=fs.mkdtempSync(path.join(os.tmpdir(),'synthetic-viewpoint-independent-'));let clock=10000,current=roomRaster(),modelCalls=0;
 let frame={at:clock,jpeg:Buffer.from('synthetic-frame-'+clock),healthy:true};
 const cameras=[{id:'synthetic-review-camera',primary:true,enabled:true,url:'rtsp://synthetic.invalid/original'}];
 const layout={rooms:[{id:'synthetic-review-room',name:'示例空间',points:[{x:0,z:0},{x:4,z:0},{x:4,z:3},{x:0,z:3}]}],devices:[{entityId:'light.synthetic_review',roomId:'synthetic-review-room',x:1,z:1}]};
 const catalog={devices:[{entity_id:'light.synthetic_review',state:'off',attributes:{friendly_name:'演示灯具'}}]};
 const options={dataDir,store:{get:()=>layout},photos:{list:()=>[]},config:{},getCameras:()=>cameras,readFrame:()=>frame,now:()=>clock,
  checkQuality:async()=>({usable:true}),signature:async()=>[...current],request:async()=>{modelCalls++;throw Error('No model call authorized in this review')}};
 const service=createRoomVideo(options);t.after(()=>{service.stop();fs.rmSync(dataDir,{recursive:true,force:true})});
 const get=()=>service.get('synthetic-review-room',cameras[0].id,catalog);
 const set=raster=>{current=raster;clock+=100;frame={at:clock,jpeg:Buffer.from('synthetic-frame-'+clock),healthy:true}};
 return {service,cameras,layout,catalog,get,set,modelCalls:()=>modelCalls,record(){const dir=path.join(dataDir,'home3d-data');return fs.readFileSync(path.join(dir,fs.readdirSync(dir).find(name=>name.startsWith('room-video-'))),'utf8')},async mark(){const state=await get();return service.anchor('synthetic-review-room',{entityId:catalog.devices[0].entity_id,x:.4,y:.5,contextToken:state.overlayToken,markerRevision:state.markerRevision},{cameraId:cameras[0].id,catalog})}};
}
test('independent service: one changed frame hides the marker immediately; the original fixed view restores the same user mapping without a write',async t=>{
 const f=fixture(t),initial=await f.mark();assert.equal(initial.anchors.length,1);const before=f.record();
 f.set(translate(roomRaster()));const changed=await f.get();assert.equal(changed.anchors.length,0,'misaligned controls must hide immediately');
 assert.ok(f.record()===before,'a transient visual mismatch must not erase the durable human mapping');
 f.set(roomRaster());const restored=await f.get();assert.equal(restored.anchors.length,1);assert.equal(restored.anchors[0].verified,true);assert.equal(restored.anchors[0].origin,'user');assert.equal(restored.anchors[0].x,.4);assert.equal(restored.anchors[0].y,.5);assert.ok(f.record()===before,'restoration must reuse the existing human mapping without a write');assert.equal(f.modelCalls(),0);
});
for(const reason of ['camera source','room identity'])test('independent service: a changed '+reason+' permanently fences the old mapping even if the old values later return',async t=>{
 const f=fixture(t);await f.mark();const before=f.record(),oldUrl=f.cameras[0].url;
 if(reason==='camera source')f.cameras[0].url='rtsp://synthetic.invalid/replacement';else f.layout.rooms[0].name='示例新空间';
 f.set(roomRaster());assert.equal((await f.get()).anchors.length,0);assert.notEqual(f.record(),before);
 if(reason==='camera source')f.cameras[0].url=oldUrl;else f.layout.rooms[0].name='示例空间';
 f.set(roomRaster());assert.equal((await f.get()).anchors.length,0,'visual similarity cannot renew a changed source or identity');assert.equal(f.modelCalls(),0);
});
