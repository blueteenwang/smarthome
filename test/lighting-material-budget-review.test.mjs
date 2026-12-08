import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from '../vendor/three/three.module.min.js';
import G from '../home-layout-model.js';
import {RoomLighting} from '../home3d/lighting.mjs';
globalThis.HomeLayout=G;

function fixture(t,{lowPower=true,count=lowPower?4:7,sources=1,unplaced=0,sampleX=0,reduced=true}={}){
  const rooms=Array.from({length:count},(_,i)=>({id:'room_'+i,name:'Synthetic '+i,spaceId:'area_'+i,x:i%10*5,z:Math.floor(i/10)*5,rotation:i%2?27:0,height:2.7,
    points:[{x:-2,z:-2},{x:2,z:-2},{x:2,z:2},{x:-2,z:2}],openings:[],decor:{kind:'none'}}));
  const devices=[],catalog=[];
  for(let i=0;i<count;i++)for(let j=0;j<sources+unplaced;j++){
    const id='light.synthetic_'+i+'_'+j;
    if(j<sources)devices.push({entityId:id,roomId:rooms[i].id,x:0,z:0,y:2.6,rotation:0,lighting:{type:'ceiling',range:3,intensity:1}});
    catalog.push({entity_id:id,state:'on',available:true,stateObservation:{status:'fresh'},space:{id:rooms[i].spaceId},attributes:{friendly_name:'Ceiling light',brightness:255,supported_color_modes:['brightness']}});
  }
  const layout=G.validate({...G.empty(),rooms,devices}),scene=new THREE.Scene(),nodes=new Map(),samples=[];
  for(const room of layout.rooms){const group=new THREE.Group();group.position.set(room.x,0,room.z);group.rotation.y=-room.rotation*Math.PI/180;scene.add(group);
    const sample=new THREE.Mesh(new THREE.BoxGeometry(.4,.3,.4),new THREE.MeshStandardMaterial({color:'#bbaa88'}));sample.position.set(sampleX,.2,0);sample.userData.roomSurface=true;group.add(sample);nodes.set(room.id,group);samples.push(sample);}
  const lighting=new RoomLighting(THREE,scene,G,{lowPower,reduced});const observations={devices:catalog};
  const sync=()=>{lighting.sync(layout,observations,nodes);lighting.tick(.1);};
  t.after(()=>{lighting.dispose();for(const group of nodes.values())for(const node of group.children){node.geometry?.dispose();node.material?.dispose();}});
  sync();return{layout,catalog,scene,nodes,samples,lighting,sync,last:catalog.at(-1),placement:layout.devices.at(-1),value:()=>samples.at(-1).material.color.r};
}

for(const lowPower of [true,false])test(`a room outside the ${lowPower?3:6}-footprint budget still responds to actual ON/OFF material state`,t=>{
  const f=fixture(t,{lowPower}),on=f.value();
  assert.equal(f.lighting.slots.length,lowPower?3:6);assert.ok(f.lighting.slots.filter(s=>s.visible).every(s=>s.userData.roomId!==f.layout.rooms.at(-1).id));
  f.last.state='off';f.sync();const off=f.value();assert.ok(on>off+1e-5,'budget must limit footprints without erasing room material illumination');
  f.last.state='on';f.sync();assert.ok(f.value()>off+1e-5);assert.equal(f.scene.children.filter(n=>n.isLight).length,0);
});

test('budget-excluded source type, range, intensity and brightness each retain their original visual response',t=>{
  const f=fixture(t,{sampleX:1}),baseline=f.value();f.placement.lighting.type='night';f.sync();assert.ok(f.value()<baseline);
  f.placement.lighting.type='ceiling';f.placement.lighting.range=.3;f.sync();const outside=f.value();assert.ok(outside<baseline);
  f.placement.lighting.range=3;f.placement.lighting.intensity=.1;f.sync();assert.ok(f.value()>outside);assert.ok(f.value()<baseline);
  f.placement.lighting.intensity=1;f.last.attributes.brightness=32;f.sync();assert.ok(f.value()>outside);assert.ok(f.value()<baseline);
});

test('stale, unavailable and unknown source observations cannot preserve a budget-excluded ON effect',t=>{
  const f=fixture(t),on=f.value();
  f.last.stateObservation.status='stale';f.sync();assert.equal(f.lighting.rooms.get(f.layout.rooms.at(-1).id).state.lights.length,0);assert.equal(f.samples.at(-1).material.emissiveIntensity,0);
  f.last.stateObservation.status='fresh';f.last.available=false;f.sync();assert.equal(f.lighting.channels.has(f.last.entity_id),false);
  f.last.available=true;f.last.state='unknown';f.sync();assert.equal(f.lighting.channels.has(f.last.entity_id),false);
  f.last.state='on';f.sync();assert.ok(Math.abs(f.value()-on)<1e-9);
});

test('every valid room responds with 1200 HA sources while footprints and Three light resources stay bounded',t=>{
  const f=fixture(t,{lowPower:false,count:60,sources:10,unplaced:10});assert.equal(f.layout.devices.length,600);assert.equal(f.catalog.length,1200);
  assert.equal(f.lighting.slots.length,6);assert.equal(f.lighting.channels.size,1200);assert.ok(f.lighting.slots.filter(s=>s.visible).length<=6);
  const roomId=f.layout.rooms.at(-1).id,before=f.samples.at(-1).material.emissiveIntensity;
  for(const d of f.catalog.filter(d=>d.space.id===f.layout.rooms.at(-1).spaceId))d.state='off';f.sync();
  assert.equal(f.samples.at(-1).material.emissiveIntensity,0);assert.ok(before>0);
  assert.ok([...f.lighting.channels.values()].every(c=>c.room.id!==roomId));
  assert.equal(f.scene.children.filter(n=>n.isLight).length,0);
});

test('non-reduced OFF fading ends within its existing half-second window even outside the footprint budget',t=>{
  const f=fixture(t,{reduced:false});for(let i=0;i<10;i++)f.lighting.tick(.1);const bright=f.value();f.last.state='off';f.sync();
  assert.ok(f.lighting.channels.get(f.last.entity_id)?.fading);assert.ok(f.value()<bright);
  for(let i=0;i<6;i++)f.lighting.tick(.1);assert.equal(f.lighting.channels.has(f.last.entity_id),false);assert.equal(f.samples.at(-1).material.emissiveIntensity,0);
});
