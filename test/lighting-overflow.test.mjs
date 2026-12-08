import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from '../vendor/three/three.module.min.js';
import G from '../home-layout-model.js';
import {RoomLighting} from '../home3d/lighting.mjs';
globalThis.HomeLayout=G;
function fixture({lowPower=false,count=12,rooms=3}={}){
 const scene=new T.Scene(),nodes=new Map(),layout={rooms:[],devices:[]},catalog={sourceReady:true,devices:[]};
 for(let i=0;i<rooms;i++){const room={id:'synthetic_room_'+i,spaceId:'synthetic_area_'+i,x:i*12,z:i*3,rotation:i*20,height:2.7,points:[{x:-4,z:-4},{x:4,z:-4},{x:4,z:4},{x:-4,z:4}]},group=new T.Group();group.position.set(room.x,i*.25,room.z);group.rotation.y=-room.rotation*Math.PI/180;scene.add(group);nodes.set(room.id,group);layout.rooms.push(room);}
 for(let i=0;i<count;i++){const room=layout.rooms[i%rooms],id='light.synthetic_'+i;layout.devices.push({entityId:id,roomId:room.id,x:-2+(i%3)*2,z:2,y:2.6,lighting:{type:i===count-1?'downlight':'ceiling',range:i===count-1?.45:1,intensity:1}});catalog.devices.push({entity_id:id,state:'on',attributes:{brightness:i===count-1?120:255,rgb_color:i%2?[80,120,255]:[255,180,100]}});}
 const effect=new RoomLighting(T,scene,G,{lowPower,reduced:true,realLights:true}),sync=()=>{effect.sync(layout,catalog,nodes);effect.tick(.1)};sync();return{scene,nodes,layout,catalog,effect,sync,close:()=>effect.dispose()};
}
const visibleIds=f=>new Set(f.effect.slots.filter(slot=>slot.visible).flatMap(slot=>slot.userData.sourceIds||[]));
test('all on sources keep local floor footprints beyond normal and low-power slot budgets',()=>{
 for(const lowPower of [false,true]){const f=fixture({lowPower});try{
  assert.equal(f.effect.slots.length,lowPower?3:6);assert.equal(f.effect.spotSlots.length,lowPower?1:2);assert.equal(visibleIds(f).size,12);
  const batch=f.effect.slots.at(-1);assert.equal(batch.userData.footprintBatch,true);assert.equal(batch.parent,f.scene);assert.equal(batch.material.opacity,.32);assert.ok(batch.material.color.equals(new T.Color(1,1,1)));
  const weak=batch.userData.sourceRecords.find(r=>r.id==='light.synthetic_11');assert.ok(weak&&weak.count>0,'weak entry source is retained despite remote floor centre');assert.ok(Array.from(batch.geometry.attributes.color.array.slice(weak.offset*3,(weak.offset+weak.count)*3)).some(v=>v>0));
  const ids=visibleIds(f);f.effect.setFocusRoom('synthetic_room_0');f.effect.tick(.1);assert.deepEqual(visibleIds(f),ids,'focus changes priority, never source authority');
 }finally{f.close();}}
});
test('overflow geometry is world transformed, settles, and removes off/stale sources',()=>{
 const f=fixture();try{const batch=f.effect.slots.at(-1),position=batch.geometry.attributes.position;
  for(const record of batch.userData.sourceRecords){const group=f.nodes.get(record.roomId);for(let i=record.offset;i<record.offset+record.count;i++){const p=new T.Vector3().fromBufferAttribute(position,i);group.worldToLocal(p);assert.ok(p.x>=-4.00001&&p.x<=4.00001&&p.z>=-4.00001&&p.z<=4.00001);assert.ok(Math.abs(p.y-.145)<1e-5);}}
  const geometry=batch.geometry,version=geometry.attributes.color.version;for(let i=0;i<100;i++)assert.equal(f.effect.tick(.1),false);assert.equal(batch.geometry,geometry);assert.equal(geometry.attributes.color.version,version);
  f.catalog.devices.at(-1).state='off';f.sync();assert.equal(visibleIds(f).has('light.synthetic_11'),false);
  f.catalog.sourceReady=false;f.sync();assert.equal(visibleIds(f).size,0);assert.equal(f.effect.slots.some(slot=>slot.visible),false);
 }finally{f.close();}
});
test('overflow obeys current room visibility without a material rescan',()=>{
 const f=fixture();try{const group=f.nodes.get('synthetic_room_2'),before=f.effect.rooms.get('synthetic_room_0').materialTargets;group.visible=false;f.effect.invalidateVisibility();f.effect.tick(.1);assert.equal([...visibleIds(f)].some(id=>Number(id.split('_').at(-1))%3===2),false);assert.equal(f.effect.rooms.get('synthetic_room_0').materialTargets,before);group.visible=true;f.effect.invalidateVisibility();f.effect.tick(.1);assert.equal(visibleIds(f).size,12);
 }finally{f.close();}
});
test('dense 600 circuits with twelve emitters retain every field with coarse bounded geometry and fixed draws',()=>{
 const f=fixture({lowPower:true,count:600,rooms:1});try{
  for(const placement of f.layout.devices){placement.x=0;placement.z=0;placement.appearance={type:'light',style:'recessed_row',lightCount:12,lightSpacing:.2};placement.lighting.range=.3;}
  f.sync();const batch=f.effect.slots.at(-1);assert.equal(f.effect.lightRows.length,7200);assert.equal(f.effect.slots.filter(slot=>slot.visible).length,3);assert.equal(batch.userData.batchSegments,4);assert.equal(new Set(f.effect.slots.flatMap(slot=>slot.userData.emitterKeys||[])).size,7200);assert.ok(batch.userData.sourceRecords.every(r=>r.count>0));assert.ok(batch.geometry.attributes.position.count<=7200*64);const vertices=batch.geometry.attributes.position.count;assert.ok(vertices>7200);assert.equal(f.effect.spotSlots.length,1);
 }finally{f.close();}
});
