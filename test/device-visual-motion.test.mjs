import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import * as THREE from '../vendor/three/three.module.min.js';
import {applianceVisualState,createApplianceVisual} from '../home3d/device-visual-motion.mjs';
import {deviceModelDimensions} from '../home3d/device-presentation.mjs';
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'synthetic-appliance-motion-'));
const file=path.resolve('home3d/objects.mjs'),source=fs.readFileSync(file,'utf8').replace(/(from\s+["'])([^"']+)(["'])/g,(_all,before,spec,after)=>before+(spec.startsWith('/vendor/')?pathToFileURL(path.resolve('.'+spec)).href:spec.startsWith('.')?pathToFileURL(path.resolve(path.dirname(file),spec)).href:spec)+after);
fs.writeFileSync(path.join(dir,'objects.mjs'),source);
const {deviceObject,tickDeviceVisual,disposeTree}=await import(pathToFileURL(path.join(dir,'objects.mjs')));
test.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
const entity=(kind='climate',state='cool',attributes={hvac_action:'cooling',swing_mode:'vertical'})=>({entity_id:(kind==='tower_ac'?'climate':kind==='ceiling_fan'?'fan':kind)+'.synthetic_device',state,attributes,observationAt:1000,stateObservation:{status:'fresh',confirmedAt:1000}});
const placement=kind=>({entityId:entity(kind).entity_id,roomId:'synthetic-room',x:0,z:0,y:1.8,rotation:0,appearance:{model:kind}});
const object=(kind='climate',row=entity(kind),extra={})=>deviceObject(row,placement(kind),false,{now:1000,...extra});
const step=(node,options={})=>tickDeviceVisual(node,.1,{now:1100,...options});

