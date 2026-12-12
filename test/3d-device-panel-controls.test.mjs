import * as inspectorTasks from '../home3d/workspace-panels.mjs';
import {linkedFurnitureLightContext} from '../home3d/light-circuit.mjs';
import {listCircuitMembers} from '../home3d/light-circuit-members.mjs';
import * as fridgeBinding from '../home3d/fridge-binding.mjs';
import {syncFridgePanel} from '../home3d/fridge-panel.mjs';
import * as laundryPolicy from '../home3d/laundry-groups.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import DeviceModel from '../device-model.js';
import HomeLayout from '../home-layout-model.js';
import {devicePanelMarkup,bindDevicePanelControls,syncDevicePanelControls} from '../home3d/device-panel-controls.mjs';
const tv=()=>({entity_id:'media_player.synthetic_panel',state:'off',attributes:{friendly_name:'Synthetic TV',device_class:'tv',supported_features:128+256+16384+1+4+8,volume_level:.3,is_volume_muted:false}});
function controllerFixture(devices=[tv()]){
 const requests=[],results=[],mutable={allowed:true,apply:true,requestHook:null,refreshHook:null},document={addEventListener(){},body:{},activeElement:null},window={DeviceModel};
 const sheet={ownerDocument:document,querySelector:()=>null,querySelectorAll:()=>[]},dialog={open:false,addEventListener(){}};
 vm.runInNewContext(fs.readFileSync('device-controls.js','utf8'),{window,document,setTimeout,clearTimeout,AbortController});
 const controls=window.DeviceControls.create({getDevices:()=>devices,sheet,dialog,canPanelControl:()=>mutable.allowed,onToast(){},onResult:(...args)=>results.push(args),wait:async()=>{},request:async(path,options)=>{const row={path,body:JSON.parse(options.body)};requests.push(row);if(mutable.requestHook)await mutable.requestHook(row);return {ok:true};},refresh:async id=>{
  if(mutable.refreshHook)return mutable.refreshHook(id);
  if(!mutable.apply)return;
  const device=devices.find(d=>d.entity_id===id),row=requests.findLast(row=>row.body.entity_id===id);if(!row)return;
  const service=row.path.split('/').at(-1),body=row.body;
  if(service==='turn_on')device.state=id.startsWith('media_player.')?'idle':'on';if(service==='turn_off')device.state='off';
  if(service==='media_play')device.state='playing';if(service==='media_pause')device.state='paused';
  if(service==='volume_set')device.attributes.volume_level=body.volume_level;if(service==='volume_mute')device.attributes.is_volume_muted=body.is_volume_muted;
  if(service==='set_temperature')device.attributes.temperature=body.temperature;if(service==='set_hvac_mode')device.state=body.hvac_mode;
  if(service==='set_percentage')device.attributes.percentage=body.percentage;if(service==='oscillate')device.attributes.oscillating=body.oscillating;
  if(service==='close_cover'){device.state='closed';device.attributes.current_position=0;}if(service==='open_cover'){device.state='open';device.attributes.current_position=100;}
  if(service==='set_cover_position')device.attributes.current_position=body.position;
 }});
 return{controls,devices,requests,results,mutable,dialog};
}

test('first television panel exposes reported power, playback, mute and volume without rendering another overlay',()=>{
 const html=devicePanelMarkup(tv(),{model:DeviceModel});assert.match(html,/data-panel-action="power"/);assert.match(html,/开机/);assert.match(html,/data-panel-action="playback"/);assert.match(html,/data-panel-action="mute"/);assert.match(html,/data-panel-range="volume"/);assert.doesNotMatch(html,/<dialog|data-control|iframe/);
 const limited=tv();limited.attributes.supported_features=128;const sparse=devicePanelMarkup(limited,{model:DeviceModel});assert.match(sparse,/data-panel-action="power"/);assert.doesNotMatch(sparse,/data-panel-range="volume"|data-panel-action="playback"/);
 const css=fs.readFileSync('home3d/workspace.css','utf8');assert.match(css,/h3-panel-device-controls[^}]*min-height:44px/);
});

