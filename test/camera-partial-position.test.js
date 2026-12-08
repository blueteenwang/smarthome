const test=require('node:test'),assert=require('node:assert/strict');
const {partialPosition}=require('../lib/camera-partial-position');
const Pose=require('../lib/camera-pose-map');
function fixture(){
 const room={id:'room',spaceId:'area',x:0,z:0,rotation:0,height:2.7,points:[{x:-5,z:-5},{x:5,z:-5},{x:5,z:5},{x:-5,z:5}]};
 return{kind:'person',bbox:[.65,.72,.15,.28],confidence:.76,pose:{version:1,roomId:'room',x:0,y:1.8,z:0,yaw:0,pitch:15,hfov:90},camera:{id:'synthetic-camera',spaceId:'area'},layout:{rooms:[room]},imageSize:{width:1280,height:720},frameAt:100000,now:100010,viewSafe:true};
}
test('cold-start clipped person uses a bounded visible-room body range, never a clamped foot point',()=>{
 const f=fixture();assert.equal(Pose.projectDetection(f.pose,f.bbox,f),null);
 const p=partialPosition(f);assert.equal(p.positionEvidence.method,'body_estimate');assert.equal(p.roomId,'room');
 assert.ok(p.positionEvidence.radiusMeters>=.8&&p.positionEvidence.radiusMeters<=3);
 assert.ok(p.position.z<0);assert.equal(p.positionEvidence.observedAt,f.frameAt);
 const foot=Pose.projectImagePoint(f.pose,{x:.725,y:.994},{layout:f.layout,camera:f.camera,imageSize:f.imageSize});
 assert.ok(Math.hypot(p.position.x-foot.x,p.position.z-foot.z)>.5);
});
test('weak, stale, unseen, pet, incomplete or non-downward evidence does not invent body positions',()=>{
 const f=fixture();for(const patch of [{confidence:.69},{now:105000},{now:99999},{viewSafe:false},{kind:'cat'},{kind:'dog'},{bbox:[.65,.72,.15,.2]},{bbox:[.65,0,.15,1]},{pose:null},{pose:{...f.pose,pitch:5},bbox:[.4,.02,.2,.98]}])assert.equal(partialPosition({...f,...patch}),null,JSON.stringify(patch));
});
test('partial range cannot cross an opaque wall, overlap rooms or escape explicit camera coverage',()=>{
 const f=fixture(),wall={id:'blocked',spaceId:'blocked',x:0,z:0,rotation:0,points:[{x:-4,z:-.3},{x:4,z:-.3},{x:4,z:-3},{x:-4,z:-3}]};
 assert.equal(partialPosition({...f,layout:{rooms:[...f.layout.rooms,wall]}}),null);
 const twin={...structuredClone(f.layout.rooms[0]),id:'ambiguous'};assert.equal(partialPosition({...f,layout:{rooms:[...f.layout.rooms,twin]}}),null);
 assert.equal(partialPosition({...f,camera:{...f.camera,spaceId:'other'}}),null);
 const tiny=structuredClone(f.layout);tiny.rooms[0].points=[{x:-.2,z:-.2},{x:.2,z:-.2},{x:.2,z:.2},{x:-.2,z:.2}];assert.equal(partialPosition({...f,layout:tiny}),null);
});
test('recent position holds the original ground observation, expires without renewal, and never borrows body estimates',()=>{
 const f=fixture(),previous={kind:'person',cameraId:f.camera.id,roomId:'room',position:{x:.3,z:-1},positionEvidence:{method:'ground',observedAt:99000}};
 const held=partialPosition({...f,confidence:.65,previous});assert.equal(held.positionEvidence.method,'recent');assert.equal(held.positionEvidence.observedAt,99000);assert.deepEqual(held.position,previous.position);
 const again=partialPosition({...f,confidence:.65,frameAt:108000,now:108010,previous:{...previous,...held}});assert.equal(again.positionEvidence.observedAt,99000);assert.ok(again.positionEvidence.radiusMeters>held.positionEvidence.radiusMeters);
 assert.equal(partialPosition({...f,confidence:.65,frameAt:109001,now:109001,previous:{...previous,...again}}),null);
 assert.equal(partialPosition({...f,confidence:.65,previous:{...previous,positionEvidence:{method:'body_estimate',observedAt:99990}}}),null);
});
test('held anchors remain fenced by view, camera, room, changed geometry and source signatures',()=>{
 const f=fixture(),previous={kind:'person',cameraId:f.camera.id,roomId:'room',position:{x:.3,z:-1},positionEvidence:{method:'ground',observedAt:99000}};
 const signed=Pose.validatePose(f.pose,{layout:f.layout,camera:f.camera});
 for(const patch of [{viewSafe:false},{camera:{...f.camera,id:'other'}},{previous:{...previous,roomId:'other'}},{pose:{...signed,yaw:60}}])assert.equal(partialPosition({...f,confidence:.65,previous,...patch}),null);
 const changed={...f.layout,rooms:[{...f.layout.rooms[0],rotation:90}]};assert.equal(partialPosition({...f,confidence:.65,pose:signed,previous,layout:changed}),null);
});
test('ground projection keeps its original coordinate and can anchor a calibrated camera without a pose',()=>{
 const f=fixture(),ground={x:1,z:-2,roomId:'room'};const located=partialPosition({...f,ground});assert.deepEqual(located.position,{x:1,z:-2});assert.equal(located.positionEvidence.method,'ground');
 const previous={...located,kind:'person',cameraId:f.camera.id};const held=partialPosition({...f,pose:null,confidence:.65,previous,now:101000});assert.equal(held.positionEvidence.method,'recent');
});
