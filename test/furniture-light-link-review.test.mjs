import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import {pathToFileURL} from 'node:url';
import * as THREE from '../vendor/three/three.module.min.js';
import G from '../home-layout-model.js';
import DeviceModel from '../device-model.js';
import {createDisplayCabinet,syncDisplayCabinetLight} from '../home3d/display-cabinet.mjs';
import {roomLighting,RoomLighting} from '../home3d/lighting.mjs';
globalThis.HomeLayout=G;
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'synthetic-furniture-light-')),file=path.resolve('home3d/objects.mjs');
fs.writeFileSync(path.join(dir,'objects.mjs'),fs.readFileSync(file,'utf8').replace(/(from\s+["'])([^"']+)(["'])/g,(_m,a,s,b)=>a+(s.startsWith('/vendor/')?pathToFileURL(path.resolve('.'+s)).href:s.startsWith('.')?pathToFileURL(path.resolve(path.dirname(file),s)).href:s)+b));
const {furnishingObject,disposeTree}=await import(pathToFileURL(path.join(dir,'objects.mjs')));test.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
const room=(id,x=0)=>({id,name:'演示空间',spaceId:id,x,z:0,rotation:0,height:2.7,points:[{x:0,z:0},{x:4,z:0},{x:4,z:4},{x:0,z:4}],openings:[],decor:{kind:'none',items:[]}});
function fixture(id='light.synthetic_strip'){
 const a=room('synthetic-a'),b=room('synthetic-b',7);a.decor.items=[{id:'display',appearance:{type:'bookcase',style:'glass',material:'default'},x:2,z:2,rotation:20,axisScale:{x:1.1,y:.9,z:.8},lightEntityId:id}];return G.validate({...G.empty(),rooms:[a,b]});
}
const entity=(id,state='on',extra={})=>({entity_id:id,state,space:{id:'synthetic-b'},attributes:{},stateObservation:{status:'fresh',confirmedAt:1000},...extra});
const target={type:'furniture',id:'synthetic-a::display'};
const led=root=>{let found;root.traverse(n=>{if(n.material?.name==='display_fixed_led_strip')found=n.material});assert.ok(found);return found};

test('saved cabinet light links roundtrip, remove cleanly and disappear on furniture type changes',()=>{
 for(const id of ['light.synthetic_strip','switch.synthetic_strip']){
  const initial=fixture(id),copy=G.validate(JSON.parse(JSON.stringify(initial)));assert.equal(copy.rooms[0].decor.items[0].lightEntityId,id);
  const original=copy.rooms[0].decor.items[0],removed=G.updateProperty(copy,target,'lightEntityId',null).rooms[0].decor.items[0];assert.equal(removed.lightEntityId,undefined);assert.deepEqual(removed.axisScale,original.axisScale);assert.equal(removed.rotation,original.rotation);
  assert.equal(G.updateProperty(copy,target,'appearance.type','table').rooms[0].decor.items[0].lightEntityId,undefined);
  assert.equal(G.updateProperty(copy,target,'appearance.style','standard').rooms[0].decor.items[0].lightEntityId,undefined);
 }
 for(const id of ['cover.synthetic','sensor.synthetic','light.bad/name','https://example.invalid',17])assert.throws(()=>fixture(id));
 const invalid=fixture();invalid.rooms[0].decor.items[0].appearance={type:'table',style:'standard'};assert.throws(()=>G.validate(invalid));
});