test('actual first 3D property panel contains television controls before the optional advanced details button',()=>{
 const code=fs.readFileSync('home3d/app.mjs','utf8').replace(/^import[\s\S]*?;\n/gm,'').replace('export class Home3DApp','class Home3DApp');
 const realm=vm.createContext({...inspectorTasks,linkedFurnitureLightContext,listCircuitMembers,...fridgeBinding,syncFridgePanel,...laundryPolicy,HomeLayout,DeviceModel,devicePanelMarkup,bindDevicePanelControls,syncDevicePanelControls,bindLightEditor(){}});vm.runInContext(code+'\nglobalThis.App=Home3DApp;',realm);
 const node=()=>({innerHTML:'',hidden:false,textContent:'',dataset:{},querySelector:()=>null,querySelectorAll:()=>[],setAttribute(){},removeAttribute(){}}),elements=new Map(),device=tv();
 const app=Object.assign(Object.create(realm.App.prototype),{edit:false,selected:{type:'device',id:device.entity_id},layout:{rooms:[],devices:[]},catalog:{spaces:[],devices:[device]},controlBusy:new Set(),scene:{deviceNodes:new Map()},visibleDevices:()=>[],syncRoomCardPanel(){},syncRoomPowerIcons(){},clearAnglePreview(){},el:key=>{if(!elements.has(key))elements.set(key,node());return elements.get(key);}});
 app.renderProperties();const html=elements.get('properties').innerHTML;assert.match(html,/data-panel-action="power"/);assert.ok(html.indexOf('data-panel-action="power"')<html.indexOf('data-control'));assert.match(html,/更多设备功能与信息/);assert.match(html,/<details class="h3-device-settings"><summary>设备设置<\/summary>/);
});

test('shared explicit-panel controller confirms repeated television power and media controls while keeping the drawer closed',async()=>{
 const f=controllerFixture(),id=f.devices[0].entity_id;
 for(const [key,value]of [['power',undefined],['volume',45],['playback',undefined],['mute',undefined],['power',undefined],['power',undefined]]){
  await f.controls.panelAction(id,key,value);assert.equal(f.controls.result(id).phase,'confirmed',key);assert.equal(f.dialog.open,false);
 }
 assert.equal(f.requests.length,6);assert.equal(f.requests[0].path,'/api/ha/services/media_player/turn_on');assert.equal(f.requests[1].body.volume_level,.45);assert.equal(f.devices[0].state,'idle');
 const before=f.requests.length;await f.controls.quickAction(id,'power');assert.equal(f.requests.length,before,'camera/photo/scene-pin quick policy is unchanged');
 const on=DeviceModel.command(tv(),'power');for(const state of ['on','idle','playing','paused','buffering'])assert.equal(DeviceModel.confirms({...tv(),state},on),true);
 for(const state of ['off','standby','unknown','unavailable'])assert.equal(DeviceModel.confirms({...tv(),state},on),false);
});

test('first-panel temperature, HVAC mode, fan speed, oscillation and curtain controls use existing fixed service mapping',async()=>{
 const climate={entity_id:'climate.synthetic_panel',state:'cool',attributes:{supported_features:1,temperature:22,target_temp_step:.5,min_temp:16,max_temp:30,hvac_modes:['off','cool','heat']}},fan={entity_id:'fan.synthetic_panel',state:'on',attributes:{supported_features:51,percentage:40,percentage_step:1,oscillating:false}},cover={entity_id:'cover.synthetic_panel',state:'open',attributes:{supported_features:15,current_position:50}};
 const f=controllerFixture([climate,fan,cover]);for(const [id,key,value]of [[climate.entity_id,'temperature',24.5],[climate.entity_id,'mode','heat'],[fan.entity_id,'speed',70],[fan.entity_id,'oscillate',undefined],[cover.entity_id,'close',undefined],[cover.entity_id,'open',undefined],[cover.entity_id,'position',25]])await f.controls.panelAction(id,key,value);
 assert.equal(f.requests.length,7);assert.equal(climate.attributes.temperature,24.5);assert.equal(climate.state,'heat');assert.equal(fan.attributes.percentage,70);assert.equal(fan.attributes.oscillating,true);assert.equal(cover.attributes.current_position,25);assert.equal(f.controls.result(cover.entity_id).phase,'confirmed');
});

test('explicit panel policy rejects unreported controls, malformed targets, extra action payloads and stale devices',async()=>{
 const f=controllerFixture(),id=f.devices[0].entity_id;
 for(const [key,value]of [['service','turn_off'],['force_on',undefined],['power',{service:'turn_off'}],['volume','40'],['volume',101],['volume',40.5],['source','unreported']])await f.controls.panelAction(id,key,value);
 f.devices[0].stateObservation={status:'stale'};await f.controls.panelAction(id,'power');assert.equal(f.requests.length,0);
});

