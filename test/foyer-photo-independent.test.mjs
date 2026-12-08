import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from '../vendor/three/three.module.min.js';
import {createPhotoFurniture,PHOTO_FURNITURE} from '../home3d/photo-furnishings.mjs';
import {getCabinetLightPreset,generateShelfLights} from '../home3d/furniture-light-presets.mjs';
import {attachDecorativeLightFixtures} from '../home3d/decorative-light-fixtures.mjs';
import {syncDecorativeFurnitureLights} from '../home3d/lighting.mjs';

test('photo entry cabinet preserves envelope and ordinary four-strip state ownership',()=>{
 const root=createPhotoFurniture(T,'recessed_console_shoe_cabinet');
 const bounds=new T.Box3().setFromObject(root),size=bounds.getSize(new T.Vector3());
 PHOTO_FURNITURE.recessed_console_shoe_cabinet.forEach((v,i)=>assert.ok(Math.abs(size.getComponent(i)-v)<1e-5));
 assert.ok(Math.abs(bounds.min.y)<1e-6);
 const item={appearance:{type:'shoe_cabinet',style:'recessed_console',material:'default'}};
 const preset=getCabinetLightPreset(item);assert.ok(preset);
 let n=0;item.decorativeLights=generateShelfLights(preset,{makeId:()=>`dl_independent_${++n}`,lightEntityId:'switch.synthetic_niche'});
 assert.equal(item.decorativeLights.length,4);
 attachDecorativeLightFixtures(T,root,item);
 const levels=()=>{const result=[];root.traverse(mesh=>{if(mesh.material?.userData?.furnitureLightRole==='decorative')result.push(mesh.material.emissiveIntensity)});return result;};
 const device={entity_id:'switch.synthetic_niche',state:'on',attributes:{}};
 syncDecorativeFurnitureLights(root,item,new Map([[device.entity_id,device]]));assert.equal(levels().length,4);assert.ok(levels().every(v=>v>0));
 device.state='off';syncDecorativeFurnitureLights(root,item,new Map([[device.entity_id,device]]));assert.ok(levels().every(v=>v===0));
 device.state='on';syncDecorativeFurnitureLights(root,item,new Map([[device.entity_id,device]]),{sourceReady:false});assert.ok(levels().every(v=>v===0));
 for(const fixture of item.decorativeLights)delete fixture.lightEntityId;
 attachDecorativeLightFixtures(T,root,item);syncDecorativeFurnitureLights(root,item,new Map([[device.entity_id,device]]));assert.ok(levels().every(v=>v===0));
 const textures=new Set();root.traverse(mesh=>{assert.ok(!mesh.isLight);if(mesh.material?.map)textures.add(mesh.material.map)});assert.equal(textures.size,1);for(const texture of textures){assert.ok(texture.isDataTexture);assert.ok(texture.image.width<=128&&texture.image.height<=128)}
});
