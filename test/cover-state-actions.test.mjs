import * as fridgeBinding from '../home3d/fridge-binding.mjs';
import {syncFridgePanel} from '../home3d/fridge-panel.mjs';
import * as laundryPolicy from '../home3d/laundry-groups.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import Model from '../device-model.js';
import G from '../home-layout-model.js';
import {pinState} from '../home3d/display-policy.mjs';
import {RoomExperience} from '../home3d/room-experience.mjs';
const cover=(state,position,extra={})=>({entity_id:'cover.synthetic_state_actions',state,attributes:{friendly_name:'演示窗帘',supported_features:15,current_position:position},...extra});
const actions=d=>Object.fromEntries(Model.inlineActions(d).map(a=>[a.key,a]));
test('reported motion takes precedence over old endpoint percentages and never pretends to be completion progress',()=>{
 for(const [state,position,disabled,enabled,label] of [['opening',0,'open','close','正在打开'],['opening',100,'open','close','正在打开'],['closing',100,'close','open','正在合拢'],['closing',0,'close','open','正在合拢']]){
  const d=cover(state,position),m=Model.describe(d),a=actions(d);assert.equal(m.value,label);assert.equal(m.position,position);assert.equal(m.positionLabel,'最近回报开度：'+position+'%');
  assert.equal(a[disabled].disabled,true);assert.equal(a[disabled].label,label);assert.equal(Boolean(a[enabled].disabled),false);assert.equal(Boolean(a.stop.disabled),false);
  assert.equal(Model.quickActionAllowed(d,disabled),false);assert.equal(Model.quickActionAllowed(d,enabled),true);assert.throws(()=>Model.command(d,disabled));
 }
});
test('fully open, closed, partial, unreported and stale positions have distinct action availability',()=>{
 assert.equal(actions(cover('open',100)).open.label,'已全开');assert.equal(actions(cover('open',100)).open.disabled,true);
 assert.equal(actions(cover('closed',0)).close.label,'已合拢');assert.equal(actions(cover('closed',0)).close.disabled,true);
 for(const d of [cover('open',50),cover('open',null)]){assert.equal(Boolean(actions(d).open.disabled),false);assert.equal(Boolean(actions(d).close.disabled),false);}
 assert.equal(actions(cover('closed',null)).close.disabled,true);
 const stale=cover('open',100,{stateObservation:{status:'stale'}});assert.equal(Model.describe(stale).position,null);assert.equal(Model.describe(stale).value,'状态待确认');assert.ok(Object.values(actions(stale)).every(a=>a.disabled));
});
const realm=vm.createContext({...fridgeBinding,syncFridgePanel,...laundryPolicy,HomeLayout:G,DeviceModel:Model});
vm.runInContext(fs.readFileSync('home3d/app.mjs','utf8').replace(/^import[\s\S]*?;\n/gm,'').replace('export class Home3DApp','class Home3DApp')+'\nglobalThis.App=Home3DApp;',realm);
test('the actual 3D action renderer and existing buttons update labels and disabling from external state changes',()=>{
 let device=cover('closed',0);const buttons=['open','stop','close'].map(key=>({dataset:{deviceId:device.entity_id,deviceAction:key},textContent:'',setAttribute(){}}));
 const app=Object.assign(Object.create(realm.App.prototype),{edit:false,controlBusy:new Set(),catalog:{devices:[device]},root:{querySelectorAll:selector=>selector==='[data-device-action]'?buttons:[]}});
 assert.match(app.inlineDeviceActions(device),/data-device-action="close"[^>]*disabled>已合拢/);
 app.updateInlineStates();assert.deepEqual(buttons.map(b=>b.disabled),[false,false,true]);
 device=cover('closing',100);app.catalog.devices=[device];app.updateInlineStates();assert.deepEqual(buttons.map(b=>b.disabled),[false,false,true]);assert.equal(buttons[2].textContent,'正在合拢');
 device=cover('open',100);app.catalog.devices=[device];app.updateInlineStates();assert.deepEqual(buttons.map(b=>b.disabled),[true,false,false]);assert.equal(buttons[0].textContent,'已全开');
});
test('actual photo and video controls retain the same disabled actions and update after rerender',t=>{
 const old={document:globalThis.document,DeviceModel:globalThis.DeviceModel};globalThis.DeviceModel=Model;
 const node=()=>({children:[],dataset:{},classList:{add(){}},append(n){this.children.push(n)},setAttribute(){}});globalThis.document={createElement:node};t.after(()=>Object.assign(globalThis,old));
 const experience=Object.assign(Object.create(RoomExperience.prototype),{app:{edit:false,controlBusy:new Set(),openControl(){}},updateStates(){}});
 for(const [state,pos,expected] of [['closed',0,[false,false,true]],['opening',0,[true,false,false]],['open',100,[true,false,false]],['closing',100,[false,false,true]]]){const host=node();experience.appendDeviceActions(host,cover(state,pos));assert.deepEqual(host.children.slice(0,3).map(n=>n.disabled),expected);}
});
function controller(initial,refresh){let devices=[initial],calls=[];const document={body:{},activeElement:null,addEventListener(){}};const window={DeviceModel:Model};const sheet={ownerDocument:document,querySelector:()=>null,querySelectorAll:()=>[]};vm.runInNewContext(fs.readFileSync('device-controls.js','utf8'),{window,document,setTimeout});const controls=window.DeviceControls.create({getDevices:()=>devices,request:async path=>{calls.push(path);return {ok:true}},refresh:async()=>refresh?.(devices,calls),wait:async()=>{},onToast(){},sheet,dialog:{open:false,addEventListener(){}}});return {controls,calls,devices};}
test('disabled endpoints and same-direction repeats never send an actual service request',async()=>{
 for(const [d,key]of [[cover('closed',0),'close'],[cover('open',100),'open'],[cover('closing',100),'close'],[cover('opening',0),'open']]){const f=controller(d);await f.controls.quickAction(d.entity_id,key);assert.equal(f.calls.length,0);}
});
test('reversing after a prior command requires fresh evidence of movement; uncertain state still blocks',async()=>{
 const f=controller(cover('closed',0),(ds,calls)=>{ds[0]=calls.length===1?cover('opening',0):cover('closing',100)});await f.controls.quickAction(f.devices[0].entity_id,'open');await f.controls.quickAction(f.devices[0].entity_id,'close');assert.equal(f.calls.length,2);
 const uncertain=controller(cover('closed',0),(ds,calls)=>{ds[0]=calls.length?cover('open',null):ds[0]});await uncertain.controls.quickAction(uncertain.devices[0].entity_id,'open');await uncertain.controls.quickAction(uncertain.devices[0].entity_id,'close');assert.equal(uncertain.calls.length,1);
});

test('3D marker names follow movement rather than calling an actively closing cover already open',()=>{
 assert.equal(pinState(cover('closing',100)).label,'正在合拢');assert.equal(pinState(cover('opening',0)).label,'正在打开');assert.equal(pinState(cover('closing',100,{stateObservation:{status:'stale'}})).kind,'unavailable');
});
