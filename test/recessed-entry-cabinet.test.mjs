import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from '../vendor/three/three.module.min.js';
import A from '../home-appearance-model.js';
import G from '../home-layout-model.js';
import {ENTRY_LIGHT_LAYOUT} from '../home3d/recessed-entry-cabinet.mjs';
import {createPhotoFurniture,PHOTO_FURNITURE} from '../home3d/photo-furnishings.mjs';
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-5,`${a} ≈ ${b}`);
function dispose(root){const gs=new Set(),ms=new Set(),ts=new Set();root.traverse(n=>{if(n.geometry)gs.add(n.geometry);for(const m of Array.isArray(n.material)?n.material:n.material?[n.material]:[]){ms.add(m);for(const t of Object.values(m))if(t?.isTexture)ts.add(t);}});ts.forEach(x=>x.dispose());ms.forEach(x=>x.dispose());gs.forEach(x=>x.dispose());}
test('entry cabinet is an existing editable furniture type with a new style, unchanged default and legacy roundtrip',()=>{
 const appearance={type:'shoe_cabinet',style:'recessed_console',material:'default'};
 assert.equal(A.furnitureModel({appearance}),'recessed_console_shoe_cabinet');assert.deepEqual(A.normalizeFurniture({model:'recessed_console_shoe_cabinet'}),appearance);
 assert.equal(A.furnitureModel({appearance:{type:'shoe_cabinet'}}),'shoe_cabinet');assert.deepEqual(A.catalog('furniture').find(r=>r.id==='shoe_cabinet').styles.map(s=>s.id),['standard','recessed_console']);
 const layout=G.validate({...G.empty(),rooms:[{id:'synthetic_entry',name:'Synthetic entry',spaceId:null,x:0,z:0,rotation:0,height:2.7,points:[{x:-3,z:-3},{x:3,z:-3},{x:3,z:3},{x:-3,z:3}],decor:{kind:'none',items:[{id:'synthetic_cabinet',appearance,x:0,z:0,rotation:90,color:'#eeece3',axisScale:{x:.8,y:1,z:1.1}}]}}]});assert.deepEqual(G.validate(A.toLegacyLayout(layout)),layout);
});
test('curved cabinet returns surround an actual recessed display and raised handleless drawer band',()=>{
 const root=createPhotoFurniture(T,'recessed_console_shoe_cabinet');try{root.updateMatrixWorld(true);const b=new T.Box3().setFromObject(root),s=b.getSize(new T.Vector3());[s.x,s.y,s.z].forEach((x,i)=>near(x,PHOTO_FURNITURE.recessed_console_shoe_cabinet[i]));near(b.min.y,0);near(b.getCenter(new T.Vector3()).x,0);near(b.getCenter(new T.Vector3()).z,0);assert.equal(root.userData.entryCabinet.front,'+Z');
 const left=root.getObjectByName('left_curved_entry_column'),right=root.getObjectByName('right_curved_entry_column');for(const n of[left,right]){const normals=n.geometry.attributes.normal;let diagonal=false;for(let i=0;i<normals.count;i++)if(Math.abs(normals.getX(i))>.1&&Math.abs(normals.getZ(i))>.1)diagonal=true;assert.ok(diagonal,'the vertical return has genuine curved geometry');}
 const stone=root.getObjectByName('recessed_vertical_stone_back'),drawers=root.getObjectByName('handleless_graphite_drawer_fronts'),sculpture=root.getObjectByName('gold_radial_disc_sculpture');assert.equal(drawers.isInstancedMesh,true);assert.equal(drawers.count,4);
 const stoneBox=new T.Box3().setFromObject(stone),drawerBox=new T.Box3().setFromObject(drawers,true),discBox=new T.Box3().setFromObject(sculpture);assert.ok(stoneBox.max.z<-.1);assert.ok(drawerBox.min.y>.7);assert.ok(discBox.min.y>drawerBox.max.y);assert.ok(discBox.max.z<drawerBox.max.z-.1);
 const ray=new T.Raycaster(new T.Vector3(.13,1.9,1),new T.Vector3(0,0,-1));assert.equal(ray.intersectObject(root,true)[0].object.name,'recessed_vertical_stone_back');
 const consoleNode=root.getObjectByName('floating_graphite_console'),consoleBox=new T.Box3().setFromObject(consoleNode),leftBox=new T.Box3().setFromObject(left),rightBox=new T.Box3().setFromObject(right);
 assert.ok(drawerBox.max.z-Math.max(leftBox.max.z,rightBox.max.z)>.035,'grey fronts physically project beyond the white columns');
 near(consoleBox.min.x,-.36);near(consoleBox.max.x,.9);assert.ok(consoleBox.min.x>leftBox.min.x+.5,'left full-height doors stay exposed beside the asymmetric console');
 assert.ok(consoleBox.min.z>Math.min(leftBox.min.z,rightBox.min.z)+.015,'the rear console face is not coplanar with the columns');
 for(let x=-.30;x<=.85;x+=.05)for(const y of[.92,1.10]){const hit=new T.Raycaster(new T.Vector3(x,y,1),new T.Vector3(0,0,-1)).intersectObject(root,true)[0];assert.ok(['handleless_graphite_drawer_fronts','floating_graphite_console'].includes(hit.object.name),'the grey drawer band is never pierced by the white column');}
 for(const side of[1]){const hit=new T.Raycaster(new T.Vector3(side*1.3,1.02,0),new T.Vector3(-side,0,0)).intersectObject(root,true)[0];assert.equal(hit.object.name,'floating_graphite_console');}

 assert.equal(left.material.userData.furnitureFinish,true);for(const n of[stone,drawers,sculpture])assert.equal(n.material.userData.furnitureFinish,false);
 }finally{dispose(root)}
});
test('entry display sculpture and stone stay bounded, static, local and texture-budgeted',()=>{
 const root=createPhotoFurniture(T,'recessed_console_shoe_cabinet');try{let meshes=0,triangles=0;const textures=new Set();root.traverse(n=>{assert.ok(!n.isLight);assert.equal(n.onBeforeRender,T.Object3D.prototype.onBeforeRender);if(n.isMesh){meshes++;triangles+=(n.geometry.index?.count||n.geometry.attributes.position.count)/3*(n.count||1);}for(const m of Array.isArray(n.material)?n.material:n.material?[n.material]:[])for(const v of Object.values(m))if(v?.isTexture)textures.add(v);});assert.ok(meshes<=12);assert.ok(triangles<3000);assert.equal(textures.size,1);const t=[...textures][0];assert.equal(t.isDataTexture,true);assert.equal(t.image.width,128);assert.equal(t.image.height,128);assert.equal(t.generateMipmaps,true);assert.equal(t.minFilter,T.LinearMipmapLinearFilter);assert.equal(t.anisotropy,2);
 }finally{dispose(root)}
});

