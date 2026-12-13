import {ApplianceModelScene} from '../home3d/appliance-model-scene.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import * as THREE from '../vendor/three/three.module.min.js';
import {createDecorativeLight,syncDecorativeLight} from '../home3d/decorative-lights.mjs';
import {syncLightDiffuser} from '../home3d/lighting.mjs';
import {lightCircuitObservation} from '../home3d/light-circuit.mjs';
const sceneSource=fs.readFileSync(new URL('../home3d/scene.mjs',import.meta.url),'utf8').replace(/^import[\s\S]*?;\n/gm,'').replace('export class HomeScene','class HomeScene');
const objectsSource=fs.readFileSync(new URL('../home3d/objects.mjs',import.meta.url),'utf8');
const tickSource=objectsSource.slice(objectsSource.indexOf('export function tickDeviceVisual'),objectsSource.indexOf('export function deviceObject')).replaceAll('export function ','function ');
function fixture(){
 const counts={built:0,disposed:0,invalidated:0},room=new THREE.Group();
 const ctx=vm.createContext({ApplianceModelScene,HomeLayout:{},THREE,Date,syncDecorativeLight,syncLightDiffuser,lightCircuitObservation,resolveAirerLight:()=>null,appearanceColor:()=> '#ffd482',
  deviceObject(entity,placement){counts.built++;const material=new THREE.MeshStandardMaterial({color:0xffffff}),decorativeRoot=createDecorativeLight(THREE,placement.appearance.model,{entity,diffuserMaterial:material});const root=new THREE.Group();root.add(decorativeRoot);const locator=new THREE.Mesh(new THREE.RingGeometry(.2,.25,8),new THREE.MeshBasicMaterial({color:0x607180}));root.add(locator);root.userData={lampDisplay:{entity,material,decorativeRoot},groundLocator:locator};return root;},
  disposeTree(node){counts.disposed++;node.traverse(child=>{child.geometry?.dispose();child.material?.dispose();});}});
 vm.runInContext(tickSource+'\n'+sceneSource+'\nthis.Home=HomeScene;',ctx);
 const placement={entityId:'light.demo_pendant',roomId:'demo',x:1,y:2,z:1,appearance:{model:'ring_pendant'}};
 const scene=Object.assign(Object.create(ctx.Home.prototype),{layout:{devices:[placement]},roomLighting:{sync(){},invalidateMaterials(){counts.invalidated++;}},roomNodes:new Map([['demo',room]]),deviceNodes:new Map(),deviceFingerprints:new Map(),devicePresentation:new Map(),furnitureNodes:new Map(),edit:false,presentation:true});
 const entity={entity_id:placement.entityId,state:'off',available:true,attributes:{brightness:160,rgb_color:[255,220,190],friendly_name:'Demo pendant'},stateObservation:{status:'confirmed'}};
 const update=patch=>{const d={...entity,...patch,attributes:{...entity.attributes,...patch?.attributes}};scene.updateDevices({devices:[d]});return d;};
 return {scene,placement,counts,update};
}
test('repeated lamp commands update real decorative diffuser in place without geometry disposal or sun-shadow rebuild',()=>{
 const f=fixture();f.update();const original=f.scene.deviceNodes.get(f.placement.entityId),material=original.userData.lampDisplay.material,geometry=original.children[0].children.find(child=>child.geometry).geometry;
 for(let i=0;i<24;i++){
  f.scene.shadowDirty=false;const state=i%2?'on':'off',brightness=40+i*7,rgb_color=[100+i,160,210];f.update({state,attributes:{brightness,rgb_color}});
  assert.equal(f.scene.deviceNodes.get(f.placement.entityId),original);assert.equal(original.userData.lampDisplay.material,material);assert.equal(original.children[0].children.find(child=>child.geometry).geometry,geometry);
  assert.ok(Math.abs(material.emissiveIntensity-(state==='on'?.9*brightness/255:0))<1e-12);assert.equal(original.userData.groundLocator.material.opacity,state==='on'?.7:.35);assert.equal(f.scene.shadowDirty,false);
 }
 assert.equal(f.counts.built,1);assert.equal(f.counts.disposed,0);
 for(const patch of [{state:'on',available:false},{state:'on',stateObservation:{status:'stale'}},{state:'off'}]){f.update(patch);assert.equal(material.emissiveIntensity,0);}
});
test('lamp geometry, appearance and identity edits retain the conservative rebuild path',()=>{
 const f=fixture();f.update();const old=f.scene.deviceNodes.get(f.placement.entityId);f.placement.appearance.model='oval_pendant';f.scene.shadowDirty=false;f.update({state:'on'});assert.notEqual(f.scene.deviceNodes.get(f.placement.entityId),old);assert.equal(f.counts.built,2);assert.equal(f.counts.disposed,1);assert.equal(f.scene.shadowDirty,true);
 f.update({name:'Another demo lamp'});assert.equal(f.counts.built,3);
});
test('actual furniture transforms invalidate cached light sampling only when their geometry changes',()=>{
 const f=fixture(),node=new THREE.Group();f.scene.furnitureNodes.set('demo_furniture',node);f.scene.preview('furniture','demo_furniture',{x:0,z:0});assert.equal(f.counts.invalidated,0);
 f.scene.preview('furniture','demo_furniture',{x:1,z:2});assert.equal(f.counts.invalidated,1);f.scene.preview('furniture','demo_furniture',{x:1,z:2});assert.equal(f.counts.invalidated,1);
 f.scene.previewObjectRotation({type:'furniture',id:'demo_furniture'},45);assert.equal(f.counts.invalidated,2);f.scene.previewObjectRotation({type:'furniture',id:'demo_furniture'},45);assert.equal(f.counts.invalidated,2);
});
