import * as fridgeBinding from '../home3d/fridge-binding.mjs';
import {syncFridgePanel} from '../home3d/fridge-panel.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {observeCatalog,observeDevice,failObservation,displayCatalog,observationLabel} from '../home3d/state-observation.mjs';
const source=fs.readFileSync(new URL('../home3d/app.mjs',import.meta.url),'utf8');
const method=(start,end)=>source.slice(source.indexOf(start),source.indexOf(end,source.indexOf(start)));
function fixture(size=827){
 let now=1000,reads=0,writes=0,text='';const counts={projection:0,scene:0,refresh:0,pin:0,inline:0,summary:0,tick:0};
 const attrs=Array.from({length:size},(_,i)=>({get friendly_name(){reads++;return 'Synthetic lamp '+i;},brightness:128,synthetic_details:'bounded fixture '.repeat(15)}));
 const catalog=observeCatalog({sourceRevision:'synthetic',spaces:[{id:'synthetic-room',occupancy:'occupied'}],devices:attrs.map((attributes,i)=>({entity_id:'light.synthetic_'+i,state:'on',available:true,attributes}))},{receivedAt:now});
 class Clock extends Date{static now(){return now;}}
 const proto=vm.runInNewContext('(class {'+method('  projectCatalog() {','\n  updateDevice(')+'}).prototype',{Date:Clock,document:{activeElement:null},displayCatalog:(s)=>{counts.projection++;return displayCatalog(s,{now});},observationLabel});
 const node={};Object.defineProperty(node,'textContent',{get:()=>text,set:value=>{writes++;text=value;}});
 const app=Object.assign(Object.create(proto),{catalogSource:catalog,cameraSpatial:{invalidate(){}},experience:{context:{tick(){counts.tick++;}},updateStates(){}},scene:{layout:{},updateDevices(){counts.scene++;},refreshObservations(_catalog,options){counts.refresh++;assert.equal(options?.invalidate,false);}},el:()=>node,updatePinStates(){counts.pin++;},refreshRoomSummaries(){counts.summary++;},updateInlineStates(){counts.inline++;},syncLightEditorState(){},selected:null});
 return {app,counts,attrs,setNow:v=>{now=v;},reads:()=>reads,writes:()=>writes};
}
test('sixty stable ticks preserve expiry checks and feedback while serializing 827 attributes only once',()=>{
 const f=fixture();for(let n=0;n<60;n++){f.setNow(1000+n*500);f.app.projectCatalog();}
 assert.equal(f.reads(),827);assert.equal(f.counts.projection,60);assert.equal(f.counts.tick,60);assert.equal(f.counts.pin,60);assert.equal(f.counts.inline,60);assert.equal(f.counts.summary,60);assert.equal(f.counts.scene,1);assert.equal(f.counts.refresh,59);assert.equal(f.writes(),1);
});
test('state expiry and a backwards/future clock cannot reuse a fresh visual result',()=>{
 const f=fixture(2);f.app.projectCatalog();f.setNow(61001);f.app.projectCatalog();assert.ok(f.app.catalog.devices.every(d=>d.state==='unknown'));assert.equal(f.counts.scene,2);
 f.setNow(900);f.app.projectCatalog();assert.equal(f.app.catalog.devices[0].state,'unknown');f.setNow(1000);f.app.projectCatalog();assert.equal(f.app.catalog.devices[0].state,'on');assert.equal(f.counts.scene,3);
});
test('new observations compare actual content, update attributes, deliver pending callbacks and fail closed',()=>{
 const f=fixture(2);f.app.projectCatalog();f.setNow(2000);
 f.app.catalogSource=observeCatalog(f.app.catalogSource,{receivedAt:2000,previous:f.app.catalogSource});f.app.projectCatalog();assert.equal(f.counts.scene,1,'a new read of unchanged facts remains visually unchanged');
 f.app.catalogSource=observeDevice(f.app.catalogSource,{entity_id:'light.synthetic_0',state:'off',attributes:{friendly_name:'Changed synthetic lamp',brightness:1}},{receivedAt:2100});f.setNow(2100);let delivered;f.app.onDevice=d=>{delivered=d;};f.app.pendingDeviceObservations=new Set(['light.synthetic_0']);f.app.projectCatalog();assert.equal(f.counts.scene,2);assert.equal(delivered.attributes.friendly_name,'Changed synthetic lamp');
 f.app.catalogSource=failObservation(f.app.catalogSource,{at:2200});f.setNow(2200);f.app.projectCatalog();assert.ok(f.app.catalog.devices.every(d=>d.state==='unknown'));assert.equal(f.counts.scene,3);
});
test('visible inline rows share a lazy catalog index; a closed inspector reads no devices',()=>{
 let visits=0;const devices=Array.from({length:827},(_,i)=>({entity_id:'light.synthetic_'+i,state:'on'}));const rows=Array.from({length:32},(_,i)=>({dataset:{roomDeviceState:'light.synthetic_'+(826-i)},textContent:'on'}));
 const proto=vm.runInNewContext('(class {'+method('  updateInlineStates() {','\n  roomOwnsDevice(')+'}).prototype',{...fridgeBinding,syncFridgePanel,globalThis:{DeviceModel:{describe:d=>({value:d.state})}}});
 let open=false;const counted={map(fn){return devices.map((d,i)=>{visits++;return fn(d,i);});}};
 const app=Object.assign(Object.create(proto),{catalog:{devices:counted},layout:{devices:devices.map(d=>({entityId:d.entity_id}))},root:{querySelectorAll:s=>open&&s==='[data-room-device-state]'?rows:[]},renderRoomDeviceFeedback(){}});
 app.updateInlineStates();assert.equal(visits,0);open=true;app.updateInlineStates();assert.equal(visits,827);assert.ok(rows.every(row=>row.textContent==='on'));
});
