import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import Layout from '../home-layout-model.js';
import * as THREE from '../vendor/three/three.module.min.js';
import {footprintInRoom,footprintsOverlap} from '../home3d/device-presentation.mjs';

// Only browser import URLs are remapped; the geometry and placement code remain production code.
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'furnishing-addition-journey-'));
for(const name of ['objects','model-placement','device-presentation']){
  const source=fs.readFileSync(new URL('../home3d/'+name+'.mjs',import.meta.url),'utf8').replace(/(from\s+["'])([^"']+)(["'])/g,(_all,a,spec,b)=>a+(spec.startsWith('/vendor/')?new URL('..'+spec,import.meta.url).href:spec.startsWith('../')?new URL(spec,import.meta.url).href:spec.startsWith('./')&&!(["./objects.mjs", "./model-placement.mjs", "./device-presentation.mjs"].includes(spec))?new URL('../home3d/'+spec.slice(2),import.meta.url).href:spec)+b).replaceAll("'./window-opening-metrics.mjs'",JSON.stringify(new URL('../home3d/window-opening-metrics.mjs',import.meta.url).href)).replaceAll("'./bed-surface-support.mjs'",JSON.stringify(new URL('../home3d/bed-surface-support.mjs',import.meta.url).href)).replaceAll("'./chaise-sofa.mjs'",JSON.stringify(new URL('../home3d/chaise-sofa.mjs',import.meta.url).href)).replaceAll("'./angled-sofa.mjs'",JSON.stringify(new URL('../home3d/angled-sofa.mjs',import.meta.url).href)).replaceAll("'./media-wall.mjs'",JSON.stringify(new URL('../home3d/media-wall.mjs',import.meta.url).href)).replaceAll("'./soft-furnishings.mjs'",JSON.stringify(new URL('../home3d/soft-furnishings.mjs',import.meta.url).href)).replaceAll("'./decorative-lights.mjs'",JSON.stringify(new URL('../home3d/decorative-lights.mjs',import.meta.url).href)).replaceAll("'./lighting.mjs'",JSON.stringify(new URL('../home3d/lighting.mjs',import.meta.url).href)).replaceAll("'./bedroom-furnishings.mjs'",JSON.stringify(new URL('../home3d/bedroom-furnishings.mjs',import.meta.url).href)).replaceAll("'./utility-cabinet.mjs'",JSON.stringify(new URL('../home3d/utility-cabinet.mjs',import.meta.url).href)).replaceAll("'./central-air.mjs'",JSON.stringify(new URL('../home3d/central-air.mjs',import.meta.url).href)).replaceAll("'./display-cabinet.mjs'",JSON.stringify(new URL('../home3d/display-cabinet.mjs',import.meta.url).href)).replaceAll("'./laundry-furnishings.mjs'",JSON.stringify(new URL('../home3d/laundry-furnishings.mjs',import.meta.url).href)).replaceAll("'./drying-rack.mjs'",JSON.stringify(new URL('../home3d/drying-rack.mjs',import.meta.url).href)).replaceAll("'./television-screen.mjs'",JSON.stringify(new URL('../home3d/television-screen.mjs',import.meta.url).href)).replaceAll("'../home-appearance-model.js'",JSON.stringify(new URL('../home-appearance-model.js',import.meta.url).href)).replaceAll("'../home-layout-model.js'",JSON.stringify(new URL('../home-layout-model.js',import.meta.url).href)).replaceAll("'../home-device-identity.js'",JSON.stringify(new URL('../home-device-identity.js',import.meta.url).href)).replaceAll("'./device-visual-motion.mjs'",JSON.stringify(new URL('../home3d/device-visual-motion.mjs',import.meta.url).href))
    .replaceAll('"/vendor/three/three.module.min.js"',JSON.stringify(new URL('../vendor/three/three.module.min.js',import.meta.url).href))
    .replaceAll("'../vendor/three/three.module.min.js'",JSON.stringify(new URL('../vendor/three/three.module.min.js',import.meta.url).href));
  fs.writeFileSync(path.join(dir,name+'.mjs'),source.replaceAll("'./cover-state.mjs'",JSON.stringify(new URL('../home3d/cover-state.mjs',import.meta.url).href)));
}
const {placementForModel,objectFootprint}=await import(pathToFileURL(path.join(dir,'model-placement.mjs')));
const {furnishingObject,disposeTree}=await import(pathToFileURL(path.join(dir,'objects.mjs')));
globalThis.HomeLayout=Layout;
test.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
const rectangle=(w,d)=>[{x:0,z:0},{x:w,z:0},{x:w,z:d},{x:0,z:d}];
const cases=[
  {name:'large explicit living room',points:rectangle(8,6),rotation:0,decor:{kind:'living'}},
  {name:'compact explicit living room',points:rectangle(4,3.2),rotation:0,decor:{kind:'living'}},
  {name:'concave explicit living room',points:[{x:0,z:0},{x:8,z:0},{x:8,z:3},{x:3,z:3},{x:3,z:7},{x:0,z:7}],rotation:0,decor:{kind:'living'}},
  {name:'rotated and offset explicit living room',points:rectangle(7,5),rotation:57,decor:{kind:'living',rotation:29,x:.13,z:-.11,scale:.83}},
];
function initial(spec){return Layout.validate({...Layout.empty(),name:'虚构家具验证',rooms:[{
  id:'synthetic-journey',name:'示例客厅',spaceId:null,x:9,z:-7,rotation:spec.rotation,height:2.8,color:'#667788',
  points:spec.points,openings:[],decor:spec.decor,
}]});}
function rendered(layout){
  const room=layout.rooms[0],group=furnishingObject(room);
  assert.ok(group,'the fixture must render an explicitly chosen preset');
  const world=new THREE.Group();world.position.set(room.x,0,room.z);world.rotation.y=-room.rotation*Math.PI/180;world.add(group);
  world.updateMatrixWorld(true);
  try{return new Map(group.children.filter(o=>o.visible).map(object=>{
    const bounds=new THREE.Box3().setFromObject(object);
    return [object.userData.key,{world:[...bounds.min.toArray(),...bounds.max.toArray()],footprint:objectFootprint(object),model:object.userData.model}];
  }));}finally{disposeTree(world);}
}
function sameBounds(before,after,label){
  for(const [id,object] of before){
    assert.ok(after.has(id),label+': lost '+id);
    const actual=after.get(id).world;
    object.world.forEach((value,i)=>assert.ok(Math.abs(value-actual[i])<1e-7,label+': moved/resized '+id+' bound '+i+' ('+value+' -> '+actual[i]+')'));
  }
}
for(const spec of cases)test(spec.name+': repeated placement, validated addition and reload preserve earlier world bounds',()=>{
  let layout=initial(spec);
  const original=rendered(layout);
  assert.ok(original.has('living_sofa'),'the explicitly chosen living preset must render');
  // setFurniture is the public validated furniture upsert API; HomeLayout has no addFurniture API.
  for(const [index,model] of ['chair','stool','plant'].entries()){
    const before=rendered(layout),source=JSON.stringify(layout),placement=placementForModel(layout,layout.rooms[0].id,model);
    assert.equal(JSON.stringify(layout),source,'placement must not mutate the current layout');
    assert.ok(placement,spec.name+' must have a free position for '+model);
    const id='synthetic_added_'+index;
    layout=Layout.setFurniture(layout,layout.rooms[0].id+'::'+id,{model,...placement,scale:1,name:'示例新增家具'});
    const after=rendered(layout),added=after.get(id);
    assert.ok(added,'the validated added model must render');
    sameBounds(before,after,'addition '+index);
    sameBounds(original,after,'original preset after addition '+index);
    assert.ok(footprintInRoom(added.footprint,layout.rooms[0]),'added model must stay inside the polygon');
    for(const [obstacleId,obstacle] of before){
      if(obstacle.model==='rug'||(!obstacle.model&&/_rug$/.test(obstacleId)))continue;
      assert.equal(footprintsOverlap(added.footprint,obstacle.footprint),false,'added '+id+' collides with preexisting '+obstacleId);
    }
    const reloaded=Layout.validate(JSON.parse(JSON.stringify(layout)));
    assert.deepEqual(reloaded,layout,'save validation and JSON reload preserve the model');
    const reloadedObjects=rendered(reloaded);
    assert.equal(reloadedObjects.size,after.size);
    sameBounds(after,reloadedObjects,'reload '+index);
    assert.deepEqual(placementForModel(reloaded,reloaded.rooms[0].id,'chair'),placementForModel(layout,layout.rooms[0].id,'chair'),'reload preserves the next placement decision');
    layout=reloaded;
  }
});
