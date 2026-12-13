import {spatialDeviceNavigationTarget} from '../home3d/spatial-device-navigation.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import HomeLayout from '../home-layout-model.js';
import DeviceModel from '../device-model.js';
import {devicePanelMarkup} from '../home3d/device-panel-controls.mjs';
import * as laundryPolicy from '../home3d/laundry-groups.mjs';
const source=fs.readFileSync('home3d/app.mjs','utf8').replace(/^import[\s\S]*?;\n/gm,'').replace('export class Home3DApp','class Home3DApp');
const realm=vm.createContext({spatialDeviceNavigationTarget,HomeLayout,DeviceModel,devicePanelMarkup,...laundryPolicy});
vm.runInContext(source+'\nglobalThis.App=Home3DApp;',realm);
const device=(entity_id,name,deviceId='laundry')=>({entity_id,deviceId,state:'on',attributes:{friendly_name:name}});
function fixture(devices){
 const selections=[],requests=[];
 const app=Object.assign(Object.create(realm.App.prototype),{edit:false,catalog:{devices},controlBusy:new Set(),scene:{deviceNodes:new Map()},select(value){selections.push(value);return true},openControl(...args){requests.push(args)},airerControls:()=>null});
 return {app,selections,requests};
}

test('model activation selects every laundry member without a quick control dispatch',()=>{
 const devices=[device('sensor.washer_state','洗衣机状态'),device('switch.washer_power','洗衣机电源'),device('switch.washer_child_lock','童锁')];
 const f=fixture(devices);
 for(const d of devices)f.app.activateDevice(d.entity_id);
 assert.deepEqual(f.selections.map(s=>s.id),devices.map(d=>d.entity_id));
 assert.deepEqual(f.requests,[]);
});

test('selection and overlay rejection remain authoritative before activation',()=>{
 const f=fixture([device('switch.washer_power','洗衣机电源')]);
 f.app.select=()=>false;f.app.activateDevice('switch.washer_power');assert.deepEqual(f.requests,[]);
 let selected=false;f.app.select=()=>{selected=true};f.app.experience={overlayEditor:{active:true,canLeave:()=>false}};
 f.app.activateDevice('switch.washer_power');assert.equal(selected,false);assert.deepEqual(f.requests,[]);
});

test('child-lock switches never become common laundry power controls',()=>{
 const sensor=device('sensor.washer_state','洗衣机状态'),child=device('switch.washer_child_lock','童锁'),f=fixture([sensor,child]);
 assert.equal(f.app.inlineDeviceActions(sensor),'');assert.equal(f.app.inlineDeviceActions(child),'');
 assert.equal(laundryPolicy.laundryPowerMember(laundryPolicy.laundryGroups(f.app.catalog.devices)[0]),undefined);
});

test('explicit power renders and executes against the actual sibling power entity',()=>{
 const sensor=device('sensor.washer_state','洗衣机状态'),child=device('switch.washer_child_lock','童锁'),power=device('switch.washer_power','电源'),f=fixture([sensor,child,power]);
 const markup=f.app.inlineDeviceActions(sensor,{panel:true});
 assert.match(markup,/data-device-id="switch.washer_power"/);assert.match(markup,/data-panel-action="power"/);assert.doesNotMatch(markup,/data-device-id="switch.washer_child_lock"/);
 const calls=[];Object.assign(f.app,{active:true,selected:{type:'device',id:sensor.entity_id},control:(...args)=>calls.push(args)});
 f.app.openControl=realm.App.prototype.openControl;
 f.app.openControl(power.entity_id,{panelAction:{key:'power'}});
 assert.equal(calls.length,1);assert.equal(calls[0][0],power);assert.equal(calls[0][1],'panel-action');assert.equal(calls[0][2].key,'power');
});

test('sibling power panel rejects another machine, editing, stale state, and inactive views',()=>{
 const sensor=device('sensor.washer_state','洗衣机状态'),power=device('switch.washer_power','电源'),other=device('switch.dryer_power','烘干机电源','dryer'),f=fixture([sensor,power,other]);
 const calls=[];Object.assign(f.app,{active:true,selected:{type:'device',id:sensor.entity_id},control:(...args)=>calls.push(args)});f.app.openControl=realm.App.prototype.openControl;
 const invoke=id=>f.app.openControl(id,{panelAction:{key:'power'}});
 invoke(other.entity_id);assert.equal(calls.length,0);
 f.app.edit=true;invoke(power.entity_id);assert.equal(calls.length,0);
 f.app.edit=false;power.stateObservation={status:'stale'};invoke(power.entity_id);assert.equal(calls.length,0);
 delete power.stateObservation;f.app.active=false;invoke(power.entity_id);assert.equal(calls.length,0);
});