test('leaving the panel before the dispatch microtask cancels without any device request',async()=>{
 const f=controllerFixture(),pending=f.controls.panelAction(f.devices[0].entity_id,'power');f.mutable.allowed=false;await pending;
 assert.equal(f.requests.length,0);assert.equal(f.controls.result(f.devices[0].entity_id).retryKind,null);assert.equal(f.controls.isBusy(f.devices[0].entity_id),false);
});

test('leaving or editing during pending readback preflight prevents a subsequent panel command',async()=>{
 const f=controllerFixture(),id=f.devices[0].entity_id;f.mutable.apply=false;await f.controls.panelAction(id,'power');assert.equal(f.requests.length,1);
 let release,entered;const barrier=new Promise(resolve=>entered=resolve);f.mutable.refreshHook=()=>{entered();return new Promise(resolve=>release=()=>{f.devices[0].state='idle';resolve();});};
 const pending=f.controls.panelAction(id,'volume',50);await barrier;f.mutable.allowed=false;release();await pending;assert.equal(f.requests.length,1);assert.equal(f.devices[0].attributes.volume_level,.3);
});

test('queued curtain stop retains the original panel-context guard and never dispatches after leaving',async()=>{
 const cover={entity_id:'cover.synthetic_queued_panel',state:'open',attributes:{supported_features:15,current_position:50}},f=controllerFixture([cover]);let release;f.mutable.apply=false;f.mutable.requestHook=()=>new Promise(resolve=>release=resolve);
 const pending=f.controls.panelAction(cover.entity_id,'position',80);await new Promise(resolve=>setImmediate(resolve));await f.controls.panelAction(cover.entity_id,'stop');f.mutable.allowed=false;release();await pending;
 assert.equal(f.requests.length,1);assert.match(f.requests[0].path,/set_cover_position$/);
});

test('rejected panel controls retry through the same bounded policy instead of the narrower quick path',async()=>{
 const f=controllerFixture(),id=f.devices[0].entity_id;let fail=true;f.mutable.requestHook=()=>{if(fail){fail=false;throw Object.assign(Error('Synthetic rejected'),{status:400});}};
 await f.controls.panelAction(id,'power');assert.equal(f.controls.result(id).retryKind,'action');await f.controls.retry(id);assert.equal(f.requests.length,2);assert.equal(f.controls.result(id).phase,'confirmed');
});

test('3D bridge rejects late panel events outside browsing and retains the existing quick bridge behavior',async()=>{
 const f=controllerFixture(),id=f.devices[0].entity_id,listeners=new Map(),pending=[],root={dataset:{edit:'false'}},document={hidden:false,documentElement:{dataset:{view:'home3d'}},querySelector:()=>root};
 const context=vm.createContext({...inspectorTasks,linkedFurnitureLightContext,listCircuitMembers,...fridgeBinding,syncFridgePanel,...laundryPolicy,window:{addEventListener:(name,fn)=>listeners.set(name,fn)},document,state:{devices:f.devices},DeviceModel,panelDevice:(...args)=>pending.push(f.controls.panelAction(...args)),quickDevice:(...args)=>pending.push(f.controls.quickAction(...args)),toggleDevice(){},openDevice(){assert.fail('panel action must not open another drawer');}});
 const source=fs.readFileSync('ui-integration.js','utf8');vm.runInContext(source.slice(source.lastIndexOf('window.addEventListener("homesense-home3d-control"')),context);
 const send=async()=>{listeners.get('homesense-home3d-control')({detail:{device:f.devices[0],intent:'panel-action',action:{key:'power'}}});await Promise.all(pending.splice(0));};
 root.dataset.edit='true';await send();root.dataset.edit='false';document.documentElement.dataset.view='settings';await send();document.documentElement.dataset.view='home3d';document.hidden=true;await send();assert.equal(f.requests.length,0);
 document.hidden=false;await send();assert.equal(f.requests.length,1);assert.equal(f.controls.result(id).phase,'confirmed');
});

