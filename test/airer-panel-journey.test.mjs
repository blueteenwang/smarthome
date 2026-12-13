import {spatialDeviceNavigationTarget} from '../home3d/spatial-device-navigation.mjs';
import * as fridgeBinding from '../home3d/fridge-binding.mjs';
import {syncFridgePanel} from '../home3d/fridge-panel.mjs';
import * as laundryPolicy from '../home3d/laundry-groups.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import G from '../home-layout-model.js';
import A from '../home-appearance-model.js';
import DeviceModel from '../device-model.js';
import {resolvedDeviceModel} from '../home3d/device-presentation.mjs';
import {resolveAirerLight} from '../home3d/airer-link.mjs';
import {airerControlModel,airerControlsMarkup,syncAirerControls} from '../home3d/airer-controls.mjs';
import {devicePanelMarkup,syncDevicePanelControls} from '../home3d/device-panel-controls.mjs';
globalThis.HomeObjectAppearance=A;
const source=fs.readFileSync(new URL('../home3d/app.mjs',import.meta.url),'utf8');
const realm=vm.createContext({spatialDeviceNavigationTarget,...fridgeBinding,syncFridgePanel,...laundryPolicy,HomeLayout:G,DeviceModel,resolvedDeviceModel,resolveAirerLight,airerControlModel,airerControlsMarkup,syncAirerControls,devicePanelMarkup,syncDevicePanelControls,console:{info(){}}});
vm.runInContext(source.replace(/^import[\s\S]*?;\n/gm,'').replace('export class Home3DApp','class Home3DApp')+'\nglobalThis.App=Home3DApp;',realm);
const bindStart=source.indexOf("    body.querySelectorAll('[data-device-action]').forEach(button=>button.onclick=()=>{");
const bind=realm.App.prototype.bindInlineDeviceActions??(()=>{assert.ok(bindStart>=0);return vm.runInContext('(function(body){'+source.slice(bindStart,source.indexOf("    const devicePanel=",bindStart))+'})',realm);})();

function fixture(style='standard'){
 const stamp=Date.now(),cover={entity_id:'cover.synthetic_airer',deviceId:'synthetic-appliance',state:'open',coverSemantics:{kind:'airer',openPosition:0,closePosition:100},stateObservation:{status:'fresh',confirmedAt:stamp},attributes:{supported_features:15,current_position:35}},lamp={entity_id:'light.synthetic_airer',deviceId:cover.deviceId,state:'off',stateObservation:{status:'fresh',confirmedAt:stamp},attributes:{}};
 const placement={entityId:cover.entity_id,appearance:{type:'airer',style,material:'default'},airer:{liftMapping:'open_down',commandMapping:'open_up',lightEntityId:'auto'}},calls=[],selections=[];
 const app=Object.assign(Object.create(realm.App.prototype),{active:true,edit:false,catalog:{devices:[cover,lamp]},layout:{devices:[placement]},controlBusy:new Set(),selected:{type:'device',id:cover.entity_id},experience:{overlayEditor:{active:false}},control:(d,kind,action)=>calls.push({id:d.entity_id,kind,action,command:DeviceModel.command(d,action.key,action.value)}),select:s=>selections.push(s)});
 const controls=app.airerControls(cover),status=new Map(['[data-airer-status]','[data-airer-pct]','[data-airer-light-status]'].map(s=>[s,{textContent:''}]));
 const section={dataset:{airerOwner:cover.entity_id},querySelector:selector=>status.get(selector),querySelectorAll:()=>buttons};
 const buttons=[...controls.actions,...controls.light.actions].map(a=>({dataset:{deviceAction:a.key,deviceId:a.entityId},disabled:a.disabled,textContent:a.label,closest:selector=>selector==='[data-airer-owner]'?section:null,setAttribute(){}}));
 const root={querySelectorAll:selector=>selector==='[data-device-action]'?buttons:selector==='[data-airer-owner]'?[section]:[],querySelector:()=>null};app.root=root;bind.call(app,{querySelectorAll:()=>buttons});
 return {app,cover,lamp,placement,calls,selections,buttons,status,click:(key,id=cover.entity_id)=>buttons.find(b=>b.dataset.deviceAction===key&&b.dataset.deviceId===id).onclick()};
}

test('real app uses dedicated controls for both styles and dispatches lift and lamp to their own targets',()=>{
 for(const style of ['standard','concealed']){
  const f=fixture(style),markup=f.app.inlineDeviceActions(f.cover,{panel:true});assert.match(markup,/data-airer-owner/);assert.match(markup,/上升/);assert.match(markup,/下降/);assert.doesNotMatch(markup,/窗帘|合拢|打开程度/);
  f.click('open');f.click('stop');f.click('close');f.click('power',f.lamp.entity_id);
  assert.deepEqual(f.calls.map(c=>c.id),[f.cover.entity_id,f.cover.entity_id,f.cover.entity_id,f.lamp.entity_id]);assert.deepEqual(f.calls.map(c=>c.command.service),['open_cover','stop_cover','close_cover','turn_on']);
  assert.ok(f.calls.every(c=>c.kind==='action'));assert.equal(f.app.selected.id,f.cover.entity_id);
 }
});