test('wall and tower air conditioners expose separate shell, outlet, louver and indicator without lights or textures',()=>{
 for(const kind of ['climate','tower_ac']){
  const node=object(kind),display=node.userData.applianceDisplay;
  try{assert.equal(node.userData.physicalDisplay,kind);assert.ok(display.louver);assert.ok(display.indicator.isMeshBasicMaterial);assert.ok(display.root.children.length>=4);assert.ok(display.louvers.length>=1);let lights=0,draws=0;node.traverse(n=>{if(n.isLight)lights++;if(n.isMesh||n.isLineSegments)draws++;});assert.equal(lights,0);assert.ok(draws<=12);assert.equal(display.flow.parent,node);assert.equal(display.flow.userData.nonPhysicalEffect,true);assert.equal(display.root.parent,node.userData.modelRoot);const hits=[];display.flowLines.raycast(new THREE.Raycaster(),hits);assert.equal(hits.length,0);}
  finally{disposeTree(node);}
 }
});
test('reported cooling and heating animate different airflow colors; idle and mode-only states never pretend to work',()=>{
 const row=entity(),node=object('climate',row),before=JSON.stringify(row),display=node.userData.applianceDisplay;
 try{step(node);assert.equal(display.motionActive,true);assert.ok(display.phase>0);assert.equal(display.state.evidence,'reported-action');const cold=display.flowMaterial.color.getHexString(),phase=display.phase;
  row.state='heat';row.attributes.hvac_action='heating';step(node,{now:1200});assert.notEqual(display.flowMaterial.color.getHexString(),cold);assert.equal(display.state.mode,'heat');
  row.attributes.hvac_action='idle';const paused=display.phase;step(node,{now:1300});assert.equal(display.flow.visible,false);assert.equal(display.phase,paused);
  delete row.attributes.hvac_action;step(node,{now:1400});assert.equal(display.motionActive,false);assert.equal(display.state.evidence,'mode-only');assert.equal(display.phase,paused);assert.ok(phase>0);assert.ok(before.includes('cooling'));
 }finally{disposeTree(node);}
});
test('off, unknown, malformed, unavailable and expired HA observations cannot animate appliances',()=>{
 for(const change of ['off','unknown','unavailable','malformed','offline','stale','expired'])for(const kind of ['climate','tower_ac','fan','ceiling_fan']){
  const row=entity(kind,kind.includes('fan')?'on':'cool',kind.includes('fan')?{percentage:60}:{hvac_action:'cooling',swing_mode:'vertical'}),node=object(kind,row),display=node.userData.applianceDisplay;
  try{step(node);if(['off','unknown','unavailable'].includes(change))row.state=change;if(change==='malformed')row.state='unrecognized-mode';if(change==='offline')row.available=false;if(change==='stale')row.stateObservation.status='stale';const phase=display.phase;step(node,{now:change==='expired'?61001:1200});assert.equal(display.flow.visible,false,kind+'/'+change);assert.equal(display.motionActive,false);assert.equal(display.phase,phase);}
  finally{disposeTree(node);}
 }
});
test('floor and ceiling fans have guarded rotors, correct axes and speed/oscillation from HA, not generic ON glow',()=>{
 for(const kind of ['fan','ceiling_fan']){
  const row=entity(kind,'on',{percentage:80,oscillating:true,direction:'reverse'}),node=object(kind,row),display=node.userData.applianceDisplay;
  try{assert.equal(display.axis,kind==='fan'?'z':'y');assert.equal(display.rotor.children.length,3);step(node);assert.ok(display.rotor.rotation[display.axis]>0);assert.equal(display.motionActive,true);if(kind==='fan'){assert.ok(display.head.children.some(n=>n.geometry?.type==='TorusGeometry'));assert.ok(display.head.children.some(n=>n.isLineSegments));assert.notEqual(display.head.rotation.y,0);}
   const angle=display.rotor.rotation[display.axis];row.attributes.percentage=0;step(node,{now:1200});assert.equal(display.rotor.rotation[display.axis],angle);assert.equal(display.flow.visible,false);
  }finally{disposeTree(node);}
 }
});
test('reduced motion, inactive views, animation budget and invisible ancestors freeze moving geometry',()=>{
 for(const mode of ['reduced','inactive','budget','ancestor']){
  const node=object('fan',entity('fan','on',{percentage:60,oscillating:true})),display=node.userData.applianceDisplay;
  try{step(node);const phase=display.phase,angle=display.rotor.rotation.z;if(mode==='ancestor')node.visible=false;step(node,{now:1200,reduced:mode==='reduced',active:mode!=='inactive',animate:mode!=='budget'});assert.equal(display.phase,phase);assert.equal(display.rotor.rotation.z,angle);assert.equal(display.flow.visible,false);}
  finally{disposeTree(node);}
 }
});
test('physical body bounds stay inside canonical dimensions throughout louver and rotor animation',()=>{
 for(const kind of ['climate','tower_ac','fan','ceiling_fan']){
  const p=placement(kind),row=entity(kind,kind.includes('fan')?'on':'cool',kind.includes('fan')?{percentage:100,oscillating:true}:{hvac_action:'cooling',swing_mode:'vertical'}),node=object(kind,row),limits=deviceModelDimensions(p,{entity:row});
  try{for(let i=0;i<60;i++){step(node,{now:1000+i*100});node.updateMatrixWorld(true,true);const bounds=new THREE.Box3().setFromObject(node.userData.modelRoot),size=bounds.getSize(new THREE.Vector3());assert.ok(size.x<=limits.width+.002,kind+' width');assert.ok(size.z<=limits.depth+.002,kind+' depth');assert.ok(bounds.min.y>=p.y+limits.bottom-.002,kind+' bottom');assert.ok(bounds.max.y<=p.y+limits.top+.002,kind+' top');}}
  finally{disposeTree(node);}
 }
});
test('state ticks allocate no meshes and keep source records immutable; owned materials and geometry are released once',()=>{
 const row=entity(),p=placement('climate');p.appearance.color='#557799';const before=JSON.stringify({row,p}),node=deviceObject(row,p,false,{now:1000}),geometries=new Set(),materials=new Set(),released=new Map();
 node.traverse(n=>{if(n.geometry)geometries.add(n.geometry);for(const m of Array.isArray(n.material)?n.material:n.material?[n.material]:[])materials.add(m);});
 for(const resource of [...geometries,...materials])resource.addEventListener('dispose',()=>released.set(resource,(released.get(resource)||0)+1));
 for(let i=0;i<120;i++)step(node,{now:1000+i*100});const nextGeometry=new Set();node.traverse(n=>{if(n.geometry)nextGeometry.add(n.geometry);});assert.equal(nextGeometry.size,geometries.size);assert.equal(JSON.stringify({row,p}),before);assert.ok([...materials].some(m=>m.color?.getHexString()==='557799'));
 disposeTree(node);assert.equal(released.size,geometries.size+materials.size);assert.ok([...released.values()].every(count=>count===1));
});
test('implemented static device shapes declare their physical identity while unknown and sensor fallbacks do not',()=>{
 for(const kind of ['light','ceiling_light','downlight','strip_light','floor_lamp','camera','switch','speaker','fridge','washer','vacuum']){
  const node=object(kind,entity(kind,'off',{}));try{assert.equal(node.userData.physicalDisplay,kind);}finally{disposeTree(node);}
 }
 for(const kind of ['sensor','unsupported']){const node=object(kind,entity(kind,'unknown',{}));try{assert.equal(node.userData.physicalDisplay,undefined);}finally{disposeTree(node);}}
 assert.equal(createApplianceVisual(entity('light'),'light'),null);assert.equal(applianceVisualState(entity('climate','banana',{hvac_action:'cooling'}),'climate',{now:1000,createdAt:1000}).working,false);
});

