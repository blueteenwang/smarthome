const test=require('node:test'),assert=require('node:assert/strict'),{Readable}=require('node:stream');
const {createCameraSpatialRoutes}=require('../lib/routes/camera-spatial');
function response(){return {headersSent:false,writableEnded:false,writeHead(code){this.status=code;this.headersSent=true;},end(text){this.body=text?JSON.parse(text):null;this.writableEnded=true;}};}
function request(method,body=''){const req=Readable.from([body]);req.method=method;req.account={id:'synthetic-admin',role:'admin'};return req;}
test('metadata and calibration routes reject unauthorized, malformed and stale inputs without writing',async()=>{
 let allowed=false,writes=0;const service={snapshot:()=>({enabled:true,cameras:[],tracks:[]}),saveCalibration:(_id,input,{assertAuthorized})=>{assert.equal(assertAuthorized(),true);if(input.sourceRevision!=='current')throw Object.assign(Error('来源已变化'),{status:409});writes++;return {saved:true};},removeCalibration:(_id,input,{assertAuthorized})=>{assert.equal(assertAuthorized(),true);if(input.sourceRevision!=='current')throw Object.assign(Error('来源已变化'),{status:409});writes++;return {removed:true};}};
 const route=createCameraSpatialRoutes({service,authorizeAdmin:()=>allowed})[0];
 let res=response();await route.handle(request('GET'),res,new URL('http://synthetic/api/home3d/camera-spatial'));assert.equal(res.status,403);
 allowed=true;res=response();await route.handle(request('GET'),res,new URL('http://synthetic/api/home3d/camera-spatial'));assert.equal(res.status,200);assert.deepEqual(res.body.tracks,[]);
 for(const method of ['PUT','DELETE']){res=response();await route.handle(request(method,JSON.stringify({sourceRevision:'old'})),res,new URL('http://synthetic/api/home3d/cameras/cam/calibration'));assert.equal(res.status,409);}
 res=response();await route.handle(request('PUT','broken'),res,new URL('http://synthetic/api/home3d/cameras/cam/calibration'));assert.equal(res.status,400);
 res=response();await route.handle(request('PUT',' '.repeat(17000)),res,new URL('http://synthetic/api/home3d/cameras/cam/calibration'));assert.equal(res.status,413);assert.equal(writes,0);
 res=response();await route.handle(request('DELETE',JSON.stringify({sourceRevision:'current'})),res,new URL('http://synthetic/api/home3d/cameras/cam/calibration'));assert.equal(res.status,200);assert.equal(writes,1);
});
test('authorization is rechecked after receiving a calibration body',async()=>{
 let allowed=true,writes=0;const service={saveCalibration(){writes++;}};const route=createCameraSpatialRoutes({service,authorizeAdmin:()=>allowed})[0];
 const req=request('PUT');req[Symbol.asyncIterator]=async function*(){yield '{"sourceRevision":';allowed=false;yield '"current"}';};const res=response();await route.handle(req,res,new URL('http://synthetic/api/home3d/cameras/cam/calibration'));assert.equal(res.status,403);assert.equal(writes,0);
});
test('calibration frame returns only fresh JPEG and opaque metadata headers, and rechecks authorization after capture',async()=>{
 let allowed=true;const jpeg=Buffer.from([255,216,255,217]);let resolveFrame;
 const service={issueCalibrationFrame:async(_id,{assertAuthorized})=>{assert.equal(assertAuthorized(),true);return {jpeg,frameToken:'synthetic-opaque-frame-token',sourceRevision:'current',layoutRevision:3,imageSize:{width:640,height:480},viewSignature:{private:true}};}};
 const route=createCameraSpatialRoutes({service,authorizeAdmin:()=>allowed})[0];
 const res={headersSent:false,writeHead(code,headers){this.status=code;this.headers=headers;this.headersSent=true;},end(body){this.body=body;}};
 assert.equal(route.matches({},'/api/home3d/cameras/cam/calibration-frame'),true);await route.handle(request('GET'),res,new URL('http://synthetic/api/home3d/cameras/cam/calibration-frame'));
 assert.equal(res.status,200);assert.equal(res.headers['Content-Type'],'image/jpeg');assert.equal(res.headers['X-Camera-Calibration-Token'],'synthetic-opaque-frame-token');assert.deepEqual(res.body,jpeg);assert.ok(!JSON.stringify(res.headers).includes('viewSignature'));
 service.issueCalibrationFrame=async()=>{await new Promise(resolve=>resolveFrame=resolve);return {jpeg};};const denied=response();const pending=route.handle(request('GET'),denied,new URL('http://synthetic/api/home3d/cameras/cam/calibration-frame'));await new Promise(resolve=>setImmediate(resolve));allowed=false;resolveFrame();await pending;assert.equal(denied.status,403);
});
test('legacy url.parse query scopes SSE to exact camera and rejects malformed scopes instead of all cameras',async()=>{
 const {parse}=require('node:url'),{EventEmitter}=require('node:events');let acquired=[],released=0;
 const service={snapshot:()=>({sourceRevision:'current',tracks:[],observations:[]}),subscribe:()=>()=>{},acquireViewer:id=>{acquired.push(id);return()=>released++;}};
 const route=createCameraSpatialRoutes({service,authorizeAdmin:()=>true})[0];
 for(const input of ['/api/home3d/camera-spatial/events?cameraId=legacy-camera','/api/home3d/camera-spatial/events']){const res=new EventEmitter();Object.assign(res,{headersSent:false,writableEnded:false,writeHead(code){this.status=code;this.headersSent=true;},write(){return true;},end(){this.writableEnded=true;}});await route.handle(request('GET'),res,parse(input,true));assert.equal(res.status,200);res.emit('close');}
 assert.deepEqual(acquired,['legacy-camera',null]);assert.equal(released,2);
 for(const input of ['/api/home3d/camera-spatial/events?cameraId=','/api/home3d/camera-spatial/events?cameraId=a&cameraId=b','/api/home3d/camera-spatial/events?cameraId=a%2Fb']){const res=response();await route.handle(request('GET'),res,parse(input,true));assert.equal(res.status,400);}
 const res=response();await route.handle(request('GET'),res,new URL('http://synthetic/api/home3d/camera-spatial/events?cameraId=a&cameraId=b'));assert.equal(res.status,400);assert.equal(acquired.length,2);
});
