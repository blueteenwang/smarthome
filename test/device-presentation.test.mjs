import {ApplianceModelScene} from '../home3d/appliance-model-scene.mjs';
import {resolveAirerLight} from '../home3d/airer-link.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {devicePresentations} from '../home3d/device-presentation.mjs';
const room = (overrides={})=>({id:'synthetic-room',points:[{x:-2,z:-2},{x:2,z:-2},{x:2,z:2},{x:-2,z:2}],height:2.7,rotation:0,...overrides});
const device=(entityId='light.synthetic',overrides={})=>({entityId,roomId:'synthetic-room',x:0,z:0,y:2.3,rotation:0,...overrides});
const item=(overrides={})=>({kind:'dining',x:0,z:0,y:0,width:1.2,depth:.8,height:.8,rotation:0,...overrides});
const layout=(devices,rooms=[room()])=>({rooms,devices});
const choice=(l,id=l.devices[0].entityId)=>devicePresentations(l).get(id);
test('known bodies at suggested locations remain physical without claiming verified coordinates',()=>{
  const l=layout([device('light.synthetic',{inferredPosition:true,appearance:{model:'auto',color:'#abcdef'}}),device('camera.synthetic',{x:1,y:1.8,appearance:{model:'camera',color:'#fefefe'}})]),before=structuredClone(l),decisions=devicePresentations(l);
  assert.equal(decisions.get('light.synthetic').reason,null);assert.equal(decisions.get('light.synthetic').markerOnly,false);assert.equal(decisions.get('light.synthetic').positionInferred,true);
  assert.equal(decisions.get('camera.synthetic').markerOnly,false);assert.deepEqual(l,before);
  l.devices[0].appearance.model='light';
  const explicitBefore=structuredClone(l),physical=choice(l);
  assert.equal(physical.markerOnly,false);assert.equal(physical.reason,null);assert.equal(physical.positionInferred,true);assert.deepEqual(l,explicitBefore);
  l.rooms[0].decor={reconstruction:{items:[item({height:2.5})]}};
  const collisionBefore=structuredClone(l),colliding=choice(l);
  assert.equal(colliding.markerOnly,true);assert.equal(colliding.reason,'furniture-overlap');assert.equal(colliding.positionInferred,true);assert.deepEqual(l,collisionBefore);
});
test('camera above furniture remains physical; a floor device inside it becomes a marker',()=>{
  const rooms=[room({decor:{reconstruction:{items:[item()]}}})];
  const l=layout([device('camera.synthetic',{y:2}),device('fan.synthetic',{x:.2,y:.35})],rooms);
  assert.equal(choice(l,'camera.synthetic').markerOnly,false);assert.equal(choice(l,'fan.synthetic').reason,'furniture-overlap');
});
test('colliding physical models become separate markers and still retain both identities',()=>{
  const l=layout([device('climate.synthetic_a',{y:1.8}),device('climate.synthetic_b',{y:1.8,x:.1})]);
  const decisions=devicePresentations(l);assert.equal(decisions.size,2);for(const value of decisions.values())assert.equal(value.reason,'device-overlap');
  l.devices[1].x=1;assert.ok([...devicePresentations(l).values()].every(value=>!value.markerOnly));
});
test('marker size is proportional and bounded across different room sizes and orientations',()=>{
  for(const size of [.5,1,3,10,30])for(const rotation of [0,45,90]){
    const l=layout([device('light.synthetic',{inferredPosition:true})],[room({rotation,points:[{x:0,z:0},{x:size,z:0},{x:size,z:size},{x:0,z:size}]})]);
    const decision=choice(l);assert.ok(decision.markerRadius>=.018&&decision.markerRadius<=.09);assert.equal(decision.markerRadius,Math.max(.018,Math.min(.09,size*.035)));
  }
});
test('small rooms and concave notches cannot contain oversized schematic device bodies',()=>{
  const small=room({points:[{x:-.15,z:-.15},{x:.15,z:-.15},{x:.15,z:.15},{x:-.15,z:.15}]});
  assert.equal(choice(layout([device()], [small])).reason,'room-boundary');
  const concave=room({points:[{x:0,z:0},{x:3,z:0},{x:3,z:1},{x:1,z:1},{x:1,z:3},{x:0,z:3}]});
  assert.equal(choice(layout([device('climate.synthetic',{x:1,z:1,y:1.8,rotation:45})],[concave])).reason,'room-boundary');
});
test('rotated furniture uses absolute manual position and rotation overrides and excludes hidden objects',()=>{
  const r=room({decor:{reconstruction:{items:[item({x:1.5,z:1.5,width:1.6,depth:.2,rotation:0})]},items:[{id:'observed_0',x:0,z:0,rotation:90}]}});
  const l=layout([device('fan.synthetic',{x:0,z:.6,y:.35})],[r]);assert.equal(choice(l).reason,'furniture-overlap');
  r.decor.items[0].hidden=true;assert.equal(choice(l).markerOnly,false);
});
test('a state-only mesh refresh keeps its existing presentation decision',()=>{
  const source=fs.readFileSync(new URL('../home3d/scene.mjs',import.meta.url),'utf8').replace(/^import[\s\S]*?;\n/gm,'').replace('export class HomeScene','class HomeScene');
  const created=[];const ctx=vm.createContext({ApplianceModelScene,resolveAirerLight,HomeLayout:{},console,Map,JSON,deviceObject:(entity,placement,simple,options)=>{created.push({id:entity.entity_id,simple,options});return{};},disposeTree(){}});
  vm.runInContext(source+'\nglobalThis.Scene=HomeScene;',ctx);
  const l=layout([device('light.synthetic',{x:20,inferredPosition:true})]);
  const scene=Object.create(ctx.Scene.prototype);Object.assign(scene,{layout:l,edit:true,presentation:true,roomLighting:{sync(){}},roomNodes:new Map([['synthetic-room',{add(){}}]]),deviceNodes:new Map(),deviceFingerprints:new Map(),devicePresentation:devicePresentations(l)});
  scene.updateDevices({devices:[{entity_id:'light.synthetic',state:'on'}]});assert.equal(created.length,1);assert.equal(created[0].simple,true);assert.equal(created[0].options.markerOnly,true);
  scene.updateDevices({devices:[{entity_id:'light.synthetic',state:'off'}]});assert.equal(created.length,2);assert.deepEqual(created[0].options,created[1].options);
  scene.updateDevices({devices:[{entity_id:'light.synthetic',state:'off'}]});assert.equal(created.length,2);
});