test('cabinet emits only from fresh light or explicitly mapped switch, without mutating source capabilities',()=>{
 const root=createDisplayCabinet(THREE);try{
  for(const domain of ['light','switch']){
   const device=entity(domain+'.synthetic_strip'),before=structuredClone(device),actions=DeviceModel.describe(device);
   syncDisplayCabinetLight(root,device,{now:1000,allowMappedSwitch:true});assert.ok(led(root).emissiveIntensity>0);
   assert.deepEqual(device,before);assert.deepEqual(DeviceModel.describe(device),actions);
   for(const state of ['off','unknown','unavailable']){syncDisplayCabinetLight(root,{...device,state},{now:1000,allowMappedSwitch:true});assert.equal(led(root).emissiveIntensity,0);}
   syncDisplayCabinetLight(root,{...device,stateObservation:{status:'stale',confirmedAt:1000}},{now:1000,allowMappedSwitch:true});assert.equal(led(root).emissiveIntensity,0);
   syncDisplayCabinetLight(root,device,{now:61001,allowMappedSwitch:true});assert.ok(led(root).emissiveIntensity>0);
  }
  syncDisplayCabinetLight(root,entity('switch.synthetic_strip'),{now:1000});assert.equal(led(root).emissiveIntensity,0);
  syncDisplayCabinetLight(root,null,{now:1000,allowMappedSwitch:true});assert.equal(led(root).emissiveIntensity,0);
 }finally{disposeTree(root)}
});

test('linked fixture shadows follow the furniture room once, while original lights and unrelated switches retain their scopes',()=>{
 for(const domain of ['light','switch']){
  const id=domain+'.synthetic_strip',layout=fixture(id),linked=entity(id),normal=entity('light.synthetic_original'),unlinked=entity('switch.synthetic_unlinked'),catalog={devices:[linked,normal,unlinked,linked]},before=structuredClone(catalog);
  // Two cabinets on one circuit contribute one room source.
  layout.rooms[0].decor.items.push({...layout.rooms[0].decor.items[0],id:'display_second'});
  const states=roomLighting(layout,catalog),a=states.find(s=>s.id==='synthetic-a'),b=states.find(s=>s.id==='synthetic-b');
  assert.deepEqual(a.lights.map(l=>l.id),[id]);assert.deepEqual(b.lights.map(l=>l.id),[normal.entity_id]);assert.equal(a.lights[0].placement.roomId,'synthetic-a');assert.equal(a.lights[0].settings.resolvedType,'strip');assert.deepEqual(catalog,before);
  const scene=new THREE.Scene(),nodes=new Map(layout.rooms.map(r=>{const node=new THREE.Group();node.position.x=r.x;scene.add(node);return[r.id,node]})),effects=new RoomLighting(THREE,scene,G,{reduced:true});
  try{effects.sync(layout,catalog,nodes);effects.tick(.1);assert.equal(effects.channels.get(id).room.id,'synthetic-a');assert.equal(effects.channels.get(normal.entity_id).room.id,'synthetic-b');assert.equal(effects.channels.has(unlinked.entity_id),false);assert.equal(effects.channels.size,3);assert.equal(a.lights[0].fixturePlacements.length,2);assert.equal([...effects.channels.values()].filter(channel=>channel.id===id).length,2);assert.ok([...effects.channels.values()].filter(channel=>channel.id===id).every(channel=>Math.abs(channel.source.energy-a.lights[0].energy/2)<1e-8));
   for(const patch of [{state:'off'},{state:'unknown'},{stateObservation:{status:'stale',confirmedAt:1000}}]){effects.sync(layout,{devices:[{...linked,...patch},normal,unlinked]},nodes);effects.tick(.1);assert.equal(effects.channels.has(id),false);assert.equal(effects.channels.get(normal.entity_id).room.id,'synthetic-b');}
  }finally{effects.dispose()}
 }
});

test('real furniture creation and scene metadata retain explicit link without changing placement',()=>{
 const layout=fixture('switch.synthetic_strip'),room=layout.rooms[0],furnishing=furnishingObject(room);
 try{
  const child=furnishing.children[0];assert.equal(child.userData.lightEntityId,'switch.synthetic_strip');assert.equal(child.position.x,2);assert.equal(child.position.z,2);
  const source=fs.readFileSync(new URL('../home3d/scene.mjs',import.meta.url),'utf8'),method=vm.runInNewContext('({'+source.slice(source.indexOf('  furnitureData(id) {'),source.indexOf('  deviceGeometry(id) {'))+'}).furnitureData');
  const data=method.call({furnitureNodes:new Map([[child.userData.id,child]])},child.userData.id);assert.equal(data.lightEntityId,'switch.synthetic_strip');assert.equal(data.rotation,20);
 }finally{disposeTree(furnishing)}
});
