import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from '../vendor/three/three.module.min.js';
import {ContactShadows} from '../home3d/room-environment.mjs';
function fixture(){
 const parent=new THREE.Group();parent.rotation.y=.73;parent.position.set(12,0,-8);
 const furniture=new THREE.Group();furniture.userData={roomId:'synthetic',key:'sofa'};furniture.position.set(.7,0,-.4);parent.add(furniture);
 const body=new THREE.Mesh(new THREE.BoxGeometry(2,1,1),new THREE.MeshBasicMaterial());body.position.y=.61;furniture.add(body);
 const points=[{x:-2,z:-2},{x:2,z:-2},{x:2,z:0},{x:0,z:0},{x:0,z:2},{x:-2,z:2}],layout={rooms:[{id:'synthetic',points}]};
 const contacts=new ContactShadows(THREE);contacts.rebuild(layout,new Map([['synthetic',parent]]),new Map([['sofa',furniture]]));
 return{parent,furniture,body,contacts,layout,row:contacts.rooms[0]};
}
test('independent: translated rotated concave room clips contact geometry and does not intercept selection',()=>{
 const f=fixture(),p=f.row.rows[0].footprint;
 assert.ok(Math.abs(p.x-.7)<1e-9&&Math.abs(p.y+.4)<1e-9);assert.ok(Math.abs(p.z-1.08)<1e-9&&Math.abs(p.w-.58)<1e-9);
 const unindexed=f.row.mesh.geometry.toNonIndexed(),pos=unindexed.getAttribute('position');let area=0;
 for(let i=0;i<pos.count;i+=3){const a=new THREE.Vector2(pos.getX(i),pos.getY(i)),b=new THREE.Vector2(pos.getX(i+1),pos.getY(i+1)),c=new THREE.Vector2(pos.getX(i+2),pos.getY(i+2));area+=Math.abs(b.clone().sub(a).cross(c.clone().sub(a)))/2;}
 unindexed.dispose();assert.ok(Math.abs(area-12)<1e-6,'contact plane must use L polygon rather than rectangular room bounds');
 assert.equal(f.row.mesh.position.y,.114);assert.equal(f.row.mesh.material.depthTest,true);assert.equal(f.row.mesh.material.depthWrite,false);assert.equal(f.row.mesh.userData.roomSurface,undefined);
 const intersections=[];f.row.mesh.raycast(new THREE.Raycaster(),intersections);assert.equal(intersections.length,0);f.contacts.dispose();
});
test('independent: stable contact frames do not traverse furniture geometry; moved root updates footprint once',()=>{
 const f=fixture(),old=f.furniture.traverseVisible;let traversals=0;
 f.furniture.traverseVisible=function(fn){traversals++;return old.call(this,fn);};
 const before=f.row.rows[0].footprint.clone();
 for(let i=0;i<30;i++)assert.equal(f.contacts.update(),false);assert.equal(traversals,0);
 f.furniture.position.x+=.5;assert.equal(f.contacts.update(),true);assert.equal(traversals,1);assert.ok(Math.abs(f.row.rows[0].footprint.x-before.x-.5)<1e-9);
 assert.equal(f.contacts.update(),false);assert.equal(traversals,1);f.contacts.dispose();
});
test('independent: rebuild releases replaced resources and removal is idempotent without changing source facts',()=>{
 const f=fixture(),before=JSON.stringify(f.layout);let released=0;
 f.row.material.addEventListener('dispose',()=>released++);f.row.mesh.geometry.addEventListener('dispose',()=>released++);
 f.contacts.rebuild(f.layout,new Map([['synthetic',f.parent]]),new Map([['sofa',f.furniture]]));assert.equal(released,2);assert.equal(f.row.mesh.parent,null);
 assert.equal(f.parent.children.filter(n=>n.userData.contactShadow).length,1);assert.equal(JSON.stringify(f.layout),before);
 f.contacts.dispose();f.contacts.dispose();assert.equal(f.parent.children.filter(n=>n.userData.contactShadow).length,0);
});

test('independent: late asynchronous invalidation after disposal never recreates GPU resources',()=>{const f=fixture();f.contacts.dispose();f.contacts.invalidate();assert.equal(f.contacts.update(),false);assert.equal(f.contacts.rooms.length,0);assert.equal(f.parent.children.filter(n=>n.userData.contactShadow).length,0);});
test('independent: batched furniture bounds include instance transforms rather than prototype geometry',()=>{
 const parent=new THREE.Group(),furniture=new THREE.Group();furniture.userData={roomId:'synthetic',key:'cabinet'};parent.add(furniture);
 const instanced=new THREE.InstancedMesh(new THREE.BoxGeometry(1,1,1),new THREE.MeshBasicMaterial(),2);
 instanced.setMatrixAt(0,new THREE.Matrix4().makeTranslation(1,.61,0));instanced.setMatrixAt(1,new THREE.Matrix4().makeTranslation(3,.61,0));furniture.add(instanced);
 const contacts=new ContactShadows(THREE);contacts.rebuild({rooms:[{id:'synthetic',points:[{x:-5,z:-3},{x:5,z:-3},{x:5,z:3},{x:-5,z:3}]}]},new Map([['synthetic',parent]]),new Map([['cabinet',furniture]]));
 const p=contacts.rooms[0].rows[0].footprint;assert.ok(Math.abs(p.x-2)<1e-9);assert.ok(Math.abs(p.z-1.58)<1e-9);contacts.dispose();
});
