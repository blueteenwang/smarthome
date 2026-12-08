import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import Layout from '../home-layout-model.js';
import * as THREE from '../vendor/three/three.module.min.js';

globalThis.HomeLayout=Layout;
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'synthetic-sofa-style-size-'));
for(const name of fs.readdirSync('home3d').filter(name=>name.endsWith('.mjs'))){
  const file=path.resolve('home3d',name);
  const source=fs.readFileSync(file,'utf8').replace(/(from\s+["'])([^"']+)(["'])/g,(_all,a,spec,b)=>a+(spec.startsWith('/vendor/')?new URL('..'+spec,import.meta.url).href:spec.startsWith('../')?new URL(spec,import.meta.url).href:spec.startsWith('./')&&!(true)?new URL('../home3d/'+spec.slice(2),import.meta.url).href:spec)+b).replace(/(['"])\.\.\/(home-appearance-model|home-device-identity|home-layout-model)\.js\1/g,(_m,_q,id)=>JSON.stringify(pathToFileURL(path.resolve(id+'.js')).href)).replace(/(['"])(\/vendor\/[^'"]+|\.\.\/vendor\/[^'"]+)\1/g,(_m,_q,url)=>JSON.stringify(pathToFileURL(path.resolve(url.startsWith('/')?'.'+url:'home3d/'+url)).href));
  fs.writeFileSync(path.join(dir,name),source);
}
const {HomeScene}=await import(pathToFileURL(path.join(dir,'scene.mjs')));
const {furnishingObject,disposeTree}=await import(pathToFileURL(path.join(dir,'objects.mjs')));
const {objectFootprint}=await import(pathToFileURL(path.join(dir,'model-placement.mjs')));
test.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
function fixture({preset=false}={}){
  const room={id:'synthetic-size-room',name:'示例空间',spaceId:null,x:0,z:0,rotation:0,height:3,color:'#445566',points:[{x:-1.2,z:-1.2},{x:1.2,z:-1.2},{x:1.2,z:1.2},{x:-1.2,z:1.2}],openings:[],decor:{kind:preset?'living':'none',items:preset?[]:[{id:'sofa',model:'sofa',x:0,z:0,rotation:37,scale:1,color:'#346789'}]}};
  const layout=Layout.validate({...Layout.empty(),rooms:[room]}),group=furnishingObject(layout.rooms[0]),object=group.children.find(o=>preset?o.userData.key==='living_sofa':o.userData.key==='sofa');
  const scene=Object.assign(Object.create(HomeScene.prototype),{layout,furnitureNodes:new Map(group.children.map(o=>[o.userData.id,o]))});return {layout,group,scene,id:object.userData.id,object};
}
const dims=o=>{const s=objectFootprint(o);return [s.width,s.top-s.bottom,s.depth]};
const near=(a,b)=>a.forEach((v,i)=>assert.ok(Math.abs(v-b[i])<1e-5,`${a} ≈ ${b}`));

test('style change preserves measured sofa dimensions so a valid narrow-room sofa remains valid',()=>{
  const f=fixture(),before=JSON.stringify(f.layout),transform=f.object.matrix.clone();
  try{
    assert.equal(f.scene.furnitureFits(f.id),true);
    const patch={appearance:{type:'sofa',style:'angled_right',material:'fabric_marble'},rotation:37};
    assert.equal(f.scene.furnitureFits(f.id,patch),false,'uncompensated native 4.25m sofa exceeds room');
    Object.assign(patch,f.scene.furnitureAppearanceSize(f.id,patch));
    const replacement=f.scene.furnitureReplacement(f.id,patch);try{near(dims(replacement.object),dims(f.object))}finally{disposeTree(replacement.group)}
    assert.equal(f.scene.furnitureFits(f.id,patch),true);
    assert.equal(f.scene.furnitureFits(f.id,{...patch,x:5}),false,'real boundary checks still apply');
    const obstacle=new THREE.Group();obstacle.add(new THREE.Mesh(new THREE.BoxGeometry(.4,.5,.4),new THREE.MeshBasicMaterial()));obstacle.position.y=.35;obstacle.userData={id:'synthetic-size-room::obstacle',roomId:'synthetic-size-room',key:'obstacle',baseScale:1};f.scene.furnitureNodes.set(obstacle.userData.id,obstacle);
    try{assert.equal(f.scene.furnitureFits(f.id,patch),false,'actual solid obstacle remains blocking')}finally{disposeTree(obstacle)}
    assert.equal(JSON.stringify(f.layout),before);assert.ok(f.object.matrix.equals(transform));
  }finally{disposeTree(f.group)}
});

test('preset sofa style edits preserve fitted dimensions and material-only changes do not adjust size',()=>{
  const f=fixture({preset:true});
  try{
    const patch={appearance:{type:'sofa',style:'chaise_left',material:'fabric'}};
    const size=f.scene.furnitureAppearanceSize(f.id,patch);assert.ok(size);
    const replacement=f.scene.furnitureReplacement(f.id,{...patch,...size});try{near(dims(replacement.object),dims(f.object))}finally{disposeTree(replacement.group)}
    assert.equal(f.scene.furnitureAppearanceSize(f.id,{appearance:{type:'sofa',style:'standard',material:'fabric'}}),null);
    assert.equal(f.scene.furnitureAppearanceSize(f.id,{model:'table'}),null);
    f.object.scale.multiplyScalar(.01);
    assert.throws(()=>f.scene.furnitureAppearanceSize(f.id,{...patch,scale:1}),/0\.1.*10/);
  }finally{disposeTree(f.group)}
});

test('stretched television cabinets retain measured dimensions across repeated media-wall style changes',()=>{
 const base=fixture();disposeTree(base.group);
 const source=structuredClone(base.layout),r=source.rooms[0];r.points=[{x:-2.2,z:-1.6},{x:2.2,z:-1.6},{x:2.2,z:1.6},{x:-2.2,z:1.6}];r.decor.items=[{id:'sofa',model:'tvstand',x:0,z:0,rotation:37,scale:1.1,axisScale:{x:2.25,y:.8,z:1.2},color:'#385062'}];
 let layout=Layout.validate(source),group=furnishingObject(layout.rooms[0]);const before=JSON.stringify(layout),initial=dims(group.children[0]);
 try{
   for(const style of ['media_wall','standard','media_wall']){
     const object=group.children[0],id=object.userData.id,scene=Object.assign(Object.create(HomeScene.prototype),{layout,furnitureNodes:new Map([[id,object]])}),patch={appearance:{type:'tvstand',style,material:'default'}};
     if(style==='media_wall')assert.equal(scene.furnitureFits(id,patch),false,'inherited width axes must not enlarge a 3.8m replacement');
     Object.assign(patch,scene.furnitureAppearanceSize(id,patch));assert.ok(patch.axisScale);assert.equal(scene.furnitureFits(id,patch),true);
     const next=Layout.setFurniture(layout,id,patch),replacement=furnishingObject(next.rooms[0]);near(dims(replacement.children[0]),initial);
     const saved=next.rooms[0].decor.items[0];assert.equal(saved.rotation,37);assert.equal(saved.scale,1.1);assert.equal(saved.color,'#385062');assert.equal(saved.x,0);assert.equal(saved.z,0);
     disposeTree(group);group=replacement;layout=next;
   }
   assert.equal(JSON.stringify(Layout.validate(source)),before,'style changes leave the original saved source untouched');
 }finally{disposeTree(group)}
});

test('changing dining chair style preserves the measured size instead of inheriting incompatible native axes',()=>{
 const room={id:'synthetic-chair-style',name:'演示餐区',spaceId:null,x:0,z:0,height:3,rotation:0,color:'#445566',points:[{x:-2,z:-2},{x:2,z:-2},{x:2,z:2},{x:-2,z:2}],openings:[],decor:{kind:'none',items:[{id:'chair',model:'chair',x:.1,z:-.1,rotation:37,scale:1.1,axisScale:{x:.8,y:1.1,z:.7},color:'#c8bba7'}]}};
 const layout=Layout.validate({...Layout.empty(),rooms:[room]}),before=JSON.stringify(layout),group=furnishingObject(layout.rooms[0]),object=group.children[0];
 const scene=Object.assign(Object.create(HomeScene.prototype),{layout,furnitureNodes:new Map(group.children.map(o=>[o.userData.id,o]))});
 try{const patch={appearance:{type:'chair',style:'upholstered',material:'default'}};Object.assign(patch,scene.furnitureAppearanceSize(object.userData.id,patch));const replacement=scene.furnitureReplacement(object.userData.id,patch);try{near(dims(replacement.object),dims(object));assert.equal(scene.furnitureFits(object.userData.id,patch),true);}finally{disposeTree(replacement.group)}assert.equal(JSON.stringify(layout),before);}finally{disposeTree(group)}
});
