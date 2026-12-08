import test from 'node:test';
import assert from 'node:assert/strict';
import Layout from '../home-layout-model.js';
globalThis.HomeLayout=Layout;
const {calibrationRooms,cameraImagePoint,openCameraCalibration}=await import('../home3d/camera-calibration.mjs');
test('calibration limits map to explicitly associated rooms, never nearest names',()=>{
 const layout={rooms:[{id:'r1',spaceId:'a',name:'Same'},{id:'r2',spaceId:'b',name:'Same'},{id:'r3',spaceId:'c'}]};
 assert.deepEqual(calibrationRooms(layout,{spaceId:'a'}).map(r=>r.id),['r1']);assert.deepEqual(calibrationRooms(layout,{spaceId:'a',spaceReferences:['b']}).map(r=>r.id),['r1','r2']);assert.deepEqual(calibrationRooms(layout,{allowedRoomIds:['r3']}).map(r=>r.id),['r3']);assert.deepEqual(calibrationRooms(layout,{spaceId:'missing',name:'Same'}),[]);
});
test('picture floor points normalize actual rendered image bounds including offsets and reject outside',()=>{
 const image={getBoundingClientRect:()=>({left:30,top:50,width:200,height:100})};assert.deepEqual(cameraImagePoint(image,{clientX:130,clientY:100}),{x:.5,y:.5});assert.equal(cameraImagePoint(image,{clientX:10,clientY:100}),null);assert.equal(cameraImagePoint({getBoundingClientRect:()=>({width:0,height:0})},{clientX:0,clientY:0}),null);
});
test('inactive, editing, busy and unassigned camera calibration never opens task or writes',()=>{
 const statuses=[],app={active:true,layout:{rooms:[]},status:(...args)=>statuses.push(args)};assert.equal(openCameraCalibration({app,camera:{id:'cam'}}),false);assert.equal(statuses.length,1);app.edit=true;assert.equal(openCameraCalibration({app,camera:{id:'cam'}}),false);app.edit=false;app.busy=true;assert.equal(openCameraCalibration({app,camera:{id:'cam'}}),false);
});
test('clear calibration confirms scope and fences source change without camera or device commands',async()=>{
 const {clearCameraCalibration}=await import('../home3d/camera-calibration.mjs');let current=true;const requests=[],app={api:async(path,opts)=>{requests.push([path,opts]);return {enabled:true,cameras:[],tracks:[]};}},camera={id:'synthetic-cam',calibration:{valid:true}};
 assert.equal(await clearCameraCalibration({app,camera,sourceRevision:'source-a',isCurrent:()=>current,confirm:async()=>false}),null);assert.equal(requests.length,0);
 await assert.rejects(clearCameraCalibration({app,camera,sourceRevision:'source-a',isCurrent:()=>current,confirm:async()=>{current=false;return true;}}),/未清除/);assert.equal(requests.length,0);
 current=true;const result=await clearCameraCalibration({app,camera,sourceRevision:'source-a',isCurrent:()=>current,confirm:async()=>true});assert.equal(result.enabled,true);assert.equal(requests.length,1);assert.equal(requests[0][0],'/api/home3d/cameras/synthetic-cam/calibration');assert.equal(requests[0][1].method,'DELETE');assert.deepEqual(JSON.parse(requests[0][1].body),{sourceRevision:'source-a'});
 await assert.rejects(clearCameraCalibration({app,camera:{id:'synthetic-cam'},isCurrent:()=>true,confirm:async()=>true}),/已变化/);assert.equal(requests.length,1);
});
test('actual calibration task captures layout revision in PUT and rejects editor after revision changes',async()=>{
 const oldDocument=globalThis.document,oldUI=globalThis.HomeUI,oldFetch=globalThis.fetch,oldRevoke=URL.revokeObjectURL,nodes=new Map(),requests=[],errors=[],revoked=[];let validToken=true,responseStatus=200;URL.revokeObjectURL=url=>{revoked.push(url);oldRevoke(url);};
 globalThis.fetch=async(path,options)=>{assert.equal(path,'/api/home3d/cameras/cam/calibration-frame');assert.equal(options.credentials,'same-origin');return{ok:responseStatus===200,status:responseStatus,json:async()=>({error:'摄像头暂不可用，请刷新重试'}),headers:{get:key=>key.toLowerCase()==='x-camera-calibration-token'&&validToken?'synthetic-frame-token-0001':null},blob:async()=>new Blob(['synthetic-jpeg'],{type:'image/jpeg'})};};
 const make=()=>({disabled:false,innerHTML:'',textContent:'',setAttribute(){},dispatchEvent(){}});
 for(const selector of ['form','[data-camera-image]','[data-image-points]','[data-floor-map]','[data-instruction]','[data-image-placeholder]','[data-image-status]','[data-floor-points]','[data-point-list]','[data-undo]','[data-clear]','[type=submit]','[data-refresh]'])nodes.set(selector,make());
 const image=nodes.get('[data-camera-image]');Object.assign(image,{naturalWidth:640,naturalHeight:480,getBoundingClientRect:()=>({left:0,top:0,width:100,height:100})});
 Object.assign(nodes.get('[data-floor-map]'),{getAttribute:()=>'-2.2 -2.2 4.4 4.4',getBoundingClientRect:()=>({left:0,top:0,width:440,height:440})});
 const dialog={className:'',innerHTML:'',setAttribute(){},querySelector:selector=>nodes.get(selector)||null};globalThis.document={createElement:()=>dialog};globalThis.HomeUI={open(){},busy(){},error(_d,error){if(error)errors.push(error);},close(){}};
 try{const room={id:'r',spaceId:'a',x:0,z:0,rotation:0,points:[{x:-2,z:-2},{x:2,z:-2},{x:2,z:2},{x:-2,z:2}]};const app={active:true,root:{append(){}},layout:{revision:7,rooms:[room]},catalogSource:{sourceRevision:'ha-a'},status(){},api:async(path,options)=>{requests.push([path,JSON.parse(options.body)]);return{enabled:true,cameras:[],tracks:[]};}};
 openCameraCalibration({app,camera:{id:'cam',spaceId:'a'},sourceRevision:'camera-a'});await new Promise(resolve=>setImmediate(resolve));image.onload();
 for(const [ix,iy,fx,fz]of [[20,20,120,120],[80,20,320,120],[80,80,320,320],[20,80,120,320]]){nodes.get('[data-image-points]').onclick({clientX:ix,clientY:iy});nodes.get('[data-floor-map]').onclick({clientX:fx,clientY:fz});}
 await nodes.get('form').onsubmit({preventDefault(){}});assert.equal(requests.length,1);assert.equal(requests[0][1].layoutRevision,7);assert.equal(requests[0][1].sourceRevision,'camera-a');assert.equal(requests[0][1].frameToken,'synthetic-frame-token-0001');assert.equal(requests[0][1].points.length,4);assert.equal(revoked.length,1);assert.ok(revoked[0].startsWith('blob:'));
 openCameraCalibration({app,camera:{id:'cam',spaceId:'a'},sourceRevision:'camera-a'});app.layout.revision=8;await nodes.get('form').onsubmit({preventDefault(){}});assert.equal(requests.length,1);assert.ok(errors.some(error=>/已变化/.test(error)));await new Promise(resolve=>setImmediate(resolve));
 app.layout.revision=7;validToken=false;openCameraCalibration({app,camera:{id:'cam',spaceId:'a'},sourceRevision:'camera-a'});await new Promise(resolve=>setImmediate(resolve));image.onload();await nodes.get('form').onsubmit({preventDefault(){}});assert.equal(requests.length,1);assert.match(nodes.get('[data-image-status]').textContent,/来源凭据/);
 responseStatus=503;openCameraCalibration({app,camera:{id:'cam',spaceId:'a'},sourceRevision:'camera-a'});await new Promise(resolve=>setImmediate(resolve));assert.match(nodes.get('[data-instruction]').textContent,/读取失败/);assert.match(nodes.get('[data-image-placeholder]').textContent,/暂不可用/);assert.equal(image.hidden,true);assert.equal(nodes.get('[data-image-points]').hidden,true);assert.equal(nodes.get('[data-refresh]').disabled,false);assert.equal(nodes.get('[type=submit]').disabled,true);
 }finally{globalThis.document=oldDocument;globalThis.HomeUI=oldUI;globalThis.fetch=oldFetch;URL.revokeObjectURL=oldRevoke;}
});
