import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import * as THREE from '../vendor/three/three.module.min.js';
import Model from '../home-layout-model.js';
import vm from 'node:vm';

globalThis.HomeLayout=Model;
const root=process.cwd(),dir=fs.mkdtempSync(path.join(os.tmpdir(),'synthetic-sofa-style-size-review-'));
for(const name of fs.readdirSync(path.join(root,'home3d')).filter(name=>name.endsWith('.mjs'))){
 const text=fs.readFileSync(path.join(root,'home3d',name),'utf8').replace(/(from\s+["'])([^"']+)(["'])/g,(_all,a,spec,b)=>a+(spec.startsWith('/vendor/')?new URL('..'+spec,import.meta.url).href:spec.startsWith('../')?new URL(spec,import.meta.url).href:spec.startsWith('./')&&!(true)?new URL('../home3d/'+spec.slice(2),import.meta.url).href:spec)+b).replaceAll("'../home-appearance-model.js'",JSON.stringify(new URL('../home-appearance-model.js',import.meta.url).href)).replaceAll("'../home-layout-model.js'",JSON.stringify(new URL('../home-layout-model.js',import.meta.url).href)).replaceAll("'../home-device-identity.js'",JSON.stringify(new URL('../home-device-identity.js',import.meta.url).href)).replace(/(['"])(\/vendor\/[^'"]+|\.\.\/vendor\/[^'"]+)\1/g,(_match,_quote,url)=>JSON.stringify(pathToFileURL(path.resolve(root,url.startsWith('/')?'.'+url:'home3d/'+url)).href));
 fs.writeFileSync(path.join(dir,name),text);
}

const {HomeScene}=await import(pathToFileURL(path.join(dir,'scene.mjs')));
const {furnishingObject,deviceObject,disposeTree}=await import(pathToFileURL(path.join(dir,'objects.mjs')));
const {objectFootprint}=await import(pathToFileURL(path.join(dir,'model-placement.mjs')));

test.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
const near=(a,b,label='')=>assert.ok(Math.abs(a-b)<1e-5,`${label}: ${a} ≈ ${b}`);
function fixture(axisScale,patch={}){
 const r={id:'synthetic-axis-review',name:'示例空间',spaceId:null,x:10,z:-4,rotation:19,height:3,color:'#445566',
  points:[{x:-4,z:-4},{x:4,z:-4},{x:4,z:4},{x:-4,z:4}],openings:[],
  decor:{kind:'none',items:[{id:'scaled_sofa',model:'sofa',name:'示例沙发',x:0,z:0,rotation:37,scale:1.137,color:'#aabbcc',...(axisScale?{axisScale}:{}),...patch}]}};
 const layout=Model.validate({...Model.empty(),rooms:[r],devices:[]});
 const group=furnishingObject(layout.rooms[0]),parent=new THREE.Group();parent.position.set(r.x,0,r.z);parent.rotation.y=-r.rotation*Math.PI/180;parent.add(group);parent.updateMatrixWorld(true);
 const scene=Object.assign(Object.create(HomeScene.prototype),{layout,furnitureNodes:new Map(group.children.map(node=>[node.userData.id,node]))});
 const id=r.id+'::scaled_sofa',node=scene.furnitureNodes.get(id);
 return {layout,scene,node,id,group,parent,shape:()=>objectFootprint(node),dispose:()=>disposeTree(group)};
}

