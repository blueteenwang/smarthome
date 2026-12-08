import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import * as THREE from '../vendor/three/three.module.min.js';
import Layout from '../home-layout-model.js';

globalThis.HomeLayout=Layout;
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'synthetic-refined-integration-'));
for(const name of fs.readdirSync('home3d').filter(n=>n.endsWith('.mjs'))){
 const source=fs.readFileSync(path.join('home3d',name),'utf8').replace(/(['"])(\.\.\/[^'"]+\.js)\1/g,(_m,_q,url)=>JSON.stringify(pathToFileURL(path.resolve('home3d',url)).href)).replace(/(['"])(\/vendor\/[^'"]+|\.\.\/vendor\/[^'"]+)\1/g,(_m,_q,url)=>JSON.stringify(pathToFileURL(path.resolve(url.startsWith('/')?'.'+url:'home3d/'+url)).href));
 fs.writeFileSync(path.join(dir,name),source);
}
const {furnishingObject,tintFurniture,disposeTree}=await import(pathToFileURL(path.join(dir,'objects.mjs')));
const {objectFootprint}=await import(pathToFileURL(path.join(dir,'model-placement.mjs')));
const {HomeScene}=await import(pathToFileURL(path.join(dir,'scene.mjs')));
const {OwlnestScene}=await import(pathToFileURL(path.join(dir,'owlnest-scene.mjs')));
test.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-5,`${a} ≈ ${b}`);
const dimensions=object=>{const s=objectFootprint(object);return [s.width,s.top-s.bottom,s.depth]};
function fixture(item){const room={id:'synthetic-refined-room',name:'示例空间',spaceId:null,x:0,z:0,rotation:0,height:4,points:[{x:-5,z:-5},{x:5,z:-5},{x:5,z:5},{x:-5,z:5}],openings:[],decor:{kind:'none',items:[{id:'furnishing',x:.4,z:-.7,rotation:37,scale:1.1,...item}]}};const layout=Layout.validate({...Layout.empty(),rooms:[room]}),group=furnishingObject(layout.rooms[0]),object=group.children[0];return {layout,group,object,id:object.userData.id};}
function fixedColors(object){const colors=new Map();object.traverse(n=>{if(n.material&&(n.material.userData.furnitureFinish===false||n.material.name.startsWith('metal_')))colors.set(n.name,n.material.color.getHexString())});return colors;}

test('actual bed assembly retains the old metre box, transformed floor and pose while applying frame color only',()=>{
 for(const axisScale of [{x:1,y:1,z:1},{x:1.2,y:.8,z:1.15}]){
  const f=fixture({model:'bed',axisScale,color:'#647581'}),before=JSON.stringify(f.layout);
  try{
   const actual=dimensions(f.object),expected=[1.7*1.1*axisScale.x,.9*1.1*axisScale.y,2.01*1.1*axisScale.z];actual.forEach((value,i)=>near(value,expected[i]));near(objectFootprint(f.object).bottom,.12);near(f.object.position.x,.4);near(f.object.position.z,-.7);near(f.object.rotation.y,-37*Math.PI/180);assert.ok(f.object.userData.bedroomBed);
   let white=0;f.object.traverse(n=>{if(!n.material)return;if(n.material.name==='fabric_upholstered_bed')assert.equal(n.material.color.getHexString(),'647581');if(n.material.name.startsWith('linen_')){assert.equal(n.material.userData.furnitureFinish,false);assert.notEqual(n.material.color.getHexString(),'647581');white++}});assert.ok(white>=5);assert.equal(JSON.stringify(f.layout),before);
  }finally{disposeTree(f.group)}
 }
});

test('both utility style transitions preserve existing measured dimensions, independent factors, position and custom color',()=>{
 for(const initialStyle of ['standard','utility']){
  const f=fixture({appearance:{type:'sideboard',style:initialStyle,material:'default'},axisScale:{x:1.3,y:.9,z:1.2},color:'#68798a'}),before=JSON.stringify(f.layout),expected=dimensions(f.object);let group=f.group,layout=f.layout;
  try{
   for(const style of initialStyle==='standard'?['utility','standard']:['standard','utility']){
    const object=group.children[0],scene=Object.assign(Object.create(HomeScene.prototype),{layout,furnitureNodes:new Map([[f.id,object]])}),patch={appearance:{type:'sideboard',style,material:'default'}};
    Object.assign(patch,scene.furnitureAppearanceSize(f.id,patch));assert.ok(patch.axisScale);assert.equal(scene.furnitureFits(f.id,patch),true);assert.equal(scene.furnitureFits(f.id,{...patch,x:30}),false);
    const next=Layout.setFurniture(layout,f.id,patch),replacement=furnishingObject(next.rooms[0]),saved=next.rooms[0].decor.items[0];dimensions(replacement.children[0]).forEach((value,i)=>near(value,expected[i]));near(objectFootprint(replacement.children[0]).bottom,.12);assert.equal(saved.x,.4);assert.equal(saved.z,-.7);assert.equal(saved.rotation,37);assert.equal(saved.scale,1.1);assert.equal(saved.color,'#68798a');
    if(style==='utility'){assert.ok(replacement.children[0].userData.utilityCabinet);replacement.traverse(n=>{if(n.material?.name==='stone_utility_countertop'){assert.equal(n.material.userData.furnitureFinish,false);assert.notEqual(n.material.color.getHexString(),'68798a')}})}
    disposeTree(group);group=replacement;layout=next;
   }
   assert.equal(JSON.stringify(f.layout),before);
  }finally{disposeTree(group)}
 }
});

test('actual graph tint clones preserve fixed linen and stone shaders and dispose every observed owned resource once',()=>{
 for(const item of [{model:'bed'},{appearance:{type:'sideboard',style:'utility',material:'default'}}]){
  const f=fixture({...item,color:'#617181'}),fixed=fixedColors(f.object),resources=new Set(),counts=new Map(),programs=new Map();f.object.traverse(n=>{if(n.material)programs.set(n.name,n.material.customProgramCacheKey())});
  const observe=()=>f.group.traverse(n=>{for(const resource of [n.geometry,n.material])if(resource&&!resources.has(resource)){resources.add(resource);counts.set(resource,0);resource.addEventListener('dispose',()=>counts.set(resource,counts.get(resource)+1))}});
  observe();for(const color of ['#827163','#475b6d']){tintFurniture(f.object,color);observe();f.object.traverse(n=>{if(!n.material)return;if(fixed.has(n.name))assert.equal(n.material.color.getHexString(),fixed.get(n.name));else if(n.isMesh)assert.equal(n.material.color.getHexString(),color.slice(1));if(n.material.name==='stone_utility_countertop'){const shader={vertexShader:THREE.ShaderLib.physical.vertexShader,fragmentShader:THREE.ShaderLib.physical.fragmentShader};n.material.onBeforeCompile(shader);assert.match(shader.fragmentShader,/h3StoneNoise/);assert.equal(n.material.customProgramCacheKey(),programs.get(n.name))}})}
  disposeTree(f.group);for(const count of counts.values())assert.equal(count,1);
 }
});

test('actual Owlnest adapter preserves refined bed and utility graphs while continuing ordinary furniture enhancement',async()=>{
 const room={id:'synthetic-adapter-room',name:'示例空间',x:0,z:0,rotation:0,height:3,points:[{x:-5,z:-5},{x:5,z:-5},{x:5,z:5},{x:-5,z:5}],decor:{kind:'none',items:[{id:'bed',model:'bed',x:-2,z:0},{id:'utility',model:'utility_cabinet',x:2,z:-2},{id:'ordinary',model:'sofa',x:2,z:2}]}};
 const group=furnishingObject(room),bed=group.children.find(n=>n.userData.key==='bed'),utility=group.children.find(n=>n.userData.key==='utility'),bedChildren=[...bed.children],utilityChildren=[...utility.children],requested=[];
 const renderer=new OwlnestScene({details:{enabled:false}},disposeTree,{loadModel:options=>{requested.push(options.kind);return Promise.resolve(null)}});renderer.modelCount=0;
 try{assert.ok(bed.userData.bedroomBed);assert.ok(utility.userData.utilityCabinet);renderer.furniture(room,group);await renderer.settled();assert.deepEqual(requested,['sofa']);assert.deepEqual(bed.children,bedChildren);assert.deepEqual(utility.children,utilityChildren)}finally{renderer.dispose();disposeTree(group)}
});
