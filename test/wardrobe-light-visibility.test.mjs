import {createDecorativeLightFixtures} from '../home3d/decorative-light-fixtures.mjs';
import {getCabinetLightPreset,generateShelfLights} from '../home3d/furniture-light-presets.mjs';
import test from 'node:test';import assert from 'node:assert/strict';
import * as T from '../vendor/three/three.module.min.js';
import {createDoubleHangingWardrobe} from '../home3d/quiet-bedroom-details.mjs';
import {syncBoundFurnitureLight,syncDecorativeFurnitureLights} from '../home3d/lighting.mjs';
const source=extra=>({entity_id:'switch.synthetic_wardrobe',state:'on',available:true,...extra});
const materials=root=>{const out=new Set();root.traverse(n=>{for(const m of Array.isArray(n.material)?n.material:n.material?[n.material]:[])out.add(m)});return [...out]};
test('bound wardrobe illuminates owned inner surfaces behind unchanged gray glass, with no extra GPU lights',()=>{
 const root=createDoubleHangingWardrobe(T);root.userData.lightEntityId='switch.synthetic_wardrobe';const ms=materials(root),fixed=ms.filter(m=>!m.userData.furnitureLightRole),before=fixed.map(m=>[m.uuid,m.color.getHex(),m.emissiveIntensity,m.opacity]);
 assert.equal(syncBoundFurnitureLight(root,source()),true);
 for(const m of ms.filter(m=>m.userData.furnitureLightRole==='interior'))assert.ok(m.emissiveIntensity>0&&m.emissiveIntensity<=.18);
 assert.equal(syncBoundFurnitureLight(root,source()),false,'stable ON must not wake rendering every frame');
 assert.deepEqual(fixed.map(m=>[m.uuid,m.color.getHex(),m.emissiveIntensity,m.opacity]),before);
 let lights=0;root.traverse(n=>{if(n.isLight)lights++});assert.equal(lights,0);
 for(const value of [source({state:'off'}),source({state:'unknown'}),source({available:false}),source({stateObservation:{status:'stale'}}),undefined]){
  syncBoundFurnitureLight(root,source());syncBoundFurnitureLight(root,value);assert.ok(ms.filter(m=>m.userData.furnitureLightRole).every(m=>m.emissiveIntensity===0));
 }
 syncBoundFurnitureLight(root,source(),{sourceReady:false});assert.ok(ms.filter(m=>m.userData.furnitureLightRole).every(m=>m.emissiveIntensity===0));
});
test('both built-in strips sit under the shelf front inside the cabinet, clear of hanging clothing',()=>{
 const root=createDoubleHangingWardrobe(T),strip=root.getObjectByName('double_hanging_unlit_linear_inlays'),mat=new T.Matrix4(),p=new T.Vector3();assert.equal(strip.count,2);
 for(let i=0;i<strip.count;i++){strip.getMatrixAt(i,mat);p.setFromMatrixPosition(mat);assert.ok(p.z>.18&&p.z<.255);assert.ok(Math.abs(p.y-1.025)<1e-6||Math.abs(p.y-2.05)<1e-6)}
 root.updateMatrixWorld(true);const ray=new T.Raycaster(new T.Vector3(.2,1.025,1),new T.Vector3(0,0,-1)),hits=ray.intersectObject(root,true).filter(h=>!h.object.material?.userData.cabinetGlass);assert.equal(hits[0]?.object,strip,'front strip remains visible through glass without shelf or garments hiding it');
});

test('sub-hex color changes invalidate the frame while binding removal or replacement clears every owned surface',()=>{
 const root=createDoubleHangingWardrobe(T);root.userData.lightEntityId='light.synthetic_wardrobe';
 const light=rgb=>({entity_id:'light.synthetic_wardrobe',state:'on',attributes:{rgb_color:rgb}});
 syncBoundFurnitureLight(root,light([254,255,255]));assert.equal(syncBoundFurnitureLight(root,light([255,255,255])),true);
 assert.equal(syncBoundFurnitureLight(root,light([255,255,255])),false);
 for(const id of ['', 'light.synthetic_other']){root.userData.lightEntityId=id;syncBoundFurnitureLight(root,light([255,255,255]));assert.ok(materials(root).filter(m=>m.userData.furnitureLightRole).every(m=>m.emissiveIntensity===0));}
});

test('built-in wardrobe strips can become ordinary editable lights at the exact shared geometry slots without duplicate generation',()=>{
 const preset=getCabinetLightPreset({appearance:{type:'wardrobe',style:'smoked_double_hanging',material:'default'}});let i=0;
 const lights=generateShelfLights(preset,{makeId:()=>String(++i),lightEntityId:'switch.synthetic_wardrobe'});assert.equal(lights.length,2);
 const root=createDoubleHangingWardrobe(T),strip=root.getObjectByName('double_hanging_unlit_linear_inlays'),matrix=new T.Matrix4(),point=new T.Vector3();
 for(let index=0;index<2;index++){strip.getMatrixAt(index,matrix);point.setFromMatrixPosition(matrix);for(const key of ['x','y','z'])assert.ok(Math.abs(lights[index][key]-point[key])<1e-6);assert.equal(lights[index].lightEntityId,'switch.synthetic_wardrobe');}
 assert.deepEqual(generateShelfLights(preset,{makeId:()=>String(++i),existing:lights}),[]);
});

test('editable replacement strips keep cabinet interior lit, steady and responsive after built-in strips are disabled',()=>{
 const root=createDoubleHangingWardrobe(T),preset=getCabinetLightPreset({model:'smoked_double_hanging_wardrobe'});let i=0;const lights=generateShelfLights(preset,{makeId:()=>String(++i),lightEntityId:'switch.synthetic_wardrobe'});root.add(createDecorativeLightFixtures(T,lights));root.userData.lightEntityId='switch.synthetic_wardrobe';const item={builtInLightsEnabled:false,decorativeLights:lights},devices=new Map([['switch.synthetic_wardrobe',source()]]);
 syncBoundFurnitureLight(root,undefined);syncDecorativeFurnitureLights(root,item,devices);const inner=materials(root).filter(m=>m.userData.furnitureLightRole==='interior');assert.ok(inner.every(m=>m.emissiveIntensity>0));assert.equal(syncBoundFurnitureLight(root,undefined),false);assert.equal(syncDecorativeFurnitureLights(root,item,devices),false);
 devices.set('switch.synthetic_wardrobe',source({state:'off'}));syncBoundFurnitureLight(root,undefined);syncDecorativeFurnitureLights(root,item,devices);assert.ok(inner.every(m=>m.emissiveIntensity===0));
 devices.set('switch.synthetic_wardrobe',source());syncDecorativeFurnitureLights(root,item,devices);syncDecorativeFurnitureLights(root,item,devices,{sourceReady:false});assert.ok(inner.every(m=>m.emissiveIntensity===0));
});
