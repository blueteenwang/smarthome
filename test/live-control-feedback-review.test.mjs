import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import Layout from '../home-layout-model.js';
import DeviceModel from '../device-model.js';
import {RoomExperience} from '../home3d/room-experience.mjs';
import {RoomLiveView} from '../home3d/room-live.mjs';

const beforeLayout=globalThis.HomeLayout;globalThis.HomeLayout=Layout;
const root=process.cwd(),dir=fs.mkdtempSync(path.join(os.tmpdir(),'synthetic-live-control-review-'));
for(const name of fs.readdirSync(path.join(root,'home3d')).filter(name=>name.endsWith('.mjs'))){
 const source=fs.readFileSync(path.join(root,'home3d',name),'utf8').replace(/(from\s+["'])([^"']+)(["'])/g,(_all,a,spec,b)=>a+(spec.startsWith('/vendor/')?new URL('..'+spec,import.meta.url).href:spec.startsWith('../')?new URL(spec,import.meta.url).href:spec.startsWith('./')&&!(true)?new URL('../home3d/'+spec.slice(2),import.meta.url).href:spec)+b).replace(/(['"])\.\.\/(home-appearance-model|home-device-identity|home-layout-model)\.js\1/g,(_m,_q,name)=>JSON.stringify(pathToFileURL(path.join(root,name+'.js')).href)).replace("'../device-feedback-policy.js'",JSON.stringify(pathToFileURL(path.join(root,'device-feedback-policy.js')).href)).replace(/(['"])(\/vendor\/[^'"]+|\.\.\/vendor\/[^'"]+)\1/g,(_match,_quote,url)=>JSON.stringify(pathToFileURL(path.resolve(root,url.startsWith('/')?'.'+url:'home3d/'+url)).href));
 fs.writeFileSync(path.join(dir,name),source);
}
const {Home3DApp}=await import(pathToFileURL(path.join(dir,'app.mjs')));
globalThis.HomeLayout=beforeLayout;test.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
function globals(t,values){const previous=Object.fromEntries(Object.keys(values).map(key=>[key,globalThis[key]]));Object.assign(globalThis,values);t.after(()=>Object.assign(globalThis,previous));}
const lamp=()=>({entity_id:'light.synthetic_live_review',state:'on',attributes:{friendly_name:'演示灯具',supported_color_modes:['brightness'],brightness:128}});
const fan=()=>({entity_id:'fan.synthetic_live_review',state:'on',attributes:{friendly_name:'演示风扇',supported_features:49,percentage:50,percentage_step:10}});
function appFixture(t){
 globals(t,{DeviceModel});const app=Object.create(Home3DApp.prototype),commands=[],selections=[];
 Object.assign(app,{edit:false,controlBusy:new Set(),catalog:{devices:[lamp(),fan()]},experience:{overlayEditor:{active:false}},select:s=>selections.push(s),control:(device,intent,action)=>commands.push({device,intent,action})});
 return {app,commands,selections};
}
test('independent real Home3DApp: declared live brightness and speed reach the original action adapter with exact values',t=>{
 const {app,commands}=appFixture(t);app.openControl(lamp().entity_id,{action:{key:'brightness',value:73}});app.openControl(fan().entity_id,{action:{key:'speed',value:60}});
 assert.equal(commands.length,2);assert.deepEqual(commands.map(c=>[c.intent,c.action]),[['action',{key:'brightness',value:73}],['action',{key:'speed',value:60}]]);
 assert.equal(DeviceModel.command(commands[0].device,commands[0].action.key,commands[0].action.value).body.brightness_pct,73);
 assert.equal(DeviceModel.command(commands[1].device,commands[1].action.key,commands[1].action.value).body.percentage,60);
});
test('independent real Home3DApp: malformed, unsupported, off-step, unavailable and editing input never dispatch',t=>{
 const {app,commands,selections}=appFixture(t),id=lamp().entity_id;
 for(const action of [{key:'brightness',value:NaN},{key:'brightness',value:Infinity},{key:'brightness',value:'73'},{key:'brightness',value:0},{key:'brightness',value:101},{key:'brightness',value:50.5},{key:'speed',value:40},{key:'service',value:'turn_on'},{key:'color',value:[0,0,0]}])app.openControl(id,{action});
 app.openControl(fan().entity_id,{action:{key:'speed',value:55}});assert.equal(commands.length,0);
 app.catalog.devices[0].available=false;app.openControl(id,{action:{key:'brightness',value:73}});assert.equal(commands.length,0);
 app.catalog.devices[0].available=true;app.experience.overlayEditor.active=true;app.openControl(id,{action:{key:'brightness',value:73}});assert.equal(commands.length,0);
 app.experience.overlayEditor.active=false;app.edit=true;app.openControl(id,{action:{key:'brightness',value:73}});assert.equal(commands.length,0);assert.deepEqual(selections,[{type:'device',id}]);
});
function feedbackNode(){
 let html='',retry=null;return {dataset:{},hidden:false,feedbackAllowed:()=>true,
  get innerHTML(){return html},set innerHTML(value){html=value;retry=value.includes('data-device-result-retry')?{disabled:false,onclick:null}:null},
  querySelector:()=>retry};
}
function feedbackFixture(t){
 const events=[];globals(t,{document:{createElement:feedbackNode},window:{dispatchEvent:event=>(events.push(event),true)}});
 const host=Object.create(RoomExperience.prototype),device=lamp(),nodes=[];
 Object.assign(host,{app:{edit:false,controlBusy:new Set(),deviceFeedback:new Map(),catalog:{devices:[device]},root:{querySelectorAll:()=>nodes}},overlayEditor:{active:false}});
 return {host,device,events,nodes};
}
test('independent: every feedback phase renders from the canonical result; retry dispatches only the existing result event',t=>{
 const {host,device,events,nodes}=feedbackFixture(t),container={append:node=>nodes.push(node)};let allowed=true;
 host.appendDeviceFeedback(container,device,{allowed:()=>allowed});const node=nodes[0];assert.equal(node.hidden,true);
 for(const phase of ['pending','accepted','warning','error']){
  host.app.deviceFeedback.set(device.entity_id,{id:device.entity_id,phase,message:'演示 '+phase,at:Date.now()-1600,startedAt:Date.now()-1600,retryKind:phase==='error'?'action':phase==='warning'?'read':null});
  host.renderFeedback();assert.equal(node.hidden,false);assert.match(node.innerHTML,new RegExp('data-phase="'+phase+'"'));
  assert.equal(node.innerHTML.includes('data-phase="confirmed"'),phase==='confirmed','acceptance must not invent verification');
 }
 const retry=node.querySelector();retry.onclick();assert.equal(events.length,1);assert.equal(events[0].type,'homesense-device-result-retry');assert.deepEqual(events[0].detail,{id:device.entity_id});
 allowed=false;host.renderFeedback();assert.equal(node.querySelector().disabled,true);node.querySelector().onclick();assert.equal(events.length,1,'expired view guard blocks the retained retry');
 allowed=true;host.app.controlBusy.add(device.entity_id);host.renderFeedback();node.querySelector().onclick();assert.equal(events.length,1,'in-flight operation must not duplicate a retry');
});
test('independent: confirmed success stays quiet even if later state becomes unavailable',t=>{
 const {host,device,nodes}=feedbackFixture(t);host.appendDeviceFeedback({append:node=>nodes.push(node)},device);
 host.app.deviceFeedback.set(device.entity_id,{id:device.entity_id,phase:'confirmed',message:'演示已确认',at:Date.now()});
 device.available=false;
 const app=Object.assign(Object.create(Home3DApp.prototype),{experience:host,deviceResult:null});app.renderDeviceResult();
 assert.equal(nodes[0].hidden,true);assert.doesNotMatch(nodes[0].innerHTML,/data-phase="confirmed"/);
});
test('independent: a range release after playback expires cannot reach even the actual app action entry',t=>{
 const {app,commands}=appFixture(t);globals(t,{document:{hidden:false,createElement:tag=>({tagName:tag,style:{},dataset:{},children:[],append(...children){this.children.push(...children)},setAttribute(){}})}});
 const anchor={entityId:lamp().entity_id,objectId:null,verified:true,origin:'user',x:.3,y:.4};
 const video=Object.assign(Object.create(RoomLiveView.prototype),{running:true,showingLive:true,camera:{id:'synthetic-camera'},generation:1,playbackAt:Date.now(),lastCheck:Date.now(),validated:{status:'ready',captureReady:true,anchors:[anchor]},popover:{children:[],append(child){this.children.push(child)}},host:{active:true,mode:'live',roomId:'synthetic-room',app},updateStates(){}});
 const allowed=video.operationGuard();video.appendRange(app.catalog.devices[0],DeviceModel.describe(app.catalog.devices[0]).ranges.find(r=>r.key==='brightness'),{allowed});
 const input=video.popover.children[0].children[2];input.value='73';video.playbackAt=Date.now()-7000;input.onchange();assert.equal(commands.length,0);
 video.playbackAt=Date.now();input.onchange();assert.equal(commands.length,1);assert.equal(commands[0].action.value,73);
});

async function httpEventBridge(t){
 const http=await import('node:http'),vm=await import('node:vm');
 const devices=[lamp(),fan()],ha=new Map(devices.map(d=>[d.entity_id,structuredClone(d)])),requests=[],results=[],events=[],mode={};
 const server=http.createServer(async(req,res)=>{
  let body='';for await(const chunk of req)body+=chunk;const send=(status,value)=>{res.writeHead(status,{'Content-Type':'application/json'});res.end(JSON.stringify(value));};
  if(req.method==='GET')return send(200,ha.get(decodeURIComponent(req.url.split('/').at(-1)))||{});
  const value=JSON.parse(body);requests.push({path:req.url,body:value});if(mode.reject)return send(403,{error:'Synthetic authorization denied'});
  const d=ha.get(value.entity_id);if(!d)return send(404,{});
  if(!mode.acceptOnly){if(req.url==='/api/ha/services/light/turn_on')d.attributes.brightness=Math.round(value.brightness_pct/100*255);else if(req.url==='/api/ha/services/fan/set_percentage')d.attributes.percentage=value.percentage;else return send(403,{});}
  return send(200,mode.acceptOnly?[]:[d]);
 });await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));t.after(async()=>{server.closeAllConnections();await new Promise(resolve=>server.close(resolve))});
 const base='http://127.0.0.1:'+server.address().port,document={addEventListener(){},activeElement:null,body:{}},target=new EventTarget();
 const window={DeviceModel,console:{info(){}},addEventListener:target.addEventListener.bind(target),dispatchEvent:event=>{events.push(event.type);return target.dispatchEvent(event)}};
 const sheet={ownerDocument:document,querySelector:()=>null,querySelectorAll:()=>[]},state={devices};
 const context=vm.createContext({window,document,DeviceModel,CustomEvent,setTimeout,clearTimeout,AbortController,state});
 vm.runInContext(fs.readFileSync(path.join(root,'device-controls.js'),'utf8'),context);
 const controller=window.DeviceControls.create({getDevices:()=>state.devices,sheet,dialog:{open:false,addEventListener(){}},wait:async()=>{},onToast(){},onResult:(id,message,phase,result)=>results.push({id,phase,result}),
  request:async(route,options)=>{const response=await fetch(base+route,options);if(!response.ok)throw Object.assign(Error('Synthetic HTTP denial'),{status:response.status});return response.json()},
  refresh:async(id,{signal}={})=>{const next=await(await fetch(base+'/api/ha/states/'+encodeURIComponent(id),{signal})).json();const index=state.devices.findIndex(d=>d.entity_id===id);state.devices[index]=DeviceModel.mergeState(state.devices[index],next);}});
 context.deviceController=controller;
 const indexSource=fs.readFileSync(path.join(root,'index-world.html'),'utf8');
 const quick=indexSource.match(/function quickDevice\(id,key,value\)\{[^}]+\}/)?.[0];assert.ok(quick,'production quick action adapter must exist');vm.runInContext(quick,context);
 context.openDevice=id=>controller.open(id);context.toggleDevice=id=>controller.toggle(id);
 const integration=fs.readFileSync(path.join(root,'ui-integration.js'),'utf8');vm.runInContext(integration.slice(integration.lastIndexOf('window.addEventListener("homesense-home3d-control"')),context);
 const entrySource=fs.readFileSync(path.join(root,'home3d/entry.mjs'),'utf8');
 const entryCallback=entrySource.match(/control: ([^\n]+),\n/)?.[1];assert.ok(entryCallback,'production 3D event callback must exist');
 const app=Object.assign(Object.create(Home3DApp.prototype),{edit:false,catalog:{devices},experience:{overlayEditor:{active:false}},select(){},control:vm.runInContext('('+entryCallback+')',context)});
 globals(t,{DeviceModel});
 return {app,controller,requests,results,events,mode,state,ha,async settled(id){const end=Date.now()+2500;while(Date.now()<end){if(!controller.isBusy(id)&&controller.result(id))return;await new Promise(resolve=>setTimeout(resolve,5))}assert.fail('Production control event did not settle')}};
}
test('independent production event bridge: app→entry event→UI quickDevice→actual DeviceControls→HTTP/readback works for both live ranges',async t=>{
 const f=await httpEventBridge(t);
 for(const [id,key,value,service,param] of [[lamp().entity_id,'brightness',73,'light/turn_on','brightness_pct'],[fan().entity_id,'speed',60,'fan/set_percentage','percentage']]){
  f.app.openControl(id,{action:{key,value}});await f.settled(id);
  assert.equal(f.requests.at(-1).path,'/api/ha/services/'+service);assert.equal(f.requests.at(-1).body[param],value);
  assert.equal(f.controller.result(id).phase,'confirmed');assert.equal(f.controller.result(id).retryKind,null);
 }
 assert.deepEqual(f.events,['homesense-home3d-control','homesense-home3d-control']);assert.equal(f.requests.length,2);
});
test('independent production event bridge: accepted-only result and read retry never turn into a blind resend or false success',async t=>{
 const f=await httpEventBridge(t),id=lamp().entity_id;f.mode.acceptOnly=true;
 f.app.openControl(id,{action:{key:'brightness',value:73}});await f.settled(id);assert.equal(f.requests.length,1);assert.equal(f.controller.result(id).phase,'accepted');
 await f.controller.retry(id);assert.equal(f.requests.length,1);assert.equal(f.controller.result(id).phase,'accepted');
 f.app.openControl(id,{action:{key:'brightness',value:60}});await f.settled(id);assert.equal(f.requests.length,1);assert.notEqual(f.controller.result(id).phase,'confirmed');
 f.ha.get(id).attributes.brightness=Math.round(73/100*255);await f.controller.retry(id);assert.equal(f.requests.length,1);assert.equal(f.controller.result(id).phase,'confirmed');
});
