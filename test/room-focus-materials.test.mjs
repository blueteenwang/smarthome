import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from '../vendor/three/three.module.min.js';
import Layout from '../home-layout-model.js';
import {RoomLighting} from '../home3d/lighting.mjs';
const closeColor=(a,b)=>['r','g','b'].every(c=>Math.abs(a[c]-b[c])<1e-12);
function fixture({on=false,instances=false}={}){
 const scene=new THREE.Scene(),shared=new THREE.MeshStandardMaterial({color:'#b39c7d'}),geometry=new THREE.BoxGeometry(1,.1,1),nodes=new Map(),meshes=[],groups=[];
 const rooms=['a','b'].map((id,i)=>({id,spaceId:'synthetic-'+id,x:i*5,z:0,rotation:0,height:2.7,points:[{x:-2,z:-2},{x:2,z:-2},{x:2,z:2},{x:-2,z:2}]}));
 let traversals=0;for(const room of rooms){const group=new THREE.Group();group.position.x=room.x;const traverse=group.traverse.bind(group);group.traverse=f=>{traversals++;return traverse(f)};scene.add(group);nodes.set(room.id,group);groups.push(group);
 const mesh=instances?new THREE.InstancedMesh(geometry,shared,2):new THREE.Mesh(geometry,shared);mesh.userData.roomSurface=true;if(instances){mesh.userData.lightingInstances=true;mesh.setMatrixAt(0,new THREE.Matrix4());mesh.setMatrixAt(1,new THREE.Matrix4().makeTranslation(.6,0,0));}group.add(mesh);meshes.push(mesh);}
 const deviceMaterial=new THREE.MeshStandardMaterial({color:'#112244'}),deviceRoot=new THREE.Group(),deviceMesh=new THREE.Mesh(geometry,deviceMaterial);deviceRoot.userData.type='device';deviceRoot.add(deviceMesh);groups[1].add(deviceRoot);
 const catalog={devices:[{entity_id:'light.synthetic_focus',state:on?'on':'off',space:{id:'synthetic-a'},attributes:{brightness:180}}]},layout={rooms,devices:[{entityId:'light.synthetic_focus',roomId:'a',x:0,z:0,y:2.4}]};
 const effect=new RoomLighting(THREE,scene,Layout,{reduced:true,lowPower:true,realLights:true});effect.sync(layout,catalog,nodes);effect.tick(.05);
 return {effect,layout,catalog,nodes,meshes,shared,deviceMesh,deviceMaterial,traversals:()=>traversals,close(){effect.dispose();shared.dispose();deviceMaterial.dispose();geometry.dispose()}};
}
test('room emphasis is reversible and shares cached isolated static materials without altering device state',()=>{
 const f=fixture(),before=f.meshes.map(m=>m.material.color.clone()),materials=f.meshes.map(m=>m.material),original=f.shared.color.clone(),count=f.traversals();
 f.effect.setFocusRoom('a');f.effect.tick(.05);assert.equal(f.meshes[0].material,materials[0]);assert.equal(f.meshes[1].material,materials[1]);assert.ok(closeColor(f.meshes[0].material.color,before[0].clone().multiplyScalar(1.04)));assert.ok(closeColor(f.meshes[1].material.color,before[1].clone().multiplyScalar(.82)));
 assert.ok(f.shared.color.equals(original));assert.equal(f.deviceMesh.material,f.deviceMaterial);assert.equal(f.effect.channels.size,0);assert.equal(f.effect.spotSlots[0].intensity,0);assert.equal(f.catalog.devices[0].state,'off');assert.equal(f.traversals(),count);
 for(let i=0;i<60;i++)f.effect.tick(.1);assert.equal(f.traversals(),count);
 f.effect.setFocusRoom('b');f.effect.tick(.05);assert.ok(closeColor(f.meshes[0].material.color,before[0].clone().multiplyScalar(.82)));
 f.effect.setFocusRoom(null);f.effect.tick(.05);f.meshes.forEach((m,i)=>assert.ok(m.material.color.equals(before[i])));f.close();
});
test('selection keeps observed light energy and actual lamp slots unchanged; a removed room restores normal tint',()=>{
 const f=fixture({on:true}),channel=[...f.effect.channels.values()][0],energy=channel.current,intensity=f.effect.spotSlots[0].intensity;
 f.effect.setFocusRoom('b');f.effect.tick(.1);assert.equal([...f.effect.channels.values()][0].current,energy);assert.equal(f.effect.spotSlots[0].intensity,intensity);
 f.effect.setFocusRoom('removed');f.effect.tick(.1);assert.equal(f.effect.selectionRoomId,null);assert.equal(f.catalog.devices[0].state,'on');f.close();
});
test('instanced furniture receives one emphasis factor and restores original colors on clear and disposal',()=>{
 const f=fixture({instances:true}),mesh=f.meshes[1],base=mesh.instanceColor.array.slice();f.effect.setFocusRoom('a');f.effect.tick(.1);
 for(let i=0;i<base.length;i++)assert.equal(mesh.instanceColor.array[i],Math.fround(base[i]*.82));
 f.effect.setFocusRoom(null);f.effect.tick(.1);assert.deepEqual(mesh.instanceColor.array,base);f.close();assert.equal(mesh.material,f.shared);
});
