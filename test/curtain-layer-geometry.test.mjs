import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import Appearance from '../home-appearance-model.js';
import * as THREE from '../vendor/three/three.module.min.js';
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'synthetic-curtain-layers-'));
for(const file of fs.readdirSync('home3d').filter(name=>name.endsWith('.mjs'))){
  const source=fs.readFileSync(path.join('home3d',file),'utf8').replace(/(from\s+["'])([^"']+)(["'])/g,(_all,a,spec,b)=>a+(spec.startsWith('/vendor/')?new URL('..'+spec,import.meta.url).href:spec.startsWith('../')?new URL(spec,import.meta.url).href:spec.startsWith('./')&&!(true)?new URL('../home3d/'+spec.slice(2),import.meta.url).href:spec)+b)
    .replace(/(['"])(\.\.\/home-[^'"]+\.js)\1/g,(_match,_quote,url)=>JSON.stringify(new URL('../'+url.slice(3),import.meta.url).href))
    .replace(/(['"])(\/vendor\/[^'"]+|\.\.\/vendor\/[^'"]+)\1/g,(_match,_quote,url)=>JSON.stringify(pathToFileURL(path.resolve(url.startsWith('/')?'.'+url:'home3d/'+url)).href));
  fs.writeFileSync(path.join(dir,file),source);
}
const {deviceObject,tickDeviceVisual,disposeTree,appearanceColor}=await import(pathToFileURL(path.join(dir,'objects.mjs')));
const {coverVisualStyle}=await import(pathToFileURL(path.join(dir,'cover-state.mjs')));
test.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
const entity=(id,position,state='open')=>({entity_id:'cover.synthetic_'+id,state,attributes:{current_position:position,device_class:'curtain'}});
const placement=(style,color)=>({x:0,y:1.2,z:0,rotation:0,appearance:{type:'cover',style,...(color?{color}:{})}});
function fabrics(object){return object.userData.coverDisplay.panels;}
test('sheer is a canonical editable style with a lossless legacy alias and explicit precedence',()=>{
  assert.ok(Appearance.catalog('device').find(row=>row.id==='cover').styles.some(style=>style.id==='sheer'));
  const appearance=Appearance.updateDevice({type:'cover'},'style','sheer');
  assert.equal(Appearance.deviceModel(appearance),'sheer_curtain');
  assert.equal(appearanceColor('cover.synthetic_sheer',appearance),'#f6f4ef');
  assert.deepEqual(Appearance.normalizeDevice({model:'sheer_curtain'}),appearance);
  const exported=Appearance.toLegacyLayout({rooms:[],devices:[{appearance}]}).devices[0].appearance;
  assert.deepEqual(Appearance.normalizeDevice(exported),appearance);
  assert.equal(coverVisualStyle({...entity('sheer',20),attributes:{device_class:'blind'}},{appearance}),'sheer_curtain');
});
test('opaque and sheer cloth use independent HA targets, real folds and distinct fabric transparency',()=>{
  const opaque=deviceObject(entity('opaque',20),placement('standard','#74503b'),false,{now:1000});
  const sheer=deviceObject(entity('sheer',80),placement('sheer'),false,{now:1000});
  try{
    assert.equal(fabrics(opaque)[0].material.color.getHexString(),'74503b');
    assert.equal(fabrics(opaque)[0].material.transparent,false);
    assert.equal(fabrics(sheer)[0].material.color.getHexString(),'f6f4ef');
    assert.equal(fabrics(sheer)[0].material.transparent,true);
    assert.equal(fabrics(sheer)[0].material.depthWrite,false);
    assert.ok(fabrics(sheer)[0].material.opacity>0&&fabrics(sheer)[0].material.opacity<1);
    for(const object of [opaque,sheer]){
      const geometry=fabrics(object)[0].geometry;geometry.computeBoundingBox();
      assert.ok(geometry.boundingBox.max.z-geometry.boundingBox.min.z>.02);
      let backing=0;object.userData.modelRoot.traverse(node=>{if(node.geometry?.parameters?.width===.8&&node.geometry?.parameters?.height===.78)backing++});
      assert.equal(backing,0,'layered curtains do not each invent a window');
      assert.equal(object.userData.hit.parent,object);
      const bounds=new THREE.Box3().setFromObject(object.userData.modelRoot);
      assert.ok(bounds.max.x<=.42+1e-6&&bounds.min.x>=-.42-1e-6);
      assert.ok(bounds.max.z<=.05+1e-6&&bounds.min.z>=-.05-1e-6);
    }
    const before=fabrics(sheer).map(panel=>panel.scale.x);
    tickDeviceVisual(opaque,.1,{now:1100});
    assert.deepEqual(fabrics(sheer).map(panel=>panel.scale.x),before);
    assert.ok(fabrics(opaque)[0].scale.x>fabrics(sheer)[0].scale.x);
    assert.equal(opaque.userData.id,'cover.synthetic_opaque');assert.equal(sheer.userData.id,'cover.synthetic_sheer');
  }finally{disposeTree(opaque);disposeTree(sheer)}
});
test('sheer state transitions never fabricate progress and dispose shared resources exactly once',()=>{
  const object=deviceObject(entity('moving',35,'opening'),placement('sheer','#ffffff'),false,{now:1000,previousCoverFraction:.1});
  const geometries=new Set(),materials=new Set(),counts=new Map();
  object.traverse(node=>{if(node.geometry)geometries.add(node.geometry);for(const material of Array.isArray(node.material)?node.material:node.material?[node.material]:[])materials.add(material)});
  for(const resource of [...geometries,...materials])resource.addEventListener('dispose',()=>counts.set(resource,(counts.get(resource)||0)+1));
  try{
    tickDeviceVisual(object,.3,{now:1300});
    assert.equal(object.userData.coverDisplay.displayFraction,.35);
    for(let i=0;i<10;i++)tickDeviceVisual(object,.1,{now:1400+i*100});
    assert.equal(object.userData.coverDisplay.displayFraction,.35);
    assert.equal(object.userData.coverDisplay.state.position,35);
    const width=fabrics(object)[0].scale.x;
    tickDeviceVisual(object,.1,{now:62000});
    assert.equal(fabrics(object)[0].scale.x,width);assert.equal(object.userData.coverDisplay.motionIllustration,false);
  }finally{disposeTree(object)}
  for(const resource of [...geometries,...materials])assert.equal(counts.get(resource),1);
  const unknown=deviceObject(entity('unknown',null,'opening'),placement('sheer'),false,{now:1000});
  try{tickDeviceVisual(unknown,1,{now:2000,reduced:true});assert.equal(unknown.userData.coverDisplay.displayFraction,null);assert.ok(fabrics(unknown).every(panel=>!panel.visible));assert.equal(unknown.userData.coverDisplay.unknown.visible,true)}finally{disposeTree(unknown)}
});

test('fully open layered curtains retain visible side bundles while closed panels cover the full span',()=>{
 for(const style of ['standard','sheer']){
  const open=deviceObject(entity(style,100),placement(style)),closed=deviceObject(entity(style,0,'closed'),placement(style));
  try{
   const a=fabrics(open),b=fabrics(closed),span=.78,ratio=a[0].scale.x/span;
   assert.ok(ratio>=(style==='sheer'?.07:.10)&&ratio<=(style==='sheer'?.09:.12),'each open bundle retains an appropriate fraction of the window');
   assert.ok(Math.abs(b[0].scale.x+b[1].scale.x-span)<1e-9,'closed curtains fill the span');
   for(const p of a){assert.ok(p.position.x-p.scale.x/2>=-.39-1e-9);assert.ok(p.position.x+p.scale.x/2<=.39+1e-9);assert.ok(p.geometry.attributes.color.count===p.geometry.attributes.position.count);const zs=p.geometry.attributes.position.array.filter((_,i)=>i%3===2);assert.ok(Math.max(...zs)-Math.min(...zs)>.015,'open fabric retains pleats');}
   if(style==='sheer'){assert.ok(a[0].material.opacity>=.8&&a[0].material.opacity<1,'white sheer reads as cloth but retains light transmission');assert.equal(a[0].material.transparent,true);assert.equal(a[0].material.depthWrite,false);}
  }finally{disposeTree(open);disposeTree(closed)}
 }
});
