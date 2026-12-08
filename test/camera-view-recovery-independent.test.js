const test=require('node:test'),assert=require('node:assert/strict');
const {compareViews}=require('../lib/camera-view-guard');
const signature=cells=>({version:1,columns:24,rows:18,aspect:4/3,cells});
const randomCells=()=>{let seed=721091;return Array.from({length:432},()=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return 1+seed%8;});};
const shift=(cells,dx,dy=0)=>Array.from({length:432},(_,i)=>cells[((Math.floor(i/24)+dy+18)%18)*24+(i%24+dx+24)%24]);
test('independent distributed unchanged edges tolerate lighting-created and erased edges without changing either reference',()=>{
 const raw=randomCells(),reference=signature(raw.map((v,i)=>i%3===0?0:v)),current=signature(raw.map((v,i)=>i%3===1?0:v));
 const before=JSON.stringify([reference,current]),result=compareViews(reference,current);
 assert.equal(result.reliable,true);assert.equal(result.changed,false);assert.equal(result.reason,'distributed_background_match');assert.equal(JSON.stringify([reference,current]),before);
});
test('independent dense direction changes and shifted structural signatures cannot masquerade as a lighting proof',()=>{
 const raw=randomCells(),reference=signature(raw);
 for(const dx of [1,2,3,5,7,11])for(const dy of [0,1,4]){const result=compareViews(reference,signature(shift(raw,dx,dy)));assert.equal(result.reliable,true);assert.equal(result.changed,true,`${dx}/${dy}: ${JSON.stringify(result)}`);assert.notEqual(result.reason,'distributed_background_match');}
 const inverted=signature(raw.map(v=>1+((v-1+4)%8)));assert.equal(compareViews(reference,inverted).changed,true);
});
test('independent repetitive divider structures shifted off their edge positions remain changed',()=>{
 const raw=Array.from({length:432},(_,i)=>i%24%4===0?1:Math.floor(i/24)%5===0?3:0),reference=signature(raw);
 for(const dx of [1,2]){const result=compareViews(reference,signature(shift(raw,dx)));assert.equal(result.changed,true,JSON.stringify(result));assert.notEqual(result.reason,'distributed_background_match');}
});
test('independent foreground cannot erase view authority checks or convert aspect changes into an accepted background',()=>{
 const reference=signature(randomCells()),huge=[{kind:'person',confidence:.9,bbox:[0,0,1,1]}],r=compareViews(reference,reference,{objects:huge});
 assert.equal(r.reliable,false);assert.equal(r.reason,'foreground_occlusion');assert.equal(compareViews(reference,{...reference,aspect:16/9},{objects:huge}).changed,true);
 const empty=signature(Array(432).fill(0));assert.equal(compareViews(empty,empty).reliable,false);
 const local=[{kind:'person',confidence:.9,bbox:[.4,.3,.1,.2]}];assert.equal(compareViews(reference,reference,{objects:local}).changed,false);
});
test('independent local-only agreement is not a distributed recovery proof even if legacy view gate reports no widespread change',()=>{
 const local=signature(Array.from({length:432},(_,i)=>i%24<6?1:0)),r=compareViews(local,local,{objects:[{kind:'person',confidence:.9,bbox:[.65,.1,.2,.7]}]});
 assert.equal(r.reliable,true);assert.notEqual(r.reason,'distributed_background_match');
});
test('independent recovery never resurrects an unmatched pre-drift person while current detections are empty',async()=>{
 const {createCameraSpatial}=require('../lib/services/camera-spatial');let clock=100000,view='original',objects=[{kind:'person',confidence:.9,bbox:[.45,.2,.1,.3]}];
 const room={id:'synthetic_room',spaceId:'synthetic_area',x:0,z:0,rotation:0,height:2.7,points:[{x:0,z:0},{x:4,z:0},{x:4,z:4},{x:0,z:4}]},camera={id:'synthetic_camera',spaceId:'synthetic_area',enabled:true,spatialPose:{version:1,roomId:room.id,x:2,y:2,z:3,yaw:0,pitch:45,hfov:90,imageModel:'rectilinear'},spatialPoseRevision:'synthetic_confirmed'};
 const service=createCameraSpatial({getCameras:()=>[camera],getLayout:()=>({revision:1,rooms:[room]}),getCameraSignature:()=> 'synthetic_source',getSourceRevision:()=> 'synthetic_revision',now:()=>clock,readFrame:()=>({jpeg:Buffer.from('synthetic'),at:clock,healthy:true,signature:'synthetic_frame'}),detector:{ready:async()=>true,status:{state:'ready'},detect:async()=>({width:640,height:480,viewSignature:{view},objects})},compareViews:(a,b)=>({reliable:!!(a&&b),changed:a?.view!==b?.view,reason:a?.view===b?.view?'distributed_background_match':'structural_view_changed'}),setTimer:()=>({unref(){}}),clearTimer(){}});
 service.acquireViewer();service.start();try{await service.update();assert.equal(service.snapshot().tracks.length,1);view='shifted';objects=[];for(let i=0;i<3;i++){clock+=500;await service.update();assert.equal(service.snapshot().tracks.length,0);}view='original';for(let i=0;i<3;i++){clock+=500;await service.update();}const result=service.snapshot();assert.equal(result.cameras[0].status,'ready');assert.equal(result.cameras[0].counts.person,0);assert.equal(result.tracks.length,0,'a no-longer-detected old location cannot regain authority after recovery');}finally{service.stop();}
});