test('all supported device bodies remain identifiable in daily view, including inferred AC and fans',()=>{
 const source=fs.readFileSync(new URL('../home3d/scene.mjs',import.meta.url),'utf8').replace(/^import[\s\S]*?;\n/gm,'').replace('export class HomeScene','class HomeScene');
 const ctx=vm.createContext({ApplianceModelScene,resolveAirerLight,HomeLayout:{}});vm.runInContext(source+'\nglobalThis.Scene=HomeScene;',ctx);
 const scene=Object.assign(Object.create(ctx.Scene.prototype),{edit:false,presentation:true});
 for(const model of ['light','ceiling_light','downlight','strip_light','floor_lamp','climate','tower_ac','fan','ceiling_fan','camera','switch','media_player','speaker','cover','roller_blind','washer','fridge','vacuum']){
  const p=device('climate.synthetic',{y:model==='fridge'?.2:model==='tower_ac'||model==='floor_lamp'?0:1.2,inferredPosition:true,appearance:{model}}),l=layout([p]);
  const before=JSON.stringify(l),result=choice(l);
  assert.equal(result.markerOnly,false,model);assert.equal(result.positionInferred,true);assert.equal(scene.deviceVisible({entity_id:p.entityId},result),true,model);
  assert.equal(JSON.stringify(l),before,'rendering does not rewrite inferred positions');
  p.x=20;const outside=choice(l);assert.equal(outside.reason,'room-boundary');assert.equal(scene.deviceVisible({entity_id:p.entityId},outside),false);
 }
 const unknown=choice(layout([device('sensor.synthetic',{inferredPosition:true})]));assert.equal(unknown.reason,'inferred-location');assert.equal(scene.deviceVisible({entity_id:'sensor.synthetic'},unknown),false,'unknown geometry cannot pretend to be a real body');
});
