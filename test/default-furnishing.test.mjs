import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import Model from '../home-layout-model.js';
import {footprintInRoom,footprintsOverlap} from '../home3d/device-presentation.mjs';
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'explicit-furnishing-'));
for(const name of ['objects','model-placement','default-furnishing','furniture-placement-preview']){
  let source=fs.readFileSync(new URL('../home3d/'+name+'.mjs',import.meta.url),'utf8').replaceAll("'./chaise-sofa.mjs'",JSON.stringify(new URL('../home3d/chaise-sofa.mjs',import.meta.url).href)).replaceAll("'./angled-sofa.mjs'",JSON.stringify(new URL('../home3d/angled-sofa.mjs',import.meta.url).href)).replaceAll("'./media-wall.mjs'",JSON.stringify(new URL('../home3d/media-wall.mjs',import.meta.url).href)).replaceAll("'./soft-furnishings.mjs'",JSON.stringify(new URL('../home3d/soft-furnishings.mjs',import.meta.url).href)).replaceAll("'./decorative-lights.mjs'",JSON.stringify(new URL('../home3d/decorative-lights.mjs',import.meta.url).href)).replaceAll("'./lighting.mjs'",JSON.stringify(new URL('../home3d/lighting.mjs',import.meta.url).href)).replaceAll("'./bedroom-furnishings.mjs'",JSON.stringify(new URL('../home3d/bedroom-furnishings.mjs',import.meta.url).href)).replaceAll("'./utility-cabinet.mjs'",JSON.stringify(new URL('../home3d/utility-cabinet.mjs',import.meta.url).href)).replaceAll("'./central-air.mjs'",JSON.stringify(new URL('../home3d/central-air.mjs',import.meta.url).href)).replaceAll("'./display-cabinet.mjs'",JSON.stringify(new URL('../home3d/display-cabinet.mjs',import.meta.url).href)).replaceAll("'./laundry-furnishings.mjs'",JSON.stringify(new URL('../home3d/laundry-furnishings.mjs',import.meta.url).href)).replaceAll("'./drying-rack.mjs'",JSON.stringify(new URL('../home3d/drying-rack.mjs',import.meta.url).href)).replaceAll("'./television-screen.mjs'",JSON.stringify(new URL('../home3d/television-screen.mjs',import.meta.url).href)).replaceAll("'../home-appearance-model.js'",JSON.stringify(new URL('../home-appearance-model.js',import.meta.url).href)).replaceAll("'../home-layout-model.js'",JSON.stringify(new URL('../home-layout-model.js',import.meta.url).href)).replaceAll("'../home-device-identity.js'",JSON.stringify(new URL('../home-device-identity.js',import.meta.url).href)).replaceAll("'./device-visual-motion.mjs'",JSON.stringify(new URL('../home3d/device-visual-motion.mjs',import.meta.url).href));
  source=source.replace(/(from\s+["'])([^"']+)(["'])/g,(_all,a,spec,b)=>a+(['./objects.mjs','./model-placement.mjs'].includes(spec)?spec:spec.startsWith('/vendor/')?new URL('..'+spec,import.meta.url).href:spec.startsWith('.')?new URL(spec,new URL('../home3d/'+name+'.mjs',import.meta.url)).href:spec)+b);
 source=source.replaceAll("'./bed-surface-support.mjs'",JSON.stringify(new URL('../home3d/bed-surface-support.mjs',import.meta.url).href)).replaceAll("'./window-opening-metrics.mjs'",JSON.stringify(new URL('../home3d/window-opening-metrics.mjs',import.meta.url).href)).replaceAll('"/vendor/three/three.module.min.js"',JSON.stringify(new URL('../vendor/three/three.module.min.js',import.meta.url).href))
    .replaceAll("'../vendor/three/three.module.min.js'",JSON.stringify(new URL('../vendor/three/three.module.min.js',import.meta.url).href))
    .replaceAll("'./device-presentation.mjs'",JSON.stringify(new URL('../home3d/device-presentation.mjs',import.meta.url).href))
    .replaceAll("'./cover-state.mjs'",JSON.stringify(new URL('../home3d/cover-state.mjs',import.meta.url).href));
  fs.writeFileSync(path.join(dir,name+'.mjs'),source);
}
const {proposeDefaultFurnishing}=await import(pathToFileURL(path.join(dir,'default-furnishing.mjs')));
const {furnishingObject,disposeTree}=await import(pathToFileURL(path.join(dir,'objects.mjs')));
const {objectFootprint,doorClearances}=await import(pathToFileURL(path.join(dir,'model-placement.mjs')));
globalThis.HomeLayout=Model;
test.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
const room=()=>({id:'synthetic-room',name:'示例卧室',spaceId:null,x:0,z:0,rotation:0,height:2.7,color:'#445566',points:[{x:0,z:0},{x:5,z:0},{x:5,z:5},{x:0,z:5}],openings:[{type:'door',wall:0,offset:.5,width:.9}]});
const layout=r=>Model.validate({...Model.empty(),rooms:[r]});

