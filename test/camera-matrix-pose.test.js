const test=require('node:test'),assert=require('node:assert/strict');
const {CameraMatrix}=require('../lib/camera-matrix');const {projectCameras}=require('../lib/space-projection');
const pose={version:1,roomId:'synthetic-room',x:1,y:2.4,z:1,yaw:0,pitch:35,hfov:90,imageModel:'rectilinear'};
test('camera pose is validated, preserved on ordinary edits and independently reconfirmed or cleared',()=>{
 let saves=0;const matrix=new CameraMatrix({save:()=>saves++});const input={id:'synthetic-camera',name:'Synthetic camera',spaceId:'area',url:'rtsp://synthetic.invalid/stream',spatialPose:pose};matrix.upsert(input);
 const first=matrix.list()[0];assert.deepEqual(first.spatialPose,pose);assert.ok(first.spatialPoseRevision);matrix.upsert({...input,name:'Renamed',spatialPose:undefined});assert.deepEqual(matrix.list()[0].spatialPose,pose);assert.equal(matrix.list()[0].spatialPoseRevision,first.spatialPoseRevision);
 matrix.upsert(input);assert.notEqual(matrix.list()[0].spatialPoseRevision,first.spatialPoseRevision);
 const projected=projectCameras({resolveSpace:ref=>ref==='area'?{id:'resolved',name:'Synthetic room'}:null},matrix.list());assert.deepEqual(projected[0].spatialPose,pose);assert.equal(projected[0].spaceId,'resolved');assert.equal(projected[0].url,undefined);
 matrix.upsert({...input,spatialPose:null});assert.equal(matrix.list()[0].spatialPose,undefined);assert.equal(saves,4);
});
test('unsafe, unsupported or nonfinite poses never reach camera persistence',()=>{
 let saves=0;const matrix=new CameraMatrix({save:()=>saves++});const input={id:'synthetic-camera',name:'Synthetic',spaceId:'area',url:'rtsp://synthetic.invalid/stream'};
 for(const patch of [{y:.1},{y:9},{pitch:0},{pitch:90},{hfov:180},{x:501},{z:-501},{x:NaN},{yaw:Infinity},{roomId:'\ninvalid'},{imageModel:'fisheye'},{unknown:'untrusted'}])assert.throws(()=>matrix.upsert({...input,spatialPose:{...pose,...patch}}));assert.equal(saves,0);assert.equal(matrix.list().length,0);
});

test('pausing a camera preserves the confirmed pose revision instead of silently reconfirming its view',()=>{
 const matrix=new CameraMatrix({save(){}});matrix.upsert({id:'synthetic-pause',name:'Synthetic',spaceId:'area',url:'rtsp://synthetic.invalid/stream',spatialPose:pose});const before=matrix.list()[0];matrix.pause(before.id);const after=matrix.list()[0];assert.equal(after.enabled,false);assert.equal(after.spatialPoseRevision,before.spatialPoseRevision);assert.deepEqual(after.spatialPose,before.spatialPose);
});
