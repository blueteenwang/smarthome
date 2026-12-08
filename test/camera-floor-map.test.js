const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const Map=require('../lib/camera-floor-map'),Layout=require('../home-layout-model');
const layout={rooms:[{id:'room-a',spaceId:'space-a',x:7,z:-4,rotation:27,height:2.7,points:[{x:0,z:0},{x:4,z:0},{x:4,z:4},{x:0,z:4}]}],devices:[]};
const camera={id:'synthetic-camera',source:'rtsp',spaceId:'space-a',calibrationSourceKey:'synthetic-source-key'};
const world=(x,z)=>Layout.localToWorld(layout.rooms[0],{x,z});
const points=[[.1,.1,0,0],[.9,.1,4,0],[.9,.9,4,4],[.1,.9,0,4]].map(([x,y,fx,fz])=>({image:{x,y},floor:world(fx,fz)}));
function input(overrides={}){return {sourceRevision:'source-one',roomIds:['room-a'],imageSize:{width:640,height:360},points:structuredClone(points),...overrides};}
const options={layout,camera,sourceRevision:'source-one'};
function approx(actual,expected){assert.ok(Math.abs(actual-expected)<1e-6,actual+' != '+expected);}
test('four-point projection maps foot to correct rotated world room, normalized resolution invariant',()=>{
 const source=input(),calibration=Map.validateCalibration(source,options);assert.equal(source.homography,undefined);assert.equal(calibration.cameraId,camera.id);approx(calibration.errorEstimate,0);
 const foot=Map.projectDetection(calibration,[.4,.3,.2,.3],{...options,imageSize:{width:1280,height:720}}),expected=world(2,2.5);
 assert.equal(foot.roomId,'room-a');assert.equal(foot.accuracy,'estimated');approx(foot.x,expected.x);approx(foot.z,expected.z);
 assert.equal(Map.projectDetection(calibration,[.4,.3,.2,.3],{...options,imageSize:{width:640,height:480}}),null);
});
test('request source revision is a save fence; stable source identity survives process restart but never camera changes',()=>{
 assert.throws(()=>Map.validateCalibration(input(),{...options,sourceRevision:'source-two'}),/来源已变化/);
 const c=Map.validateCalibration(input(),options),bbox=[.4,.3,.2,.3];
 assert.ok(Map.projectDetection(c,bbox,{...options,sourceRevision:'restart-epoch'}));
 assert.equal(Map.projectDetection(c,bbox,{...options,camera:{...camera,id:'other-camera'}}),null);
 assert.equal(Map.projectDetection(c,bbox,{...options,camera:{...camera,calibrationSourceKey:'changed-source'}}),null);
 assert.equal(Map.projectDetection(c,bbox,{...options,camera:{...camera,crop:{x:.1}}}),null);
});
test('only relevant room geometry and camera view change fingerprint, not names/state/furniture/other rooms',()=>{
 const signature=Map.geometrySignature(layout,camera,['room-a']),copy=structuredClone(layout);
 copy.devices=[{state:'on'}];copy.rooms[0].name='renamed';copy.rooms[0].decor={items:[{id:'chair'}]};copy.rooms.push({id:'unrelated',points:[]});
 assert.equal(Map.geometrySignature(copy,{...camera,status:'online',lastSuccessAt:10},['room-a']),signature);
 copy.rooms[0].rotation=28;assert.notEqual(Map.geometrySignature(copy,camera,['room-a']),signature);
 const c=Map.validateCalibration(input(),options);assert.equal(Map.projectDetection(c,[.4,.3,.2,.3],{...options,layout:copy}),null);
});
test('rejects degenerate, clustered, repeated, non-finite and mismatched room anchors',()=>{
 for(const points of [input().points.slice(0,3),input().points.map((p,i)=>({...p,image:{x:.1+i*.1,y:.1}})),input().points.map(p=>({...p,image:{x:p.image.x*.1,y:p.image.y*.1}})),[...input().points.slice(0,3),input().points[0]]])assert.throws(()=>Map.validateCalibration(input({points}),options));
 const bad=input();bad.points[0].image.x=NaN;assert.throws(()=>Map.validateCalibration(bad,options),/坐标无效/);
 assert.throws(()=>Map.validateCalibration(input({roomIds:['missing']}),options),/空间已变化/);
 assert.throws(()=>Map.validateCalibration(input({cameraId:'wrong'}),options),/摄像头已变化/);
 assert.throws(()=>Map.validateCalibration(input({imageSize:{width:0,height:360}}),options),/尺寸无效/);
});
test('inconsistent overdetermined points reject rather than silently fitting an unsafe projection',()=>{
 const bad=input();bad.points.push({image:{x:.5,y:.5},floor:world(3.8,.2)});assert.throws(()=>Map.validateCalibration(bad,options),/误差过大/);
});
test('no extrapolation, truncated feet, invalid boxes or ambiguous adjoining rooms',()=>{
 const c=Map.validateCalibration(input(),options);
 for(const box of [[0,0,.1,.1],[.1,.9,.2,.1],[.5,.5,-.1,.1],[.5,.5,.6,.1],[.5,.5,.1,Infinity]])assert.equal(Map.projectDetection(c,box,options),null);
 const two=structuredClone(layout);two.rooms.push({...structuredClone(two.rooms[0]),id:'overlap'});
 const ambiguous=Map.validateCalibration(input({roomIds:['room-a','overlap']}),{...options,layout:two});assert.equal(Map.projectDetection(ambiguous,[.4,.3,.2,.3],{...options,layout:two}),null);
});
test('multiple allowed same-plane rooms project into exact destination room',()=>{
 const pair={rooms:[{id:'left',spaceId:'space-left',x:0,z:0,rotation:0,points:[{x:0,z:0},{x:2,z:0},{x:2,z:4},{x:0,z:4}]},{id:'right',spaceId:'space-right',x:2,z:0,rotation:0,points:[{x:0,z:0},{x:2,z:0},{x:2,z:4},{x:0,z:4}]}]};
 const data=input({roomIds:['left','right'],points:[[.1,.1,0,0],[.9,.1,4,0],[.9,.9,4,4],[.1,.9,0,4]].map(([x,y,fx,fz])=>({image:{x,y},floor:{x:fx,z:fz}}))});
 const c=Map.validateCalibration(data,{...options,layout:pair});assert.equal(Map.projectDetection(c,[.6,.3,.2,.3],{...options,layout:pair}).roomId,'right');
 assert.equal(Map.projectDetection(c,[.2,.3,.2,.3],{...options,layout:pair}).roomId,'left');
});
test('browser-global export agrees with CommonJS and contains no IO dependency',()=>{
 const ctx=vm.createContext({HomeLayout:Layout});vm.runInContext(fs.readFileSync(require.resolve('../lib/camera-floor-map'),'utf8'),ctx);
 assert.equal(ctx.CameraFloorMap.geometrySignature(layout,camera,['room-a']),Map.geometrySignature(layout,camera,['room-a']));
 assert.equal(typeof ctx.CameraFloorMap.projectDetection,'function');
});