test('climate power-on confirms only known powered HVAC states and supports repeated power, mode and temperature actions',async()=>{
 const device={entity_id:'climate.synthetic_panel_power',state:'off',attributes:{supported_features:257,temperature:22,target_temp_step:.5,min_temp:16,max_temp:30,hvac_modes:['off','cool','heat','heat_cool','auto','dry','fan_only']}},f=controllerFixture([device]),id=device.entity_id;
 const command=DeviceModel.command(device,'power');assert.equal(command.service,'turn_on');assert.equal(command.expected.climatePowered,true);
 for(const state of ['on','cool','heat','heat_cool','auto','dry','fan_only'])assert.equal(DeviceModel.confirms({...device,state},command),true,state);
 for(const state of ['off','idle','unknown','unavailable','playing','standby','eco','COOL'])assert.equal(DeviceModel.confirms({...device,state},command),false,state);
 assert.equal(DeviceModel.confirms({...device,state:'cool',attributes:{...device.attributes,hvac_action:'idle'}},command),true,'reported cool mode means powered, without claiming current cooling activity');
 assert.equal(DeviceModel.confirms({...device,state:'idle',attributes:{...device.attributes,hvac_action:'cooling'}},command),false,'activity metadata cannot invent a powered HVAC state');
 for(let i=0;i<4;i++){await f.controls.panelAction(id,'power');assert.equal(f.controls.result(id).phase,'confirmed');assert.equal(device.state,i%2===0?'on':'off');}
 await f.controls.panelAction(id,'power');await f.controls.panelAction(id,'mode','cool');await f.controls.panelAction(id,'temperature',23.5);
 assert.equal(f.requests.length,7);assert.equal(device.state,'cool');assert.equal(device.attributes.temperature,23.5);assert.equal(f.controls.result(id).phase,'confirmed');assert.equal(f.dialog.open,false);
 const unsupported={...device,state:'off',attributes:{...device.attributes,supported_features:1}};assert.equal(DeviceModel.panelActionAllowed(unsupported,'power'),false,'confirmation does not create a missing turn-on capability');
});

test('mode readback clears a previously reported selection when the current mode is unknown',()=>{
 const device={entity_id:'climate.synthetic_mode_readback',state:'cool',attributes:{supported_features:1,temperature:22,hvac_modes:['off','cool','heat']}};
 const html=devicePanelMarkup(device,{model:DeviceModel});
 assert.match(html,/<option value="" disabled >当前模式未报告<\/option>/);
 const input={dataset:{panelSelect:'mode'},value:'cool'},root={dataset:{deviceId:device.entity_id},setAttribute(){},querySelectorAll:selector=>selector==='[data-panel-select]'?[input]:[]};
 device.state='unknown';syncDevicePanelControls(root,{device,model:DeviceModel});
 assert.equal(input.value,'','previous mode cannot be presented as current readback');assert.equal(input.disabled,true);
 device.state='heat';syncDevicePanelControls(root,{device,model:DeviceModel});
 assert.equal(input.value,'heat');assert.equal(input.disabled,false);
});

test('busy panel keeps supported stop available while preventing repeated movement',()=>{
 const device={entity_id:'cover.synthetic_busy_stop',state:'opening',attributes:{supported_features:15,current_position:40}};
 const html=devicePanelMarkup(device,{model:DeviceModel,busy:true});
 assert.doesNotMatch(html.match(/<button[^>]*data-panel-action="stop"[^>]*>/)[0],/\sdisabled(?:\s|>)/);
 assert.match(html,/<button[^>]*data-panel-action="close"[^>]*disabled/);
 const controls=DeviceModel.panelControls(device),buttons=controls.actions.map(action=>({dataset:{panelAction:action.key},disabled:false}));
 const root={dataset:{deviceId:device.entity_id},setAttribute(){},querySelectorAll:selector=>selector==='[data-panel-action]'?buttons:[]};
 syncDevicePanelControls(root,{device,model:DeviceModel,busy:true});
 assert.equal(buttons.find(button=>button.dataset.panelAction==='stop').disabled,false);
 assert.equal(buttons.find(button=>button.dataset.panelAction==='close').disabled,true);
});

