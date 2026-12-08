import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import * as T from '../vendor/three/three.module.min.js';
import {SMOKE_GREY_GLASS,createSmokeGreyGlass} from '../home3d/quiet-bedroom-details.mjs';
import {createPhotoFurniture} from '../home3d/photo-furnishings.mjs';
import {createDisplayCabinet} from '../home3d/display-cabinet.mjs';
import {createFramedShower} from '../home3d/bathroom-furnishings.mjs';
const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'synthetic-cabinet-gray-')),origin=new URL('../home3d/objects.mjs',import.meta.url);
fs.writeFileSync(path.join(tmp,'objects.mjs'),fs.readFileSync(origin,'utf8').replace(/(from\s+["'])([^"']+)(["'])/g,(_,a,s,b)=>a+(s.startsWith('/vendor/')?new URL('..'+s,import.meta.url):new URL(s,origin)).href+b));
const {tintFurniture,disposeTree}=await import(pathToFileURL(path.join(tmp,'objects.mjs')));test.after(()=>fs.rmSync(tmp,{recursive:true,force:true}));
const models=['smoked_hanging_wardrobe','smoked_double_hanging_wardrobe','study_wall_bookcase','smoked_display_cabinet'];
const create=model=>model==='smoked_display_cabinet'?createDisplayCabinet(T):createPhotoFurniture(T,model);
function materials(root){const found=new Set();root.traverse(n=>{for(const m of Array.isArray(n.material)?n.material:n.material?[n.material]:[])found.add(m);});return [...found];}
test('smoke-gray cabinet glass has a fixed achromatic filtering surface with partial visibility rather than nearly clear or opaque glass',()=>{
 const glass=createSmokeGreyGlass(T);try{assert.deepEqual(SMOKE_GREY_GLASS,{color:'#5c5c5c',opacity:.48,roughness:.22,metalness:.08});assert.equal(glass.color.r,glass.color.g);assert.equal(glass.color.g,glass.color.b);assert.equal(glass.transparent,true);assert.equal(glass.depthWrite,false);assert.ok(glass.opacity>.4&&glass.opacity<.65);assert.equal(glass.userData.furnitureFinish,false);assert.equal(glass.userData.cabinetGlass,'smoke_gray');assert.equal(glass.emissive.getHexString(),'000000');assert.equal(glass.map,null);assert.equal(glass.transmission,0);}finally{glass.dispose()}
});
test('all four confirmed gray-glass cabinet styles use the same optical prescription on their existing panes',()=>{
 for(const model of models){const root=create(model);try{const glass=materials(root).filter(m=>m.userData.cabinetGlass==='smoke_gray');assert.equal(glass.length,1,model);assert.equal(glass[0].color.getHexString(),'5c5c5c');for(const key of['opacity','roughness','metalness'])assert.equal(glass[0][key],SMOKE_GREY_GLASS[key]);let panes=0;root.traverse(n=>{if(n.material===glass[0]){panes+=n.count||1;assert.equal(n.castShadow,false)}});assert.equal(panes,2,model);}finally{disposeTree(root)}}
});
test('cabinet body tint never recolours the gray panes, clothing, books or fixed backing materials',()=>{
 for(const model of models){const root=create(model);try{const fixed=materials(root).filter(m=>m.userData.furnitureFinish!==true).map(m=>[m,m.color?.getHexString(),m.opacity]);tintFurniture(root,'#ffcc88');for(const[m,color,opacity]of fixed){assert.equal(m.color?.getHexString(),color,model+' '+m.name);assert.equal(m.opacity,opacity);}assert.ok(materials(root).some(m=>m.userData.furnitureFinish===true&&m.color.getHexString()==='ffcc88'));assert.equal(materials(root).find(m=>m.userData.cabinetGlass==='smoke_gray').color.getHexString(),'5c5c5c');}finally{disposeTree(root)}}
});
test('ordinary shower glazing keeps its distinct clear material and does not inherit the gray cabinet preset',()=>{
 const root=createFramedShower(T);try{const glass=materials(root).find(m=>m.name==='fixed_single_layer_shower_glass');assert.ok(glass);assert.equal(glass.color.getHexString(),'cbe2e5');assert.equal(glass.opacity,.16);assert.equal(glass.userData.cabinetGlass,undefined);}finally{disposeTree(root)}
});