test('editable niche strips clear stone, sloped hood and console after canonical normalization',()=>{
 const root=createPhotoFurniture(T,'recessed_console_shoe_cabinet');try{root.updateMatrixWorld(true);const consoleBox=new T.Box3().setFromObject(root.getObjectByName('floating_graphite_console')),stoneBox=new T.Box3().setFromObject(root.getObjectByName('recessed_vertical_stone_back'));
 assert.equal(ENTRY_LIGHT_LAYOUT.length,4);for(const slot of ENTRY_LIGHT_LAYOUT){assert.ok(slot.z-slot.depth/2>stoneBox.max.z);assert.ok(slot.x-slot.width/2>.04&&slot.x+slot.width/2<.38);const bottom=slot.y-slot.height/2,top=slot.y+slot.height/2;assert.ok(top<consoleBox.min.y||bottom>consoleBox.max.y);const hoodAtStrip=(2.44+(.16/.3)*(slot.z+.15))*2.5/2.6;assert.ok(top<hoodAtStrip-.005,'upper strip stays under normalized sloped hood');}
 const hood=root.getObjectByName('sloped_white_display_hood');assert.equal(hood.material.side,T.DoubleSide);assert.equal(hood.material.userData.furnitureFinish,true);
 }finally{dispose(root)}
});
