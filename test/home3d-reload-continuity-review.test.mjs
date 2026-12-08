import {retainRoomConnections} from '../home3d/room-connections.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import G from '../home-layout-model.js';
import { reconcileSave } from '../home3d/display-policy.mjs';
import { createLayoutReloadFence } from '../home3d/layout-reload-fence.mjs';

const source=fs.readFileSync(new URL('../home3d/app.mjs',import.meta.url),'utf8')
  .replace(/^import[\s\S]*?;\n/gm,'').replace('export class Home3DApp','class Home3DApp');
const clone=value=>structuredClone(value);
function deferred(){let resolve;const promise=new Promise(r=>resolve=r);return{promise,resolve};}
function fixture({confirm=async()=>true}={}){
  const context=vm.createContext({retainRoomConnections,HomeLayout:G,structuredClone,console,reconcileSave,createLayoutReloadFence,
    HomeUI:{confirm,close(){},error(){}}});
  vm.runInContext(source+'\nglobalThis.App=Home3DApp;',context);
  const base=G.validate({...G.empty(),revision:4,rooms:[{id:'synthetic-room',name:'Synthetic room',spaceId:'synthetic-area',x:0,z:0,rotation:0,height:2.7,
    points:[{x:-3,z:-3},{x:3,z:-3},{x:3,z:3},{x:-3,z:3}],openings:[],decor:{kind:'none',items:[{id:'manual_table',model:'table',x:0,z:0,rotation:15,scale:1}]}}],
    devices:[{entityId:'light.synthetic',roomId:'synthetic-room',x:1,z:1,y:1,rotation:0}],hiddenDevices:['switch.synthetic_hidden']});
  const app=Object.create(context.App.prototype),messages=[],requests=[],inputs=[];
  Object.assign(app,{active:true,edit:true,busy:false,pendingProperties:false,layout:clone(base),saved:clone(base),undo:[],redo:[],
    selected:{type:'room',id:'synthetic-room'},scene:{setDraft(){}},render(){},renderButtons(){},renderScene(){},renderProperties(){},
    status:(message,error)=>messages.push({message,error}),el:()=>({querySelectorAll:()=>inputs,querySelector:()=>null}),
    api:async(uri,options)=>{requests.push({uri,options});return clone(base);}});
  return{app,base,messages,requests,inputs};
}
function capture(app){return clone({layout:app.layout,saved:app.saved,undo:app.undo,redo:app.redo});}
function editFurniture(app){const next=clone(app.layout);next.rooms[0].decor.items[0].rotation=37;next.rooms[0].decor.items[0].scale=1.4;assert.equal(app.commit(next),true);}
async function pendingGet(f){const entered=deferred(),response=deferred();f.app.api=async(uri)=>{f.requests.push({uri});entered.resolve();return response.promise;};
  const task=f.app.reload();await entered.promise;return{task,resolve:response.resolve};}

test('pure fence is inert, instance-bound, replaces successful tickets and detects all four baseline sequences',()=>{
  let reads=0,state={layout:{revision:1},saved:{revision:1},undo:[],redo:[]};
  const fence=createLayoutReloadFence({readState:()=>{reads++;return state;}});assert.equal(reads,0);
  const ticket=fence.begin();assert.ok(ticket);assert.equal(fence.current(ticket),true);assert.equal(fence.current({...ticket}),false);
  const other=createLayoutReloadFence({readState:()=>state});assert.equal(other.current(ticket),false);
  for(const key of ['layout','saved','undo','redo']){const original=clone(state);state[key]=key==='undo'||key==='redo'?[{revision:2}]:{revision:2};assert.equal(fence.current(ticket),false);state=original;}
  const newer=fence.begin();assert.equal(fence.current(ticket),false);assert.equal(fence.current(newer),true);
});
test('pure fence rejects transient editing flags including a zero-point drawing and fails closed on read errors',()=>{
  let state={layout:{},saved:{},undo:[],redo:[]};const fence=createLayoutReloadFence({readState:()=>state});
  for(const [key,value]of [['busy',true],['pendingProperties',true],['drawing',{points:[]}],['outlineDirty',true]]){
    const ticket=fence.begin();state[key]=value;assert.equal(fence.current(ticket),false);assert.equal(fence.begin(),null);delete state[key];assert.equal(fence.current(ticket),true,'rejected new starts do not invalidate an accepted request');
  }
  const bad=createLayoutReloadFence({readState:()=>{throw Error('synthetic read failed');}});assert.equal(bad.begin(),null);assert.equal(bad.current({}),false);
});

