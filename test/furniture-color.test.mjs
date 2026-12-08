import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import Layout from '../home-layout-model.js';
import * as THREE from '../vendor/three/three.module.min.js';
import {OwlnestScene,tintOwlnestFurniture} from '../home3d/owlnest-scene.mjs';
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'synthetic-furniture-color-'));
for(const file of fs.readdirSync('home3d').filter(name=>name.endsWith('.mjs'))) {
  const source=fs.readFileSync(path.join('home3d',file),'utf8').replace(/(from\s+["'])([^"']+)(["'])/g,(_all,a,spec,b)=>a+(spec.startsWith('/vendor/')?new URL('..'+spec,import.meta.url).href:spec.startsWith('../')?new URL(spec,import.meta.url).href:spec.startsWith('./')&&!(true)?new URL('../home3d/'+spec.slice(2),import.meta.url).href:spec)+b).replaceAll("'../home-appearance-model.js'",JSON.stringify(new URL('../home-appearance-model.js',import.meta.url).href)).replaceAll("'../home-layout-model.js'",JSON.stringify(new URL('../home-layout-model.js',import.meta.url).href)).replaceAll("'../home-device-identity.js'",JSON.stringify(new URL('../home-device-identity.js',import.meta.url).href)).replace(/(['"])(\/vendor\/[^'"]+|\.\.\/vendor\/[^'"]+)\1/g,
    (_match,_quote,url)=>JSON.stringify(pathToFileURL(path.resolve(url.startsWith('/')?'.'+url:'home3d/'+url)).href));
  fs.writeFileSync(path.join(dir,file),source);
}
const {furnishingObject,tintFurniture,disposeTree}=await import(pathToFileURL(path.join(dir,'objects.mjs')));
const {HomeScene}=await import(pathToFileURL(path.join(dir,'scene.mjs')));
globalThis.HomeLayout=Layout;
test.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
const room=(kind='living')=>({id:'synthetic-room',name:'Synthetic room',spaceId:null,x:0,z:0,height:3,rotation:0,
  points:[{x:-4,z:-4},{x:4,z:-4},{x:4,z:4},{x:-4,z:4}],decor:{kind,items:[]}});
function colors(object) {
  const result=[];object.traverse(node=>{
    for(const material of Array.isArray(node.material)?node.material:node.material?[node.material]:[])
      if(material.color)result.push('#'+material.color.getHexString());
  });return result;
}
function data(object) {
  return HomeScene.prototype.furnitureData.call({furnitureNodes:new Map([[object.userData.id,object]])},object.userData.id);
}

