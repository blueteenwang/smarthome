import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import * as T from '../vendor/three/three.module.min.js';
import {PHOTO_FURNITURE,createPhotoFurniture} from '../home3d/photo-furnishings.mjs';
import A from '../home-appearance-model.js';
import G from '../home-layout-model.js';
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-5,`${a} ≈ ${b}`);
function dispose(root){const gs=new Set(),ms=new Set();root.traverse(n=>{if(n.geometry)gs.add(n.geometry);for(const m of Array.isArray(n.material)?n.material:n.material?[n.material]:[])ms.add(m)});for(const g of gs)g.dispose();for(const m of ms)m.dispose();}
const variants=[['bookcase','study_wall'],['desk','window_console'],['chair','study_frame'],['shoe_cabinet','recessed_console'],['vanity','stone_top'],['mirror_cabinet','triple'],['toilet','standard'],['shower','framed'],['vanity','wallhung'],['mirror_cabinet','standard'],['bed','tufted_bamboo'],['wardrobe','flat_drawers'],['wardrobe','multi_door'],['wardrobe','flat_doors'],['wardrobe','smoked_double_hanging'],['wallpanel','split'],['wallpanel','bulkhead'],['ottoman','standard'],['console','standard'],['air_purifier','standard'],['coffee_machine','standard'],['wardrobe','rounded_end'],['sideboard','sink_base'],['wardrobe','smoked_hanging'],['fridge','four_door'],['bed','upholstered_footboard'],['bed','panel'],['nightstand','drawers'],['bookcase','fitted'],['desk','fitted'],['desk','left_return'],['desk','right_return'],['sideboard','kitchen_base'],['sideboard','kitchen_upper'],['wallpanel','standard'],['wallpanel','slatted'],['wallpanel','panelled']];
test('photo-inspired styles are exposed through canonical controls and roundtrip strict layout validation',()=>{
 for(const[type,style]of variants){const appearance={type,style},model=A.furnitureModel({appearance});assert.ok(PHOTO_FURNITURE[model]);assert.equal(A.furnitureModel({model}),model);assert.ok(A.catalog('furniture').find(r=>r.id===type).styles.some(s=>s.id===style));const layout=G.validate({...G.empty(),rooms:[{id:'synthetic-room',name:'演示空间',spaceId:null,x:0,z:0,height:3,rotation:0,color:'#334455',points:[{x:-3,z:-3},{x:3,z:-3},{x:3,z:3},{x:-3,z:3}],openings:[],decor:{kind:'none',items:[{id:'module',appearance,x:0,z:0,rotation:23.5,color:'#779988',axisScale:{x:1.2,y:.8,z:1.3}}]}}]});const item=layout.rooms[0].decor.items[0];assert.equal(item.rotation,23.5);assert.equal(item.color,'#779988');assert.deepEqual(item.axisScale,{x:1.2,y:.8,z:1.3});assert.deepEqual(G.validate(JSON.parse(JSON.stringify(layout))),layout);}
 assert.equal(createPhotoFurniture(T,'remote_unsupported'),null);assert.equal(A.catalog('device').find(r=>r.id==='light').styles.find(s=>s.id==='panel').label,'平板灯');
});
test('all modules have exact independent metre envelopes, floor anchors and bounded local geometry',()=>{
 for(const[model,[w,h,d]]of Object.entries(PHOTO_FURNITURE)){const root=createPhotoFurniture(T,model);try{root.updateMatrixWorld(true);const b=new T.Box3().setFromObject(root),size=b.getSize(new T.Vector3());near(size.x,w);near(size.y,h);near(size.z,d);near(b.min.y,0);near((b.min.x+b.max.x)/2,0);near((b.min.z+b.max.z)/2,0);let meshes=0,triangles=0;const textures=new Set();root.traverse(n=>{assert.ok(!n.isLight);if(n.isMesh){meshes++;triangles+=(n.geometry.index?.count||n.geometry.attributes.position.count)/3*(n.count||1)}for(const m of Array.isArray(n.material)?n.material:n.material?[n.material]:[])for(const v of Object.values(m))if(v?.isTexture){assert.ok(['bamboo_sleeping_mat','stone_top_vanity','built_in_bathtub','recessed_console_shoe_cabinet','study_wall_bookcase','marble_panel_base_table'].includes(model));assert.equal(v.isDataTexture,true);assert.ok(v.image.width>0&&v.image.height>0);assert.ok(v.image.width<=128&&v.image.height<=128);textures.add(v);}});assert.equal(textures.size,['bamboo_sleeping_mat','stone_top_vanity','built_in_bathtub','recessed_console_shoe_cabinet','study_wall_bookcase','marble_panel_base_table'].includes(model)?1:0);assert.ok(meshes<36,model);assert.ok(triangles<15000,model);}finally{dispose(root)}}
});
test('soft beds retain white bedding while footboard and head panels remain distinct editable shapes',()=>{
 const foot=createPhotoFurniture(T,'upholstered_footboard_bed'),panel=createPhotoFurniture(T,'panel_headboard_bed');try{let raised,headPanels=0;foot.traverse(n=>{if(n.name==='raised_soft_footboard')raised=n});panel.traverse(n=>{if(n.name==='segmented_cream_headboard')headPanels++});assert.ok(raised);assert.equal(headPanels,3);let mattress;foot.traverse(n=>{if(n.name==='white_mattress')mattress=n});assert.equal(mattress.material.userData.furnitureFinish,false);assert.equal(mattress.material.color.getHexString(),'f1efe8');}finally{dispose(foot);dispose(panel)}
});
test('shelving and kitchen preserve stone/metal accents, paired burner detail and installed upper-module dimensions',()=>{
 const book=createPhotoFurniture(T,'fitted_bookcase'),base=createPhotoFurniture(T,'kitchen_base'),upper=createPhotoFurniture(T,'kitchen_upper'),slats=createPhotoFurniture(T,'slatted_wallpanel');try{const names=root=>{const ns=[];root.traverse(n=>ns.push(n.name));return ns};assert.ok(names(book).includes('stone_shelving_back'));assert.equal(names(base).filter(n=>n==='burner_support_ring').length,2);assert.ok(names(upper).includes('black_hood_control_strip'));assert.equal(names(upper).filter(n=>n==='underside_metal_filter').length,2);let instanced;slats.traverse(n=>{if(n.name==='vertical_slats')instanced=n});assert.equal(instanced.count,32);assert.equal(instanced.isInstancedMesh,true);}finally{[book,base,upper,slats].forEach(dispose)}
});

