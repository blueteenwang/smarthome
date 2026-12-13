import {ApplianceModelScene} from '../home3d/appliance-model-scene.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {observeCatalog,displayCatalog,observationLabel} from '../home3d/state-observation.mjs';
import {coverMotionEvidence} from '../home3d/cover-state.mjs';
import os from 'node:os';import path from 'node:path';import {pathToFileURL} from 'node:url';
const objectsFile=path.resolve('home3d/objects.mjs'),objectsDir=fs.mkdtempSync(path.join(os.tmpdir(),'synthetic-perf-observation-'));fs.writeFileSync(path.join(objectsDir,'objects.mjs'),fs.readFileSync(objectsFile,'utf8').replace(/(from\s+["'])([^"']+)(["'])/g,(_m,a,s,b)=>a+(s.startsWith('/vendor/')?pathToFileURL(path.resolve('.'+s)).href:s.startsWith('.')?pathToFileURL(path.resolve(path.dirname(objectsFile),s)).href:s)+b));const {tickDeviceVisual}=await import(pathToFileURL(path.join(objectsDir,'objects.mjs')));test.after(()=>fs.rmSync(objectsDir,{recursive:true,force:true}));
const source=name=>fs.readFileSync(new URL('../home3d/'+name+'.mjs',import.meta.url),'utf8');
const sceneText=source('scene'),flatText=source('flat-scene'),appText=source('app');
const method=(text,start,end)=>text.slice(text.indexOf('  '+start),text.indexOf('  '+end));
const sceneApplianceSync=vm.runInNewContext('(class {'+method(sceneText,'syncApplianceModelDisplays(','updateDevices(catalog) {')+'}).prototype.syncApplianceModelDisplays',{ApplianceModelScene});
const typedHelpers=sceneText.slice(sceneText.indexOf('function typedAppliance('),sceneText.indexOf('// Touch tablets'));
const sceneRefresh=vm.runInNewContext(typedHelpers+'(class {'+method(sceneText,'refreshObservations(','updateDevices(catalog) {')+'}).prototype.refreshObservations',{tickDeviceVisual});
const sceneFurnitureSync=vm.runInNewContext('(class {'+method(sceneText,'syncFurnitureLightBindings(','refreshObservations(')+'}).prototype.syncFurnitureLightBindings');
const flatRefresh=vm.runInNewContext('(class {'+method(flatText,'refreshObservations(','updateDevices(catalog) {')+'}).prototype.refreshObservations');
function fixture(){
 let now=1000,rebuilds=0;const clock={now:()=>now};
 const proto=vm.runInNewContext('(class {'+method(appText,'projectCatalog() {','updateDevice(')+'}).prototype',{
  displayCatalog:source=>displayCatalog(source,{now}),observationLabel,Date:clock,document:{activeElement:null},
 });
 const cover={entity:null,displayFraction:.3,elapsed:.12,phase:.8};
 const scene={layout:{},deviceNodes:new Map([['cover.synthetic_review',{userData:{coverDisplay:cover}}]]),refreshObservations:sceneRefresh,syncApplianceModelDisplays:sceneApplianceSync,syncFurnitureLightBindings:sceneFurnitureSync,furnitureNodes:new Map(),
  updateDevices(catalog){rebuilds++;cover.entity=catalog.devices[0];}};
 const app={scene,edit:false,selected:null,experience:{context:{tick(){}},update(){},updateStates(){}},el:()=>({textContent:''}),updatePinStates(){},updateLabels(){},updateLiveLabel(){},updateDeviceResult(){},renderDeviceResult(){},updateDeviceAction(){},updateInlineStates(){},syncLightEditorState(){}};
 const read=(at,state='opening')=>{now=at;app.catalogSource=observeCatalog({spaces:[],devices:[{entity_id:'cover.synthetic_review',state,available:true,attributes:{current_position:0}}]},{receivedAt:at,previous:app.catalogSource});proto.projectCatalog.call(app);};
 return{app,cover,read,setNow:at=>now=at,project:()=>proto.projectCatalog.call(app),rebuilds:()=>rebuilds};
}
test('successful unchanged reads refresh physical movement evidence without rebuilding or restarting the curtain',()=>{
 const f=fixture();f.read(1000);const pose={fraction:f.cover.displayFraction,elapsed:f.cover.elapsed,phase:f.cover.phase};
 f.read(59000);f.read(62000);
 assert.equal(f.rebuilds(),1);assert.equal(f.cover.entity.stateObservation.confirmedAt,62000);
 assert.equal(coverMotionEvidence(f.cover.entity,{now:62000,startedAt:1000}).active,true);
 assert.deepEqual({fraction:f.cover.displayFraction,elapsed:f.cover.elapsed,phase:f.cover.phase},pose);
});
test('absence of new successful observation still expires and downgrades motion',()=>{
 const f=fixture();f.read(1000);f.read(59000);f.setNow(120001);f.project();
 assert.equal(f.app.catalog.devices[0].stateObservation.status,'stale');assert.equal(f.rebuilds(),2);
 assert.equal(coverMotionEvidence(f.cover.entity,{now:120001,startedAt:1000}).active,false);
});
test('actual endpoint changes continue through normal visual updates',()=>{
 const f=fixture();f.read(1000);f.read(2000,'closed');assert.equal(f.rebuilds(),2);assert.equal(f.cover.entity.state,'closed');assert.equal(coverMotionEvidence(f.cover.entity,{now:2000}).active,false);
});
test('flat compatibility view uses the new observation when redrawing unchanged state',()=>{
 const next={devices:[{entity_id:'cover.synthetic_review',state:'opening',stateObservation:{status:'fresh',confirmedAt:62000}}]};let active=false;
 const scene={catalog:{devices:[]},draw(){active=coverMotionEvidence(this.catalog.devices[0],{now:62000,startedAt:1000}).active;}};
 flatRefresh.call(scene,next);assert.equal(active,true);assert.equal(scene.catalog,next);
});
