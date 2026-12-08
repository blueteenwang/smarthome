import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import * as THREE from '../vendor/three/three.module.min.js';
import Model from '../home-layout-model.js';
import {devicePresentations} from '../home3d/device-presentation.mjs';

globalThis.HomeLayout=Model;
const root=process.cwd(),dir=fs.mkdtempSync(path.join(os.tmpdir(),'synthetic-axis-integration-review-'));
for(const name of fs.readdirSync(path.join(root,'home3d')).filter(name=>name.endsWith('.mjs'))){
 const text=fs.readFileSync(path.join(root,'home3d',name),'utf8').replace(/(from\s+["'])([^"']+)(["'])/g,(_all,a,spec,b)=>a+(spec.startsWith('/vendor/')?new URL('..'+spec,import.meta.url).href:spec.startsWith('../')?new URL(spec,import.meta.url).href:spec.startsWith('./')&&!(true)?new URL('../home3d/'+spec.slice(2),import.meta.url).href:spec)+b).replaceAll("'../home-appearance-model.js'",JSON.stringify(new URL('../home-appearance-model.js',import.meta.url).href)).replaceAll("'../home-layout-model.js'",JSON.stringify(new URL('../home-layout-model.js',import.meta.url).href)).replaceAll("'../home-device-identity.js'",JSON.stringify(new URL('../home-device-identity.js',import.meta.url).href)).replace(/(['"])(\/vendor\/[^'"]+|\.\.\/vendor\/[^'"]+)\1/g,(_match,_quote,url)=>JSON.stringify(pathToFileURL(path.resolve(root,url.startsWith('/')?'.'+url:'home3d/'+url)).href));
 fs.writeFileSync(path.join(dir,name),text);
}
const {HomeScene}=await import(pathToFileURL(path.join(dir,'scene.mjs')));
const {furnishingObject,deviceObject,disposeTree}=await import(pathToFileURL(path.join(dir,'objects.mjs')));
const {objectFootprint}=await import(pathToFileURL(path.join(dir,'model-placement.mjs')));
const {duplicateFurnitureLayout}=await import(pathToFileURL(path.join(dir,'furniture-editor.mjs')));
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

test('actual furniture meshes alter only the requested local axis at non-right-angle yaw',()=>{
 const baseline=fixture();
 try{
  const before=baseline.shape();
  for(const [axis,factors] of [['x',{x:2,y:1,z:1}],['y',{x:1,y:1.5,z:1}],['z',{x:1,y:1,z:.6}]]){
   const changed=fixture(factors);
   try{
    const after=changed.shape();
    near(after.width,before.width*factors.x,axis+' width');near(after.depth,before.depth*factors.z,axis+' depth');near(after.top-after.bottom,(before.top-before.bottom)*factors.y,axis+' height');
    near(after.x,before.x);near(after.z,before.z);near(changed.scene.furnitureData(changed.id).scale,1.137,'legacy uniform scale');
    assert.deepEqual(changed.scene.furnitureData(changed.id).axisScale,factors);
   }finally{changed.dispose()}
  }
 }finally{baseline.dispose()}
});

test('HomeScene validates an enlarged local axis against real boundary/height without mutating the mesh',()=>{
 const f=fixture(undefined,{rotation:0,x:2.5});
 try{
  const before=f.node.scale.clone();assert.equal(f.scene.furnitureFits(f.id),true);
  assert.equal(f.scene.furnitureFits(f.id,{axisScale:{x:2,y:1,z:1}}),false,'width expansion crosses the right wall');
  assert.equal(f.scene.furnitureFits(f.id,{axisScale:{x:1,y:10,z:1}}),false,'height expansion crosses the ceiling');
  assert.equal(f.scene.furnitureFits(f.id,{axisScale:{x:.7,y:1,z:1}}),true,'a real independent shrink remains legal');
  assert.ok(f.node.scale.equals(before));
 }finally{f.dispose()}
});

test('copy roundtrip preserves independent axes and uniform precision while assigning a distinct location',()=>{
 const f=fixture({x:1.4,y:.8,z:.6});
 try{
  const before=JSON.stringify(f.layout),result=duplicateFurnitureLayout({layout:f.layout,scene:f.scene,id:f.id,makeId:()=> 'axis_copy'});
  const saved=Model.validate(JSON.parse(JSON.stringify(result.layout))),source=saved.rooms[0].decor.items[0],copy=saved.rooms[0].decor.items.find(item=>item.id!==source.id);
  assert.ok(copy);assert.deepEqual(copy.axisScale,source.axisScale);near(copy.scale,1.137);near(copy.rotation,source.rotation);assert.equal(copy.color,source.color);
  assert.ok(copy.x!==source.x||copy.z!==source.z);assert.equal(JSON.stringify(f.layout),before);
 }finally{f.dispose()}
});