test('actual reload preserves room deletion and all undo state created while the GET is pending',async()=>{
  const f=fixture(),gate=await pendingGet(f);assert.equal(f.app.busy,false,'network wait does not lock editing');
  await f.app.removeSelected();const draft=capture(f.app);assert.equal(draft.layout.rooms.length,0);assert.equal(draft.layout.devices.length,0);
  gate.resolve(clone(f.base));await gate.task;assert.deepEqual(capture(f.app),draft);assert.equal(f.app.dirty,true);
  f.app.history(-1);assert.deepEqual(clone(f.app.layout),f.base);
});
test('actual reload preserves furniture edits and a redo sequence even if undo returns the layout to its original contents',async()=>{
  for(const undo of [false,true]){const f=fixture(),gate=await pendingGet(f);editFurniture(f.app);if(undo)f.app.history(-1);
    const draft=capture(f.app);gate.resolve(clone(f.base));await gate.task;assert.deepEqual(capture(f.app),draft);
    if(undo)assert.equal(f.app.redo.length,1);else assert.equal(f.app.layout.rooms[0].decor.items[0].rotation,37);
  }
});
test('a new edit while the discard confirmation is awaiting prevents even starting its stale GET',async()=>{
  const entered=deferred(),answer=deferred(),f=fixture({confirm:async()=>{entered.resolve();return answer.promise;}});
  editFurniture(f.app);const task=f.app.reload();await entered.promise;
  const next=clone(f.app.layout);next.rooms[0].decor.items[0].rotation=53;f.app.commit(next);const draft=capture(f.app);
  answer.resolve(true);await task;assert.equal(f.requests.length,0);assert.deepEqual(capture(f.app),draft);
});
test('new raw property input, drawing, outline edits or save busy state prevent a pending response from clearing draft state',async()=>{
  for(const kind of ['properties','drawing','outline','save']){const f=fixture(),gate=await pendingGet(f);
    if(kind==='properties'){f.app.pendingProperties=true;f.inputs.push({value:'Unsaved name'});}
    if(kind==='drawing')f.app.drawing={points:[]};if(kind==='outline')f.app.outlineEditor={dirty:true};if(kind==='save')f.app.busy=true;
    const draft=capture(f.app);gate.resolve({...clone(f.base),name:'Late saved name'});await gate.task;assert.deepEqual(capture(f.app),draft);
    if(kind==='properties'){assert.equal(f.app.pendingProperties,true);assert.equal(f.inputs[0].value,'Unsaved name');}
    if(kind==='drawing')assert.ok(f.app.drawing);if(kind==='outline')assert.equal(f.app.outlineEditor.dirty,true);if(kind==='save')assert.equal(f.app.busy,true);
  }
});
test('only the most recently accepted reload may commit, even when the older response arrives first',async()=>{
  const f=fixture(),responses=[deferred(),deferred()];let calls=0;
  f.app.api=async()=>responses[calls++].promise;const first=f.app.reload(),second=f.app.reload();assert.equal(calls,2);
  responses[0].resolve({...clone(f.base),revision:5,name:'Older read'});await first;assert.deepEqual(clone(f.app.layout),f.base);
  responses[1].resolve({...clone(f.base),revision:6,name:'Latest read'});await second;assert.equal(f.app.layout.name,'Latest read');assert.equal(f.app.saved.revision,6);
});
test('normal confirmed reload succeeds and a failed GET preserves existing draft/history',async()=>{
  const f=fixture();editFurniture(f.app);await f.app.reload();assert.deepEqual(clone(f.app.layout),f.base);assert.equal(f.app.undo.length,0);assert.equal(f.app.dirty,false);
  editFurniture(f.app);const draft=capture(f.app);f.app.api=async()=>{throw Object.assign(Error('synthetic503'),{status:503});};await f.app.reload();
  assert.deepEqual(capture(f.app),draft);assert.ok(f.messages.some(row=>row.error&&row.message.includes('synthetic503')));
});
test('reload rejects an active save or drawing/outline draft before any API request',async()=>{
  for(const kind of ['save','drawing','outline']){const f=fixture();if(kind==='save')f.app.busy=true;if(kind==='drawing')f.app.drawing={points:[]};if(kind==='outline')f.app.outlineEditor={dirty:true};
    const draft=capture(f.app);await f.app.reload();assert.equal(f.requests.length,0);assert.deepEqual(capture(f.app),draft);}
});
test('pending properties apply successfully before the reload baseline is captured; invalid properties prevent a request',async()=>{
  for(const valid of [false,true]){const f=fixture();f.app.pendingProperties=true;f.app.propertyValues=new Map([['name',f.base.rooms[0].name]]);
    f.inputs.push({dataset:{prop:'name'},type:'text',value:'Pending room name',checkValidity:()=>valid});let read=0;
    f.app.api=async()=>{read++;assert.equal(f.app.layout.rooms[0].name,'Pending room name');return clone(f.base);};
    await f.app.reload();assert.equal(read,valid?1:0);if(!valid){assert.equal(f.app.pendingProperties,true);assert.equal(f.inputs[0].value,'Pending room name');}
    else{assert.deepEqual(clone(f.app.layout),f.base);assert.equal(f.app.pendingProperties,false);}
  }
});
