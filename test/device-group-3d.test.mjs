import {spatialDeviceNavigationTarget} from '../home3d/spatial-device-navigation.mjs';
import * as workspacePanels from '../home3d/workspace-panels.mjs';
import * as operationFeedback from '../home3d/device-action-feedback.mjs';
import {laundryPanel} from '../home3d/laundry-panel.mjs';
import {linkedFurnitureLightContext} from '../home3d/light-circuit.mjs';
import {listCircuitMembers} from '../home3d/light-circuit-members.mjs';
import * as fridgeBinding from '../home3d/fridge-binding.mjs';
import {syncFridgePanel} from '../home3d/fridge-panel.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import DeviceModel from '../device-model.js';
import HomeLayout from '../home-layout-model.js';
import {deviceGroups,deviceNames,deviceChoices,groupCommonDevices} from '../home3d/device-groups.mjs';
import {devicePanelMarkup,bindDevicePanelControls,syncDevicePanelControls} from '../home3d/device-panel-controls.mjs';
import {feedbackMarkup} from '../home3d/device-action-feedback.mjs';
const d=(domain,key,registry,attributes={})=>({entity_id:`${domain}.${key}`,deviceId:registry,state:domain==='sensor'?'22':'on',attributes:{friendly_name:`Synthetic ${key}`,supported_features:511,...attributes}});
function panel(id){
 const button={dataset:{panelAction:id.startsWith('cover.')?'close':'power'},setAttribute(){}};
 return {dataset:{deviceId:id},button,setAttribute(){},querySelector:()=>null,querySelectorAll:s=>s==='[data-panel-action]'?[button]:[]};
}
function fixture(devices,{selected=devices[0].entity_id,edit=false}={}){
 const events=[],calls=[],panels=[];
 const node=()=>({innerHTML:'',hidden:false,textContent:'',dataset:{},querySelector:()=>null,querySelectorAll:s=>s==='[data-panel-controls]'?panels:[],setAttribute(){},removeAttribute(){}}),elements=new Map();
 const realm=vm.createContext({spatialDeviceNavigationTarget,...workspacePanels,...operationFeedback,laundryPanel,linkedFurnitureLightContext,listCircuitMembers,...fridgeBinding,syncFridgePanel,laundryGroups:deviceGroups,laundryNames:deviceNames,laundryPowerMember:groupCommonDevices,HomeLayout,DeviceModel,devicePanelMarkup,bindDevicePanelControls,syncDevicePanelControls,feedbackMarkup,bindLightEditor(){},bindFurnitureSize(){},lightEditorMarkup:()=>'',window:{dispatchEvent:e=>events.push(e)},CustomEvent:class{constructor(type,options){this.type=type;this.detail=options.detail;}},console:{info(){}}});
 const code=fs.readFileSync('home3d/app.mjs','utf8').replace(/^import[\s\S]*?;\n/gm,'').replace('export class Home3DApp','class Home3DApp');
 vm.runInContext(code+'\nglobalThis.App=Home3DApp;',realm);
 const app=Object.assign(Object.create(realm.App.prototype),{active:true,edit,selected:{type:'device',id:selected},layout:{rooms:[],devices:[]},catalog:{spaces:[],devices},controlBusy:new Set(),scene:{deviceNodes:new Map()},visibleDevices:()=>[],clearAnglePreview(){},syncRoomCardPanel(){},syncRoomPowerIcons(){},control:(...args)=>calls.push(args),el:key=>{if(!elements.has(key))elements.set(key,node());return elements.get(key);}});
 app.root=node();
 return {app,elements,calls,panels,events,render(){app.renderProperties();return elements.get('properties').innerHTML;}};
}
test('actual grouped climate and media panels retain controls when a sibling state is selected',()=>{
 for(const domain of ['climate','media_player']){
  const main=d(domain,'main',domain,{temperature:22,min_temp:16,max_temp:30,hvac_modes:['off','cool'],volume_level:.4}),sensor=d('sensor','status',domain),f=fixture([main,sensor],{selected:sensor.entity_id});
  const html=f.render();assert.match(html,new RegExp(`data-device-id="${main.entity_id}"`));assert.match(html,/data-laundry-state="sensor.status"/);assert.equal(f.app.controlsDevice(main.entity_id),true);
  f.app.openControl(main.entity_id,{panelAction:{key:'power'}});assert.equal(f.calls[0][0],main);assert.equal(f.calls[0][1],'panel-action');
  assert.equal(f.app.controlsDevice('light.unrelated'),false);
 }
});
test('cover and attached light render independent actual-target panels with busy and unavailable guards',()=>{
 const cover=d('cover','rack','rack',{current_position:50}),light=d('light','rack','rack'),sensor=d('sensor','rack_status','rack'),f=fixture([cover,light,sensor]);
 const html=f.render();assert.match(html,/data-panel-controls data-device-id="cover.rack"/);assert.match(html,/data-panel-controls data-device-id="light.rack"/);
 f.panels.push(panel(cover.entity_id),panel(light.entity_id));f.app.controlBusy.add(light.entity_id);f.render();
 assert.equal(f.panels[0].button.disabled,false);assert.equal(f.panels[1].button.disabled,true);
 f.panels[0].button.onclick();f.panels[1].button.onclick();assert.equal(f.calls.length,1);assert.equal(f.calls[0][0],cover);
 f.app.controlBusy.clear();light.state='unavailable';f.app.updateInlineStates();assert.equal(f.panels[1].button.disabled,true);
 light.state='off';f.app.updateInlineStates();assert.equal(f.panels[1].button.disabled,false);f.panels[1].button.onclick();assert.equal(f.calls[1][0],light);
 f.app.edit=true;assert.equal(f.app.inlineDeviceActions(cover,{panel:true}),'');f.panels[1].button.onclick();assert.equal(f.calls.length,2);
});
test('edit panels contain no actions and washer/dryer and multiple channel controls stay distinct',()=>{
 const climate=d('climate','edit','edit'),f=fixture([climate,d('sensor','edit_status','edit')],{edit:true});assert.doesNotMatch(f.render(),/data-panel-action|data-panel-controls|data-device-action/);
 const washer=d('sensor','wash','washer',{friendly_name:'Synthetic washing machine'}),dryer=d('sensor','dry','dryer',{friendly_name:'Synthetic dryer'}),washPower=d('switch','wash_power','washer',{friendly_name:'Power'}),dryPower=d('switch','dry_power','dryer',{friendly_name:'Power'}),machines=[washer,dryer,washPower,dryPower];
 assert.equal(deviceChoices(machines).length,2);const m=fixture(machines,{selected:washer.entity_id});assert.match(m.render(),/data-device-id="switch.wash_power"/);assert.doesNotMatch(m.render(),/data-device-id="switch.dry_power"/);assert.equal(m.app.controlsDevice(dryPower.entity_id),false);
 const channels=[d('light','one','multi'),d('light','two','multi'),d('sensor','diag','multi')];assert.equal(deviceChoices(channels).length,3);assert.equal(fixture(channels).app.controlsDevice(channels[1].entity_id),false);
});
test('group feedback retries the exact most recently affected sibling',()=>{
 const cover=d('cover','feedback','feedback'),light=d('light','feedback','feedback'),f=fixture([cover,light]);
 const retry={addEventListener(type,callback){this.click=callback;}},result={hidden:false,dataset:{},parentElement:null,innerHTML:'',querySelector:()=>retry,replaceChildren(){}};
 f.app.deviceResult=result;f.app.el('properties').append=()=>{};
 f.app.deviceFeedback=new Map([[cover.entity_id,{id:cover.entity_id,phase:'error',retryKind:'action',at:1}],[light.entity_id,{id:light.entity_id,phase:'error',retryKind:'action',at:2}]]);
 f.app.renderDeviceResult();retry.click();assert.equal(f.events[0].detail.id,light.entity_id);
 f.app.controlBusy.add(light.entity_id);f.app.renderDeviceResult();assert.equal(retry.disabled,true);
 f.app.edit=true;retry.click();assert.equal(f.events.length,1);
});


