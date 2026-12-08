import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {webcrypto} from 'node:crypto';
import G from '../home-layout-model.js';
import {layoutUuid} from '../home3d/layout-id.mjs';
import {snapDrawPoint} from '../home3d/modeling-snap.mjs';
import {mountRoomDrawingTools} from '../home3d/room-drawing-tools.mjs';
const source=fs.readFileSync(new URL('../home3d/app.mjs',import.meta.url),'utf8')
  .replace(/^import[\s\S]*?;\n/gm,'').replace('export class Home3DApp','class Home3DApp');
function fixture(provider={getRandomValues:webcrypto.getRandomValues.bind(webcrypto)}) {
  const messages=[],errors=[],context=vm.createContext({HomeLayout:G,crypto:provider,snapDrawPoint,
    layoutUuid:()=>layoutUuid(provider),HomeUI:{close(){},error(_dialog,text){errors.push(text)}}});
  vm.runInContext(source+'\nglobalThis.App=Home3DApp;',context);
  const app=Object.create(context.App.prototype);
  Object.assign(app,{active:true,edit:true,busy:false,snap:false,root:{dataset:{}},layout:G.empty(),undo:[],redo:[],
    roomName:{value:'Synthetic missing room'},roomSpace:{value:'synthetic_ha'},roomMethod:{value:'draw'},
    roomWidth:{value:'4'},roomDepth:{value:'3'},roomDialog:{open:true},
    el:()=>({hidden:false,setAttribute(){}}),scene:{drawing:false,setDraft(){},fit(){}},renderButtons(){},render(){},renderScene(){},renderProperties(){},
    setEdit(){},select(value){this.selected=value;},status(text){messages.push(text);}});
  return{app,messages,errors};
}
test('LAN safe-random fallback supports manual rectangle and drawing creation without changing HA',()=>{
  for(const method of ['rectangle','draw']){
    const {app}=fixture();app.roomMethod.value=method;app.submitRoom();
    if(method==='draw')assert.ok(app.drawing);else assert.equal(app.layout.rooms.length,1);
    const room=method==='draw'?app.drawing.spec:app.layout.rooms[0];
    assert.match(room.id,/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/);
    assert.equal(room.spaceId,'synthetic_ha');assert.equal(room.name,'Synthetic missing room');
    assert.equal(G.roomKind(room),'none');assert.equal(app.layout.devices.length,0);
  }
});
test('unavailable secure randomness reports inside the task and preserves every input',()=>{
  const {app,errors}=fixture({});const before=structuredClone(app.layout);
  assert.doesNotThrow(()=>app.submitRoom());assert.equal(app.roomDialog.open,true);
  assert.equal(app.roomName.value,'Synthetic missing room');assert.equal(app.roomSpace.value,'synthetic_ha');
  assert.deepEqual(app.layout,before);assert.equal(app.drawing,undefined);assert.match(errors[0],/安全|浏览器/);
});
test('manual drawing completion validates first, retains invalid draft, and commits valid rooms exactly once',()=>{
  const {app}=fixture();app.submitRoom();app.addPoint({x:0,z:0});app.addPoint({x:4,z:0});
  app.finishDrawing();assert.equal(app.layout.rooms.length,0);assert.equal(app.drawing.points.length,2);
  app.addPoint({x:4,z:3});app.addPoint({x:0,z:3});app.finishDrawing();
  assert.equal(app.layout.rooms.length,1);assert.equal(app.layout.rooms[0].spaceId,'synthetic_ha');
  assert.equal(app.drawing,null);assert.equal(app.scene.drawing,false);assert.equal(app.undo.length,1);
  assert.equal(G.roomKind(app.layout.rooms[0]),'none');app.finishDrawing();assert.equal(app.undo.length,1);
});
test('drawing undo removes a point instead of restoring a previous layout; cancelling preserves committed layout',()=>{
  const {app}=fixture();app.undo=[{...G.empty(),name:'Previous'}];app.submitRoom();
  app.addPoint({x:0,z:0});app.addPoint({x:4,z:0});const base=structuredClone(app.layout);
  app.history(-1);assert.equal(app.drawing.points.length,1);assert.deepEqual(app.layout,base);assert.equal(app.undo.length,1);
  app.cancelDrawing();assert.equal(app.drawing,null);assert.deepEqual(app.layout,base);assert.equal(app.undo.length,1);
  app.addPoint({x:1,z:1});assert.deepEqual(app.layout,base);
});
test('failed completion keeps input while a render failure after establishment preserves the adopted room',()=>{
  for(const failure of ['commit','render']){
    const {app,messages}=fixture();app.submitRoom();
    for(const point of [{x:0,z:0},{x:4,z:0},{x:4,z:3},{x:0,z:3}])app.addPoint(point);
    const draft=structuredClone(app.drawing);
    if(failure==='commit')app.commit=()=>false;else app.render=()=>{throw Error('Synthetic render failure');};
    app.finishDrawing();
    if(failure==='commit'){
      assert.deepEqual(structuredClone(app.drawing),draft);assert.equal(app.layout.rooms.length,0);assert.equal(app.scene.drawing,true);
    }else{
      assert.equal(app.drawing,null);assert.equal(app.layout.rooms.length,1);assert.equal(app.undo.length,1);assert.match(messages.at(-1),/空间已建立/);
    }
  }
});
test('task controls are available only during drawing and stop canvas events without device or layout writes',t=>{
  const previous=globalThis.document,nodes=new Map(),listeners=new Map(),attrs=new Map();
  const panel={hidden:false,setAttribute(k,v){attrs.set(k,v);},querySelector(key){if(!nodes.has(key))nodes.set(key,{});return nodes.get(key);},addEventListener(type,fn){listeners.set(type,fn);},removeEventListener(type){listeners.delete(type);},remove(){this.removed=true;}};
  globalThis.document={createElement:()=>panel};t.after(()=>{globalThis.document=previous;});
  let finish=0,back=0,cancel=0;
  const tools=mountRoomDrawingTools({root:{append(node){assert.equal(node,panel);}},onFinish(){finish++;},onBack(){back++;},onCancel(){cancel++;}});
  const complete=nodes.get('[data-drawing-finish]'),undo=nodes.get('[data-drawing-back]');
  tools.update({drawing:null});assert.equal(panel.hidden,true);complete.onclick();assert.equal(finish,0);
  tools.update({drawing:{points:[{},{}]}});assert.equal(panel.hidden,false);assert.equal(complete.disabled,true);assert.equal(undo.disabled,false);
  tools.update({drawing:{points:[{},{},{}]}});assert.equal(complete.disabled,false);complete.onclick();assert.equal(finish,1);
  let stopped=0;for(const type of ['pointerdown','pointerup','click'])listeners.get(type)({stopPropagation(){stopped++;}});
  assert.equal(stopped,3);listeners.get('keydown')({key:'Backspace',preventDefault(){},stopPropagation(){}});assert.equal(back,1);
  listeners.get('keydown')({key:'Escape',preventDefault(){},stopPropagation(){}});assert.equal(cancel,1);
  assert.equal(attrs.get('role'),'group');assert.match(panel.innerHTML,/<button type="button" data-drawing-finish/);
  tools.dispose();assert.equal(panel.removed,true);assert.equal(listeners.size,0);complete.onclick();assert.equal(finish,1);
});
test('empty canvas is available while tracing and the empty guidance returns after cancellation',()=>{
  const {app}=fixture(),elements=new Map();
  app.el=key=>{if(!elements.has(key))elements.set(key,{hidden:false,setAttribute(){},classList:{toggle(){}}});return elements.get(key);};
  delete app.renderButtons;
  app.submitRoom();assert.equal(app.el('empty').hidden,true);assert.equal(app.root.dataset.spacesOpen,'false');
  for(const key of ['import','schematic','sync','json','semantic'])assert.equal(app.el(key).disabled,true);
  app.cancelDrawing();assert.equal(app.el('empty').hidden,false);assert.equal(app.drawing,null);
  for(const key of ['import','schematic','sync','json','semantic'])assert.equal(app.el(key).disabled,false);
});
