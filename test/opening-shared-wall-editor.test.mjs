import test from 'node:test';
import assert from 'node:assert/strict';
import Model from '../home-layout-model.js';
import {openingEditDraft,openingNeighborForDraft,applyOpeningEdit,openOpeningEditor} from '../home3d/opening-editor.mjs';
import {addLayoutOpening} from '../home3d/opening-model.mjs';
const room=(id,x,z=0,width=4,depth=4)=>({id,name:'Synthetic '+id,spaceId:null,x,z,rotation:0,height:2.7,points:[{x:0,z:0},{x:width,z:0},{x:width,z:depth},{x:0,z:depth}],openings:[],decor:{kind:'none',items:[]}});
const layout=rooms=>Model.validate({...Model.empty(),rooms});
const pair=()=>layout([room('a',0),room('b',4.16)]);
function draft(base,input={type:'door',wall:1,offset:.5,width:.9,finish:'concealed'}){return {...openingEditDraft(base,'a'),input,neighborRoomId:'',neighborWall:input.wall};}
test('a unique 16cm shared neighbor is automatically explicit and empty selection cannot create a single-sided door',()=>{
 const base=pair(),bytes=JSON.stringify(base);
 for(const selection of ['',undefined]){const d=draft(base);d.neighborRoomId=selection;assert.equal(openingNeighborForDraft(d),'b');const next=applyOpeningEdit(d);for(const r of next.rooms){assert.equal(r.openings.length,1);assert.equal(r.openings[0].type,'door');assert.equal(r.openings[0].finish,'concealed');assert.equal(r.openings[0].width,.9);}assert.deepEqual(Object.keys(next).sort(),Object.keys(base).sort());assert.deepEqual(next.devices,base.devices);}
 assert.equal(JSON.stringify(base),bytes);
 // The low-level geometry API retains its documented exact-wall default. The
 // product editor owns the explicit near-wall selection and calls it safely.
 const low=addLayoutOpening(base,'a',{type:'door',wall:1,offset:.5,width:.9});assert.equal(low.rooms[1].openings.length,0);
});
test('editing keeps paired source type width finish and panels without adding layout fields',()=>{
 const first=applyOpeningEdit(draft(pair(),{type:'sliding',wall:1,offset:.5,width:1.6,finish:'concealed',panels:4})),d=openingEditDraft(first,'a',0),before=JSON.stringify(first);
 d.input.width=2;d.neighborRoomId='';const next=applyOpeningEdit(d);for(const r of next.rooms){assert.equal(r.openings.length,1);assert.equal(r.openings[0].type,'sliding');assert.equal(r.openings[0].finish,'concealed');assert.equal(r.openings[0].panels,4);assert.equal(r.openings[0].width,2);}assert.equal(JSON.stringify(first),before);assert.deepEqual(Object.keys(next),Object.keys(first));
});
test('partial shared walls leave genuine exterior spans single-sided and reject crossing a shared endpoint',()=>{
 const base=layout([room('a',0,0,4,8),room('b',4.16,2,4,4)]),exterior=draft(base,{type:'door',wall:1,offset:.125,width:.9});
 assert.equal(openingNeighborForDraft(exterior),'');const single=applyOpeningEdit(exterior);assert.equal(single.rooms[0].openings.length,1);assert.equal(single.rooms[1].openings.length,0);
 const crossing=draft(base,{type:'door',wall:1,offset:.25,width:.9});assert.throws(()=>openingNeighborForDraft(crossing),/端点|调整|分段/);assert.throws(()=>applyOpeningEdit(crossing));assert.equal(base.rooms[0].openings.length,0);
});
test('ambiguous duplicate peers refuse every implicit or explicit single-wall escape',()=>{
 const base=layout([room('a',0),room('b',4.16),room('c',4.16)]);
 for(const neighbor of ['',undefined,'b']){const d=draft(base);d.neighborRoomId=neighbor;const bytes=JSON.stringify(base);assert.throws(()=>openingNeighborForDraft(d),/多个|中间|边界|相邻/);assert.throws(()=>applyOpeningEdit(d));assert.equal(JSON.stringify(base),bytes);}
});
test('a legitimate adjacent corridor stays selectable while the room beyond it cannot acquire a door',()=>{
 const base=layout([room('a',0),room('b',4.2),room('corridor',4.02,0,.16,4)]),bytes=JSON.stringify(base),blocked=draft(base);blocked.neighborRoomId='b';
 assert.throws(()=>openingNeighborForDraft(blocked),/中间|相邻|覆盖|候选/);assert.throws(()=>applyOpeningEdit(blocked));
 for(const neighbor of ['',undefined,'corridor']){const d=draft(base);d.neighborRoomId=neighbor;assert.equal(openingNeighborForDraft(d),'corridor');const next=applyOpeningEdit(d);assert.equal(next.rooms.find(r=>r.id==='a').openings.length,1);assert.equal(next.rooms.find(r=>r.id==='corridor').openings.length,1);assert.equal(next.rooms.find(r=>r.id==='b').openings.length,0);}
 assert.equal(JSON.stringify(base),bytes);
});
test('conflicting peer window is not silently replaced when a door preview fails',()=>{
 const base=pair();base.rooms[1].openings=[{type:'window',wall:3,offset:.5,width:1.1}];const bytes=JSON.stringify(base);assert.throws(()=>applyOpeningEdit(draft(base)));assert.equal(JSON.stringify(base),bytes);assert.equal(base.rooms[1].openings[0].type,'window');
});
class Node{
 constructor(){this.nodes=new Map();this.listeners={};this.style={};this.dataset={};this.children=[];this.value='';this.isConnected=true;}
 querySelector(key){if(!this.nodes.has(key))this.nodes.set(key,new Node());return this.nodes.get(key);}setAttribute(key,value){this[key]=value;}append(node){this.children.push(node);}addEventListener(key,fn){this.listeners[key]=fn;}dispatchEvent(){}focus(){}remove(){this.isConnected=false;}set innerHTML(value){this.html=value;}get innerHTML(){return this.html;}
}
function ui(){
 const oldDoc=globalThis.document,oldUI=globalThis.HomeUI;let dialog;const writes=[],doc={hidden:false,createElement:()=>dialog=new Node()},app={active:true,edit:true,busy:false,familyTransition:null,layout:pair(),root:new Node(),catalogSource:{sourceRevision:'synthetic-source'},commit(next){writes.push(next);app.layout=next;return true;}};
 globalThis.document=doc;globalThis.HomeUI={open(){},clean(){},busy(){},error(_d,message){dialog.message=message;},close(d){d.listeners.close?.();},confirm:async()=>true};
 const open=()=>{const task=openOpeningEditor({app,roomId:'a'});dialog.querySelector('[data-wall-select]').onchange({target:{value:'1'}});return task;};
 return {app,doc,writes,open,get dialog(){return dialog;},restore(){globalThis.document=oldDoc;globalThis.HomeUI=oldUI;}};
}
test('actual task defaults unique neighbor selection, cancellation writes nothing and submit applies both sides',async()=>{
 const f=ui();try{let task=f.open();assert.equal(task.draft.neighborRoomId,'b');assert.equal(f.dialog.querySelector('[data-neighbor]').value,'b');task.cancel();assert.equal(f.writes.length,0);
 task=f.open();f.dialog.querySelector('[data-neighbor]').onchange({target:{value:''}});assert.equal(task.draft.neighborRoomId,'b');await f.dialog.querySelector('form').onsubmit({preventDefault(){}});assert.equal(f.writes.length,1);assert.ok(f.app.layout.rooms.every(r=>r.openings.length===1));}finally{f.restore();}
});
test('an opened task cannot commit after app deactivation, hiding, mode change, family transition or source change',async()=>{
 for(const change of [f=>f.app.active=false,f=>f.doc.hidden=true,f=>f.app.edit=false,f=>f.app.busy=true,f=>f.app.familyTransition={},f=>f.app.catalogSource.sourceRevision='changed']){
  const f=ui();try{const task=f.open(),before=JSON.stringify(f.app.layout);change(f);await f.dialog.querySelector('form').onsubmit({preventDefault(){}});assert.equal(f.writes.length,0);assert.equal(JSON.stringify(f.app.layout),before);assert.equal(task.draft.input.wall,1);assert.match(f.dialog.message,/变化|失效|编辑|当前/);}finally{f.restore();}
 }
});
test('false-return root commit retains real task and input for retry instead of claiming success',async()=>{
 const f=ui();try{const task=f.open();f.app.commit=()=>false;await f.dialog.querySelector('form').onsubmit({preventDefault(){}});assert.equal(f.dialog.isConnected,true);assert.equal(task.draft.input.wall,1);assert.match(f.dialog.message,/未|失败|保留|重试/);assert.equal(f.writes.length,0);}finally{f.restore();}
});
