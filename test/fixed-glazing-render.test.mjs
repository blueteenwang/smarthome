import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import * as THREE from '../vendor/three/three.module.min.js';
import G from '../home-layout-model.js';
import {wallSectionMeshes,sharedOpeningShift,updateWallSectionCaps} from '../home3d/shared-wall-render.mjs';
import {windowOpeningMetrics} from '../home3d/window-opening-metrics.mjs';
import {openingCutawayHeight,OwlnestScene,slidingGlassOpening,cutawayWallHeight} from '../home3d/owlnest-scene.mjs';
import {toOwlnestPlan,slidingOpeningHeight} from '../home3d/owlnest-adapter.mjs';
import {duplicatedOpeningSources,passageBridges} from '../home3d/opening-model.mjs';
const room=(id,z=0)=>({id,name:'Synthetic balcony',x:0,z,rotation:0,height:2.9,color:'#556677',points:[{x:0,z:0},{x:6,z:0},{x:6,z:4},{x:0,z:4}],openings:[],decor:{kind:'none'}});
const disposeTree=group=>{const resources=new Set();group.traverse(n=>{if(n.geometry)resources.add(n.geometry);for(const m of [n.material].flat().filter(Boolean))resources.add(m);});for(const r of resources)r.dispose();};
const source=fs.readFileSync(new URL('../home3d/scene.mjs',import.meta.url),'utf8').replace(/^import[\s\S]*?;\n/gm,'').replace('export class HomeScene','class HomeScene');
const Scene=vm.runInNewContext(source+'\nHomeScene',{THREE,wallSectionMeshes,sharedOpeningShift,updateWallSectionCaps,windowOpeningMetrics,openingCutawayHeight,slidingGlassOpening,slidingOpeningHeight,cutawayWallHeight,globalThis:{HomeLayout:G}});
function assertFixed(object,panels=4){
 assert.equal(object.userData.fixedPanels,panels);assert.deepEqual(object.userData.windowStructure,{lower:'fixed',upper:'window-sashes',splitHeight:1.05});
 let lower=0,upper=0,handles=0;
 object.traverse(n=>{
  assert.ok(!/sliding_leaf|pull_handle/.test(n.name),'barrier windows are not sliding doors');assert.equal(n.userData.owlnestLeaf,undefined);
  if(n.name.startsWith('fixed_lower_panel_'))assert.equal(n.userData.operable,false);
  if(n.name.startsWith('upper_window_sash_')){assert.equal(n.userData.operable,true);assert.equal(n.userData.openingState,'unreported');}
  if(n.name.startsWith('fixed_lower_glass_')){lower++;assert.equal(n.position.z,0);assert.ok(n.position.y+n.geometry.parameters.height/2<1.05);assert.equal(n.material.depthWrite,false);}
  if(n.name.startsWith('upper_window_glass_')){upper++;assert.ok(n.position.y-n.geometry.parameters.height/2>1.05);assert.equal(n.material.depthWrite,false);}
  if(n.name.startsWith('upper_window_handle_')){handles++;assert.ok(n.position.y>1.05);}
  if(n.name==='jamb_left')assert.equal(n.material.color.getHexString(),'34373a');
 });assert.equal(lower,panels);assert.equal(upper,panels);assert.equal(handles,panels);
}
test('floor glazing keeps its fixed lower barrier and separate upper architectural window sashes',()=>{
 for(const [width,panels] of [[1.5,2],[3.6,4]]){
  const object=slidingGlassOpening(width,2.8,{fixed:true}),bounds=new THREE.Box3().setFromObject(object);assertFixed(object,panels);assert.ok(Math.abs(bounds.min.y)<1e-6);assert.ok(Math.abs(bounds.max.y-2.8)<1e-6);disposeTree(object);
 }
});
test('glazing projection keeps conventional window sill and height while opening two corner walls to floor',()=>{
 const r=room('synthetic_corner');r.openings=[{wall:0,type:'glazing',offset:.5,width:3.6},{wall:1,type:'glazing',offset:.5,width:3.6},{wall:2,type:'window',offset:.5,width:1.2}];
 const layout={rooms:[r]},before=JSON.stringify(layout),projection=toOwlnestPlan(layout);assert.equal(projection.supported,true);
 for(const o of projection.plan.openings.slice(0,2)){assert.equal(o.kind,'window');assert.equal(o.sill,0);assert.equal(o.fixedGlazing,true);assert.ok(Math.abs(o.height-2.8)<1e-6);assert.ok(!o.renderHidden);}
 const ordinary=projection.plan.openings[2];assert.equal(ordinary.sill,.8);assert.equal(ordinary.height,1.25);assert.equal(ordinary.fixedGlazing,undefined);assert.equal(JSON.stringify(layout),before);
 const scene=Object.assign(Object.create(Scene.prototype),{compatibleClips:[],renderer:{},cutaway:true,presentation:true}),group=new THREE.Group();scene.wall(group,r,0,.55);const fixed=group.getObjectByName('fixed_glazing');assertFixed(fixed);const glassPlane=scene.compatibleClips.find(c=>c.fixedGlazing).plane;fixed.traverse(n=>{if(n.isMesh)assert.equal(n.material.clippingPlanes[0],glassPlane);});assert.ok(Math.abs(glassPlane.constant-3)<1e-6);assert.ok(Math.abs(scene.compatibleClips[0].plane.constant-.65)<1e-6);scene.reduced=true;scene.cutaway=true;scene.presentation=true;scene.updateCutaway(1);assert.ok(Math.abs(glassPlane.constant-3)<1e-6);scene.edit=true;scene.updateCutaway(1);assert.ok(Math.abs(glassPlane.constant-.28)<1e-6);
 const header=group.children.find(n=>{if(!n.isMesh)return false;const box=new THREE.Box3().setFromObject(n),size=box.getSize(new THREE.Vector3());return Math.abs(size.x-3.6)<1e-6&&Math.abs(size.y-.1)<1e-6&&Math.abs(box.max.y-3)<1e-6;});assert.ok(header,'the full-width solid lintel remains above the glazing');disposeTree(group);
 scene.hiddenOpeningSources=new Set([r.id+'::0']);const hidden=new THREE.Group();scene.wall(hidden,r,0,.55);assert.equal(hidden.getObjectByName('fixed_glazing'),undefined);disposeTree(hidden);
});
test('Owlnest replaces its default window with the same full-height fixed panels while opaque walls cut away',()=>{
 const previous=globalThis.HomeLayout;globalThis.HomeLayout=G;
 try{
  const r=room('synthetic_glass');r.openings=[{wall:0,type:'glazing',offset:.5,width:3.6},{wall:1,type:'glazing',offset:.5,width:3.6}];const view={world:new THREE.Group(),renderer:{},cutaway:true,presentation:true,edit:false},adapter=new OwlnestScene(view,disposeTree),prepared=adapter.prepare({rooms:[r]});assert.ok(prepared);
  const node=new THREE.Group();view.world.add(node);prepared.attach(new Map([[r.id,node]]));const openings=[];node.traverse(n=>{if(n.name.startsWith('plan_opening_'))openings.push(n);});assert.equal(openings.length,2);
  for(const object of openings){assert.ok(object.visible);assertFixed(object);object.traverse(n=>{if(n.isMesh)assert.ok(n.material.clippingPlanes?.length);});}
  assert.ok(adapter.clips.filter(c=>c.fixedGlazing).every(c=>Math.abs(c.plane.constant-3.01)<1e-5));assert.ok(adapter.clips.filter(c=>!c.fixedGlazing).every(c=>Math.abs(c.plane.constant-.66)<1e-5));view.edit=true;view.reduced=true;adapter.updateCutaway(1);assert.ok(adapter.clips.every(c=>Math.abs(c.plane.constant-.29)<1e-5));disposeTree(view.world);adapter.dispose();
 }finally{globalThis.HomeLayout=previous;}
});
test('laundry furniture keeps its authored geometry instead of requesting a generic model',async()=>{
 let loads=0;const adapter=new OwlnestScene({details:{enabled:false}},disposeTree,{loadModel:()=>{loads++;return Promise.resolve(null);}}),r=room('synthetic_laundry'),group=new THREE.Group(),object=new THREE.Group(),mesh=new THREE.Mesh(new THREE.BoxGeometry(1,1,1),new THREE.MeshStandardMaterial());object.userData={model:'fridge',laundryFurniture:{kind:'cabinet'}};object.add(mesh);group.add(object);adapter.furniture(r,group);assert.deepEqual(await adapter.settled(),[]);assert.equal(loads,0);assert.equal(object.children[0],mesh);disposeTree(group);adapter.dispose();
});