test('names, HA associations, floor edits and reloads never create a preset',()=>{
  let current=layout(room());
  for(const [key,value]of [['name','示例主卧'],['spaceId','synthetic-bedroom'],['decor.floor','walnut'],['name','示例厨房']]){
    current=Model.updateProperty(current,{type:'room',id:'synthetic-room'},key,value);
    const saved=Model.validate(JSON.parse(JSON.stringify(current)));
    assert.equal(Model.roomKind(saved.rooms[0]),'none');
    assert.equal(furnishingObject(saved.rooms[0]),null);
  }
  assert.equal(Model.roomPurpose(current.rooms[0]),'kitchen');
});
test('explicit presets and edited legacy preset identities survive rename',()=>{
  const current=room();current.decor={kind:'bedroom'};
  assert.equal(Model.roomKind({...current,name:'示例书房'}),'bedroom');
  current.decor={kind:'auto',items:[{id:'bedroom_bed',rotation:31,color:'#aabbcc'}]};
  const saved=layout(current).rooms[0];saved.name='示例厨房';
  assert.equal(Model.roomKind(saved),'bedroom');
  assert.equal(saved.decor.items[0].rotation,31);
  const object=furnishingObject(saved);assert.ok(object.children.some(item=>item.userData.key==='bedroom_bed'));disposeTree(object);
});
test('local proposal preserves its source and creates editable models outside doors and each other',()=>{
  const current=layout(room()),before=JSON.stringify(current),proposal=proposeDefaultFurnishing(current,'synthetic-room','bedroom');
  assert.equal(JSON.stringify(current),before);assert.ok(proposal.rows.length>=2);
  const r=proposal.layout.rooms[0],group=furnishingObject(r),shapes=group.children.filter(item=>item.visible).map(objectFootprint);
  try{
    for(const shape of shapes){assert.ok(footprintInRoom(shape,r));for(const door of doorClearances(r))assert.equal(footprintsOverlap(shape,door),false);}
    for(let i=0;i<shapes.length;i++)for(let j=i+1;j<shapes.length;j++)assert.equal(footprintsOverlap(shapes[i],shapes[j]),false);
    assert.ok(r.decor.items.every(item=>Model.furnitureModel(item)));
    assert.ok(r.decor.items.every(item=>item.appearance&&!Object.hasOwn(item,'model')));
    assert.deepEqual(proposal.layout.devices,current.devices);
  }finally{disposeTree(group);}
});
test('existing manual furniture and photo reconstruction are preserved and do not duplicate categories',()=>{
  const r=room();r.decor={kind:'none',items:[{id:'manual_bed',model:'bed',name:'示例手工床',x:1.4,z:1.4,rotation:17,scale:.7,color:'#abcdef',axisScale:{x:.8,z:1.1}}],reconstruction:{items:[{kind:'plant',name:'示例照片植物',x:4,z:4,y:0,width:.3,depth:.3,height:.5,rotation:0,color:'#557755'}]}};
  const current=layout(r),before=structuredClone(current.rooms[0].decor),proposal=proposeDefaultFurnishing(current,r.id,'bedroom');
  assert.deepEqual(proposal.layout.rooms[0].decor.items[0],before.items[0]);
  assert.deepEqual(proposal.layout.rooms[0].decor.reconstruction,before.reconstruction);
  assert.ok(!proposal.rows.some(item=>item.model==='bed'));
  assert.ok(proposal.skipped.some(item=>item.model==='bed'&&item.reason==='已有同类家具'));
  assert.equal(proposeDefaultFurnishing(proposal.layout,r.id,'bedroom').rows.length,0);
});
test('tiny and concave rooms omit models that cannot safely fit without changing dimensions',()=>{
  const r=room();r.points=[{x:0,z:0},{x:1.2,z:0},{x:1.2,z:1.2},{x:0,z:1.2}];r.openings=[];
  const proposal=proposeDefaultFurnishing(layout(r),r.id,'bedroom');
  assert.ok(!proposal.rows.some(item=>item.model==='bed'));
  assert.ok(proposal.skipped.some(item=>item.model==='bed'));
  const concave=room();concave.points=[{x:0,z:0},{x:5,z:0},{x:5,z:1.5},{x:1.5,z:1.5},{x:1.5,z:5},{x:0,z:5}];
  const narrow=proposeDefaultFurnishing(layout(concave),r.id,'living');
  assert.ok(narrow.rows.length>0);assert.ok(narrow.layout.rooms[0].decor.items.every(item=>item.scale===1));
});
