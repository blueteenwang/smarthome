import test from 'node:test';import assert from 'node:assert/strict';import * as T from '../vendor/three/three.module.min.js';import G from '../home-layout-model.js';import {RoomLighting} from '../home3d/lighting.mjs';
globalThis.HomeLayout=G;
function fixture(t,{lowPower=true}={}){
 const scene=new T.Scene(),nodes=new Map(),rooms=[],placements=[],devices=[],floors=[],furniture=[],originals=[];
 for(let i=0;i<12;i++){
  const id='synthetic_overview_independent_'+i,room={id,name:'Synthetic room '+i,spaceId:'synthetic_area_'+i,x:i%4*8,z:Math.floor(i/4)*8,rotation:i%2?31:0,height:2.7,points:[{x:0,z:0},{x:6,z:0},{x:6,z:6},{x:0,z:6}],openings:[],decor:{kind:'none'}},group=new T.Group();group.position.set(room.x,0,room.z);group.rotation.y=-room.rotation*Math.PI/180;scene.add(group);nodes.set(id,group);rooms.push(room);
  const floor=new T.Mesh(new T.PlaneGeometry(1,1),new T.MeshStandardMaterial({color:0xffffff}));floor.userData.roomSurface=true;floor.position.set(5,0,5);group.add(floor);floors.push(floor);originals.push(floor.material);
  const receiver=new T.Group();receiver.userData.type='furniture';const seat=new T.Mesh(new T.BoxGeometry(.5,.5,.5),new T.MeshStandardMaterial({color:0xffffff}));seat.position.set(4.8,.5,4.8);receiver.add(seat);group.add(receiver);furniture.push(seat);originals.push(seat.material);
  const entity_id='light.synthetic_overview_independent_'+i;placements.push({entityId:entity_id,roomId:id,x:.5,z:.5,y:2.6,rotation:0,lighting:{type:'ceiling',range:.3,intensity:1}});devices.push({entity_id,state:i<8?'on':i===9?'unknown':'off',available:i!==11,stateObservation:{status:i===10?'stale':'fresh'},attributes:{brightness:255}});if(i===10||i===11)devices[i].state='on';
 }
 const layout=G.validate({...G.empty(),rooms,devices:placements}),catalog={sourceReady:true,devices},effect=new RoomLighting(T,scene,G,{lowPower,reduced:true,realLights:true});const sync=(day=1)=>{effect.sync(layout,catalog,nodes);return effect.tick(.1,{daylightAmount:day})};
 t.after(()=>{effect.dispose();for(const node of [...floors,...furniture])node.geometry.dispose();for(const material of originals)material.dispose()});return{effect,scene,layout,catalog,devices,floors,furniture,originals,sync};
}
for(const lowPower of [true,false])test(`independent ${lowPower?'phone':'desktop'} overview illuminates all observed rooms beyond the fixed GPU budget in day and night`,t=>{
 const f=fixture(t,{lowPower}),source=JSON.stringify({layout:f.layout,catalog:f.catalog});f.effect.setOverview(true);const resources=[...f.effect.slots,...f.effect.spotSlots];
 for(const day of [0,1]){f.sync(day);const off=f.floors[8].material.color.r;for(let i=0;i<8;i++){assert.ok(f.floors[i].material.color.r>off+.12,'every ON room has whole-room response');assert.ok(f.floors[i].material.emissiveIntensity>0);assert.ok(f.furniture[i].material.emissiveIntensity>0);}for(const i of [8,9,10,11]){assert.equal(f.floors[i].material.color.r,off);assert.equal(f.floors[i].material.emissiveIntensity,0);assert.equal(f.furniture[i].material.emissiveIntensity,0);}}
 assert.equal(f.effect.slots.length,lowPower?3:6);assert.equal(f.effect.spotSlots.length,lowPower?1:2);assert.deepEqual([...f.effect.slots,...f.effect.spotSlots],resources);let lights=0;f.scene.traverse(n=>{if(n.isLight)lights++});assert.equal(lights,f.effect.spotSlots.length);assert.equal(JSON.stringify({layout:f.layout,catalog:f.catalog}),source);assert.ok(f.originals.every(m=>m.color.r===1&&m.emissiveIntensity===1&&m.emissive.r===0));
});
test('independent overview withdraws OFF, unknown, stale and unavailable energy immediately without borrowing neighboring rooms or preview authority',t=>{
 const f=fixture(t);f.effect.setOverview(true);f.sync();const off=f.floors[8].material.color.r,neighbor=f.floors[1].material.color.r;
 for(const change of [()=>f.devices[0].state='off',()=>f.devices[0].state='unknown',()=>f.devices[0].stateObservation.status='stale',()=>f.devices[0].available=false]){Object.assign(f.devices[0],{state:'on',available:true,stateObservation:{status:'fresh'}});change();f.sync();assert.equal(f.floors[0].material.color.r,off);assert.equal(f.floors[0].material.emissiveIntensity,0);assert.equal(f.floors[1].material.color.r,neighbor);}
 assert.equal(f.effect.setPreview(f.devices[8].entity_id),true);f.effect.tick(.1,{daylightAmount:1});assert.equal(f.floors[8].material.color.r,off);assert.equal(f.floors[8].material.emissiveIntensity,0);
 f.catalog.sourceReady=false;f.sync();assert.ok(f.floors.every(floor=>floor.material.emissiveIntensity===0));assert.ok(f.effect.spotSlots.every(light=>!light.visible));assert.ok(f.effect.slots.every(slot=>!slot.visible));
});
test('independent returning from overview restores interior material response and settled overview toggles do not dirty or allocate',t=>{
 const f=fixture(t);f.sync(1);const before=f.floors.map(floor=>floor.material.color.r),interiorFurniture=f.furniture.map(mesh=>mesh.material.emissiveIntensity);assert.equal(f.effect.setOverview(false),false);assert.equal(f.effect.setOverview(true),true);f.sync(1);const materials=[...f.floors,...f.furniture].map(n=>n.material),resources=[...f.effect.slots,...f.effect.spotSlots];
 assert.equal(f.effect.needsLightingUpdate,false);assert.equal(f.effect.setOverview(true),false);assert.equal(f.effect.needsLightingUpdate,false);assert.equal(f.effect.tick(.001,{daylightAmount:1}),false);assert.deepEqual([...f.floors,...f.furniture].map(n=>n.material),materials);assert.deepEqual([...f.effect.slots,...f.effect.spotSlots],resources);
 assert.equal(f.effect.setOverview(false),true);f.sync(1);assert.deepEqual(f.floors.map(floor=>floor.material.color.r),before);assert.deepEqual(f.furniture.map(mesh=>mesh.material.emissiveIntensity),interiorFurniture);
});