test('range drafts keep HA readback distinct and progress follows the visible thumb without sending on input',()=>{
 const device=tv(),attributes={},styles={},output={textContent:''},sent=[];
 const input={dataset:{panelRange:'volume'},value:'30',min:'0',max:'100',style:{setProperty:(key,value)=>styles[key]=value},setAttribute:(key,value)=>attributes[key]=value,matches:()=>false};
 const root={dataset:{deviceId:device.entity_id},setAttribute(){},querySelector:()=>output,querySelectorAll:selector=>selector==='[data-panel-range]'?[input]:[]};
 let busy=false;bindDevicePanelControls(root,{getDevice:()=>device,execute:(...args)=>sent.push(args),isBusy:()=>busy,model:DeviceModel});
 assert.equal(output.textContent,'设备报告 30%');assert.equal(styles['--h3-range-progress'],'30%');
 input.value='65';input.oninput();
 assert.equal(output.textContent,'拟设 65% · 设备报告 30%');assert.equal(attributes['aria-valuetext'],output.textContent);assert.equal(styles['--h3-range-progress'],'65%');assert.deepEqual(sent,[]);
 input.onchange();assert.deepEqual(sent,[['volume',65]]);assert.equal(device.attributes.volume_level,.3);
 busy=true;syncDevicePanelControls(root,{device,model:DeviceModel,busy});assert.equal(output.textContent,'拟设 65% · 设备报告 30%');
 busy=false;device.attributes.volume_level=.65;syncDevicePanelControls(root,{device,model:DeviceModel});
 assert.equal(output.textContent,'设备报告 65%');assert.equal(input.dataset.panelDraft,undefined);
 device.stateObservation={status:'stale'};syncDevicePanelControls(root,{device,model:DeviceModel});
 assert.equal(output.textContent,'上次报告 65%');assert.equal(input.disabled,true);
});

test('panel markup gives reported and unknown values honest progress and action names include the device',()=>{
 const device=tv(),html=devicePanelMarkup(device,{model:DeviceModel});
 assert.match(html,/aria-label="Synthetic TV · 开机"/);assert.match(html,/--h3-range-progress:30%/);assert.match(html,/设备报告 30%/);assert.doesNotMatch(html,/aria-pressed/);
 delete device.attributes.volume_level;
 const unknown=devicePanelMarkup(device,{model:DeviceModel});assert.match(unknown,/当前值未报告/);assert.match(unknown,/--h3-range-progress:0%/);
});

test('HA select options preserve exact labels, refresh on readback, and obey availability and current options',async()=>{
 const device={entity_id:'select.synthetic_program',state:'标准',attributes:{friendly_name:'示例洗衣机 程序',options:['标准','on','<轻柔>']}};
 const html=devicePanelMarkup(device,{model:DeviceModel});assert.match(html,/data-panel-select="option"/);assert.match(html,/>on<\/option>/);assert.match(html,/&lt;轻柔&gt;/);assert.doesNotMatch(html,/<轻柔>/);
 const input={dataset:{panelSelect:'option'},value:'标准',innerHTML:''},sent=[],root={dataset:{deviceId:device.entity_id},setAttribute(){},querySelectorAll:selector=>selector==='[data-panel-select]'?[input]:[]};
 bindDevicePanelControls(root,{getDevice:()=>device,model:DeviceModel,execute:(...args)=>sent.push(args)});
 input.value='on';input.onchange();assert.deepEqual(sent,[['option','on']]);
 device.attributes.options=['新程序','<安全>'];device.state='新程序';syncDevicePanelControls(root,{device,model:DeviceModel});
 assert.equal(input.value,'新程序');assert.match(input.innerHTML,/新程序/);assert.match(input.innerHTML,/&lt;安全&gt;/);assert.doesNotMatch(input.innerHTML,/>on</);
 input.value='on';input.onchange();assert.equal(sent.length,1,'removed options cannot dispatch');
 for(const state of ['unknown','unavailable']){device.state=state;syncDevicePanelControls(root,{device,model:DeviceModel});assert.equal(input.disabled,true);assert.equal(input.value,'');}
 device.state='新程序';device.stateObservation={status:'stale'};syncDevicePanelControls(root,{device,model:DeviceModel});assert.equal(input.disabled,true);
 const f=controllerFixture([device]);delete device.stateObservation;
 f.mutable.refreshHook=()=>{device.state=f.requests.at(-1).body.option;};
 await f.controls.panelAction(device.entity_id,'option','<安全>');assert.equal(f.requests[0].path,'/api/ha/services/select/select_option');assert.equal(f.controls.result(device.entity_id).phase,'confirmed');assert.equal(f.dialog.open,false);
});
