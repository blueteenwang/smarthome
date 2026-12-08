const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),http=require('node:http');
const model=require('../device-model');
const clone=value=>JSON.parse(JSON.stringify(value));
const light=()=>({entity_id:'light.synthetic_live_range',state:'on',attributes:{friendly_name:'演示灯',brightness:128,supported_color_modes:['brightness']}});
const fan=()=>({entity_id:'fan.synthetic_live_range',state:'on',attributes:{friendly_name:'演示风扇',supported_features:49,percentage:40,percentage_step:1}});
async function fixture(t,source=light(),{timeoutMs=1000}={}){
 let haState=clone(source),catalog=[clone(source)],posts=[],writes=0,reads=0,mode={},readWaiting,releaseRead,barrier,readEntered;
 const server=http.createServer(async(req,res)=>{
  let raw='';for await(const chunk of req)raw+=chunk;
  const send=(status,data)=>{res.writeHead(status,{'Content-Type':'application/json'});res.end(JSON.stringify(data));};
  if(req.method==='GET'){
   reads++;if(barrier){const wait=barrier;barrier=null;readEntered?.();await wait;}return send(200,haState);
  }
  const body=JSON.parse(raw);posts.push({path:req.url,body});
  if(mode.unauthorized)return send(403,{error:'Synthetic authorization required'});
  if(mode.rejectOnce){mode.rejectOnce=false;return send(400,{error:'Synthetic rejection'});}
  if(mode.delayMs)await new Promise(resolve=>setTimeout(resolve,mode.delayMs));
  if(mode.acceptOnly)return send(200,[]);
  if(req.url==='/api/ha/services/light/turn_on'&&body.entity_id===haState.entity_id){writes++;haState.state='on';haState.attributes.brightness=Math.round(body.brightness_pct/100*255);return send(200,[haState]);}
  if(req.url==='/api/ha/services/fan/set_percentage'&&body.entity_id===haState.entity_id){writes++;haState.state=body.percentage===0?'off':'on';haState.attributes.percentage=body.percentage;return send(200,[haState]);}
  return send(403,{error:'Outside synthetic device scope'});
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));t.after(async()=>{server.closeAllConnections();await new Promise(resolve=>server.close(resolve));});const base='http://127.0.0.1:'+server.address().port;
 const document={addEventListener(){},activeElement:null,body:{}},window={DeviceModel:model,console:{info(){}}},sheet={ownerDocument:document,querySelector:()=>null,querySelectorAll:()=>[]};
 vm.runInNewContext(fs.readFileSync(require.resolve('../device-controls'),'utf8'),{window,document,setTimeout,clearTimeout,AbortController});
 const request=async(route,options)=>{const response=await fetch(base+route,options);if(!response.ok)throw Object.assign(Error('Synthetic HTTP rejection'),{status:response.status});return {ok:true,...(await response.json())};};
 const controls=window.DeviceControls.create({getDevices:()=>catalog,request,refresh:async(id,{signal}={})=>{catalog=[await(await fetch(base+'/api/states/'+id,{signal})).json()];},onToast(){},wait:async()=>{},dialog:{open:false,addEventListener(){}},sheet,timeoutMs});
 return {controls,id:source.entity_id,posts,mode,stats:()=>({writes,reads}),setHa:value=>haState=clone(value),getHa:()=>haState,getDevice:()=>catalog[0],setDevice:value=>catalog=[clone(value)],
  gateRead(){readWaiting=new Promise(resolve=>readEntered=resolve);barrier=new Promise(resolve=>releaseRead=resolve);return {waiting:readWaiting,release:()=>releaseRead()};}};
}
for(const [name,source,key,value,path,body] of [
 ['light brightness',light,'brightness',73,'/api/ha/services/light/turn_on',{entity_id:light().entity_id,brightness_pct:73}],
 ['fan speed',fan,'speed',60,'/api/ha/services/fan/set_percentage',{entity_id:fan().entity_id,percentage:60}],
])test('actual DeviceControls '+name+' sends the canonical HTTP command and confirms HA readback',async t=>{
 const f=await fixture(t,source());await f.controls.quickAction(f.id,key,value);assert.deepEqual(f.posts,[{path,body}]);assert.equal(f.stats().writes,1);assert.equal(f.controls.result(f.id).phase,'confirmed');assert.equal(f.controls.result(f.id).retryKind,null);assert.equal(f.controls.isBusy(f.id),false);
});
test('only declared light/fan quick ranges pass the shared capability policy; stale/unknown/invalid/other-domain values never send HTTP',async t=>{
 const f=await fixture(t);const original=f.getDevice();
 for(const value of [undefined,null,NaN,Infinity,'73',0,101,73.5]){assert.equal(model.quickActionAllowed(original,'brightness',value),false);await f.controls.quickAction(f.id,'brightness',value);}
 for(const device of [{...original,state:'unavailable'},{...original,available:false},{...original,stateObservation:{status:'stale'}},{...original,attributes:{supported_color_modes:['onoff']}}]){f.setDevice(device);await f.controls.quickAction(f.id,'brightness',73);}
 f.setDevice(original);for(const key of ['kelvin','color','position','speed','temperature'])await f.controls.quickAction(f.id,key,50);
 const stepped=fan();stepped.attributes.percentage_step=25;assert.equal(model.quickActionAllowed(stepped,'speed',50),true);assert.equal(model.quickActionAllowed(stepped,'speed',60),false);
 assert.equal(model.quickActionAllowed({entity_id:'climate.synthetic',state:'cool',attributes:{supported_features:1,temperature:22,min_temp:16,max_temp:30,target_temp_step:.5}},'temperature',30),false,'no arbitrary climate range expansion');
 assert.equal(f.posts.length,0);assert.equal(f.stats().writes,0);
});
test('HTTP authorization rejection stays an error and retry reuses the same validated action chain',async t=>{
 const f=await fixture(t);f.mode.unauthorized=true;await f.controls.quickAction(f.id,'brightness',73);assert.equal(f.stats().writes,0);assert.equal(f.controls.result(f.id).phase,'error');assert.equal(f.controls.result(f.id).retryKind,'action');
 f.mode.unauthorized=false;await f.controls.retry(f.id);assert.equal(f.posts.length,2);assert.equal(f.stats().writes,1);assert.equal(f.controls.result(f.id).phase,'confirmed');
});
test('accepted-only HA brightness never reports success, resends on the next quick click, or writes during refresh retry',async t=>{
 const f=await fixture(t);f.mode.acceptOnly=true;await f.controls.quickAction(f.id,'brightness',73);assert.equal(f.controls.result(f.id).phase,'accepted');assert.equal(f.controls.result(f.id).retryKind,'read');
 await f.controls.quickAction(f.id,'brightness',60);assert.equal(f.posts.length,1);await f.controls.retry(f.id);assert.equal(f.posts.length,1);assert.equal(f.controls.result(f.id).phase,'accepted');
 f.getHa().attributes.brightness=Math.round(73/100*255);await f.controls.retry(f.id);assert.equal(f.posts.length,1);assert.equal(f.controls.result(f.id).phase,'confirmed');
});
test('pending readback rechecks the same shared range capability after await before a second POST',async t=>{
 const f=await fixture(t);f.mode.acceptOnly=true;await f.controls.quickAction(f.id,'brightness',40);assert.equal(f.posts.length,1);
 const gate=f.gateRead(),pending=f.controls.quickAction(f.id,'brightness',60);await gate.waiting;
 f.getHa().attributes.brightness=102;f.getHa().attributes.supported_color_modes=['onoff'];gate.release();await pending;
 assert.equal(f.posts.length,1);assert.equal(f.stats().writes,0);assert.equal(f.controls.result(f.id).phase,'warning');assert.match(f.controls.result(f.id).message,/已变化/);
});
test('an actual HTTP timeout leaves range outcome uncertain and refresh retry cannot blindly resend it',async t=>{
 const f=await fixture(t,fan(),{timeoutMs:25});f.mode.delayMs=80;f.mode.acceptOnly=true;await f.controls.quickAction(f.id,'speed',60);assert.equal(f.controls.isBusy(f.id),false);assert.equal(f.controls.result(f.id).phase,'warning');assert.equal(f.controls.result(f.id).retryKind,'read');
 await f.controls.retry(f.id);assert.equal(f.posts.length,1);assert.equal(f.stats().writes,0);
});
