import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from '../vendor/three/three.module.min.js';
import Model from '../home-layout-model.js';
import {RoomLighting} from '../home3d/lighting.mjs';
globalThis.HomeLayout=Model;
function fixture({reduced=true,on=false,lowPower=false}={}){
 const room={id:'demo',spaceId:'demo-area',x:0,z:0,height:2.7,rotation:0,points:[{x:-2,z:-2},{x:2,z:-2},{x:2,z:2},{x:-2,z:2}]};
 const layout={rooms:[room],devices:[{entityId:'light.demo',roomId:room.id,x:0,z:0,y:2.4}]},group=new THREE.Group(),scene=new THREE.Scene();scene.add(group);
 const geometry=new THREE.BoxGeometry(.3,.3,.3),original=new THREE.MeshStandardMaterial({color:0xffffff}),mesh=new THREE.Mesh(geometry,original);mesh.userData.roomSurface=true;group.add(mesh);
 let traversals=0,bounds=0,inside=0;const traverse=group.traverse.bind(group),compute=geometry.computeBoundingBox.bind(geometry);group.traverse=(cb)=>{traversals++;return traverse(cb)};geometry.computeBoundingBox=()=>{bounds++;return compute()};
 const effect=new RoomLighting(THREE,scene,{...Model,inside(...args){inside++;return Model.inside(...args)}},{reduced,lowPower}),nodes=new Map([[room.id,group]]);
 const catalog=(state=on?'on':'off',attrs={})=>({devices:[{entity_id:'light.demo',state,space:{id:'demo-area'},attributes:{friendly_name:'Example ceiling light',...attrs}}]});
 return {room,layout,group,scene,geometry,original,mesh,effect,nodes,catalog,counts:()=>({traversals,bounds,inside}),close(){effect.dispose();geometry.dispose();original.dispose();}};
}

function batch(f){
 const mesh=new THREE.InstancedMesh(new THREE.BoxGeometry(.1,1,.1),new THREE.MeshStandardMaterial({color:0xcccccc}),2);
 mesh.userData.lightingInstances=true;
 mesh.setMatrixAt(0,new THREE.Matrix4().makeTranslation(0,0,0));mesh.setMatrixAt(1,new THREE.Matrix4().makeTranslation(1.8,0,1.8));
 mesh.setColorAt(0,new THREE.Color(.8,.6,.4));mesh.setColorAt(1,new THREE.Color(.8,.6,.4));f.group.add(mesh);return mesh;
}
test('instance samples preserve spatial light differences, base colors and stable buffer versions',()=>{
 const f=fixture({on:true}),mesh=batch(f),original=mesh.material;
 f.effect.sync(f.layout,f.catalog('on'),f.nodes);f.effect.tick(.1);
 assert.notEqual(mesh.instanceColor.array[0],mesh.instanceColor.array[3]);
 assert.ok(mesh.material.color.equals(original.color));
 const values=Array.from(mesh.instanceColor.array),version=mesh.instanceColor.version;
 for(let i=0;i<20;i++){f.effect.invalidateMaterials();f.effect.tick(.1);}
 assert.deepEqual(Array.from(mesh.instanceColor.array),values);assert.equal(mesh.instanceColor.version,version);
 f.effect.dispose();assert.ok(Math.abs(mesh.instanceColor.array[0]-.8)<1e-6);mesh.geometry.dispose();original.dispose();f.geometry.dispose();f.original.dispose();
});
test('instance invalidation refreshes transformed centers and detached or disposed batches stay untouched',()=>{
 const f=fixture({on:true}),mesh=batch(f);f.effect.sync(f.layout,f.catalog('on'),f.nodes);f.effect.tick(.1);
 const targets=()=>f.effect.rooms.get('demo').materialTargets.find(t=>t.node===mesh);
 assert.equal(targets().instances[0].x,0);mesh.setMatrixAt(0,new THREE.Matrix4().makeTranslation(1,0,0));mesh.position.x=.2;
 f.effect.invalidateMaterials();f.effect.tick(.1);assert.ok(Math.abs(targets().instances[0].x-1.2)<1e-6);
 const values=Array.from(mesh.instanceColor.array);mesh.material.dispose();f.effect.sync(f.layout,f.catalog('off'),f.nodes);f.effect.tick(.1);assert.deepEqual(Array.from(mesh.instanceColor.array),values);
 f.group.remove(mesh);f.effect.invalidateMaterials();f.effect.tick(.1);assert.deepEqual(Array.from(mesh.instanceColor.array),values);f.close();mesh.geometry.dispose();
});
test('instance fade reaches OFF without cumulative color loss and device batches are excluded',()=>{
 const f=fixture({reduced:false,on:true}),mesh=batch(f),device=batch(f);device.userData.type='device';const untouched=Array.from(device.instanceColor.array);
 f.effect.sync(f.layout,f.catalog('on'),f.nodes);for(let i=0;i<50;i++)f.effect.tick(.1);
 f.effect.sync(f.layout,f.catalog('off'),f.nodes);for(let i=0;i<10;i++)f.effect.tick(.1);
 assert.ok(Math.abs(mesh.instanceColor.array[0]-.8*.22)<1e-6);assert.deepEqual(Array.from(device.instanceColor.array),untouched);assert.equal(f.effect.channels.size,0);
 f.close();mesh.geometry.dispose();device.geometry.dispose();device.material.dispose();
});
