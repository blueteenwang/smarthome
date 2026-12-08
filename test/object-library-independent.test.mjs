import * as FurnitureLibrary from '../home3d/furniture-library.mjs';
import {devicePresentations,deviceModelDimensions,footprintInRoom,footprintsOverlap,resolvedDeviceModel} from '../home3d/device-presentation.mjs';
import {layoutUuid} from '../home3d/layout-id.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const source=fs.readFileSync(new URL('../home3d/object-dialog.mjs',import.meta.url),'utf8');
function fixture(t){
  const listeners=new Map(),nodes=new Map();
  const node=()=>({hidden:false,textContent:'',classList:{add(){},remove(){}},contains(element){return element===this;},querySelector(selector){if(!nodes.has(selector))nodes.set(selector,node());return nodes.get(selector);},querySelectorAll(){return [];},setAttribute(){},focus(){},remove(){},addEventListener(type,fn){listeners.set('stage:'+type,fn);},removeEventListener(type){listeners.delete('stage:'+type);}});
  const panel=node(),stage=node(),canvas=node();canvas.getBoundingClientRect=()=>({left:0,top:0,right:500,bottom:500});
  const document={hidden:false,elementFromPoint:()=>canvas,addEventListener(type,fn){listeners.set(type,fn);},removeEventListener(type){listeners.delete(type);}};
  let layout={rooms:[{id:'synthetic-room',name:'演示空间',height:2.7,points:[{x:0,z:0},{x:5,z:0},{x:5,z:5}]}],devices:[],hiddenDevices:[]};let catalog={devices:[{entity_id:'light.synthetic_library',attributes:{friendly_name:'演示灯'}}]};
  const commits=[],statuses=[];const G={furnitureCatalog:[{id:'synthetic_sofa',label:'演示沙发'}],worldToLocal:(_room,point)=>point,interior:()=>({x:1,z:1}),validate:()=>true,displayRole:()=> 'primary'};
  const globalThis={addEventListener(type,fn){listeners.set(type,fn);},removeEventListener(type){listeners.delete(type);}};
  const Library=vm.runInNewContext(source.replace(/^import[^\n]*;\n/gm,'').replace('export class ObjectDialog','class ObjectDialog').replace('export function suggestedDevicePlacement','function suggestedDevicePlacement').replace('const G = globalThis.HomeLayout;','')+'\nObjectLibrary',{FurnitureLibrary,devicePresentations,deviceModelDimensions,footprintInRoom,footprintsOverlap,resolvedDeviceModel,doorClearances:()=>[],layoutUuid,G,document,globalThis,clone:value=>JSON.parse(JSON.stringify(value)),libraryEsc:String,libraryIcon:()=>'',libraryInside:(p)=>p.x>0&&p.z>0&&p.x<5&&p.z<5,placementForModel:()=>({x:1,z:1,rotation:0}),placementForModelAt:(_layout,_room,_model,point)=>({...point,rotation:0}),crypto:{randomUUID:()=> 'synthetic-uuid'},setTimeout,Math,Number,JSON,Set});
  const owner={beforeOpen:()=>true,getLayout:()=>layout,getCatalog:()=>catalog,canvas,screenPoint:()=>({x:2,z:2}),trigger:node(),apply(next,selection){layout=next;commits.push({next,selection});},onEmpty(){throw Error('unexpected empty');}};
  const library=new Library(owner);library.panel=panel;library.stage=stage;library.ghost=node();library.render=()=>{};library.renderCards=()=>{};library.status=(message,error)=>statuses.push({message,error});library.open('synthetic-room');
  t.after(()=>library.destroy());
  return {library,owner,listeners,panel,canvas,document,commits,statuses,get layout(){return layout;},setCatalog(value){catalog=value;}};
}
function pointer(extra={}){return {pointerId:1,clientX:20,clientY:20,button:0,isPrimary:true,preventDefault(){this.prevented=true;},stopImmediatePropagation(){this.stopped=true;},...extra};}