test('independent actual ON authority survives renderer previews while interior-only OFF previews disappear on overview entry',t=>{
 const f=fixture(t);f.effect.setOverview(true);f.sync(1);const actual=f.floors[0].material.color.r,off=f.floors[8].material.color.r,source=JSON.stringify(f.catalog);
 assert.equal(f.effect.setPreview(f.devices[0].entity_id),true);f.effect.tick(.1,{daylightAmount:1});assert.equal(f.floors[0].material.color.r,actual);assert.ok(f.floors[0].material.emissiveIntensity>0);assert.equal(JSON.stringify(f.catalog),source);
 f.effect.setOverview(false);assert.equal(f.effect.setPreview(f.devices[8].entity_id),true);f.effect.tick(.1,{daylightAmount:1});assert.ok(f.effect.slots.some(slot=>slot.visible&&slot.userData.sourceId===f.devices[8].entity_id)||[...f.effect.channels.values()].some(channel=>channel.id===f.devices[8].entity_id&&channel.source.preview));
 f.effect.setOverview(true);f.effect.tick(.1,{daylightAmount:1});assert.equal(f.floors[8].material.color.r,off);assert.equal(f.floors[8].material.emissiveIntensity,0);assert.equal(f.floors[0].material.color.r,actual);assert.equal(JSON.stringify(f.catalog),source);
});
