import {roomDeviceSummary} from '../home3d/display-policy.mjs';
import {laundryGroups} from '../home3d/laundry-groups.mjs';
import {cameraPresenceRooms} from '../home3d/household-context.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {HouseholdContextView} from '../home3d/household-context.mjs';

const appSource=fs.readFileSync(new URL('../home3d/app.mjs',import.meta.url),'utf8');
const start=appSource.indexOf('  updateHouseholdContext('),end=appSource.indexOf('\n  renderScene(',start);
assert.ok(start>=0&&end>start,'production App context bridge exists');
function bridge(){
 const document={hidden:false},sceneCalls=[],policyCalls=[];
 const roomPresence=(room,observed,options)=>{policyCalls.push({room,observed,options});return {kind:options.stale?'unknown':observed?.occupancy?.value==='occupied'?'occupied':'unknown',show:Boolean(observed),label:options.stale?'状态待确认':observed?.occupancy?.value==='occupied'?'有人':'待确认'};};
 const methods=vm.runInNewContext('(class {'+appSource.slice(start,end)+'}).prototype',{document,Date,roomPresence,cameraPresenceRooms,roomDeviceSummary,laundryGroups});
 const method=methods.updateHouseholdContext;
 const rooms=[{id:'synthetic-room-a',spaceId:'synthetic-space-a',name:'演示空间'},{id:'synthetic-room-b',spaceId:'synthetic-space-b',name:'演示空间'}];
 const labels=rooms.map(room=>{const badge={textContent:'',hidden:true,title:''};return {room,node:{dataset:{},setAttribute(){},querySelector:()=>badge},badge};});
 const status={textContent:'',dataset:{}};
 const app={active:true,edit:false,dirty:false,saved:{rooms:structuredClone(rooms)},layout:{rooms:structuredClone(rooms)},selected:{type:'room',id:rooms[0].id},refreshRoomSummaries:methods.refreshRoomSummaries,labelNodes:labels,scene:{setHouseholdContext(context,options){sceneCalls.push({context,options});}},el:()=>({querySelector:()=>status})};
 const context={rooms:rooms.map(room=>({...room,occupancy:{value:'occupied',freshness:'fresh'}})),people:[{id:'synthetic-unbound-person'}],activityChanges:[]};
 return {app,context,document,sceneCalls,policyCalls,labels,status,update:(value=context,options)=>method.call(app,value,options)};
}
test('selected-room focus still forwards all saved room contexts to scene and both badges',()=>{
 const f=bridge();f.update();assert.equal(f.sceneCalls.length,1);assert.deepEqual(Array.from(f.sceneCalls[0].context.rooms,r=>r.id),['synthetic-room-a','synthetic-room-b']);assert.equal(f.sceneCalls[0].options.stale,false);assert.equal(f.labels[0].badge.textContent,'有人');assert.equal(f.labels[1].badge.textContent,'有人');assert.equal(f.status.textContent,'有人');
});
test('same display names cannot borrow contexts across changed or missing canonical room bindings',()=>{
 const f=bridge();f.app.layout.rooms[1].spaceId='synthetic-different-space';f.context.rooms.push({id:'synthetic-unsaved-room',spaceId:'synthetic-space-a',name:'演示空间',occupancy:{value:'occupied'}});f.update();assert.deepEqual(Array.from(f.sceneCalls[0].context.rooms,r=>r.id),['synthetic-room-a']);assert.equal(f.labels[1].badge.hidden,true);assert.equal(f.labels[1].node.dataset.presence,'unknown');
 f.app.saved.rooms[0].spaceId='synthetic-old-source';f.update();assert.equal(f.sceneCalls.at(-1).context.rooms.length,0);
});
test('edit, unsaved layout, inactive page, hidden document and failed/stale reads each downgrade visuals',()=>{
 for(const mode of ['edit','dirty','inactive','hidden','stale']){
  const f=bridge();if(mode==='inactive')f.app.active=false;else if(mode==='hidden')f.document.hidden=true;else if(mode==='edit'||mode==='dirty')f.app[mode]=true;f.update(f.context,{stale:mode==='stale'});assert.equal(f.sceneCalls[0].options.stale,true,mode);assert.ok(f.policyCalls.every(call=>call.options.stale===true),mode);assert.equal(f.status.textContent,'状态待确认');if(mode==='edit')assert.ok(f.labels.every(row=>row.badge.hidden));
 }
});
test('null context explicitly clears scene rather than retaining a previous occupied highlight',()=>{
 const f=bridge();f.update();f.update(null,{stale:true});assert.equal(f.sceneCalls.at(-1).context,null);assert.equal(f.sceneCalls.at(-1).options.stale,true);assert.ok(f.labels.every(row=>row.badge.hidden&&row.node.dataset.presence==='unknown'));
});
test('frame-only label synchronization never re-enters scene drawing',()=>{
 const f=bridge();f.update(f.context,{stale:false,syncScene:false});assert.equal(f.sceneCalls.length,0);assert.equal(f.labels[1].badge.textContent,'有人');assert.equal(f.app.householdState,f.context);
});
test('context bridge is read-only: it does not execute devices, infer a person location or write layout',()=>{
 const f=bridge(),before=JSON.stringify({layout:f.app.layout,saved:f.app.saved,context:f.context});f.app.control=()=>assert.fail('no device execution');f.app.api=()=>assert.fail('no new model or write requests');f.update();assert.equal(JSON.stringify({layout:f.app.layout,saved:f.app.saved,context:f.context}),before);assert.equal(f.sceneCalls[0].context.people[0].roomId,undefined);
});
function viewFixture(t){
 const prior=globalThis.document;t.after(()=>{globalThis.document=prior;});const node=()=>({textContent:'',children:[],replaceChildren(){this.children=[];},append(...rows){this.children.push(...rows);}});globalThis.document={hidden:false,createElement:node};const nodes=new Map(),received=[];const state={rooms:[{id:'synthetic-room-a',spaceId:'synthetic-space-a',devices:[],occupancy:{value:'occupied',label:'有人'},activityChanges:[]}],devices:[],people:[],activityChanges:[]};const view=Object.assign(Object.create(HouseholdContextView.prototype),{active:true,roomId:null,checkedAt:Date.now(),state,host:{hidden:false},renderBasis(){},renderPlan(){},q(selector){if(!nodes.has(selector))nodes.set(selector,node());return nodes.get(selector);},app:{active:true,edit:false,layout:{rooms:state.rooms},updateHouseholdContext(value,options){received.push({value,options});}}});return {view,state,nodes,received,document:globalThis.document};
}
test('home-level view bridges full context and updates it on clock expiry without selecting any room',t=>{
 const f=viewFixture(t);f.view.render();assert.equal(f.received[0].value,f.state);assert.equal(f.received[0].options.stale,false);f.view.checkedAt=Date.now()-61000;f.view.tick();assert.equal(f.received.at(-1).options.stale,true);assert.equal(f.view.roomId,null);
});
test('context visuals are downgraded before an editing or inactive text panel returns early',t=>{
 const f=viewFixture(t);f.view.app.edit=true;f.view.render();assert.equal(f.received.length,1);assert.equal(f.view.host.hidden,true);f.view.active=false;f.view.render();assert.equal(f.received.at(-1).options.stale,true);f.view.active=true;f.document.hidden=true;f.view.render();assert.equal(f.received.at(-1).options.stale,true);
});
test('important alerts remain immediately available while ordinary visual updates stay in all changes',t=>{
 const f=viewFixture(t);f.state.activityChanges=[{category:'device',label:'演示灯开启',occurredAt:1000},{category:'people',label:'检测到有人',occurredAt:1000},{category:'alert',label:'演示报警',occurredAt:1000}];f.view.render();const list=f.nodes.get('[data-hc-events]');assert.equal(list.children.length,1);assert.equal(list.children[0].children[0].textContent,'演示报警');f.view.allEvents=true;f.view.render();assert.equal(list.children.length,3);
});
