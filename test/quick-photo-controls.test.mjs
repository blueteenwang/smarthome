import test from 'node:test';
import assert from 'node:assert/strict';
import {RoomExperience} from '../home3d/room-experience.mjs';
function node(){return {children:[],dataset:{},style:{},attributes:{},classList:{add(){}},append(...items){this.children.push(...items)},replaceChildren(){this.children=[]},setAttribute(k,v){this.attributes[k]=v}};}
function fixture(t){
 const old={document:globalThis.document,DeviceModel:globalThis.DeviceModel};
 globalThis.document={createElement:node};globalThis.DeviceModel={describe:d=>({name:d.entity_id,value:d.state}),primaryIntent:d=>d.entity_id.startsWith('light.')?'toggle':'details',inlineActions:d=>d.state==='unknown'?[]:d.entity_id.startsWith('cover.')?[{key:'open',label:'打开'},{key:'stop',label:'停止'},{key:'close',label:'合拢'}]:[{key:'power',label:'开启'}]};t.after(()=>Object.assign(globalThis,old));
 const calls=[],host=Object.create(RoomExperience.prototype);Object.assign(host,{app:{edit:false,catalog:{devices:[]},controlBusy:new Set(),openControl:(...args)=>calls.push(args)},active:true,mode:'photo',state:{objects:[],deviceIds:['light.fixture','cover.fixture']},matches:()=>false,selectAnchor(){},updateStates(){}});return {host,calls};
}
test('photo markers toggle trusted simple devices; complex/untrusted markers only select',t=>{
 const {host,calls}=fixture(t),light={entity_id:'light.fixture',state:'off'},cover={entity_id:'cover.fixture',state:'open'};host.app.catalog.devices=[light,cover];
 for(const [device,origin] of [[light,'user'],[cover,'user'],[light,'model'],[light,undefined]]){
  const pins=node();host.renderPins(pins,[{entityId:device.entity_id,verified:true,origin,x:.2,y:.2}]);pins.children[0].onclick({detail:0});
 }
 assert.deepEqual(calls,[[light.entity_id,{quick:true}]]);
 host.app.edit=true;const pins=node();host.renderPins(pins,[{entityId:light.entity_id,verified:true,origin:'user'}]);pins.children[0].onclick({detail:0});assert.equal(calls.length,1);
});
test('explicit cover actions retain stop while busy and expose details separately',t=>{
 const {host,calls}=fixture(t),device={entity_id:'cover.fixture',state:'open'},container=node();host.app.controlBusy.add(device.entity_id);host.appendDeviceActions(container,device);
 assert.deepEqual(container.children.map(x=>x.textContent),['打开','停止','合拢','更多调节']);assert.deepEqual(container.children.slice(0,3).map(x=>x.disabled),[true,false,true]);
 container.children[1].onclick({detail:0});assert.deepEqual(calls.pop(),[device.entity_id,{action:{key:'stop',value:undefined}}]);container.children[3].onclick();assert.deepEqual(calls.pop(),[device.entity_id]);
});
test('rendered photo action rechecks trust/edit state and rejects drag release',t=>{
 const {host,calls}=fixture(t),device={entity_id:'light.fixture',state:'off'},container=node();let allowed=true;host.appendDeviceActions(container,device,{allowed:()=>allowed});const action=container.children[0];
 allowed=false;action.onclick({detail:0});assert.equal(calls.length,0);allowed=true;host.app.edit=true;action.onclick({detail:0});assert.equal(calls.length,0);host.app.edit=false;
 action.onpointerdown({button:0,pointerId:1,clientX:1,clientY:1});action.onpointermove({pointerId:1,clientX:20,clientY:1});action.onpointerup({pointerId:1,clientX:20,clientY:1});assert.equal(calls.length,0);
 action.onclick({detail:0});assert.equal(calls.length,1);
});
test('video-sourced photo bar requires live calibration permission again on every action',t=>{
 const {host}=fixture(t),anchor={verified:true,origin:'user'};let trusted=true;host.video={canControlAnchor:()=>trusted};assert.equal(host.canOperateAnchor(anchor,'video'),true);trusted=false;assert.equal(host.canOperateAnchor(anchor,'video'),false);assert.equal(host.canOperateAnchor(anchor,'photo'),true);host.overlayEditor={active:true};assert.equal(host.canOperateAnchor(anchor,'photo'),false);
});
