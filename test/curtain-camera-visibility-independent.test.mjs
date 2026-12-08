import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import {registerHooks} from 'node:module';
import {pathToFileURL} from 'node:url';
import {devicePresentations,deviceModelDimensions} from '../home3d/device-presentation.mjs';
const hook=registerHooks({resolve(specifier,context,next){return next(specifier.startsWith('/vendor/')?pathToFileURL(path.resolve('.'+specifier)).href:specifier,context);}});
const {deviceObject,disposeTree}=await import('../home3d/objects.mjs');hook.deregister();
const sceneSource=fs.readFileSync(new URL('../home3d/scene.mjs',import.meta.url),'utf8').replace(/^import[\s\S]*?;\n/gm,'').replace('export class HomeScene','class HomeScene');
const Scene=vm.runInNewContext(sceneSource+'\nHomeScene',{}),scene=Object.assign(Object.create(Scene.prototype),{edit:false,presentation:true});
const room={id:'synthetic_room',height:2.7,x:0,z:0,rotation:0,points:[{x:-5,z:-5},{x:5,z:-5},{x:5,z:5},{x:-5,z:5}]};
const fixtures=()=>[
 {entityId:'cover.synthetic_fabric',roomId:room.id,x:2,z:0,y:1.588,rotation:-90,appearance:{type:'cover',style:'standard',material:'default',axisScale:{x:9.24,y:2.145,z:1}}},
 {entityId:'cover.synthetic_sheer',roomId:room.id,x:2.12,z:0,y:1.588,rotation:-90,appearance:{type:'cover',style:'sheer',material:'default',axisScale:{x:9.24,y:2.145,z:1}}},
 {entityId:'camera.synthetic_camera',roomId:room.id,x:2.04,z:1,y:2.592,rotation:180,appearance:{type:'camera',style:'c6wi',material:'default'}}
];
const catalog=state=>({devices:fixtures().map(p=>({entity_id:p.entityId,state,attributes:p.entityId.startsWith('cover.')?{device_class:'curtain',...(state==='open'?{current_position:100}:state==='closed'?{current_position:0}:{})}:{},...(state==='unavailable'?{available:false}:{})}))});
test('independent actual curtain models and mounted camera stay physical through open, closed and unknown observations',()=>{
 for(const state of ['open','closed','unknown','unavailable']){
  const layout={rooms:[structuredClone(room)],devices:fixtures()},cat=catalog(state),before=JSON.stringify({layout,cat}),choices=devicePresentations(layout,cat);
  for(const p of layout.devices){
   const entity=cat.devices.find(d=>d.entity_id===p.entityId),choice=choices.get(p.entityId);assert.equal(choice.markerOnly,false,`${state} ${p.entityId}`);assert.equal(scene.deviceVisible(entity,choice),true);
   const dimensions=deviceModelDimensions(p,{entity}),node=deviceObject(entity,p,choice.markerOnly,choice);
   try{assert.equal(Boolean(node.userData.markerOnly),false);assert.ok(node.userData.physicalDisplay);assert.equal(node.position.y,p.y);assert.equal(deviceModelDimensions(p,{entity}).height,dimensions.height);
    if(p.entityId.startsWith('cover.')){assert.ok(node.userData.coverDisplay);assert.equal(node.userData.coverDisplay.panels.length,2);assert.equal(node.userData.coverDisplay.state.known,['open','closed'].includes(state));if(['open','closed'].includes(state))assert.ok(node.userData.coverDisplay.panels.every(n=>n.visible));}
   }finally{disposeTree(node);}
  }
  assert.equal(JSON.stringify({layout,cat}),before);
 }
});
test('independent soft curtain exception does not erase room boundary or rigid collision fallback',()=>{
 const cat=catalog('open'),layout={rooms:[structuredClone(room)],devices:fixtures()};layout.devices[0].x=5.1;assert.equal(devicePresentations(layout,cat).get(layout.devices[0].entityId).reason,'room-boundary');
 const camera=fixtures()[2],other={...structuredClone(camera),entityId:'camera.synthetic_second',x:camera.x+.01},rigid={rooms:[structuredClone(room)],devices:[camera,other]};const choices=devicePresentations(rigid,{devices:[{entity_id:camera.entityId,state:'idle'},{entity_id:other.entityId,state:'idle'}]});assert.ok([...choices.values()].every(c=>c.markerOnly&&c.reason==='device-overlap'));
});
test('independent roller blinds, opening covers and drying racks do not inherit the soft curtain exemption',()=>{
 for(const [id,appearance,deviceClass]of [
  ['cover.synthetic_roller',{model:'roller_blind'},'blind'],
  ['cover.synthetic_garage',{model:'cover'},'garage'],
  ['cover.synthetic_airer',{type:'airer',style:'standard'},'awning']
 ]){
  const target={entityId:id,roomId:room.id,x:0,z:0,y:1.3,rotation:0,appearance},camera={...fixtures()[2],x:0,z:0,y:1.3},layout={rooms:[structuredClone(room)],devices:[target,camera]},cat={devices:[{entity_id:id,state:'open',attributes:{device_class:deviceClass,current_position:100}},{entity_id:camera.entityId,state:'idle',attributes:{}}]},choices=devicePresentations(layout,cat);
  assert.ok([...choices.values()].every(c=>c.markerOnly&&c.reason==='device-overlap'),id);
 }
});