test('all presets and custom models expose a real rendered default rather than a universal picker color',()=>{
  for(const kind of ['living','bedroom','study','kitchen','bath','balcony']) {
    const group=furnishingObject(room(kind));
    try{for(const object of group.children){const value=data(object);assert.equal(value.color,null);
      assert.match(value.defaultColor,/^#[a-f\d]{6}$/);assert.equal(value.effectiveColor,value.defaultColor);
      assert.ok(colors(object).includes(value.defaultColor),kind+': '+object.userData.key);}}
    finally{disposeTree(group);}
  }
  for(const {id:model}of Layout.furnitureCatalog) {
    const r=room('none');r.decor.items=[{id:'chosen',model,x:0,z:0,rotation:0,scale:1}];
    const group=furnishingObject(r);
    try{const value=data(group.children[0]);assert.ok(colors(group.children[0]).includes(value.defaultColor),model);}
    finally{disposeTree(group);}
  }
  const group=furnishingObject(room());
  const sofa=group.children.find(o=>o.userData.key==='living_sofa');
  assert.equal(data(sofa).defaultColor,'#446c70');disposeTree(group);
});

test('selected finish is exact sRGB and reset regenerates the original default palette',()=>{
  const r=room(),base=furnishingObject(r),sofa=base.children.find(o=>o.userData.key==='living_sofa');
  const before=colors(sofa);
  r.decor.items=[{id:'living_sofa',color:'#b58863'}];
  const colored=furnishingObject(r),chosen=colored.children.find(o=>o.userData.key==='living_sofa');
  assert.equal(data(chosen).color,'#b58863');assert.equal(data(chosen).effectiveColor,'#b58863');
  assert.equal(data(chosen).defaultColor,'#446c70');assert.ok(colors(chosen).includes('#b58863'));
  assert.equal(colors(chosen).includes('#446c70'),false);
  r.decor.items=[];const reset=furnishingObject(r);
  assert.deepEqual(colors(reset.children.find(o=>o.userData.key==='living_sofa')),before);
  for(const group of [base,colored,reset])disposeTree(group);
});

test('dark observed blue and brown finishes remain recolorable while metal and dark trim stay separate',()=>{
  for(const originalColor of ['#112233','#332211']) {
    const r=room('none');r.decor.reconstruction={items:[{kind:'sofa',name:'Synthetic sofa',x:0,z:0,y:0,
      width:2,depth:.9,height:.8,rotation:0,color:originalColor}]};
    r.decor.items=[{id:'observed_0',color:'#ddeeaa'}];
    const group=furnishingObject(r),object=group.children[0];
    assert.equal(data(object).defaultColor,originalColor);assert.ok(colors(object).includes('#ddeeaa'));
    assert.equal(colors(object).includes(originalColor),false);assert.ok(colors(object).includes('#444449'));
    disposeTree(group);
  }
});

test('tint isolates shared materials and repeated dark-to-light changes do not accumulate or lose finish eligibility',()=>{
  const shared=new THREE.MeshStandardMaterial({color:'#446c70'}),trim=new THREE.MeshStandardMaterial({color:'#101010'});
  const selected=new THREE.Group(),neighbour=new THREE.Group();
  selected.userData.defaultColor='#446c70';
  selected.add(new THREE.Mesh(new THREE.BoxGeometry(),shared),new THREE.Mesh(new THREE.BoxGeometry(.1,.1,.1),trim));
  neighbour.add(new THREE.Mesh(new THREE.BoxGeometry(),shared));
  tintFurniture(selected,'#010203');assert.equal(selected.children[0].material.color.getHexString(),'010203');
  tintFurniture(selected,'#aabbcc');assert.equal(selected.children[0].material.color.getHexString(),'aabbcc');
  assert.equal(selected.children[1].material.color.getHexString(),'101010');
  assert.equal(shared.color.getHexString(),'446c70');assert.equal(neighbour.children[0].material,shared);
  disposeTree(selected);disposeTree(neighbour);trim.dispose();
});

test('late reference assets preserve the effective default finish and never replace the saved color metadata',async()=>{
  const r=room(),group=furnishingObject(r),sofa=group.children.find(o=>o.userData.key==='living_sofa');
  let complete;
  const adapter=new OwlnestScene({details:{enabled:false},setSelection(){}},disposeTree,
    {loadModel:()=>new Promise(resolve=>{complete=resolve;})});
  adapter.modelCount=0;adapter.furniture(r,group);
  const model=new THREE.Group();
  model.add(new THREE.Mesh(new THREE.BoxGeometry(),new THREE.MeshStandardMaterial({name:'carpetBlue',color:'#bb9966'})),
    new THREE.Mesh(new THREE.BoxGeometry(.1,.1,.1),new THREE.MeshStandardMaterial({name:'metal',color:'#777777'})));
  complete(model);await adapter.settled();
  assert.ok(colors(sofa).includes('#446c70'));assert.ok(colors(sofa).includes('#777777'));
  assert.equal(data(sofa).color,null);assert.equal(data(sofa).defaultColor,'#446c70');
  assert.equal(data(sofa).effectiveColor,'#446c70');
  adapter.dispose();disposeTree(group);
});

test('reference finish remains exact across repeated dark selections without mutating the input template',()=>{
  const source=new THREE.MeshStandardMaterial({name:'carpetBlue',color:'#112233'});
  const model=new THREE.Group();model.add(new THREE.Mesh(new THREE.BoxGeometry(),source));
  tintOwlnestFurniture(model,'sofa','#010203');tintOwlnestFurniture(model,'sofa','#abcdef');
  assert.equal(model.children[0].material.color.getHexString(),'abcdef');
  assert.equal(source.color.getHexString(),'112233');disposeTree(model);source.dispose();
});

test('observed defaults always describe a rendered finish, including kinds with intrinsic material details',()=>{
  for(const kind of ['sofa','chair','coffee','dining','tvwall','bed','desk','wardrobe','fridge','washer','window','curtain','vent','plant']) {
    const r=room('none');r.decor.reconstruction={items:[{kind,name:'Synthetic '+kind,x:0,z:0,y:0,
      width:2,depth:1,height:1,rotation:0,color:'#9aaabb'}]};
    const group=furnishingObject(r),object=group.children[0];
    assert.ok(colors(object).includes(data(object).defaultColor),kind);
    assert.equal(data(object).effectiveColor,data(object).defaultColor);disposeTree(group);
  }
});
