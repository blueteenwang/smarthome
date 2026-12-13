import {ApplianceModelScene} from '../home3d/appliance-model-scene.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {devicePresentations} from '../home3d/device-presentation.mjs';
import {applianceVisualState,createApplianceVisual,tickApplianceVisual} from '../home3d/device-visual-motion.mjs';
import os from 'node:os';import path from 'node:path';import {pathToFileURL} from 'node:url';
const objectsFile=path.resolve('home3d/objects.mjs'),objectsDir=fs.mkdtempSync(path.join(os.tmpdir(),'synthetic-perf-observation-'));fs.writeFileSync(path.join(objectsDir,'objects.mjs'),fs.readFileSync(objectsFile,'utf8').replace(/(from\s+["'])([^"']+)(["'])/g,(_m,a,s,b)=>a+(s.startsWith('/vendor/')?pathToFileURL(path.resolve('.'+s)).href:s.startsWith('.')?pathToFileURL(path.resolve(path.dirname(objectsFile),s)).href:s)+b));const {tickDeviceVisual}=await import(pathToFileURL(path.join(objectsDir,'objects.mjs')));test.after(()=>fs.rmSync(objectsDir,{recursive:true,force:true}));
const sceneSource=fs.readFileSync(new URL('../home3d/scene.mjs',import.meta.url),'utf8').replace(/^import[\s\S]*?;\n/gm,'').replace('export class HomeScene','class HomeScene');
const Scene=vm.runInNewContext(sceneSource+'\nHomeScene',{ApplianceModelScene,tickDeviceVisual,globalThis:{}});
const room={id:'synthetic-room',height:3,points:[{x:-5,z:-5},{x:5,z:-5},{x:5,z:5},{x:-5,z:5}],decor:{kind:'none'}};
const entity=(domain='fan',patch={})=>({entity_id:domain+'.synthetic_device',state:domain==='fan'?'on':'cool',attributes:domain==='fan'?{percentage:50}:{hvac_action:'cooling'},stateObservation:{status:'fresh',confirmedAt:1000},...patch});
const placement=(domain='fan',patch={})=>({entityId:domain+'.synthetic_device',roomId:room.id,x:0,z:0,y:1,rotation:0,inferredPosition:true,...patch});
function release(visual){const resources=new Set();for(const root of [visual.root,visual.effect])root.traverse(node=>{if(node.geometry)resources.add(node.geometry);for(const material of Array.isArray(node.material)?node.material:node.material?[node.material]:[])resources.add(material);});for(const item of resources)item.dispose();}
test('daily physical devices retain inferred-position metadata without modifying source coordinates',()=>{
  for(const domain of ['fan','climate','light','cover','camera','switch','media_player']){
    const p=placement(domain),layout={rooms:[room],devices:[p]},before=JSON.stringify(layout),result=devicePresentations(layout,{devices:[entity(domain)]}).get(p.entityId);
    assert.equal(result.markerOnly,false,domain);assert.equal(result.positionInferred,true);assert.ok(result.physicalKind);assert.equal(JSON.stringify(layout),before);
    assert.equal(Scene.prototype.deviceVisible.call({edit:false,presentation:true},entity(domain),result),true);
  }
  const sensor=placement('sensor'),result=devicePresentations({rooms:[room],devices:[sensor]},{devices:[entity('sensor')]}).get(sensor.entityId);
  assert.equal(result.markerOnly,true);assert.equal(result.reason,'inferred-location');assert.equal(Scene.prototype.deviceVisible.call({edit:false,presentation:true},entity('sensor'),result),false);
});
test('daily physical recognition never defeats collision, room bounds or fixed render budget',()=>{
  const a=placement(),b=placement('climate'),layout={rooms:[room],devices:[a,b]},catalog={devices:[entity(),entity('climate')]};
  for(const result of devicePresentations(layout,catalog).values()){assert.equal(result.markerOnly,true);assert.equal(result.reason,'device-overlap');}
  const boundary=placement('fan',{x:4.99});assert.equal(devicePresentations({rooms:[room],devices:[boundary]},catalog).get(a.entityId).reason,'room-boundary');
  const devices=Array.from({length:181},(_,i)=>placement('fan',{entityId:'fan.synthetic_'+i,x:(i%14)*.65-4.5,z:Math.floor(i/14)*.65-4.5}));
  const result=devicePresentations({rooms:[room],devices},{devices:devices.map(p=>({...entity(),entity_id:p.entityId}))});
  assert.equal(result.size,181);for(const row of result.values())assert.equal(row.markerOnly,true);
});
test('appearance override cannot establish another actual device operating state',()=>{
  for(const [actual,kind,state] of [['sensor','fan','on'],['switch','ceiling_fan','on'],['fan','climate','cool'],['light','tower_ac','cool']]){
    const input=entity(actual,{state,attributes:{percentage:60,hvac_action:'cooling'}});
    assert.equal(applianceVisualState(input,kind,{now:1100,createdAt:1000}).working,false,actual+' rendered as '+kind);
  }
});
test('HVAC operating mode alone never claims actual cooling or heating',()=>{
  for(const mode of ['cool','heat','auto','fan_only'])for(const action of [undefined,'idle','off','unknown']){
    const state=applianceVisualState(entity('climate',{state:mode,attributes:{hvac_action:action}}),'climate',{now:1100});
    assert.equal(state.working,false);assert.equal(state.enabled,true);
  }
  assert.equal(applianceVisualState(entity('climate'),'climate',{now:1100}).working,true);
});
test('same-state observation refresh replaces appliance evidence without mesh replacement',()=>{
  const previous=entity(),next=entity('fan',{stateObservation:{status:'fresh',confirmedAt:2000}}),visual=createApplianceVisual(previous,'fan',{now:1000}),display=visual.display;
  const object={userData:{applianceDisplay:display}},scene=Object.assign(Object.create(Scene.prototype),{deviceNodes:new Map([[next.entity_id,object]]),furnitureNodes:new Map()}),catalog={devices:[next]};
  Scene.prototype.refreshObservations.call(scene,catalog);assert.equal(display.entity,next);assert.equal(scene.deviceNodes.get(next.entity_id),object);
  assert.equal(applianceVisualState(display.entity,'fan',{now:62000,createdAt:1000}).working,true);
  assert.equal(applianceVisualState(previous,'fan',{now:62000,createdAt:1000}).working,false);release(visual);
});
test('inactive, reduced, hidden or stale visual cues stop without allocating replacement geometry',()=>{
  const input=entity(),visual=createApplianceVisual(input,'fan',{now:1000});
  try{
    const geometries=[];visual.root.traverse(node=>{if(node.geometry)geometries.push(node.geometry);});const flowGeometry=visual.display.flowLines.geometry;
    tickApplianceVisual(visual.display,.1,{now:1100});assert.equal(visual.display.motionActive,true);
    for(const options of [{active:false},{reduced:true},{animate:false}]){const angle=visual.display.rotor.rotation.z;tickApplianceVisual(visual.display,.1,{now:1100,...options});assert.equal(visual.display.motionActive,false);assert.equal(visual.effect.visible,false);assert.equal(visual.display.rotor.rotation.z,angle);}
    visual.root.visible=false;tickApplianceVisual(visual.display,.1,{now:1100});assert.equal(visual.display.motionActive,false);visual.root.visible=true;
    for(let i=0;i<100;i++)tickApplianceVisual(visual.display,.1,{now:1100+i});
    const after=[];visual.root.traverse(node=>{if(node.geometry)after.push(node.geometry);});assert.deepEqual(after,geometries);assert.equal(visual.display.flowLines.geometry,flowGeometry);
    tickApplianceVisual(visual.display,.1,{now:62000});assert.equal(visual.display.motionActive,false);
  }finally{release(visual);}
});
