import test from 'node:test';
import assert from 'node:assert/strict';
import {performance} from 'node:perf_hooks';
import * as THREE from '../vendor/three/three.module.min.js';
import G from '../home-layout-model.js';
import {RoomLighting} from '../home3d/lighting.mjs';
globalThis.HomeLayout=G;
function fixture(t,{lowPower=false,count=lowPower?4:7,perRoom=1}={}) {
  const scene=new THREE.Scene(),nodes=new Map(),floors=[],rooms=[],devices=[],placements=[];
  for(let i=0;i<count;i++) {
    const id='synthetic_room_'+i,group=new THREE.Group();group.position.x=i*10;
    const floor=new THREE.Mesh(new THREE.PlaneGeometry(4,4),new THREE.MeshStandardMaterial({color:0xffffff}));
    floor.position.set(2,0,2);floor.userData.roomSurface=true;group.add(floor);scene.add(group);
    nodes.set(id,group);floors.push(floor);
    rooms.push({id,spaceId:'synthetic_area_'+i,x:i*10,z:0,rotation:0,height:2.7,
      points:[{x:0,z:0},{x:4,z:0},{x:4,z:4},{x:0,z:4}]});
    for(let j=0;j<perRoom;j++) {
      const entityId=`light.synthetic_${i}_${j}`;
      devices.push({entity_id:entityId,state:'on',space:{id:'synthetic_area_'+i},
        attributes:{friendly_name:'Synthetic ceiling light',brightness:255}});
      placements.push({entityId,roomId:id,x:2,z:2,y:2.6});
    }
  }
  const effect=new RoomLighting(THREE,scene,G,{reduced:true,lowPower}),layout={rooms,devices:placements};
  function sync(catalog=devices) {effect.sync(layout,{devices:catalog},nodes);effect.tick(.1);}
  t.after(()=>{effect.dispose();floors.forEach(f=>{f.geometry.dispose();f.material.dispose();});});
  return{scene,nodes,floors,rooms,devices,placements,effect,layout,sync};
}
for(const lowPower of [true,false])test(`every lit room changes material brightness beyond the fixed footprint budget (lowPower=${lowPower})`,t=>{
  const f=fixture(t,{lowPower});f.sync();const on=f.floors.map(floor=>floor.material.color.r);
  assert.equal(f.effect.slots.length,lowPower?3:6);
  assert.equal(f.effect.slots.filter(slot=>slot.visible).length,f.effect.slots.length);
  assert.ok(f.effect.slots.every(slot=>!slot.isLight));
  f.sync(f.devices.map(device=>({...device,state:'off'})));
  const off=f.floors.map(floor=>floor.material.color.r);
  on.forEach((value,i)=>assert.ok(value>off[i]+.2,`room ${i}: on ${value}, off ${off[i]}`));
  assert.ok(f.effect.slots.every(slot=>!slot.visible));
});
test('a light outside the footprint budget retains its own range, type and actual brightness response',t=>{
  const f=fixture(t,{lowPower:true}),last=f.devices.at(-1),placement=f.placements.at(-1),floor=f.floors.at(-1);
  const read=(attributes,lighting={})=>{placement.lighting=lighting;f.sync(f.devices.map(d=>d===last?{...d,attributes:{...d.attributes,...attributes}}:d));return floor.material.color.r;};
  const main=read({brightness:255}),dim=read({brightness:64});assert.ok(main>dim);
  const desk=read({brightness:255},{type:'desk'});assert.ok(main>desk);
  placement.x=0;placement.z=0;
  const short=read({brightness:255},{type:'ceiling',range:.3}),wide=read({brightness:255},{type:'ceiling',range:8});assert.ok(wide>short);
  assert.equal(f.effect.slots.length,3);
});
test('existing maximum catalog spread over sixty rooms remains CPU-bounded with unchanged GPU resources',t=>{
  const f=fixture(t,{lowPower:true,count:60,perRoom:20}),started=performance.now();f.sync();
  const syncMs=performance.now()-started,tickStarted=performance.now();
  for(let i=0;i<10;i++)f.effect.tick(.1);
  const tickMs=(performance.now()-tickStarted)/10;
  assert.equal(f.effect.channels.size,1200);assert.equal(f.effect.slots.length,3);
  assert.ok(f.floors.every(floor=>floor.material.color.r>.9&&floor.material.color.r<=1));
  assert.equal(f.scene.children.filter(node=>node.isLight).length,0);
  console.log(JSON.stringify({case:'60 rooms / 1200 lights / 60 surfaces',syncMs,tickMeanMs:tickMs,gpuSlots:3}));
});
test('a concentrated 1200-source room keeps material response clamped with a fixed footprint pool',t=>{
  const f=fixture(t,{lowPower:false,count:1,perRoom:1200}),group=f.nodes.get(f.rooms[0].id),extra=[];
  for(let i=0;i<199;i++){
    const mesh=new THREE.Mesh(new THREE.BoxGeometry(.1,.1,.1),new THREE.MeshStandardMaterial({color:0xffffff}));
    mesh.position.set(2,0,2);group.add(mesh);extra.push(mesh);
  }
  t.after(()=>extra.forEach(mesh=>{mesh.geometry.dispose();mesh.material.dispose();}));
  const started=performance.now();f.sync();
  const syncMs=performance.now()-started,tickStarted=performance.now();
  for(let i=0;i<5;i++)f.effect.tick(.1);
  const tickMs=(performance.now()-tickStarted)/5;
  assert.equal(f.effect.channels.size,1200);assert.equal(f.effect.slots.length,6);
  assert.ok([f.floors[0],...extra].every(mesh=>mesh.material.color.r>.9&&mesh.material.color.r<=1));
  console.log(JSON.stringify({case:'1 room / 1200 lights / 200 surfaces',syncMs,tickMeanMs:tickMs,gpuSlots:6,
    maximumFieldEvaluationsPerFrame:1200*200}));
});
