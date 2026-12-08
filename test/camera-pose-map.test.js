const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs');
const Map=require('../lib/camera-pose-map'),Floor=require('../lib/camera-floor-map'),Layout=require('../home-layout-model');
const room={id:'room',spaceId:'space',x:0,z:0,rotation:0,height:2.7,points:[{x:0,z:0},{x:5,z:0},{x:5,z:5},{x:0,z:5}],openings:[]};
const layout={rooms:[room]},camera={id:'synthetic-camera',spaceId:'space',source:'rtsp',calibrationSourceKey:'synthetic-fixed-source'},imageSize={width:640,height:360};
const pose={version:1,roomId:'room',x:2,y:2,z:3,yaw:0,pitch:45,hfov:90};
const options={layout,camera,imageSize},near=(a,b)=>assert.ok(Math.abs(a-b)<1e-6,a+' != '+b);
test('world yaw0 points -Z, yaw90 +X and positive pitch looks down',()=>{
 const center=Map.projectImagePoint(pose,{x:.5,y:.5},options);near(center.x,2);near(center.z,1);assert.equal(center.roomId,'room');assert.equal(center.accuracy,'estimated');
 const right=Map.projectImagePoint({...pose,yaw:90},{x:.5,y:.5},options);near(right.x,4);near(right.z,3);
 const ray=Map.viewRay(pose,{x:.5,y:.5},imageSize);near(ray.direction.x,0);near(ray.direction.y,-Math.SQRT1_2);near(ray.direction.z,-Math.SQRT1_2);
 const steep=Map.projectImagePoint({...pose,pitch:60},{x:.5,y:.5},options);assert.ok(steep.z>center.z);
});
test('bbox foot center, width/height aspect and normalized resolution determine rays consistently',()=>{
 const point=Map.projectDetection(pose,[.4,.2,.2,.3],options),center=Map.projectImagePoint(pose,{x:.5,y:.5},options);assert.deepEqual(point,center);
 assert.deepEqual(Map.projectDetection(pose,[.4,.2,.2,.3],{...options,imageSize:{width:1280,height:720}}),point);
 const wide=Map.viewRay(pose,{x:.5,y:.75},{width:640,height:360}),square=Map.viewRay(pose,{x:.5,y:.75},{width:640,height:640});assert.notEqual(wide.direction.y,square.direction.y);
 const left=Map.projectImagePoint(pose,{x:.3,y:.5},options),right=Map.projectImagePoint(pose,{x:.7,y:.5},options);assert.ok(left.x<center.x);assert.ok(right.x>center.x);
});
test('invalid pose, fisheye, off-floor/high-horizon and truncated boxes never produce invented positions',()=>{
 for(const patch of [{y:.4},{y:3},{pitch:0},{pitch:90},{hfov:150},{x:NaN},{roomId:'missing'},{version:2}])assert.throws(()=>Map.validatePose({...pose,...patch},options));
 assert.throws(()=>Map.validatePose(pose,{...options,camera:{...camera,fisheye:true}}),/鱼眼/);
 for(const bbox of [[.2,.8,.2,.2],[.2,.2,0,.2],[.9,.2,.2,.2],[.2,.2,.2,NaN]])assert.equal(Map.projectDetection(pose,bbox,options),null);
 assert.equal(Map.projectImagePoint({...pose,pitch:5},{x:.5,y:0},options),null);
 assert.equal(Map.projectImagePoint(pose,{x:.5,y:.5},{...options,imageSize:{width:0,height:0}}),null);
});
test('stable pose signature survives restart but invalidates source, pose, geometry and openings changes',()=>{
 const validated=Map.validatePose(pose,{...options,sourceRevision:'epoch-one'});assert.ok(Map.projectDetection(validated,[.4,.2,.2,.3],{...options,sourceRevision:'epoch-two'}));
 assert.equal(Map.projectDetection({...validated,yaw:90},[.4,.2,.2,.3],options),null);
 assert.equal(Map.projectDetection(validated,[.4,.2,.2,.3],{...options,camera:{...camera,calibrationSourceKey:'other-source'}}),null);
 const changed=structuredClone(layout);changed.rooms[0].openings=[{wall:0,type:'window',offset:.5,width:1}];assert.equal(Map.projectDetection(validated,[.4,.2,.2,.3],{...options,layout:changed}),null);
 const rotated=structuredClone(layout);rotated.rooms[0].rotation=20;assert.equal(Map.projectDetection(validated,[.4,.2,.2,.3],{...options,layout:rotated}),null);
});
function twoRooms(type){
 const left={id:'left',spaceId:'left-space',x:0,z:0,rotation:0,height:2.7,points:[{x:0,z:0},{x:2,z:0},{x:2,z:4},{x:0,z:4}],openings:[]};
 const right={id:'right',spaceId:'right-space',x:2,z:0,rotation:0,height:2.7,points:[{x:0,z:0},{x:2,z:0},{x:2,z:4},{x:0,z:4}],openings:[]};
 if(type){left.openings=[{wall:1,type,offset:.5,width:3.8}];right.openings=[{wall:3,type,offset:.5,width:3.8}];}
 return {rooms:[left,right]};
}
test('only explicitly associated connected spaces receive rays; solid/opaque shared walls block projection',()=>{
 const subject={...pose,roomId:'left',x:1,z:2,yaw:90},allowed={...camera,spaceId:'left-space',spaceReferences:['left-space','right-space']};
 assert.equal(Map.projectImagePoint(subject,{x:.5,y:.5},{...options,layout:twoRooms(),camera:allowed}),null);
 for(const type of ['passage','glazing','sliding']){
  const mapped=Map.projectImagePoint(subject,{x:.5,y:.5},{...options,layout:twoRooms(type),camera:allowed});assert.equal(mapped?.roomId,'right',type);near(mapped.x,3);near(mapped.z,2);
 }
 assert.equal(Map.projectImagePoint(subject,{x:.5,y:.5},{...options,layout:twoRooms('door'),camera:allowed}),null);
 assert.equal(Map.projectImagePoint(subject,{x:.5,y:.5},{...options,layout:twoRooms('passage'),camera:{...camera,spaceId:'left-space'}}),null);
 const concealed=twoRooms('sliding');concealed.rooms[0].openings[0].finish='concealed';assert.equal(Map.projectImagePoint(subject,{x:.5,y:.5},{...options,layout:concealed,camera:allowed}),null);
});
test('concave room does not permit ray crossing its opaque exterior and shared-edge ambiguity is rejected',()=>{
 const concave={...room,points:[{x:0,z:0},{x:4,z:0},{x:4,z:1},{x:1,z:1},{x:1,z:4},{x:0,z:4}]};
 const subject={...pose,x:.5,y:2,z:3.5,yaw:45,pitch:Math.atan(2/Math.sqrt(18))*180/Math.PI};
 assert.equal(Map.projectImagePoint(subject,{x:.5,y:.5},{...options,layout:{rooms:[concave]}}),null);
 const overlap={rooms:[room,{...structuredClone(room),id:'duplicate'}]};assert.equal(Map.projectImagePoint(pose,{x:.5,y:.5},{...options,layout:overlap}),null);
});
test('browser-global API matches server projection, without runtime or secret dependencies',()=>{
 const ctx=vm.createContext({HomeLayout:Layout,CameraFloorMap:Floor});vm.runInContext(fs.readFileSync(require.resolve('../lib/camera-pose-map'),'utf8'),ctx);
 const a=ctx.CameraPoseMap.projectImagePoint(pose,{x:.5,y:.5},options),b=Map.projectImagePoint(pose,{x:.5,y:.5},options);near(a.x,b.x);near(a.z,b.z);
});

test('wall-mounted lenses accept inclusive and centimetre-tolerant mounting coordinates without relaxing target rooms',()=>{
 for(const x of [0,-.02]){const mounted={...pose,x,z:2,yaw:90};assert.equal(Map.validatePose(mounted,options).roomId,'room');const point=Map.projectImagePoint(mounted,{x:.5,y:.5},options);assert.equal(point?.roomId,'room');near(point.x,x+2);}
 const top={...pose,x:2,z:0,yaw:180};assert.ok(Map.projectImagePoint(top,{x:.5,y:.5},options));
 assert.throws(()=>Map.validatePose({...pose,x:-.04},options),/镜头位置/);
 assert.equal(Map.projectImagePoint({...pose,x:-.02,z:2,yaw:-90},{x:.5,y:.5},options),null);
});
