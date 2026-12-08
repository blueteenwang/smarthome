import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import * as THREE from '../vendor/three/three.module.min.js';
import G from '../home-layout-model.js';
import {RoomLighting,containedLightBeam} from '../home3d/lighting.mjs';
import {bindLightEditor} from '../home3d/light-editor.mjs';
globalThis.HomeLayout=G;
function fixture(state='on'){
 const room={id:'preview-room',spaceId:'preview-area',x:0,z:0,height:2.7,rotation:0,points:[{x:-3,z:-3},{x:3,z:-3},{x:3,z:3},{x:-3,z:3}],openings:[],decor:{kind:'none'}};
 const device={entity_id:'light.synthetic_radius_preview',state,available:true,stateObservation:{status:'fresh'},attributes:{friendly_name:'Synthetic ceiling',brightness:255}};
 const layout={...G.empty(),rooms:[room],devices:[{entityId:device.entity_id,roomId:room.id,x:0,z:0,y:2.6,lighting:{type:'ceiling',range:.6,intensity:1}}]},catalog={devices:[device]},scene=new THREE.Scene(),group=new THREE.Group();scene.add(group);
 const lighting=new RoomLighting(THREE,scene,G,{realLights:true,lowPower:true,reduced:true}),nodes=new Map([[room.id,group]]),sync=()=>{lighting.sync(layout,catalog,nodes);lighting.tick(.1)};sync();return {room,device,layout,catalog,scene,group,lighting,nodes,sync};
}
test('temporary radius updates beam and bounded footprint geometry without changing saved layout or slot budget',()=>{
 const f=fixture(),before=JSON.stringify(f.layout),slot=f.lighting.spotSlots[0],angle=slot.angle,geometry=f.lighting.slots[0].geometry;
 try {
  assert.equal(f.lighting.setSettingsPreview(f.device.entity_id,{range:1.8,intensity:1}),true);f.lighting.tick(.1);
  assert.equal(f.lighting.lightRows[0].field.rx,1.8);assert.ok(slot.angle>angle);assert.notEqual(f.lighting.slots[0].geometry,geometry);assert.equal(JSON.stringify(f.layout),before);
  assert.equal(f.lighting.spotSlots.length,1);assert.equal(f.lighting.slots.length,3);
  assert.equal(f.lighting.setSettingsPreview(null),true);f.lighting.tick(.1);assert.equal(f.lighting.lightRows[0].field.rx,.6);assert.equal(slot.angle,angle);assert.equal(JSON.stringify(f.layout),before);
 }finally{f.lighting.dispose();}
});
test('invalid, extra and unplaced radius preview requests are rejected without replacing valid draft',()=>{
 const f=fixture();try {
  assert.equal(f.lighting.setSettingsPreview(f.device.entity_id,{range:1.5,intensity:1}),true);const before=JSON.stringify(f.lighting.settingsPreview);
  for(const patch of [null,[],{}, {range:.2,intensity:1},{range:8.1,intensity:1},{range:Infinity,intensity:1},{range:'2',intensity:1},{range:2,intensity:2.1},{range:2,intensity:1,service:'turn_on'}]){assert.equal(f.lighting.setSettingsPreview(f.device.entity_id,patch),false);assert.equal(JSON.stringify(f.lighting.settingsPreview),before);}
  assert.equal(f.lighting.setSettingsPreview('light.synthetic_other',{range:2,intensity:1}),false);assert.equal(JSON.stringify(f.lighting.settingsPreview),before);
 }finally{f.lighting.dispose();}
});
test('OFF radius cannot auto-illuminate, explicit display preview is allowed, and ending or unknown clears every temporary patch',()=>{
 const f=fixture('off');try {
  assert.equal(f.lighting.setSettingsPreview(f.device.entity_id,{range:2,intensity:1}),false);f.lighting.tick(.1);assert.ok(f.lighting.spotSlots.every(light=>!light.visible&&light.intensity===0));
  assert.equal(f.lighting.setPreview(f.device.entity_id),true);assert.equal(f.lighting.setSettingsPreview(f.device.entity_id,{range:2,intensity:1}),true);f.lighting.tick(.1);assert.ok(f.lighting.spotSlots.some(light=>light.visible));assert.equal(f.device.state,'off');
  f.lighting.setPreview(null);assert.equal(f.lighting.settingsPreview,null);assert.ok(f.lighting.spotSlots.every(light=>light.intensity===0));
  f.device.state='on';f.sync();f.lighting.setSettingsPreview(f.device.entity_id,{range:2,intensity:1});f.device.state='unknown';f.sync();assert.equal(f.lighting.settingsPreview,null);assert.equal(f.lighting.previewId,null);assert.ok(f.lighting.spotSlots.every(light=>light.intensity===0));
 }finally{f.lighting.dispose();}
});
function subject(lighting){
 const source=fs.readFileSync(new URL('../home3d/scene.mjs',import.meta.url),'utf8'),context=vm.createContext({Date,Math,globalThis:{HomeLayout:G}});vm.runInContext(source.slice(source.indexOf('function shadowPoseChanged')).replaceAll('export ','')+'\nthis.Subject=HomeScene;',context);
 return Object.assign(Object.create(context.Subject.prototype),{active:true,edit:true,selected:{type:'device',id:'light.synthetic_radius_preview'},roomLighting:lighting,outline:{children:[]}});
}
test('scene settings preview rejects inactive, non-edit or different target and selection exit clears an ON-only settings draft',()=>{
 const f=fixture(),v=subject(f.lighting);try {
  for(const patch of [{active:false},{edit:false},{selected:{type:'device',id:'light.synthetic_other'}},{selected:{type:'room',id:'preview-room'}}]){const probe=subject(f.lighting);Object.assign(probe,patch);assert.equal(probe.setLightingSettingsPreview(f.device.entity_id,{range:2,intensity:1}),false);}
  assert.equal(v.setLightingSettingsPreview(f.device.entity_id,{range:2,intensity:1}),true);assert.equal(f.lighting.previewId,null);assert.ok(f.lighting.settingsPreview);assert.equal(v.lightingPreviewId,f.device.entity_id,'ON-only temporary settings must retain the app-visible preview identity across ordinary catalog projection');
  v.setSelection(null);assert.equal(f.lighting.settingsPreview,null);
 }finally{f.lighting.dispose();}
});
test('range input previews immediately but only change commits the layout setting',()=>{
 const status={dataset:{}},output={},range={type:'range',dataset:{lightRange:'range',prop:'lighting.range'},value:'1.8'},intensity={type:'range',dataset:{lightRange:'intensity',prop:'lighting.intensity'},value:'1'},button={getAttribute:()=> 'false',setAttribute(){}},reset={};let commits=0;const previews=[];
 const section={querySelector(selector){if(selector==='[data-light-status]')return status;if(selector==='[data-light-preview]')return button;if(selector==='[data-light-reset]')return reset;if(selector==='[data-light-range="range"]')return range;if(selector==='[data-light-range="intensity"]')return intensity;if(selector.startsWith('[data-light-output='))return output;return null},querySelectorAll:()=>[range,intensity]};
 bindLightEditor({root:{querySelector:()=>section},apply:()=>{commits++;return true},preview:()=>true,reset(){},previewSettings:value=>{previews.push(value);return true}});
 range.oninput();assert.equal(commits,0);assert.deepEqual(previews,[{range:1.8,intensity:1}]);assert.match(status.textContent,/正在预览照射范围/);range.onchange();assert.equal(commits,1);
});
test('ending an active preview remains possible even when committing pending properties clears the old preview UI',()=>{
 const status={dataset:{}},nodes=[],previewCalls=[];let pressed='true';const button={getAttribute:()=>pressed,setAttribute(name,value){if(name==='aria-pressed')pressed=value}},section={querySelector(selector){return selector==='[data-light-status]'?status:selector==='[data-light-preview]'?button:{}},querySelectorAll:()=>nodes};
 bindLightEditor({root:{querySelector:()=>section},previewActive:true,apply(){pressed='false';return true},preview:active=>{previewCalls.push(active);return true},reset(){}});
 button.onclick();assert.deepEqual(previewCalls,[false]);assert.equal(pressed,'false');assert.match(status.textContent,/预览已结束/);
});

test('a low installed lamp in a large room keeps expanding from radius two to four before reaching any wall',()=>{
 const room={points:[{x:-6,z:-6},{x:6,z:-6},{x:6,z:6},{x:-6,z:6}]},field={origin:{x:0,z:0},target:{x:0,z:0},height:.4,rx:2,rz:2};
 const small=containedLightBeam(room,field),large=containedLightBeam(room,{...field,rx:4,rz:4});assert.ok(small&&large);assert.ok(large.angle>small.angle);assert.ok(large.angle<Math.PI/2);assert.ok(Math.abs(Math.tan(small.angle)*small.height-2)<1e-8);assert.ok(Math.abs(Math.tan(large.angle)*large.height-4)<1e-8);
});
