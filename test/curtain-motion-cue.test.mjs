import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {coverMotionEvidence} from '../home3d/cover-state.mjs';
import {deviceModelDimensions} from '../home3d/device-presentation.mjs';
import * as THREE from '../vendor/three/three.module.min.js';
const root=process.cwd(),dir=fs.mkdtempSync(path.join(os.tmpdir(),'synthetic-cover-motion-'));
for(const file of ['objects.mjs','cover-state.mjs','device-presentation.mjs'])fs.writeFileSync(path.join(dir,file),fs.readFileSync(path.join(root,'home3d',file),'utf8').replace(/(from\s+["'])([^"']+)(["'])/g,(_all,a,spec,b)=>a+(spec.startsWith('/vendor/')?new URL('..'+spec,import.meta.url).href:spec.startsWith('../')?new URL(spec,import.meta.url).href:spec.startsWith('./')&&!(["./objects.mjs", "./cover-state.mjs", "./device-presentation.mjs"].includes(spec))?new URL('../home3d/'+spec.slice(2),import.meta.url).href:spec)+b).replaceAll("'./desk-lamp-visual.mjs'",JSON.stringify(new URL('../home3d/desk-lamp-visual.mjs',import.meta.url).href)).replaceAll("'./camera-c6wi.mjs'",JSON.stringify(new URL('../home3d/camera-c6wi.mjs',import.meta.url).href)).replaceAll("'./plumbed-vacuum-station.mjs'",JSON.stringify(new URL('../home3d/plumbed-vacuum-station.mjs',import.meta.url).href)).replaceAll("'./cylinder-speaker.mjs'",JSON.stringify(new URL('../home3d/cylinder-speaker.mjs',import.meta.url).href)).replaceAll("'./metal-wrapped-pier.mjs'",JSON.stringify(new URL('../home3d/metal-wrapped-pier.mjs',import.meta.url).href)).replaceAll("'./recessed-downlight.mjs'",JSON.stringify(new URL('../home3d/recessed-downlight.mjs',import.meta.url).href)).replaceAll("'./recessed-light-row.mjs'",JSON.stringify(new URL('../home3d/recessed-light-row.mjs',import.meta.url).href)).replaceAll("'./smart-plug-visual.mjs'",JSON.stringify(new URL('../home3d/smart-plug-visual.mjs',import.meta.url).href)).replaceAll("'./decorative-light-fixtures.mjs'",JSON.stringify(new URL('../home3d/decorative-light-fixtures.mjs',import.meta.url).href)).replaceAll("'./bathroom-accessories.mjs'",JSON.stringify(new URL('../home3d/bathroom-accessories.mjs',import.meta.url).href)).replaceAll("'./furniture-fixed-parts.mjs'",JSON.stringify(new URL('../home3d/furniture-fixed-parts.mjs',import.meta.url).href)).replaceAll("'./photo-furnishings.mjs'",JSON.stringify(new URL('../home3d/photo-furnishings.mjs',import.meta.url).href)).replaceAll("'./vacuum-visual.mjs'",JSON.stringify(new URL('../home3d/vacuum-visual.mjs',import.meta.url).href)).replaceAll("'../lib/camera-floor-map.js'",JSON.stringify(new URL('../lib/camera-floor-map.js',import.meta.url).href)).replaceAll("'./chaise-sofa.mjs'",JSON.stringify(new URL('../home3d/chaise-sofa.mjs',import.meta.url).href)).replaceAll("'./drum-coffee-table.mjs'",JSON.stringify(new URL('../home3d/drum-coffee-table.mjs',import.meta.url).href)).replaceAll("'./angled-sofa.mjs'",JSON.stringify(new URL('../home3d/angled-sofa.mjs',import.meta.url).href)).replaceAll("'./media-wall.mjs'",JSON.stringify(new URL('../home3d/media-wall.mjs',import.meta.url).href)).replaceAll("'./soft-furnishings.mjs'",JSON.stringify(new URL('../home3d/soft-furnishings.mjs',import.meta.url).href)).replaceAll("'./decorative-lights.mjs'",JSON.stringify(new URL('../home3d/decorative-lights.mjs',import.meta.url).href)).replaceAll("'./lighting.mjs'",JSON.stringify(new URL('../home3d/lighting.mjs',import.meta.url).href)).replaceAll("'./bedroom-furnishings.mjs'",JSON.stringify(new URL('../home3d/bedroom-furnishings.mjs',import.meta.url).href)).replaceAll("'./utility-cabinet.mjs'",JSON.stringify(new URL('../home3d/utility-cabinet.mjs',import.meta.url).href)).replaceAll("'./central-air.mjs'",JSON.stringify(new URL('../home3d/central-air.mjs',import.meta.url).href)).replaceAll("'./display-cabinet.mjs'",JSON.stringify(new URL('../home3d/display-cabinet.mjs',import.meta.url).href)).replaceAll("'./laundry-furnishings.mjs'",JSON.stringify(new URL('../home3d/laundry-furnishings.mjs',import.meta.url).href)).replaceAll("'./drying-rack.mjs'",JSON.stringify(new URL('../home3d/drying-rack.mjs',import.meta.url).href)).replaceAll("'./television-screen.mjs'",JSON.stringify(new URL('../home3d/television-screen.mjs',import.meta.url).href)).replaceAll("'../home-appearance-model.js'",JSON.stringify(new URL('../home-appearance-model.js',import.meta.url).href)).replaceAll("'../home-layout-model.js'",JSON.stringify(new URL('../home-layout-model.js',import.meta.url).href)).replaceAll("'../home-device-identity.js'",JSON.stringify(new URL('../home-device-identity.js',import.meta.url).href)).replaceAll("'./xiaoai-speaker-visual.mjs'",JSON.stringify(new URL('../home3d/xiaoai-speaker-visual.mjs',import.meta.url).href)).replaceAll("'./device-visual-motion.mjs'",JSON.stringify(new URL('../home3d/device-visual-motion.mjs',import.meta.url).href)).replace('"/vendor/three/three.module.min.js"',JSON.stringify(pathToFileURL(path.join(root,'vendor/three/three.module.min.js')).href)));
const {deviceObject,tickDeviceVisual,disposeTree}=await import(pathToFileURL(path.join(dir,'objects.mjs')));
test.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
const device=(state='opening',position=0)=>({entity_id:'cover.synthetic_motion',state,attributes:{current_position:position}});
const placement=(model='cover')=>({entityId:'cover.synthetic_motion',roomId:'synthetic-room',x:0,z:0,y:1.3,rotation:0,appearance:{model}});
function node(d,p=placement(),options={}){return deviceObject(d,p,false,{now:1000,motionMaxAgeMs:60000,...options});}
test('opening at a reported 0% visibly tugs fabric without changing the numeric report or solid curtain',()=>{
 const d=device(),before=JSON.stringify(d),object=node(d),view=object.userData.coverDisplay;
 try{
  const solid=view.panels.map(panel=>({x:panel.position.x,width:panel.scale.x}));
  tickDeviceVisual(object,.1,{now:1100});const width=view.motionPanels[0].scale.x;
  assert.equal(view.motionIllustration,true);assert.ok(view.motionPanels.every(panel=>panel.visible&&panel.userData.motionIllustration));
  assert.ok(view.motionLine.opacity>0&&view.motionLine.isLineDashedMaterial);assert.ok(view.motionMaterial.opacity>0&&view.motionMaterial.opacity<1);
  tickDeviceVisual(object,.1,{now:1200});assert.ok(view.motionPanels[0].scale.x<width,'opening cue pulls toward the sides');
  assert.deepEqual(view.panels.map(panel=>({x:panel.position.x,width:panel.scale.x})),solid);
  for(let i=0;i<300;i++)tickDeviceVisual(object,.1,{now:1300+i*100});
  assert.equal(view.state.position,0);assert.equal(view.displayFraction,0);assert.equal(view.target,0);assert.equal(JSON.stringify(d),before);
 }finally{disposeTree(object)}
});
test('closing cue follows the opposite direction and roller blind cue moves its bottom hem',()=>{
 for(const model of ['cover','roller_blind']){
  const object=node(device('closing',100),placement(model)),view=object.userData.coverDisplay;
  try{
   tickDeviceVisual(object,.1,{now:1100});const first=model==='cover'?view.motionPanels[0].scale.x:view.motionPanels[0].scale.y;
   tickDeviceVisual(object,.1,{now:1200});const next=model==='cover'?view.motionPanels[0].scale.x:view.motionPanels[0].scale.y;
   assert.ok(next>first,model+' cue moves toward closed');assert.equal(view.displayFraction,1);assert.equal(view.state.position,100);
  }finally{disposeTree(object)}
 }
});
test('unknown opening shows only an explicitly illustrative fabric layer, retaining the question and null position',()=>{
 const d={entity_id:'cover.synthetic_motion',state:'opening',attributes:{}},object=node(d),view=object.userData.coverDisplay;
 try{for(let i=0;i<50;i++)tickDeviceVisual(object,.1,{now:1100+i*100});assert.equal(view.motionIllustration,true);assert.equal(view.motionLabel,'运动示意');assert.equal(view.state.position,null);assert.equal(view.target,null);assert.equal(view.displayFraction,null);assert.equal(view.unknown.visible,true);assert.ok(view.panels.every(panel=>!panel.visible));assert.ok(view.motionPanels.every(panel=>panel.visible));}finally{disposeTree(object)}
});
test('stop, stale evidence, expired readback and reduced motion immediately remove the movement illustration',()=>{
 for(const reason of ['stop','stale','expired','future','reduced']){
  const d=device(),object=node(d),view=object.userData.coverDisplay;
  try{
   tickDeviceVisual(object,.1,{now:1100});assert.equal(view.motionIllustration,true);
   if(reason==='stop')d.state='open';if(reason==='stale')d.stateObservation={status:'stale'};if(reason==='future')d.stateObservation={status:'fresh',confirmedAt:2000};
   tickDeviceVisual(object,.1,{now:reason==='expired'?62000:1200,reduced:reason==='reduced'});
   assert.equal(view.motionIllustration,false,reason);assert.ok(view.motionPanels.every(panel=>!panel.visible));assert.equal(view.motionMaterial.opacity,0);assert.equal(view.motionLine.opacity,0);
   if(reason!=='reduced')assert.equal(view.indicator.visible,false);
   assert.equal(view.state.position,0);assert.equal(view.displayFraction,0);
  }finally{disposeTree(object)}
 }
 const object=node(device('opening',80),placement(),{previousCoverFraction:0});try{tickDeviceVisual(object,.1,{now:1100,reduced:true});assert.equal(object.userData.coverDisplay.displayFraction,.8);assert.equal(object.userData.coverDisplay.motionIllustration,false);}finally{disposeTree(object)}
});
test('motion freshness reuses successful observation time and never stable HA last_updated or rebuild time',()=>{
 const d={...device(),last_updated:'2001-01-01T00:00:00Z',stateObservation:{status:'fresh',confirmedAt:5000}};
 assert.equal(coverMotionEvidence(d,{now:6000,startedAt:1000,maxAgeMs:60000}).active,true);
 assert.equal(coverMotionEvidence(d,{now:65001,startedAt:65000,maxAgeMs:60000}).active,false);
 assert.equal(coverMotionEvidence({...d,state:'closed'},{now:6000,startedAt:5000}).active,false);
 assert.equal(coverMotionEvidence({...d,stateObservation:{status:'fresh',confirmedAt:7000}},{now:6000,startedAt:5000}).active,false);
});
test('illustrative motion remains inside existing scaled model bounds and shared resources dispose once',()=>{
 for(const model of ['cover','roller_blind'])for(const position of [0,50,100]){
  const p={...placement(model),appearance:{model,axisScale:{x:1.7,y:.8,z:2.3}}},object=node(device('opening',position),p),resources=new Map();
  object.traverse(part=>{for(const resource of [part.geometry,...(Array.isArray(part.material)?part.material:part.material?[part.material]:[])])if(resource&&!resources.has(resource)){resources.set(resource,0);resource.addEventListener('dispose',()=>resources.set(resource,resources.get(resource)+1));}});
  const bounds=deviceModelDimensions(p);
  for(let i=0;i<30;i++){
   tickDeviceVisual(object,.1,{now:1100+i*100});object.updateWorldMatrix(true,true);const box=new THREE.Box3().setFromObject(object.userData.modelRoot),size=box.getSize(new THREE.Vector3());
   assert.ok(size.x<=bounds.width+1e-6);assert.ok(size.z<=bounds.depth+1e-6);assert.ok(box.min.y-p.y>=bounds.bottom-1e-6);assert.ok(box.max.y-p.y<=bounds.top+1e-6);
  }
  disposeTree(object);assert.ok([...resources.values()].every(count=>count===1));
 }
});