test('choosing an appliance appearance never converts another entity domain into reported operation',()=>{
 for(const actual of ['sensor','binary_sensor','switch','light'])for(const kind of ['climate','tower_ac','fan','ceiling_fan']){
  const row=entity(kind,'on',{percentage:80,hvac_action:'cooling',swing_mode:'vertical'});row.entity_id=actual+'.synthetic_other';const p=placement(kind);p.entityId=row.entity_id;const node=deviceObject(row,p,false,{now:1000});
  try{step(node);const display=node.userData.applianceDisplay;assert.equal(display.state.available,false);assert.equal(display.state.working,false);assert.equal(display.motionActive,false);assert.equal(display.flow.visible,false);assert.equal(display.phase,0);}finally{disposeTree(node);}
 }
});

test('nonuniform device resizing keeps airflow attached to the scaled outlet without changing physical dimensions',()=>{
 for(const kind of ['climate','tower_ac','fan','ceiling_fan']){
  const row=entity(kind,kind.includes('fan')?'on':'cool',kind.includes('fan')?{percentage:60}:{hvac_action:'cooling'}),p=placement(kind),first=deviceObject(row,p,false,{now:1000});p.appearance.axisScale={x:1.6,y:.7,z:1.3};const second=deviceObject(row,p,false,{now:1000});
  try{const a=first.userData.applianceDisplay.flow,b=second.userData.applianceDisplay.flow;for(const axis of ['x','y','z']){assert.ok(Math.abs(b.position[axis]-a.position[axis]*p.appearance.axisScale[axis])<1e-8);assert.equal(b.scale[axis],p.appearance.axisScale[axis]);}assert.equal(b.parent,second);assert.notEqual(b.parent,second.userData.modelRoot);}
  finally{disposeTree(first);disposeTree(second);}
 }
});

test('refined fan uses one domed guard and shared swept blades within the existing draw budget',()=>{
 const node=object('fan',entity('fan','on',{percentage:60})),display=node.userData.applianceDisplay;
 try{
  const guard=display.root.getObjectByName('domed_wire_guard');assert.ok(guard.isLineSegments);assert.ok(guard.geometry.attributes.position.count>500);
  const blades=display.rotor.children;assert.equal(blades.length,3);assert.ok(blades.every(b=>b.name==='swept_fan_blade'&&b.geometry===blades[0].geometry));
  let draws=0;display.root.traverse(n=>{if(n.isMesh||n.isLineSegments)draws++});assert.equal(draws,10);
  const geometry=guard.geometry;step(node);assert.equal(guard.geometry,geometry);assert.notEqual(display.rotor.rotation.z,0);
 }finally{disposeTree(node)}
});
