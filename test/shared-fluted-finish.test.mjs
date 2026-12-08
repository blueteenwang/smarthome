import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from '../vendor/three/three.module.min.js';
import {MEDIA_WALL,createMediaWall} from '../home3d/media-wall.mjs';
import {createConcealedWallFinish} from '../home3d/concealed-wall-finish.mjs';
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-5,`${a} ≈ ${b}`);
const dispose=root=>{const resources=new Set();root.traverse(n=>{if(n.geometry)resources.add(n.geometry);if(n.material)resources.add(n.material)});for(const resource of resources)resource.dispose()};
// Both renderers merge non-indexed boxes. Inspect complete ribs independently of
// clipped edge ribs; each retained box contributes 12 triangles / 36 vertices.
function boxes(mesh){
 const p=mesh.geometry.attributes.position,out=[];
 for(let start=0;start<p.count;start+=36){const b=new THREE.Box3();for(let i=start;i<Math.min(start+36,p.count);i++)b.expandByPoint(new THREE.Vector3(p.getX(i),p.getY(i),p.getZ(i)));out.push(b);}
 return out;
}
const door=()=>createConcealedWallFinish(THREE,{length:5,height:2.7,openings:[{type:'sliding',finish:'concealed',panels:2,offset:.22,width:1.6,height:2.6}]});

test('wood sliding finish and both media-wall modes share the fine brown fluted finish',()=>{
 const finish=door();try{
  const doorRibs=finish.getObjectByName('continuous_wood_flutes'),doorBoxes=boxes(doorRibs).filter(b=>Math.abs(b.getSize(new THREE.Vector3()).x-.034)<1e-5&&b.min.y<.01).sort((a,b)=>a.min.x-b.min.x);
  for(const fullStone of [false,true]){
   const wall=createMediaWall(THREE,{fullStone});try{
    const ribs=wall.getObjectByName('lower_vertical_flutes');
    for(const material of [ribs.material,doorRibs.material]){assert.equal(material.color.getHexString(),'685b4c');near(material.roughness,.74);near(material.metalness,0);assert.equal(material.map,null);}
    assert.equal(wall.getObjectByName('floor_console').material.color.getHexString(),'44474a');
    const backingBounds=new THREE.Box3().setFromObject(wall.getObjectByName('lower_flute_backing')),ribBounds=new THREE.Box3().setFromObject(ribs);near(backingBounds.min.z-ribBounds.min.z,.002);
    const doorBaseBounds=new THREE.Box3().setFromObject(finish.getObjectByName('continuous_wood_veneer')),doorRibBounds=new THREE.Box3().setFromObject(doorRibs);near(doorRibBounds.max.z-doorBaseBounds.max.z,.002);
    const lowerBoxes=boxes(ribs).filter(b=>Math.abs(b.getSize(new THREE.Vector3()).x-.034)<1e-5).sort((a,b)=>a.min.x-b.min.x);
    assert.ok(lowerBoxes.length>40);assert.ok(doorBoxes.length>40);
    for(const list of [lowerBoxes,doorBoxes]){
     near(list[0].getSize(new THREE.Vector3()).z,.002);
     const deltas=list.slice(1).map((b,i)=>b.min.x-list[i].min.x).filter(d=>d<.06);assert.ok(deltas.length>30);for(const delta of deltas)near(delta,.048);
    }
    const bounds=new THREE.Box3().setFromObject(wall),size=bounds.getSize(new THREE.Vector3());near(size.x,MEDIA_WALL.width);near(size.y,MEDIA_WALL.height);near(size.z,MEDIA_WALL.depth);near(bounds.min.y,0);
    wall.scale.x=3.55/3.8;wall.rotation.y=Math.PI/2;wall.position.set(4,.12,2);
    const placed=new THREE.Box3().setFromObject(wall),placedSize=placed.getSize(new THREE.Vector3());near(placedSize.x,.42);near(placedSize.z,3.55);near(placed.min.y,.12);near(placed.max.y,2.62);
    // Furniture resizing also scales flute pitch; equal nominal profiles do
    // not imply equal physical pitch after independent placement transforms.
    near(.048*wall.scale.x,.044842105263157894);
   }finally{dispose(wall)}
  }
 }finally{dispose(finish)}
});

test('shared finish parameters do not share resource ownership between scene objects',()=>{
 const roots=[door(),createMediaWall(THREE),createMediaWall(THREE,{fullStone:true})],seen=new Set(),counts=new Map();
 for(const root of roots){const owned=new Set();root.traverse(n=>{if(n.geometry)owned.add(n.geometry);if(n.material)owned.add(n.material)});for(const resource of owned){assert.ok(!seen.has(resource));seen.add(resource);counts.set(resource,0);resource.addEventListener('dispose',()=>counts.set(resource,counts.get(resource)+1));}}
 for(const root of roots)dispose(root);for(const count of counts.values())assert.equal(count,1);
});

test('door and media-wall groove valleys share a darker finish without emissive paint or extra lights',()=>{
 const finish=door(),doorBase=finish.getObjectByName('continuous_wood_veneer').material,doorRib=finish.getObjectByName('continuous_wood_flutes').material;
 try{
  for(const fullStone of [false,true]){
   const wall=createMediaWall(THREE,{fullStone});try{
    const base=wall.getObjectByName('lower_flute_backing').material,rib=wall.getObjectByName('lower_vertical_flutes').material;
    assert.equal(base.color.getHexString(),doorBase.color.getHexString());assert.equal(rib.color.getHexString(),doorRib.color.getHexString());assert.notEqual(base.color.getHexString(),rib.color.getHexString());
    for(const [valley,raised] of [[base,rib],[doorBase,doorRib]]){
     for(const channel of ['r','g','b']){assert.ok(valley.color[channel]<raised.color[channel]);near(valley.color[channel]/raised.color[channel],.58);}
     for(const material of [valley,raised]){near(material.roughness,.74);near(material.metalness,0);assert.equal(material.map,null);assert.equal(material.emissive.getHex(),0);}
    }
    for(const root of [finish,wall])root.traverse(node=>assert.ok(!node.isLight));
   }finally{dispose(wall)}
  }
 }finally{dispose(finish)}
});