// Exercise the public renderer pipeline, not only the isolated module factory.
const integrationDir=fs.mkdtempSync(path.join(os.tmpdir(),'synthetic-photo-furniture-integration-'));
for(const name of ['objects','model-placement']){
 const original=new URL('../home3d/'+name+'.mjs',import.meta.url);
 const source=fs.readFileSync(original,'utf8').replace(/(from\s+["'])([^"']+)(["'])/g,(_m,a,spec,b)=>{const target=spec==='./objects.mjs'?path.join(integrationDir,'objects.mjs'):spec.startsWith('/vendor/')?new URL('..'+spec,import.meta.url):new URL(spec,original);return a+(typeof target==='string'?pathToFileURL(target).href:target.href)+b;});
 fs.writeFileSync(path.join(integrationDir,name+'.mjs'),source);
}
const {furnishingObject,disposeTree}=await import(pathToFileURL(path.join(integrationDir,'objects.mjs')));
const {objectFootprint}=await import(pathToFileURL(path.join(integrationDir,'model-placement.mjs')));
test.after(()=>fs.rmSync(integrationDir,{recursive:true,force:true}));
globalThis.HomeLayout=G;
test('actual furniture renderer and placement agree on all supported module envelopes and independent axes',()=>{
 assert.equal(Object.keys(PHOTO_FURNITURE).length,57);
 for(const[model,[w,h,d]]of Object.entries(PHOTO_FURNITURE))for(const axes of[{x:1,y:1,z:1},{x:.8,y:.9,z:1.2}]){
  const room=G.validate({...G.empty(),rooms:[{id:'synthetic-room',name:'演示空间',spaceId:null,x:0,z:0,height:3,rotation:0,color:'#334455',points:[{x:-3,z:-3},{x:3,z:-3},{x:3,z:3},{x:-3,z:3}],openings:[],decor:{kind:'none',items:[{id:'module',model,x:0,z:0,y:0,rotation:0,axisScale:axes,color:'#774455'}]}}]}).rooms[0];
  const group=furnishingObject(room);try{assert.equal(group.children.length,1);const object=group.children[0],bounds=new T.Box3().setFromObject(object),size=bounds.getSize(new T.Vector3()),footprint=objectFootprint(object);
   near(bounds.min.y,.12);near(size.x,w*axes.x);near(size.y,h*axes.y);near(size.z,d*axes.z);near(footprint.bottom,.12);near(footprint.top,.12+h*axes.y);near(footprint.width,w*axes.x);near(footprint.depth,d*axes.z);
   object.traverse(n=>{if(n.material?.userData?.furnitureFinish)assert.equal(n.material.color.getHexString(),'774455');if(n.name==='white_mattress')assert.equal(n.material.color.getHexString(),'f1efe8');if(n.name==='stone_shelving_back')assert.notEqual(n.material.color.getHexString(),'774455');});
  }finally{disposeTree(group)}
 }
});
