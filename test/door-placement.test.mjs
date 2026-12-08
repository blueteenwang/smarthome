import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import Layout from '../home-layout-model.js';
import {footprintInRoom,footprintsOverlap} from '../home3d/device-presentation.mjs';

// Browser modules use an absolute vendor URL; keep the production imports intact.
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'door-placement-'));
for(const name of ['objects','model-placement']){
  let source=fs.readFileSync(new URL('../home3d/'+name+'.mjs',import.meta.url),'utf8').replaceAll("'./chaise-sofa.mjs'",JSON.stringify(new URL('../home3d/chaise-sofa.mjs',import.meta.url).href)).replaceAll("'./angled-sofa.mjs'",JSON.stringify(new URL('../home3d/angled-sofa.mjs',import.meta.url).href)).replaceAll("'./media-wall.mjs'",JSON.stringify(new URL('../home3d/media-wall.mjs',import.meta.url).href)).replaceAll("'./soft-furnishings.mjs'",JSON.stringify(new URL('../home3d/soft-furnishings.mjs',import.meta.url).href)).replaceAll("'./decorative-lights.mjs'",JSON.stringify(new URL('../home3d/decorative-lights.mjs',import.meta.url).href)).replaceAll("'./lighting.mjs'",JSON.stringify(new URL('../home3d/lighting.mjs',import.meta.url).href)).replaceAll("'./bedroom-furnishings.mjs'",JSON.stringify(new URL('../home3d/bedroom-furnishings.mjs',import.meta.url).href)).replaceAll("'./utility-cabinet.mjs'",JSON.stringify(new URL('../home3d/utility-cabinet.mjs',import.meta.url).href)).replaceAll("'./central-air.mjs'",JSON.stringify(new URL('../home3d/central-air.mjs',import.meta.url).href)).replaceAll("'./display-cabinet.mjs'",JSON.stringify(new URL('../home3d/display-cabinet.mjs',import.meta.url).href)).replaceAll("'./laundry-furnishings.mjs'",JSON.stringify(new URL('../home3d/laundry-furnishings.mjs',import.meta.url).href)).replaceAll("'./drying-rack.mjs'",JSON.stringify(new URL('../home3d/drying-rack.mjs',import.meta.url).href)).replaceAll("'./television-screen.mjs'",JSON.stringify(new URL('../home3d/television-screen.mjs',import.meta.url).href)).replaceAll("'../home-appearance-model.js'",JSON.stringify(new URL('../home-appearance-model.js',import.meta.url).href)).replaceAll("'../home-layout-model.js'",JSON.stringify(new URL('../home-layout-model.js',import.meta.url).href)).replaceAll("'../home-device-identity.js'",JSON.stringify(new URL('../home-device-identity.js',import.meta.url).href)).replaceAll("'./device-visual-motion.mjs'",JSON.stringify(new URL('../home3d/device-visual-motion.mjs',import.meta.url).href));
  source=source.replace(/(from\s+["'])([^"']+)(["'])/g,(_all,a,spec,b)=>a+(['./objects.mjs','./model-placement.mjs'].includes(spec)?spec:spec.startsWith('/vendor/')?new URL('..'+spec,import.meta.url).href:spec.startsWith('.')?new URL(spec,new URL('../home3d/'+name+'.mjs',import.meta.url)).href:spec)+b);
 source=source.replaceAll("'./bed-surface-support.mjs'",JSON.stringify(new URL('../home3d/bed-surface-support.mjs',import.meta.url).href)).replaceAll("'./window-opening-metrics.mjs'",JSON.stringify(new URL('../home3d/window-opening-metrics.mjs',import.meta.url).href)).replaceAll('"/vendor/three/three.module.min.js"',JSON.stringify(pathToFileURL(path.resolve('vendor/three/three.module.min.js')).href))
    .replaceAll("'../vendor/three/three.module.min.js'",JSON.stringify(pathToFileURL(path.resolve('vendor/three/three.module.min.js')).href))
    .replaceAll("'./device-presentation.mjs'",JSON.stringify(pathToFileURL(path.resolve('home3d/device-presentation.mjs')).href));
  fs.writeFileSync(path.join(dir,name+'.mjs'),source.replaceAll("'./cover-state.mjs'",JSON.stringify(new URL('../home3d/cover-state.mjs',import.meta.url).href)));
}
const {placementForModel,objectFootprint,doorClearances}=await import(pathToFileURL(path.join(dir,'model-placement.mjs')));
const {furnishingObject,disposeTree}=await import(pathToFileURL(path.join(dir,'objects.mjs')));
globalThis.HomeLayout=Layout;
test.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
const room=(width=3,depth=3)=>({id:'example-room',name:'示例空间',x:11,z:-8,rotation:37,height:2.7,
  points:[{x:0,z:0},{x:width,z:0},{x:width,z:depth},{x:0,z:depth}],openings:[],decor:{kind:'none',items:[]}});