test('paired fixed glazing renders once without creating a passage bridge',()=>{
 const a=room('synthetic_pair_a'),b=room('synthetic_pair_b',4.2);a.openings=[{wall:2,type:'glazing',offset:.5,width:3.6}];b.openings=[{wall:0,type:'glazing',offset:.5,width:3.6}];const layout={rooms:[a,b]},duplicates=duplicatedOpeningSources(layout),projection=toOwlnestPlan(layout);
 assert.deepEqual([...duplicates],[b.id+'::0']);assert.deepEqual(passageBridges(layout),[]);assert.equal(projection.supported,true);assert.equal(projection.plan.openings.filter(o=>o.renderHidden).length,1);
 const previous=globalThis.HomeLayout;globalThis.HomeLayout=G;
 try{
  const view={world:new THREE.Group(),renderer:{},cutaway:false,edit:false},adapter=new OwlnestScene(view,disposeTree),prepared=adapter.prepare(layout),parents=new Map();assert.ok(prepared);for(const r of layout.rooms){const parent=new THREE.Group();parent.position.set(r.x,0,r.z);view.world.add(parent);parents.set(r.id,parent);}prepared.attach(parents);
  const openings=[];view.world.traverse(n=>{if(n.name.startsWith('plan_opening_'))openings.push(n);});assert.equal(openings.length,2);assert.equal(openings.filter(n=>n.visible).length,1);for(const opening of openings)assertFixed(opening);disposeTree(view.world);adapter.dispose();
 }finally{globalThis.HomeLayout=previous;}
});

test('wide fixed glazing retains its full multi-panel span in the projection',()=>{
 const r=room('synthetic_wide');r.points=[{x:0,z:0},{x:8,z:0},{x:8,z:4},{x:0,z:4}];r.openings=[{wall:0,type:'glazing',offset:.5,width:7.8}];const projection=toOwlnestPlan({rooms:[r]});assert.equal(projection.supported,true);assert.ok(Math.abs(projection.plan.openings[0].width-7.8)<1e-6);
});
