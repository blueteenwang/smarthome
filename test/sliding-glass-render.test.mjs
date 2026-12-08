import {wallSectionMeshes,sharedOpeningShift} from '../home3d/shared-wall-render.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import * as THREE from '../vendor/three/three.module.min.js';
import G from '../home-layout-model.js';
import {openingCutawayHeight,OwlnestScene,slidingGlassOpening} from '../home3d/owlnest-scene.mjs';
import {toOwlnestPlan,slidingOpeningHeight} from '../home3d/owlnest-adapter.mjs';
import {addLayoutOpening} from '../home3d/opening-model.mjs';
const room=(id,z=0,height=2.9)=>({id,name:'虚构空间',spaceId:null,x:0,z,rotation:0,height,color:'#556677',points:[{x:0,z:0},{x:6,z:0},{x:6,z:4},{x:0,z:4}],openings:[],decor:{kind:'none'}});
const disposeTree=group=>{const resources=new Set();group.traverse(n=>{if(n.geometry)resources.add(n.geometry);for(const m of [n.material].flat().filter(Boolean))resources.add(m);});for(const r of resources)r.dispose();};
const source=fs.readFileSync(new URL('../home3d/scene.mjs',import.meta.url),'utf8').replace(/^import[\s\S]*?;\n/gm,'').replace('export class HomeScene','class HomeScene');
const Scene=vm.runInNewContext(source+'\nHomeScene',{THREE,wallSectionMeshes,sharedOpeningShift,openingCutawayHeight,slidingGlassOpening,slidingOpeningHeight,globalThis:{HomeLayout:G}});
test('sliding glass has two or four smoked panels, slim dark frames and owned resources',()=>{
 for(const [width,panels] of [[1.5,2],[3.6,4]]){
  const object=slidingGlassOpening(width,2.78),box=new THREE.Box3().setFromObject(object);assert.equal(object.userData.slidingPanels,panels);assert.ok(Math.abs(box.max.y-2.78)<1e-6);assert.ok(Math.abs(box.min.y)<1e-6);
  const glass=[];object.traverse(n=>{if(n.name.startsWith('smoked_glass'))glass.push(n);});assert.equal(glass.length,panels);assert.equal(glass[0].material.color.getHexString(),'737a80');assert.equal(glass[0].material.depthWrite,false);
  const materials=new Set();object.traverse(n=>{if(n.material)materials.add(n.material);});let disposed=0;for(const m of materials)m.addEventListener('dispose',()=>disposed++);disposeTree(object);assert.equal(disposed,2);
 }
});
test('fallback walls cut to the near-ceiling height and retain cutaway clips on all slider parts',()=>{
 const r=room('synthetic_fallback');r.openings=[{wall:0,type:'sliding',width:3.6,offset:.5}];const group=new THREE.Group(),scene=Object.assign(Object.create(Scene.prototype),{compatibleClips:[],renderer:{}});
 scene.wall(group,r,0,.55);const slider=group.getObjectByName('sliding_glass');assert.ok(slider);assert.equal(slider.userData.slidingPanels,4);slider.traverse(n=>{if(n.isMesh)assert.equal(n.material.clippingPlanes[0],scene.compatibleClips.find(c=>c.openingHeight!==undefined).plane);});
 const header=group.children.find(n=>n.isMesh&&Math.abs(new THREE.Box3().setFromObject(n).getSize(new THREE.Vector3()).x-3.6)<1e-6);assert.ok(header);const headerBounds=new THREE.Box3().setFromObject(header);assert.ok(Math.abs(headerBounds.getSize(new THREE.Vector3()).y-.12)<1e-6);assert.ok(Math.abs(headerBounds.min.y-(2.78+.1))<1e-6);disposeTree(group);
 const hidden=new THREE.Group();scene.hiddenOpeningSources=new Set([r.id+'::0']);scene.wall(hidden,r,0,.55);assert.equal(hidden.getObjectByName('sliding_glass'),undefined);disposeTree(hidden);
});
test('Owlnest shares the tall geometry, hides the paired second side and updates every cutaway plane',()=>{
 const previous=globalThis.HomeLayout;globalThis.HomeLayout=G;
 try{
  const layout=addLayoutOpening(G.validate({...G.empty(),rooms:[room('synthetic_a'),room('synthetic_b',4.2)]}),'synthetic_a',{wall:2,type:'sliding',width:3.6,offset:.5},{neighborRoomId:'synthetic_b',tolerance:.25});
  const before=JSON.stringify(layout),projection=toOwlnestPlan(layout);assert.ok(projection.plan.openings.every(o=>Math.abs(o.height-2.78)<1e-6));assert.equal(projection.plan.openings.filter(o=>o.renderHidden).length,1);
  const view={world:new THREE.Group(),renderer:{},cutaway:false,edit:false},adapter=new OwlnestScene(view,disposeTree),prepared=adapter.prepare(layout),parents=new Map();assert.ok(prepared);
  for(const r of layout.rooms){const node=new THREE.Group();node.position.set(r.x,0,r.z);view.world.add(node);parents.set(r.id,node);}prepared.attach(parents);
  const openings=[];view.world.traverse(n=>{if(n.name.startsWith('plan_opening_'))openings.push(n);});assert.equal(openings.length,2);assert.equal(openings.filter(n=>n.visible).length,1);
  for(const opening of openings){assert.equal(opening.userData.slidingPanels,4);assert.equal(opening.children.filter(n=>n.name.includes('leaf')).length,4);opening.traverse(n=>{if(n.isMesh)assert.ok(n.material.clippingPlanes?.length);});}
  view.edit=true;view.reduced=true;adapter.updateCutaway(1);assert.ok(adapter.clips.every(c=>Math.abs(c.plane.constant-.29)<1e-5));assert.equal(JSON.stringify(layout),before);disposeTree(view.world);adapter.dispose();
 }finally{globalThis.HomeLayout=previous;}
});
test('an explicit two-leaf slider preserves the wide opening in both renderers',()=>{
 const r=room('synthetic_two_leaves');r.openings=[{wall:0,type:'sliding',width:3,offset:.5,panels:2}];
 const layout={rooms:[r]},projection=toOwlnestPlan(layout);assert.equal(projection.plan.openings[0].panels,2);assert.equal(projection.plan.openings[0].width,3);
 const fallback=new THREE.Group(),scene=Object.assign(Object.create(Scene.prototype),{compatibleClips:[],renderer:{}});scene.wall(fallback,r,0,.55);const slider=fallback.getObjectByName('sliding_glass');assert.equal(slider.userData.slidingPanels,2);assert.equal(slider.children.filter(n=>n.name.startsWith('sliding_leaf_')).length,2);const glass=slider.getObjectByName('smoked_glass_0');assert.ok(glass.geometry.parameters.width>1.4);disposeTree(fallback);
 const previous=globalThis.HomeLayout;globalThis.HomeLayout=G;
 try{
  const view={world:new THREE.Group(),renderer:{},cutaway:false,edit:false},adapter=new OwlnestScene(view,disposeTree),prepared=adapter.prepare(layout);assert.ok(prepared);const parent=new THREE.Group();view.world.add(parent);prepared.attach(new Map([[r.id,parent]]));const opening=parent.getObjectByName('plan_opening_opening_0');assert.equal(opening.userData.slidingPanels,2);assert.equal(opening.children.filter(n=>n.name.startsWith('sliding_leaf_')).length,2);assert.ok(opening.getObjectByName('smoked_glass_0').geometry.parameters.width>1.4);disposeTree(view.world);adapter.dispose();
 }finally{globalThis.HomeLayout=previous;}
});
test('panel overrides apply only to sliding glass and retain the automatic default',()=>{
 for(const [width,requested,fixed,expected] of [[3,2,false,2],[1.5,4,false,4],[3,undefined,false,4],[3,3,false,4],[3,2,true,4]]){
  const object=slidingGlassOpening(width,2.78,{panels:requested,fixed});assert.equal(object.userData[fixed?'fixedPanels':'slidingPanels'],expected);disposeTree(object);
 }
});
