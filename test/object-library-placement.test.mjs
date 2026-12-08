import * as FurnitureLibrary from '../home3d/furniture-library.mjs';
import {devicePresentations,deviceModelDimensions,footprintInRoom,footprintsOverlap,resolvedDeviceModel} from '../home3d/device-presentation.mjs';
import {layoutUuid} from '../home3d/layout-id.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import Layout from '../home-layout-model.js';
const source=fs.readFileSync(new URL('../home3d/object-dialog.mjs',import.meta.url),'utf8').replace(/^import[^\n]*;\n/gm,'').replace('export class ObjectDialog','class ObjectDialog').replace('export function suggestedDevicePlacement','function suggestedDevicePlacement');
function fixture({fits=true,cryptoProvider=crypto}={}) {
 const room={id:'example-room',name:'示例房间',spaceId:null,x:4,z:-3,rotation:35,height:3,color:'#445566',points:[{x:-4,z:-4},{x:4,z:-4},{x:4,z:4},{x:-4,z:4}],openings:[],decor:{kind:'none',items:[]}};
 let layout=Layout.validate({...Layout.empty(),rooms:[room]}),catalog={devices:[{entity_id:'light.example_lamp',state:'off',attributes:{friendly_name:'示例灯'}}]};
 const applied=[],checks=[],nodes=new Map(),listeners=new Map(),stageListeners=new Map();
 const node=()=>({hidden:false,textContent:'',innerHTML:'',value:'',checked:false,classList:{add(){},remove(){}},querySelectorAll(){return []}});
 const panel={hidden:false,classList:{add(){},remove(){}},contains:()=>false,querySelector(selector){if(!nodes.has(selector))nodes.set(selector,node());return nodes.get(selector);},querySelectorAll(){return [];}};
 const document={elementFromPoint:()=>({canvas:true}),addEventListener(name,fn){listeners.set(name,fn)},removeEventListener(name,fn){if(listeners.get(name)===fn)listeners.delete(name)}};
 const context=vm.createContext({FurnitureLibrary,devicePresentations,deviceModelDimensions,footprintInRoom,footprintsOverlap,resolvedDeviceModel,doorClearances:()=>[],layoutUuid,HomeLayout:{...Layout,validate:value=>Layout.validate(JSON.parse(JSON.stringify(value)))},document,crypto:cryptoProvider,setTimeout,placementForModel:()=>fits?{x:1,z:1,rotation:0}:null,placementForModelAt:(...args)=>{checks.push(args);return fits?{...args[3],rotation:0}:null;}});
 vm.runInContext(source+'\nglobalThis.Library=ObjectLibrary;',context);
 let allowed=true;
 const owner={getLayout:()=>layout,getCatalog:()=>catalog,beforeOpen:()=>allowed,apply(next,selection){applied.push({next,selection});layout=next;},screenPoint:event=>event.world,canvas:{contains:target=>target?.canvas===true,getBoundingClientRect:()=>({left:0,right:400,top:0,bottom:400})},trigger:{setAttribute(){},focus(){}}};
 const lib=new context.Library(owner);lib.panel=panel;lib.stage={addEventListener(name,fn){stageListeners.set(name,fn)},removeEventListener(name,fn){if(stageListeners.get(name)===fn)stageListeners.delete(name)}};lib.ghost={hidden:true};lib.opened=true;lib.roomId=room.id;lib.render=()=>{};lib.renderCards=()=>{};lib.renderColors=()=>{};
 const event=(local={x:.7,z:.8})=>({clientX:100,clientY:120,pointerId:1,button:0,isPrimary:true,target:{canvas:true},world:Layout.localToWorld(room,local),preventDefault(){},stopImmediatePropagation(){}});
 return {lib,owner,applied,checks,nodes,event,listeners,stageListeners,get layout(){return layout},setLayout(value){layout=value},setCatalog(value){catalog=value},setAllowed(value){allowed=value},Library:context.Library};
}
test('component drop converts world coordinates to rotated room local coordinates and commits one undoable layout',()=>{
 const f=fixture(),before=JSON.stringify(f.layout);f.lib.armed={kind:'model',id:'chair'};
 assert.equal(f.lib.place(f.event()),true);assert.equal(f.applied.length,1);assert.equal(f.checks.length,1);
 const item=f.applied[0].next.rooms[0].decor.items[0];assert.ok(Math.abs(item.x-.7)<1e-8);assert.ok(Math.abs(item.z-.8)<1e-8);assert.equal(item.appearance.type,'chair');assert.equal(item.scale,1);assert.equal(f.applied[0].selection.type,'furniture');assert.equal(JSON.parse(before).rooms[0].decor.items.length,0);assert.equal(f.lib.armed,null);
});
test('invalid doorway/collision drop preserves selection and all existing layout data',()=>{
 const f=fixture({fits:false});f.lib.armed={kind:'model',id:'sofa'};const before=JSON.stringify(f.layout);
 assert.equal(f.lib.place(f.event()),false);assert.equal(f.applied.length,0);assert.equal(JSON.stringify(f.layout),before);assert.equal(f.lib.armed.id,'sofa');assert.match(f.nodes.get('[data-library-error]').textContent,/挡住门口/);
});
test('outside canvas, outside rooms and overlapping rooms do not create objects',()=>{
 for(const change of ['canvas','outside','overlap']){
  const f=fixture();f.lib.armed={kind:'model',id:'chair'};const event=f.event();
  if(change==='canvas')event.clientX=500;if(change==='outside')event.world={x:100,z:100};if(change==='overlap')f.setLayout({...f.layout,rooms:[...f.layout.rooms,{...f.layout.rooms[0],id:'example-other'}]});
  assert.equal(f.lib.place(event),false,change);assert.equal(f.applied.length,0,change);
 }
});
test('device drop binds an existing entity, restores hidden display and never rewrites HA room membership',()=>{
 const f=fixture();f.setLayout({...f.layout,hiddenDevices:['light.example_lamp']});f.lib.armed={kind:'device',id:'light.example_lamp'};assert.equal(f.lib.place(f.event()),true);
 const row=f.layout.devices[0];assert.equal(row.entityId,'light.example_lamp');assert.equal(row.roomId,'example-room');assert.equal(row.featured,true);assert.equal(f.layout.hiddenDevices.length,0);assert.equal(f.checks.length,0);assert.equal(f.applied.length,1);
});
test('catalog and layout are rechecked at drop, including disappearing or already placed devices',()=>{
 for(const change of ['removed','duplicate','blocked']){
  const f=fixture();f.lib.armed={kind:'device',id:'light.example_lamp'};
  if(change==='removed')f.setCatalog({devices:[]});if(change==='duplicate')f.setLayout({...f.layout,devices:[{entityId:'light.example_lamp',roomId:'example-room',x:0,z:0,y:.35,rotation:0}]});if(change==='blocked')f.setAllowed(false);
  assert.equal(f.lib.place(f.event()),false,change);assert.equal(f.applied.length,0,change);
 }
});
test('keyboard accessible placement uses existing bounded safe placement rather than unverified center',()=>{
 const f=fixture();f.lib.armed={kind:'model',id:'chair'};assert.equal(f.lib.place(null),true);assert.equal(f.layout.rooms[0].decor.items[0].x,1);assert.equal(f.layout.rooms[0].decor.items[0].z,1);
 const bad=fixture({fits:false});bad.lib.armed={kind:'model',id:'chair'};assert.equal(bad.lib.place(null),false);assert.equal(bad.applied.length,0);
});
test('escape/cancel/close clear armed drag, ghost and all transient document listeners without mutations',()=>{
 const f=fixture();f.lib.bind();assert.equal(f.listeners.size,5);assert.equal(f.stageListeners.size,1);f.lib.armed={kind:'model',id:'chair'};f.lib.drag={pointerId:2};f.lib.ghost.hidden=false;
 f.listeners.get('keydown')({key:'Escape',preventDefault(){}});assert.equal(f.lib.armed,null);assert.equal(f.lib.drag,null);assert.equal(f.lib.ghost.hidden,true);assert.equal(f.lib.opened,true);assert.equal(f.applied.length,0);
 f.lib.close();assert.equal(f.listeners.size,0);assert.equal(f.stageListeners.size,0);assert.equal(f.lib.panel?.hidden,true);assert.equal(f.lib.opened,false);assert.equal(f.applied.length,0);
});
test('touch point placement consumes the canvas gesture and commits once on matching pointer release',()=>{
 const f=fixture();f.lib.bind();f.lib.armed={kind:'model',id:'chair'};const e=f.event();f.stageListeners.get('pointerdown')(e);
 f.listeners.get('pointerup')({...e,pointerId:2});assert.equal(f.applied.length,0);
 f.listeners.get('pointerup')(e);assert.equal(f.applied.length,1);f.listeners.get('pointerup')(e);assert.equal(f.applied.length,1);f.lib.close();
});
test('cancelled or scroll-distance canvas gesture never creates a layout object',()=>{
 for(const change of ['cancel','scroll']){const f=fixture();f.lib.bind();f.lib.armed={kind:'model',id:'chair'};const e=f.event();f.stageListeners.get('pointerdown')(e);if(change==='cancel')f.listeners.get('pointercancel')(e);else f.listeners.get('pointerup')({...e,clientX:130});assert.equal(f.applied.length,0);f.lib.close();}
});
test('device cards escape names, mark already placed entities and read current catalog on every render',()=>{
 const f=fixture();delete f.lib.renderCards;f.lib.kind='device';
 f.setCatalog({devices:[{entity_id:'light.example_lamp',state:'off',attributes:{friendly_name:'示例<script>'}}]});f.lib.renderCards();let html=f.nodes.get('[data-library-grid]').innerHTML;assert.match(html,/&lt;script&gt;/);assert.equal(html.includes('<script>'),false);
 f.setLayout({...f.layout,devices:[{entityId:'light.example_lamp',roomId:'example-room',x:0,z:0}]});f.lib.renderCards();html=f.nodes.get('[data-library-grid]').innerHTML;assert.match(html,/disabled/);assert.match(html,/已放置/);
 f.setCatalog({devices:[]});f.lib.renderCards();assert.match(f.nodes.get('[data-library-grid]').innerHTML,/没有匹配/);
});