test('refresh keeps lift labels and independently disables stale targets without dispatch',()=>{
 const f=fixture();f.app.updateInlineStates();assert.deepEqual(f.buttons.slice(0,3).map(b=>b.textContent),['上升','停止','下降']);assert.match(f.status.get('[data-airer-pct]').textContent,/65%/);
 f.cover.stateObservation.status='stale';f.app.updateInlineStates();assert.ok(f.buttons.slice(0,3).every(b=>b.disabled));assert.equal(f.buttons.at(-1).disabled,false);f.click('open');assert.equal(f.calls.length,0);f.click('power',f.lamp.entity_id);assert.equal(f.calls[0].id,f.lamp.entity_id);
 f.cover.stateObservation.status='fresh';f.lamp.stateObservation.status='stale';f.app.updateInlineStates();assert.equal(f.buttons[0].disabled,false);assert.equal(f.buttons.at(-1).disabled,true);f.click('power',f.lamp.entity_id);assert.equal(f.calls.length,1);
});

test('click rechecks changed association, capabilities, edit ownership and pending actions',()=>{
 for(const mutate of [f=>f.placement.airer.lightEntityId='none',f=>f.app.catalog.devices=[f.cover],f=>f.lamp.state='unavailable']){
  const f=fixture();mutate(f);f.click('power',f.lamp.entity_id);assert.equal(f.calls.length,0);
 }
 const unsupported=fixture();unsupported.cover.attributes.supported_features=0;unsupported.click('open');assert.equal(unsupported.calls.length,0);
 const editing=fixture();editing.app.edit=true;assert.equal(editing.app.inlineDeviceActions(editing.cover),'');editing.click('open');editing.click('power',editing.lamp.entity_id);assert.equal(editing.calls.length,0);
 const overlay=fixture();overlay.app.experience.overlayEditor.active=true;overlay.click('open');overlay.click('power',overlay.lamp.entity_id);assert.equal(overlay.calls.length,0);
 const busy=fixture();busy.app.controlBusy.add(busy.cover.entity_id);busy.click('open');busy.click('stop');assert.deepEqual(busy.calls.map(c=>c.action.key),['stop']);
 const family=fixture();family.app.familyNavigationBound=true;family.app.familyTransition=true;family.click('open');assert.equal(family.calls.length,0);
});

test('real app rebuilds and rebinds changed airer sections while old lamp buttons cannot act',()=>{
 const f=fixture(),oldLamp=f.buttons.at(-1);let currentButtons=f.buttons,currentSection=f.buttons[0].closest('[data-airer-owner]'),replacements=0;
 f.app.root.querySelectorAll=selector=>selector==='[data-device-action]'?currentButtons:selector==='[data-airer-owner]'?[currentSection]:[];
 const installSetter=section=>Object.defineProperty(section,'outerHTML',{set(markup){
  replacements++;
  const replacement={dataset:{airerOwner:f.cover.entity_id},querySelector:selector=>f.status.get(selector),querySelectorAll:()=>currentButtons};
  currentButtons=[...markup.matchAll(/<button[^>]*data-device-action="([^"]+)" data-device-id="([^"]+)" ([^>]*)>([^<]*)<\/button>/g)].map(m=>({dataset:{deviceAction:m[1],deviceId:m[2]},disabled:m[3].includes('disabled'),textContent:m[4],closest:selector=>selector==='[data-airer-owner]'?replacement:null,setAttribute(){}}));
  currentSection=replacement;installSetter(replacement);
 }});
 installSetter(currentSection);f.app.catalog.devices=[f.cover];f.app.updateInlineStates();
 assert.equal(replacements,1);assert.equal(currentButtons.length,3);assert.ok(currentButtons.every(b=>!b.disabled));assert.ok(currentButtons.every(b=>typeof b.onclick==='function'));
 oldLamp.onclick();assert.equal(f.calls.length,0);currentButtons[0].onclick();assert.equal(f.calls[0].id,f.cover.entity_id);
 f.cover.attributes.supported_features=8;f.app.updateInlineStates();assert.equal(replacements,2);assert.equal(currentButtons.length,1);assert.equal(currentButtons[0].dataset.deviceAction,'stop');currentButtons[0].onclick();assert.equal(f.calls.at(-1).command.service,'stop_cover');
});
