import test from 'node:test';import assert from 'node:assert/strict';
import * as T from '../vendor/three/three.module.min.js';
import {createActorFigure,ACTOR_FIGURE_CACHE_KEY} from '../home3d/actor-figure.mjs';
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-6,`${a} ≈ ${b}`);
test('neutral standing figure has natural proportions, floor contact and one lightweight opaque-capable mesh',()=>{
 const cache=new Map(),material=new T.MeshStandardMaterial({color:'#9caeaf'}),{node,rig}=createActorFigure(T,{geometryCache:cache,material});
 const b=new T.Box3().setFromObject(node),s=b.getSize(new T.Vector3());near(b.min.y,0);near(b.max.y,1.68);assert.ok(s.x>.45&&s.x<.56);assert.ok(s.z<.3);assert.equal(node.scale.x,1);assert.equal(node.children.length,1);assert.equal(node.children[0].material,material);assert.equal(node.children[0].castShadow,false);assert.equal(node.children[0].receiveShadow,false);assert.equal(material.map,null);assert.equal(node.children[0].geometry.index.count%3,0);assert.ok(node.children[0].geometry.index.count/3<=1800);assert.deepEqual(rig.legs,[]);assert.deepEqual(rig.arms,[]);let lights=0;node.traverse(x=>{if(x.isLight)lights++;});assert.equal(lights,0);
 const geometry=node.children[0].geometry;for(const attr of Object.values(geometry.attributes))assert.ok(Array.from(attr.array).every(Number.isFinite));assert.ok(b.max.z>Math.abs(b.min.z),'feet project toward +Z');assert.equal(cache.get(ACTOR_FIGURE_CACHE_KEY),geometry);
});
test('actors share geometry while materials and disposal remain independently owned',()=>{
 const cache=new Map(),a=new T.MeshStandardMaterial(),b=new T.MeshStandardMaterial(),first=createActorFigure(T,{geometryCache:cache,material:a}),second=createActorFigure(T,{geometryCache:cache,material:b});assert.equal(cache.size,1);assert.equal(first.node.children[0].geometry,second.node.children[0].geometry);assert.notEqual(first.node.children[0].material,second.node.children[0].material);let disposed=0;const geometry=first.node.children[0].geometry;geometry.addEventListener('dispose',()=>disposed++);a.dispose();assert.equal(disposed,0);second.node.position.x=4;assert.equal(first.node.position.x,0);for(const value of cache.values())value.dispose();assert.equal(disposed,1);b.dispose();assert.throws(()=>createActorFigure(T,{material:a}),TypeError);
});

test('ankle cross-sections connect to feet and radial duplicate seams carry matching outward normals',()=>{
 const {node}=createActorFigure(T,{geometryCache:new Map(),material:new T.MeshStandardMaterial()});node.updateMatrixWorld(true);
 for(const x of [-.085,.085])for(const y of [.058,.060,.062,.066,.070,.074,.078]){const hits=new T.Raycaster(new T.Vector3(x,y,1),new T.Vector3(0,0,-1)).intersectObject(node,true);assert.ok(hits.length,`continuous ankle/foot section at ${x},${y}`);assert.ok(hits[0].point.z>0,'front-facing outer surface must be hit first');assert.ok(hits[0].face.normal.z>0,'limb winding points outward');}
 for(const sign of [-1,1])for(const [x,levels]of [[sign*.235,[.95,.96,.965,.97,.98]],[sign*.075,[.94,.96,.98,.99,1.01]]])for(const y of levels){const hits=new T.Raycaster(new T.Vector3(x,y,1),new T.Vector3(0,0,-1)).intersectObject(node,true);assert.ok(hits.length,`continuous wrist/hip section ${x}/${y}`);assert.ok(hits[0].face.normal.z>0);}
 for(const [x,y]of [[-.238,1.13],[.238,1.13],[-.084,.52],[.084,.52]]){const hits=new T.Raycaster(new T.Vector3(x,y,1),new T.Vector3(0,0,-1)).intersectObject(node,true);assert.ok(hits.length);assert.ok(hits[0].face.normal.z>0,`outward arm/leg at ${x}/${y}`);}
 const underside=new T.Raycaster(new T.Vector3(0,.2,0),new T.Vector3(0,1,0)).intersectObject(node,true);assert.ok(underside.length,'low view cannot see through open pelvis');assert.ok(underside[0].face.normal.y<0,'bottom cap faces outwards');
 const geometry=node.children[0].geometry,p=geometry.attributes.position,n=geometry.attributes.normal;let seamPairs=0;
 // Non-polar coincident vertices belong to the duplicated radial seam.
 for(let i=0;i<p.count;i++)for(let j=i+1;j<p.count;j++)if(Math.abs(p.getX(i)-p.getX(j))<1e-7&&Math.abs(p.getY(i)-p.getY(j))<1e-7&&Math.abs(p.getZ(i)-p.getZ(j))<1e-7&&Math.abs(p.getX(i))>.01){const a=new T.Vector3().fromBufferAttribute(n,i),b=new T.Vector3().fromBufferAttribute(n,j);assert.ok(a.distanceTo(b)<1e-5,`smooth seam ${i}/${j}`);seamPairs++;}
 assert.ok(seamPairs>20);
});