const layout=room=>({...Layout.empty(),rooms:[room]});
const door=(wall=0,width=.9)=>({type:'door',wall,offset:.5,width});
function placedFootprint(r,model,at,scale=1){
  const copy=structuredClone(r);copy.decor.items.push({id:'example-added',model,...at,scale});
  const group=furnishingObject(copy);
  try{return objectFootprint(group.children.find(item=>item.userData.key==='example-added'));}
  finally{disposeTree(group);}
}
function clearPlacement(r,model='chair'){
  const source=layout(r),before=JSON.stringify(source),at=placementForModel(source,r.id,model);
  assert.ok(at);assert.equal(JSON.stringify(source),before);
  const footprint=placedFootprint(r,model,at);
  assert.ok(footprintInRoom(footprint,r));
  for(const clearance of doorClearances(r))assert.equal(footprintsOverlap(footprint,clearance),false);
  return at;
}
test('door clearance is room-local, uses fixed approach depth and ignores windows',()=>{
  const r=room(4,4);r.openings=[door(0,1.4),{...door(2),type:'window'}];
  const before=JSON.stringify(r),[box]=doorClearances(r);
  assert.equal(doorClearances(r).length,1);
  assert.deepEqual(box,{x:2,z:.4,width:1.52,depth:.8,rotation:-0,bottom:.12+.05,top:2});
  assert.equal(JSON.stringify(r),before);
  r.height=1.4;assert.equal(doorClearances(r)[0].top,1.4);
  r.openings=[];assert.deepEqual(doorClearances(r),[]);
});
test('all four walls keep door approaches inside for both polygon winding orders',()=>{
  for(const reverse of [false,true])for(let wall=0;wall<4;wall++){
    const r=room();if(reverse)r.points.reverse();r.openings=[door(wall)];
    const [box]=doorClearances(r);assert.ok(footprintInRoom(box,r));clearPlacement(r);
  }
});
test('diagonal walls and rotated/translated rooms use the same local footprint frame',()=>{
  const r=room();r.points=[{x:2,z:0},{x:4,z:2},{x:2,z:4},{x:0,z:2}];
  r.openings=[door(0),door(2)];
  for(const clearance of doorClearances(r))assert.ok(footprintInRoom(clearance,r));
  const at=clearPlacement(r);r.x=-90;r.z=120;r.rotation=-123;
  assert.deepEqual(clearPlacement(r),at);
});
test('concave rooms and repeated additions retain every door approach',()=>{
  const r=room();r.points=[{x:0,z:0},{x:4,z:0},{x:4,z:1.5},{x:1.5,z:1.5},{x:1.5,z:4},{x:0,z:4}];
  r.openings=[{...door(0),offset:.2},{...door(5),offset:.2}];
  for(let i=0;i<8;i++){const at=clearPlacement(r);r.decor.items.push({id:'example-chair-'+i,model:'chair',...at,scale:1});}
});
test('a door can exhaust a narrow room; the same window leaves floor placement available',()=>{
  const r=room(.9,1);r.openings=[door(0,.6)];
  assert.equal(placementForModel(layout(r),r.id,'chair'),null);
  r.openings[0].type='window';clearPlacement(r);
});
test('walkable rugs may cover a door approach while ordinary furniture cannot',()=>{
  const r=room(2.2,1.6);r.openings=[door(0,2)];
  const at=placementForModel(layout(r),r.id,'rug');assert.ok(at);
  const footprint=placedFootprint(r,'rug',at);assert.ok(footprintInRoom(footprint,r));
  const clearance=doorClearances(r)[0];
  assert.ok(footprint.top<clearance.bottom);
  assert.equal(footprintsOverlap(footprint,clearance),false);
  const thick=placedFootprint(r,'rug',at,3);
  assert.ok(thick.top>clearance.bottom);
  assert.ok(footprintsOverlap(thick,clearance));
  clearPlacement(r,'chair');
});
test('returned rounded anchors satisfy clearance even near fractional room centers',()=>{
  const r=room(1.6137,1.6543);r.openings=[door(0,1.3)];
  const at=clearPlacement(r);assert.equal(at.x,Math.round(at.x*1000)/1000);assert.equal(at.z,Math.round(at.z*1000)/1000);
});
test('invalid declared doors fail instead of silently disabling their clearance',()=>{
  for(const bad of [{...door(),wall:9},{...door(),offset:NaN},{...door(),width:Infinity},{...door(),width:9}]){
    const r=room();r.openings=[bad];assert.throws(()=>placementForModel(layout(r),r.id,'chair'),/门位置无效/);
  }
});
