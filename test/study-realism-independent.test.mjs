import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from '../vendor/three/three.module.min.js';
import {createPhotoFurniture} from '../home3d/photo-furnishings.mjs';
import {registerHooks} from 'node:module';
registerHooks({resolve(specifier,context,next){return next(specifier.startsWith('/vendor/')?new URL('..'+specifier,import.meta.url).href:specifier,context)}});
const {tintFurniture,disposeTree}=await import('../home3d/objects.mjs');

test('dense shelf details stay static behind grey glass and cabinet recoloring preserves their finish',()=>{
 const root=createPhotoFurniture(T,'study_wall_bookcase');
 try{
  const books=[];root.traverse(n=>{if(n.name.startsWith('study_unlabelled_book_spines_'))books.push(n)});
  assert.equal(books.length,6);assert.ok(books.reduce((sum,n)=>sum+n.count,0)>150,'dense shelves use instanced books rather than sparse blocks');
  const matrix=new T.Matrix4();let tilted=0,flat=0;
  for(const mesh of books)for(let i=0;i<mesh.count;i++){mesh.getMatrixAt(i,matrix);const e=matrix.elements;if(Math.abs(e[1])>.0001)tilted++;if(Math.abs(e[0])>Math.abs(e[5])*4)flat++;}
  assert.ok(tilted>0);assert.ok(flat>=5);
  const clock=root.getObjectByName('study_static_round_display_clock'),glass=root.getObjectByName('study_smoked_upper_doors');
  assert.ok(clock.position.z<.164,'display clock is inside the glass doors');
  assert.equal(root.userData.studyWall.surfaceHeight,.78);assert.equal(clock.material.userData.furnitureFinish,false);
  const fixed=new Map();root.traverse(n=>{if(n.isMesh&&n.material.userData.furnitureFinish===false)fixed.set(n.uuid,{name:n.material.name,color:n.material.color.getHexString(),opacity:n.material.opacity})});
  tintFurniture(root,'#ad7654',true);let changed=0;
  root.traverse(n=>{if(!n.isMesh)return;assert.ok(!n.userData.entityId&&!n.userData.lightEntityId);if(n.material.userData.furnitureFinish===true){assert.equal(n.material.color.getHexString(),'ad7654');changed++;}const prior=fixed.get(n.uuid);if(prior){assert.equal(n.material.color.getHexString(),prior.color);assert.equal(n.material.opacity,prior.opacity)}});
  assert.ok(changed>0);assert.equal(glass.material.transparent,true);assert.equal(glass.material.depthWrite,false);assert.ok(glass.material.opacity<.6);
 }finally{disposeTree(root)}
});