test('component device placement creates only one local layout binding and prevents duplicates',t=>{
  const f=fixture(t);f.library.arm({kind:'device',id:'light.synthetic_library'});assert.equal(f.library.place(null),true);assert.equal(f.commits.length,1);assert.equal(f.layout.devices.length,1);assert.equal(f.layout.devices[0].entityId,'light.synthetic_library');
  f.library.arm({kind:'device',id:'light.synthetic_library'});assert.equal(f.library.place(null),false);assert.equal(f.commits.length,1);assert.match(f.statuses.at(-1).message,/已经在布局/);
});
test('a removed selected catalog device cannot be placed by a stale armed card',t=>{
  const f=fixture(t);f.library.arm({kind:'device',id:'light.synthetic_library'});f.setCatalog({devices:[]});assert.equal(f.library.place(null),false);assert.equal(f.commits.length,0);assert.match(f.statuses.at(-1).message,/目录已更新/);
});
test('close disarms pending pointer work and removes global input listeners',t=>{
  const f=fixture(t);f.library.arm({kind:'device',id:'light.synthetic_library'});f.library.drag={pointerId:1,x:0,y:0,moved:true};f.library.close();assert.equal(f.library.armed,null);assert.equal(f.library.drag,null);assert.equal(f.library.opened,false);assert.equal(f.library.place(pointer()),false);assert.equal(f.commits.length,0);assert.equal(f.listeners.size,0);
});
test('pointercancel and window blur cancel placement without modifying the draft',t=>{
  const f=fixture(t);f.library.arm({kind:'device',id:'light.synthetic_library'});f.library.drag={pointerId:1};f.library.onCancel(pointer());assert.equal(f.library.armed,null);assert.equal(f.commits.length,0);f.library.arm({kind:'device',id:'light.synthetic_library'});f.library.onBlur();assert.equal(f.library.armed,null);assert.equal(f.commits.length,0);
});
test('drop outside canvas or inside the component panel cannot commit',t=>{
  const f=fixture(t);f.library.arm({kind:'device',id:'light.synthetic_library'});assert.equal(f.library.place(pointer({clientX:600})),false);f.document.elementFromPoint=()=>f.panel;assert.equal(f.library.place(pointer()),false);assert.equal(f.commits.length,0);
});
test('armed click intercepts scene events and pointer movement does not accidentally place',t=>{
  const f=fixture(t);f.library.arm({kind:'device',id:'light.synthetic_library'});const down=pointer({target:f.canvas});f.library.onPlace(down);assert.equal(down.prevented,true);assert.equal(down.stopped,true);const up=pointer({target:f.canvas,clientX:60});f.library.onUp(up);assert.equal(f.commits.length,0);assert.equal(up.stopped,true);
});
test('keyboard Escape cancels the pending object before closing the component library',t=>{
  const f=fixture(t);f.library.arm({kind:'device',id:'light.synthetic_library'});f.library.onKey({key:'Escape',preventDefault(){}});assert.equal(f.library.armed,null);assert.equal(f.library.opened,true);f.library.onKey({key:'Escape',preventDefault(){}});assert.equal(f.library.opened,false);assert.equal(f.commits.length,0);
});
test('an overlay above the canvas is not a valid drop target',t=>{
  const f=fixture(t);f.library.arm({kind:'device',id:'light.synthetic_library'});f.document.elementFromPoint=()=>({className:'h3-inspector-button'});assert.equal(f.library.place(pointer()),false);assert.equal(f.commits.length,0);
});
test('hidden page cannot commit a previously armed object',t=>{
  const f=fixture(t);f.library.arm({kind:'device',id:'light.synthetic_library'});f.document.hidden=true;assert.equal(f.library.place(null),false);assert.equal(f.commits.length,0);
});

test('visibilitychange clears the pending gesture and prevents later pointerup placement',t=>{
  const f=fixture(t);f.library.arm({kind:'device',id:'light.synthetic_library'});f.library.onPlace(pointer({target:f.canvas}));f.document.hidden=true;f.listeners.get('visibilitychange')?.();f.library.onUp(pointer({target:f.canvas}));assert.equal(f.library.armed,null);assert.equal(f.commits.length,0);
});
test('the final placement gate respects a failed active editing or pending-property guard',t=>{
  const f=fixture(t);f.library.arm({kind:'device',id:'light.synthetic_library'});f.owner.beforeOpen=()=>false;assert.equal(f.library.place(null),false);assert.equal(f.commits.length,0);
});
test('a second simultaneous pointer cancels the first placement intent instead of replacing it',t=>{
  const f=fixture(t);f.library.arm({kind:'device',id:'light.synthetic_library'});f.library.onPlace(pointer({target:f.canvas}));f.library.onPlace(pointer({target:f.canvas,pointerId:2,isPrimary:false}));f.library.onUp(pointer({target:f.canvas}));assert.equal(f.library.armed,null);assert.equal(f.commits.length,0);
});
