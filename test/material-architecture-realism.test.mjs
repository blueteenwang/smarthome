import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from '../vendor/three/three.module.min.js';
import {createSurfaceMaterial} from '../home3d/surface-materials.mjs';
import {finishFurnitureCopy} from '../home3d/owlnest-furniture.mjs';
import {createRoomTrim,roomTrimSegments} from '../home3d/room-environment.mjs';
const room={id:'synthetic-room',points:[{x:-3,z:-2},{x:3,z:-2},{x:3,z:2},{x:-3,z:2}],openings:[{type:'door',wall:0,offset:.5,width:1},{type:'window',wall:1,offset:.5,width:1}]};
test('baseboard is one owned static mesh, preserves room bounds and leaves the door clear',()=>{
 const trim=createRoomTrim(THREE,room),segments=roomTrimSegments(room);assert.equal(trim.children.length,0);assert.equal(trim.castShadow,false);assert.equal(trim.receiveShadow,true);assert.equal(trim.material.metalness,0);assert.ok(trim.geometry.getAttribute('position').count<=256*72);
 const first=segments.filter(s=>s.wall===0);assert.equal(first.length,2);assert.ok(first[0].end<2.5);assert.ok(first[1].start>3.5);assert.equal(segments.filter(s=>s.wall===1).length,1,'high window should retain its skirting');
 const box=trim.geometry.boundingBox;assert.ok(box.min.x>=-3&&box.max.x<=3&&box.min.z>=-2&&box.max.z<=2);assert.ok(box.min.y>=.1119&&box.max.y<.2);assert.equal(trim.userData.roomId,room.id);let hit=0;trim.raycast({},[{push:()=>hit++}]);assert.equal(hit,0);trim.geometry.dispose();trim.material.dispose();
});
test('trim clears all floor openings and supports reversed winding without editing source',()=>{
 const original=JSON.stringify(room);for(const type of ['door','passage','sliding','glazing']){const r={...room,openings:[{wall:0,type,offset:.5,width:4}]};assert.equal(roomTrimSegments(r).filter(s=>s.wall===0).length,2);}
 const reverse={...room,points:[...room.points].reverse(),openings:[]};const mesh=createRoomTrim(THREE,reverse);assert.ok(mesh.geometry.boundingBox.min.x>=-3);assert.ok(mesh.geometry.boundingBox.max.z<=2);assert.equal(JSON.stringify(room),original);assert.equal(createRoomTrim(THREE,{points:[{x:0,z:0}]}),null);mesh.geometry.dispose();mesh.material.dispose();
});
test('concave room trim stays inside the real polygon in either winding',()=>{
 const polygon=[{x:0,z:0},{x:4,z:0},{x:4,z:1},{x:1,z:1},{x:1,z:4},{x:0,z:4}];
 const inside=(x,z)=>x>=0&&z>=0&&x<=4&&z<=4&&(x<=1||z<=1);
 for(const points of [polygon,[...polygon].reverse()]){
  const mesh=createRoomTrim(THREE,{...room,points,openings:[]});const p=mesh.geometry.getAttribute('position');
  for(let i=0;i<p.count;i++)assert.ok(inside(p.getX(i),p.getZ(i)),`trim corner ${p.getX(i)}, ${p.getZ(i)}`);
  mesh.geometry.dispose();mesh.material.dispose();
 }
});
test('independent furniture finish preserves physical bounds, template materials and metal targets',()=>{
 const copy=new THREE.Group(),fabric=new THREE.MeshStandardMaterial({name:'carpetBlue',color:'#929599'}),metal=new THREE.MeshStandardMaterial({name:'metal',metalness:.7});
 const geometry=new THREE.BoxGeometry(1,.4,.6),seat=new THREE.Mesh(geometry,fabric),leg=new THREE.Mesh(geometry,metal);copy.add(seat,leg);copy.scale.set(2,1.5,1.2);copy.updateMatrixWorld(true);const before=new THREE.Box3().setFromObject(copy),sourceUv=geometry.getAttribute('uv').array.slice();
 finishFurnitureCopy(copy);const after=new THREE.Box3().setFromObject(copy);assert.deepEqual(after.min.toArray(),before.min.toArray());assert.deepEqual(after.max.toArray(),before.max.toArray());assert.ok(seat.material.isMeshPhysicalMaterial);assert.equal(seat.material.color.getHexString(),'929599');assert.equal(seat.material.userData.surface.textureSize,128);assert.equal(leg.material,metal);assert.equal(leg.geometry,geometry);assert.deepEqual(geometry.getAttribute('uv').array,sourceUv);assert.notEqual(seat.geometry,geometry);assert.equal(seat.material.userData.metricProjection,true);
 const material=seat.material,g=seat.geometry;finishFurnitureCopy(copy);assert.equal(seat.material,material);assert.equal(seat.geometry,g);assert.ok([...seat.geometry.getAttribute('uv').array].every(Number.isFinite));seat.material.dispose();seat.geometry.dispose();metal.dispose();geometry.dispose();
});
test('overview finishes use bounded 128px maps with independent disposal and correct color spaces',()=>{
 const prior=globalThis.document;globalThis.document={createElement:()=>({getContext:()=>({createImageData:(w,h)=>({data:new Uint8ClampedArray(w*h*4)}),putImageData(){}})})};
 try{const m=createSurfaceMaterial(THREE,{surface:'wood',textureSize:128});let released=0;for(const t of [m.map,m.roughnessMap,m.bumpMap]){assert.equal(t.image.width,128);assert.equal(t.image.height,128);t.addEventListener('dispose',()=>released++);}assert.equal(m.map.colorSpace,THREE.SRGBColorSpace);assert.equal(m.roughnessMap.colorSpace,THREE.NoColorSpace);m.dispose();m.dispose();assert.equal(released,3);assert.throws(()=>createSurfaceMaterial(THREE,{textureSize:1024}),RangeError);}finally{if(prior===undefined)delete globalThis.document;else globalThis.document=prior;}
});
test('wood tabletop grain follows its long measured axis rather than stretching across the short edge',()=>{
 const root=new THREE.Group(),mesh=new THREE.Mesh(new THREE.BoxGeometry(2.4,.1,.8),new THREE.MeshStandardMaterial({name:'wood'}));root.add(mesh);finishFurnitureCopy(root);
 const p=mesh.geometry.getAttribute('position'),n=mesh.geometry.getAttribute('normal'),uv=mesh.geometry.getAttribute('uv');
 for(let i=0;i<p.count;i++)if(n.getY(i)>.9){assert.ok(Math.abs(uv.getX(i)-p.getZ(i))<1e-6);assert.ok(Math.abs(uv.getY(i)-p.getX(i))<1e-6);}
 mesh.geometry.dispose();mesh.material.dispose();
});