test('source revision changes cancel the pending add even if an entity id exists in both sources',()=>{
 const f=fixture();f.setCatalog({sourceRevision:'synthetic-source-a',devices:[{entity_id:'light.example_lamp',attributes:{friendly_name:'示例灯'}}]});f.lib.arm({kind:'device',id:'light.example_lamp'},false);
 f.setCatalog({sourceRevision:'synthetic-source-b',devices:[{entity_id:'light.example_lamp',attributes:{friendly_name:'另一示例灯'}}]});assert.equal(f.lib.place(f.event()),false);assert.equal(f.applied.length,0);assert.equal(f.lib.armed,null);assert.match(f.nodes.get('[data-library-error]').textContent,/来源已变化/);
});

test('LAN without randomUUID can drag furniture into a new immutable draft with distinct identifiers',()=>{
 const f=fixture({cryptoProvider:{getRandomValues:crypto.getRandomValues.bind(crypto)}}),before=structuredClone(f.layout);
 f.lib.armed={kind:'model',id:'chair',name:'示例椅子',color:'#aaccee'};assert.equal(f.lib.place(f.event()),true);
 const first=f.applied[0];assert.deepEqual(before.rooms[0].decor.items,[]);assert.equal(first.next.rooms[0].decor.items[0].name,'示例椅子');assert.match(first.selection.id,/::custom_[0-9a-f]{32}$/);
 f.lib.armed={kind:'model',id:'chair'};assert.equal(f.lib.place(f.event()),true);assert.notEqual(f.applied[1].selection.id,first.selection.id);
});
test('unavailable secure randomness preserves the armed furniture and all layout input',()=>{
 const f=fixture({cryptoProvider:{}}),before=structuredClone(f.layout);f.lib.armed={kind:'model',id:'chair',name:'保留的输入',color:'#aaccee'};
 assert.equal(f.lib.place(f.event()),false);assert.equal(f.applied.length,0);assert.deepEqual(f.layout,before);assert.equal(f.lib.armed.name,'保留的输入');assert.ok([...f.nodes.values()].some(node=>/随机/.test(node.textContent)));
});
test('type cards stay unique while a configured round stone table drops with canonical appearance and selected color',()=>{
 const f=fixture();delete f.lib.renderCards;f.lib.kind='model';f.lib.query='餐桌';f.lib.category='';f.lib.renderCards();const html=f.nodes.get('[data-library-grid]').innerHTML;
 assert.equal((html.match(/data-library-id="table"/g)||[]).length,1);assert.equal(html.includes('data-library-id="marble_table"'),false);
 f.lib.armed={kind:'model',id:'table',appearance:FurnitureLibrary.furnitureAppearance({type:'table',style:'round',material:'marble'}),color:'#eeece6'};
 assert.equal(f.lib.place(f.event()),true);assert.equal(f.checks[0][2],'marble_round_table');const item=f.applied[0].next.rooms[0].decor.items[0];assert.equal(item.model,undefined);assert.deepEqual(JSON.parse(JSON.stringify(item.appearance)),{type:'table',style:'round',material:'marble'});assert.equal(item.color,'#eeece6');
});
