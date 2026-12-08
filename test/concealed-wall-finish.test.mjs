import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from '../vendor/three/three.module.min.js';
import {concealedWallFinishPlan,createConcealedWallFinish} from '../home3d/concealed-wall-finish.mjs';
const opening={type:'door',finish:'concealed',offset:.2,width:.85,height:2.5};
const options={length:5,height:2.7,openings:[opening,{type:'passage',offset:.75,width:1,height:2.7}]};
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-5,`${a} ≈ ${b}`);
const dispose=g=>{const resources=new Set();g.traverse(n=>{if(n.geometry)resources.add(n.geometry);if(n.material)resources.add(n.material)});for(const resource of resources)resource.dispose()};

test('veneer preserves source topology, real openings and door dimensions',()=>{
 const before=structuredClone(options),patches=concealedWallFinishPlan(options),doors=patches.filter(p=>p.kind==='door');
 assert.deepEqual(options,before);assert.equal(doors.length,1);near(doors[0].start,.575);near(doors[0].end,1.425);near(doors[0].top,2.5);
 for(const p of patches){assert.ok(p.start>=0&&p.end<=5&&p.bottom>=0&&p.top<=2.7);assert.ok(!(p.start<4.25&&p.end>3.25));}
 assert.ok(patches.some(p=>p.kind==='wall'&&p.start===.575&&p.bottom===2.5));
 assert.deepEqual(concealedWallFinishPlan({...options,openings:[{...opening,finish:undefined}]}),[]);
});

test('both room faces share their wall clipping plane across continuous finish and leaf',()=>{
 for(const face of [-1,1]){
  const plane=new THREE.Plane(new THREE.Vector3(0,-1,0),.42),group=createConcealedWallFinish(THREE,{...options,face,clippingPlane:plane});
  try{
   assert.equal(group.children.length,3);
   for(const child of group.children){assert.equal(child.material.clippingPlanes[0],plane);assert.equal(child.material.clipShadows,true);assert.equal(child.material.map,null);}
   const box=new THREE.Box3().setFromObject(group);near(box.min.x,0);near(box.max.x,5);near(box.min.y,0);near(box.max.y,2.7);
   assert.ok(face===1?box.min.z>=.055-1e-6:box.max.z<=-.055+1e-6);
   group.updateMatrixWorld(true);
   const rayAt=(x,y)=>new THREE.Raycaster(new THREE.Vector3(x,y,face),new THREE.Vector3(0,0,-face)).intersectObjects(group.children);
   assert.equal(rayAt(3.75,1).length,0);assert.ok(rayAt(1,1).length>0);assert.ok(rayAt(2,1).length>0);
   const counts=new Map();for(const child of group.children)for(const resource of [child.geometry,child.material]){counts.set(resource,0);resource.addEventListener('dispose',()=>counts.set(resource,counts.get(resource)+1));}
   dispose(group);for(const count of counts.values())assert.equal(count,1);
  }catch(error){dispose(group);throw error;}
 }
});

test('veneer cuts raised measured windows at their real sill and top while preserving native projected bottom',()=>{for(const source of [{type:'window',sill:.93,height:1.5},{type:'window',bottom:.93,height:1.5}]){const patches=concealedWallFinishPlan({length:5,height:2.7,openings:[opening,{...source,offset:.75,width:1}]});const strip=patches.filter(p=>p.kind==='wall'&&p.start===3.25&&p.end===4.25);assert.equal(strip.length,2);near(strip[0].bottom,0);near(strip[0].top,.93);near(strip[1].bottom,2.43);near(strip[1].top,2.7);}assert.throws(()=>concealedWallFinishPlan({...options,openings:[opening,{type:'window',offset:.75,width:1,sill:'0.93',height:1.5}]}),/Invalid/);});