test('actual device appearance axes change physical schematic dimensions without altering HA identity',()=>{
 const entity={entity_id:'climate.synthetic_axis_review',state:'off',attributes:{}};
 const placement={entityId:entity.entity_id,x:0,z:0,y:1,rotation:37,appearance:{model:'climate'}};
 const baseline=deviceObject(entity,placement);
 const changed=deviceObject(entity,{...placement,appearance:{...placement.appearance,axisScale:{x:2,y:.5,z:1.3}}});
 try{
  const a=objectFootprint(baseline.userData.modelRoot),b=objectFootprint(changed.userData.modelRoot);
  near(b.width,a.width*2);near(b.depth,a.depth*1.3);near(b.top-b.bottom,(a.top-a.bottom)*.5);
  const r=fixture();try{
   const layout=Model.validate({...r.layout,devices:[{entityId:'climate.synthetic_axis_review',roomId:r.layout.rooms[0].id,x:1,z:1,y:1,rotation:37,appearance:{model:'climate',axisScale:{x:2,y:.5,z:1.3}}}]});
   assert.deepEqual(layout.devices[0].appearance.axisScale,{x:2,y:.5,z:1.3});assert.equal(layout.devices[0].entityId,'climate.synthetic_axis_review');
  }finally{r.dispose()}
 }finally{disposeTree(baseline);disposeTree(changed)}
});


test('independent growth cannot bypass an actual neighboring furniture collision',()=>{
 const f=fixture(undefined,{rotation:0});
 const obstacle=new THREE.Group(),mesh=new THREE.Mesh(new THREE.BoxGeometry(.2,1,.4),new THREE.MeshBasicMaterial());
 mesh.position.y=.6;obstacle.add(mesh);obstacle.position.x=1.5;obstacle.userData={id:'synthetic-axis-review::obstacle',roomId:'synthetic-axis-review',key:'obstacle',baseScale:1};
 f.scene.furnitureNodes.set(obstacle.userData.id,obstacle);
 try{
  assert.equal(f.scene.furnitureFits(f.id),true);
  assert.equal(f.scene.furnitureFits(f.id,{axisScale:{x:1.5,y:1,z:1}}),false);
  assert.equal(f.scene.furnitureFits(f.id,{axisScale:{x:1,y:1,z:.7}}),true);
 }finally{f.dispose();disposeTree(obstacle)}
});

test('device fallback checks scaled physical bounds without rewriting layout or HA identity',()=>{
 const f=fixture();
 try{
  const placement={entityId:'climate.synthetic_axis_fallback',roomId:f.layout.rooms[0].id,x:3.5,z:0,y:1,rotation:0,appearance:{model:'climate'}};
  const normal=Model.validate({...f.layout,devices:[placement]});assert.equal(devicePresentations(normal).get(placement.entityId).markerOnly,false);
  const stretched=Model.validate({...f.layout,devices:[{...placement,appearance:{model:'climate',axisScale:{x:3,y:1,z:1}}}]});
  const before=JSON.stringify(stretched),choice=devicePresentations(stretched).get(placement.entityId);
  assert.equal(choice.markerOnly,true);assert.equal(choice.reason,'room-boundary');assert.equal(JSON.stringify(stretched),before);assert.equal(stretched.devices[0].entityId,placement.entityId);
 }finally{f.dispose()}
});

test('legacy proportional scaling keeps the independent factors while uniformly resizing their current shape',()=>{
 const factors={x:1.4,y:.8,z:.6},before=fixture(factors),after=fixture(factors,{scale:1.4});
 try{
  const a=before.shape(),b=after.shape(),ratio=1.4/1.137;
  near(b.width,a.width*ratio);near(b.depth,a.depth*ratio);near(b.top-b.bottom,(a.top-a.bottom)*ratio);
  near(after.scene.furnitureData(after.id).scale,1.4);assert.deepEqual(after.scene.furnitureData(after.id).axisScale,factors);
 }finally{before.dispose();after.dispose()}
});