function target(f,style,material='fabric'){
 const next=Model.updateProperty(f.layout,{type:'furniture',id:f.id},'appearance.style',style);
 const item=next.rooms[0].decor.items[0];item.appearance.material=material;return item;
}
function compensatedObject(f,patch){
 const next=Model.updateProperty(f.layout,{type:'furniture',id:f.id},'appearance.style',patch.appearance.style);
 Object.assign(next.rooms[0].decor.items[0],patch);const group=furnishingObject(next.rooms[0]);
 return {group,node:group.children.find(n=>n.userData.id===f.id)};
}
test('sofa style compensation preserves actual local width depth height at arbitrary yaw and independent scale',()=>{
 for(const style of ['angled_left','angled_right','chaise_left','chaise_right','armchair']){
  const f=fixture({x:1.3,y:.8,z:.7});try{
   const source=JSON.stringify(f.layout),matrix=f.node.matrixWorld.clone(),before=f.shape(),patch=target(f,style),adjust=f.scene.furnitureAppearanceSize(f.id,patch);assert.ok(adjust?.axisScale);
   const rendered=compensatedObject(f,{...patch,...adjust});try{const after=objectFootprint(rendered.node);near(after.width,before.width);near(after.depth,before.depth);near(after.top-after.bottom,before.top-before.bottom);near(after.x,before.x);near(after.z,before.z);near(rendered.node.rotation.y,f.node.rotation.y);assert.equal(f.scene.furnitureFits(f.id,{...patch,...adjust}),true,'replacement does not collide with itself');}finally{disposeTree(rendered.group);}
   assert.equal(JSON.stringify(f.layout),source);f.node.updateMatrixWorld(true);assert.ok(f.node.matrixWorld.equals(matrix));
  }finally{f.dispose();}
 }
});
test('compensation measures asynchronous model dimensions and a nonunit preset base scale',()=>{
 const f=fixture({x:1.4,y:.9,z:.8});try{
  for(const child of [...f.node.children]){f.node.remove(child);disposeTree(child);}
  const live=new THREE.Mesh(new THREE.BoxGeometry(2.23,.91,1.07),new THREE.MeshStandardMaterial({color:'#aabbcc'}));live.position.y=.455;f.node.add(live);
  f.node.scale.multiplyScalar(.76);f.node.userData.baseScale=.76;f.node.updateMatrixWorld(true);
  const before=f.shape(),source=JSON.stringify(f.layout),patch=target(f,'angled_right'),adjust=f.scene.furnitureAppearanceSize(f.id,patch),rendered=compensatedObject(f,{...patch,...adjust});
  try{const after=objectFootprint(rendered.node);near(after.width,before.width);near(after.depth,before.depth);near(after.top-after.bottom,before.top-before.bottom);near(f.scene.furnitureData(f.id).scale,1.137);assert.equal(JSON.stringify(f.layout),source);}finally{disposeTree(rendered.group);}
 }finally{f.dispose();}
});
test('material-only edits keep existing pose and independent factors without compensation',()=>{
 const f=fixture({x:1.3,y:.8,z:.7},{model:undefined,appearance:{type:'sofa',style:'angled_left',material:'fabric_wood'}});try{
  const before=JSON.stringify(f.layout),patch={...f.layout.rooms[0].decor.items[0],appearance:{type:'sofa',style:'angled_left',material:'fabric_marble'}};
  assert.equal(f.scene.furnitureAppearanceSize(f.id,patch),null);assert.equal(JSON.stringify(f.layout),before);assert.deepEqual(patch.axisScale,{x:1.3,y:.8,z:.7});assert.equal(patch.rotation,37);
 }finally{f.dispose();}
});
test('returning from an angled sofa preserves measured size while unrelated type changes keep their usual behavior',()=>{
 const f=fixture({x:.6,y:1.1,z:.8},{model:undefined,appearance:{type:'sofa',style:'angled_left',material:'fabric_wood'}});try{
  const before=f.shape(),patch=target(f,'standard'),adjust=f.scene.furnitureAppearanceSize(f.id,patch),rendered=compensatedObject(f,{...patch,...adjust});try{const after=objectFootprint(rendered.node);near(after.width,before.width);near(after.depth,before.depth);near(after.top-after.bottom,before.top-before.bottom);}finally{disposeTree(rendered.group);}
  assert.equal(f.scene.furnitureAppearanceSize(f.id,{appearance:{type:'bed',style:'standard',material:'fabric'}}),null);
 }finally{f.dispose();}
});
test('axis limits and genuine furniture collisions remain authoritative after compensation',()=>{
 const tiny=fixture({x:.1,y:1,z:1});try{const before=JSON.stringify(tiny.layout);assert.throws(()=>tiny.scene.furnitureAppearanceSize(tiny.id,target(tiny,'angled_left')),/范围|比例|尺寸|限制/);assert.equal(JSON.stringify(tiny.layout),before);}finally{tiny.dispose();}
 const f=fixture({x:1.3,y:.8,z:.7});const other=new THREE.Group();other.add(new THREE.Mesh(new THREE.BoxGeometry(.3,1,.3),new THREE.MeshBasicMaterial()));other.position.set(f.node.position.x,.5,f.node.position.z);other.userData={id:'synthetic-axis-review::obstacle',roomId:'synthetic-axis-review',model:'chair',baseScale:1};f.scene.furnitureNodes.set(other.userData.id,other);
 try{const patch=target(f,'angled_right'),adjust=f.scene.furnitureAppearanceSize(f.id,patch);assert.equal(f.scene.furnitureFits(f.id,{...patch,...adjust}),false);assert.equal(f.scene.furnitureFits(f.id,{...patch,...adjust,x:20}),false);}finally{f.dispose();disposeTree(other);}
});
test('the actual property editor commits compensated sizes into the existing draft and retains failed edits',()=>{
 const source=fs.readFileSync(path.join(root,'home3d/app.mjs'),'utf8'),method=source.slice(source.indexOf('  applyProperties('),source.indexOf('  turnFurniture('));
 const apply=vm.runInNewContext('({'+method+'}).applyProperties',{G:Model});
 for(const collision of [false,true]){
  const f=fixture({x:1.3,y:.8,z:.7});try{
   f.layout.rooms[0].points=[{x:-1.6,z:-1.3},{x:1.6,z:-1.3},{x:1.6,z:1.3},{x:-1.6,z:1.3}];assert.equal(f.scene.furnitureFits(f.id,target(f,'angled_left')),false,'default fullsize angled sofa does not fit the tight room');
   const messages=[],input={dataset:{prop:'appearance.style'},value:'angled_left',type:'select-one',checkValidity:()=>true},panel={querySelectorAll:()=>[input],querySelector:()=>null},sourceLayout=f.layout;
   if(collision){const other=new THREE.Group();other.add(new THREE.Mesh(new THREE.BoxGeometry(.3,1,.3),new THREE.MeshBasicMaterial()));other.position.set(f.node.position.x,.5,f.node.position.z);other.userData={id:'synthetic-axis-review::collision',roomId:'synthetic-axis-review',model:'chair',baseScale:1};f.scene.furnitureNodes.set(other.userData.id,other);}
   const app={layout:f.layout,selected:{type:'furniture',id:f.id},scene:f.scene,newSchemeDraft:false,pendingProperties:true,propertyValues:new Map([['appearance.style','standard']]),clearAnglePreview(){},el:()=>panel,renderButtons(){},status:(message)=>messages.push(message),commit(next){this.layout=next;}};
   assert.equal(apply.call(app),!collision);assert.equal(app.newSchemeDraft,false);assert.equal(input.value,'angled_left');for(const key of ['x','z','rotation','scale','color','name'])assert.equal(app.layout.rooms[0].decor.items[0][key],sourceLayout.rooms[0].decor.items[0][key]);
   if(collision){assert.equal(app.layout,sourceLayout);assert.equal(app.pendingProperties,true);assert.ok(messages.some(message=>/重叠|边界|其他家具/.test(message)));}
   else{assert.equal(app.pendingProperties,false);assert.equal(app.layout.rooms[0].decor.items[0].appearance.style,'angled_left');const rendered=furnishingObject(app.layout.rooms[0]);try{const after=objectFootprint(rendered.children[0]),before=f.shape();near(after.width,before.width);near(after.depth,before.depth);near(after.top-after.bottom,before.top-before.bottom);}finally{disposeTree(rendered);}}
  }finally{for(const n of f.scene.furnitureNodes.values())if(n!==f.node)disposeTree(n);f.dispose();}
 }
});
test('the actual property editor changes only the side table finish on a material-only edit',()=>{
 const source=fs.readFileSync(path.join(root,'home3d/app.mjs'),'utf8'),method=source.slice(source.indexOf('  applyProperties('),source.indexOf('  turnFurniture('));
 const apply=vm.runInNewContext('({'+method+'}).applyProperties',{G:Model}),f=fixture({x:1.3,y:.8,z:.7},{model:undefined,appearance:{type:'sofa',style:'angled_left',material:'fabric_wood'}});
 try{const input={dataset:{prop:'appearance.material'},value:'fabric_marble',type:'select-one',checkValidity:()=>true},before=structuredClone(f.layout.rooms[0].decor.items[0]);
  const app={layout:f.layout,selected:{type:'furniture',id:f.id},scene:f.scene,newSchemeDraft:false,pendingProperties:true,propertyValues:new Map([['appearance.material','fabric_wood']]),clearAnglePreview(){},el:()=>({querySelectorAll:()=>[input],querySelector:()=>null}),renderButtons(){},status(){},commit(next){this.layout=next;}};
  assert.equal(apply.call(app),true);const after=app.layout.rooms[0].decor.items[0];assert.equal(after.appearance.material,'fabric_marble');before.appearance.material='fabric_marble';assert.deepEqual(after,before);assert.equal(app.newSchemeDraft,false);assert.equal(app.pendingProperties,false);
 }finally{f.dispose();}
});