test('a confirmed sibling cannot hide unresolved feedback and its exact retry target',()=>{
 const cover=d('cover','pending_feedback','pending'),light=d('light','confirmed_feedback','pending'),f=fixture([cover,light]);
 const retry={addEventListener(type,callback){this.click=callback;}},result={hidden:false,dataset:{},parentElement:null,innerHTML:'',querySelector:()=>retry,replaceChildren(){}};
 f.app.deviceResult=result;f.app.el('properties').append=()=>{};
 f.app.deviceFeedback=new Map([[cover.entity_id,{id:cover.entity_id,phase:'error',retryKind:'action',message:'Synthetic failure',at:1}],[light.entity_id,{id:light.entity_id,phase:'confirmed',at:2}]]);
 f.app.renderDeviceResult();assert.equal(result.hidden,false);assert.match(result.innerHTML,/Synthetic failure/);retry.click();assert.equal(f.events[0].detail.id,cover.entity_id);
 cover.state='unavailable';result.innerHTML='';f.app.renderDeviceResult();assert.match(result.innerHTML,/刷新状态/);retry.click();assert.equal(f.events[1].detail.id,cover.entity_id);
});

test('grouped light activation retains the original single quick toggle',()=>{
 const light=d('light','activation','activation'),sensor=d('sensor','activation_status','activation'),f=fixture([light,sensor]);
 const selections=[];f.app.select=value=>selections.push(value);
 f.app.activateDevice(light.entity_id);
 assert.equal(selections.length,1);assert.equal(selections[0].id,light.entity_id);
 assert.equal(f.calls.length,1);assert.equal(f.calls[0][0],light);assert.equal(f.calls[0][1],'toggle');
});

test('grouped television screen activation locates the screen without actuation',()=>{
 const television=d('media_player','activation_tv','activation_tv',{device_class:'tv'}),sensor=d('sensor','activation_tv_status','activation_tv'),f=fixture([television,sensor]),located=[];
 f.app.select=()=>true;f.app.locateDevice=id=>located.push(id);
 f.app.scene.deviceNodes.set(television.entity_id,{userData:{televisionDisplay:{}}});
 f.app.activateDevice(television.entity_id);
 assert.deepEqual(located,[television.entity_id]);assert.equal(f.calls.length,0);
});
