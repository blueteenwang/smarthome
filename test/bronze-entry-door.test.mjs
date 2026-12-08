import {doorFaceSources} from '../home3d/opening-model.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';import vm from 'node:vm';
import * as THREE from '../vendor/three/three.module.min.js';
import G from '../home-layout-model.js';
import {toOwlnestPlan,slidingOpeningHeight} from '../home3d/owlnest-adapter.mjs';
import {OwlnestScene,bronzeEntryDoorOpening,openingCutawayHeight,cutawayWallHeight,slidingGlassOpening,concealedDoorOpening} from '../home3d/owlnest-scene.mjs';
import {wallSectionMeshes,sharedOpeningShift,updateWallSectionCaps} from '../home3d/shared-wall-render.mjs';
import {projectSharedWallOpenings,buildSharedWallPlan} from '../home3d/shared-wall-model.mjs';
import {addLayoutOpening,concealedOpeningHeights} from '../home3d/opening-model.mjs';
import {createRoomConcealedWallFinish} from '../home3d/concealed-wall-finish.mjs';
import {openingEditDraft,applyOpeningEdit} from '../home3d/opening-editor.mjs';
import {isRenderedHit} from '../home3d/render-hit.mjs';
globalThis.HomeLayout=G;
const room=(id='synthetic-entry',z=0)=>({id,name:'Synthetic entry',spaceId:null,x:0,z,rotation:0,height:2.7,color:'#778899',points:[{x:0,z:0},{x:4,z:0},{x:4,z:4},{x:0,z:4}],openings:[],decor:{kind:'none'}});
const layout=(rooms=[room()])=>G.validate({...G.empty(),rooms});
const dispose=root=>{const resources=new Set();root.traverse(n=>{if(n.geometry)resources.add(n.geometry);for(const m of [n.material].flat())if(m)resources.add(m)});for(const r of resources)r.dispose()};
const source=fs.readFileSync(new URL('../home3d/scene.mjs',import.meta.url),'utf8'),Scene=vm.runInNewContext(source.replace(/^import[\s\S]*?;\n/gm,'').replace('export class HomeScene','class HomeScene')+'\nHomeScene',{THREE,doorFaceSources,globalThis:{HomeLayout:G},wallSectionMeshes,sharedOpeningShift,updateWallSectionCaps,projectSharedWallOpenings,buildSharedWallPlan,bronzeEntryDoorOpening,openingCutawayHeight,cutawayWallHeight,slidingGlassOpening,concealedDoorOpening,slidingOpeningHeight,createRoomConcealedWallFinish});
test('entry finish validates only a hinged door, survives storage and editable paired opening projection',()=>{
 const a=room('synthetic-a'),b=room('synthetic-b',4.16);let d=addLayoutOpening(layout([a,b]),a.id,{type:'door',wall:2,width:1.1,offset:.5,finish:'bronze_entry'},{neighborRoomId:b.id,tolerance:.25});
 assert.equal(d.rooms[0].openings[0].finish,'bronze_entry');assert.equal(d.rooms[1].openings[0].finish,'bronze_entry');assert.deepEqual(G.validate(JSON.parse(JSON.stringify(d))),d);
 const draft=openingEditDraft(d,a.id,0);draft.input.width=1.2;d=applyOpeningEdit(draft);assert.equal(d.rooms[1].openings[0].width,1.2);assert.equal(d.rooms[1].openings[0].finish,'bronze_entry');
 for(const type of['sliding','window','passage','glazing']){const r=room();r.openings=[{wall:0,type,offset:.5,width:1,finish:'bronze_entry'}];assert.throws(()=>layout([r]),/饰面/);}
 const edit=openingEditDraft(d,a.id,0);edit.input.type='sliding';const switched=applyOpeningEdit(edit);assert.equal(switched.rooms[0].openings[0].finish,undefined);
 const html=fs.readFileSync(new URL('../home3d/opening-editor.mjs',import.meta.url),'utf8');assert.match(html,/<option value="bronze_entry">/);
});
test('bronze door remains a bounded opaque single leaf with one interior-left static lock and fine frame',()=>{
 for(const interiorSide of[-1,1]){const root=bronzeEntryDoorOpening(1.2,2.15,{interiorSide});try{root.updateMatrixWorld(true);const b=new THREE.Box3().setFromObject(root);assert.ok(Math.abs(b.min.x+.6)<1e-6&&Math.abs(b.max.x-.6)<1e-6);assert.ok(Math.abs(b.max.y-2.15)<1e-6);assert.ok(b.max.z<=.056&&b.min.z>=-.056);assert.equal(root.getObjectsByProperty('name','bronze_entry_leaf').length,1);const lock=root.getObjectByName('black_entry_lock');assert.ok(lock.position.x*interiorSide<0&&lock.position.z*interiorSide>0);const split=root.getObjectByName('bronze_leaf_vertical_reveal');assert.ok((lock.position.x-split.position.x)*interiorSide>0,'lock sits on the main leaf beside the narrow side-panel seam');let meshes=0,triangles=0;root.traverse(n=>{assert.ok(!n.isLight);if(n.isMesh){meshes++;triangles+=(n.geometry.index?.count||n.geometry.attributes.position.count)/3;assert.equal(n.material.transparent,false);assert.equal(n.material.map,null);assert.equal(n.userData.entityId,undefined)}});assert.ok(meshes<=18&&triangles<250);assert.equal(root.userData.state,undefined);}finally{dispose(root)}}
});
test('both renderers mount one real entry leaf with inherited picking and cutaway authority, never a tall hidden blocker',()=>{
 for(const engine of['fallback','owlnest'])for(const reversed of[false,true]){
  const r=room();if(reversed)r.points.reverse();r.rotation=27;r.x=2;r.z=-1;r.openings=[{wall:0,type:'door',width:1.1,offset:.5,finish:'bronze_entry'}];const d=layout([r]),world=new THREE.Group(),node=new THREE.Group();node.position.set(r.x,0,r.z);node.rotation.y=-r.rotation*Math.PI/180;world.add(node);
  const view={world,renderer:{},camera:new THREE.PerspectiveCamera(),controls:{target:new THREE.Vector3()},presentation:true,cutaway:true,edit:false,reduced:true,compatibleClips:[],concealedOpeningHeights:new Map()};Object.setPrototypeOf(view,Scene.prototype);let adapter;
  try{if(engine==='owlnest'){adapter=new OwlnestScene(view,dispose);const prepared=adapter.prepare(d);assert.ok(prepared);prepared.attach(new Map([[r.id,node]]));}else view.wall(node,d.rooms[0],0,.55);const leaves=[];node.traverse(n=>{if(n.name==='bronze_entry_leaf')leaves.push(n)});assert.equal(leaves.length,1);const leaf=leaves[0];assert.equal(leaf.userData.id,r.id);assert.equal(leaf.userData.roomSurface,true);assert.ok(leaf.material.clippingPlanes?.length);const clips=adapter?adapter.clips:view.compatibleClips;assert.ok(clips.some(c=>c.openingHeight===2.15));
   const update=()=>{adapter?adapter.updateCutaway(10):view.updateCutaway(10);world.updateMatrixWorld(true)};update();const p=leaf.getWorldPosition(new THREE.Vector3());const rayAt=y=>new THREE.Raycaster(new THREE.Vector3(p.x,y,p.z+3),new THREE.Vector3(0,0,-1)).intersectObject(leaf).filter(isRenderedHit);assert.equal(rayAt(1.7).length,0);assert.ok(rayAt(.7).length);view.cutaway=false;update();assert.ok(rayAt(1.7).length);view.edit=true;update();assert.equal(rayAt(.7).length,0);
   const projection=toOwlnestPlan(d);assert.equal(projection.plan.openings[0].height,2.15);assert.equal(Math.abs(projection.plan.openings[0].interiorSide),1);
  }finally{dispose(world)}
 }
});
