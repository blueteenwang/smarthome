import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import {pathToFileURL} from 'node:url';
import * as THREE from '../vendor/three/three.module.min.js';
import G from '../home-layout-model.js';
import {ApplianceModelScene} from '../home3d/appliance-model-scene.mjs';
import {resolveAirerLight} from '../home3d/airer-link.mjs';
globalThis.HomeLayout=G;
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'synthetic-airer-scene-'));
const file=path.resolve('home3d/objects.mjs');
fs.writeFileSync(path.join(dir,'objects.mjs'),fs.readFileSync(file,'utf8').replace(/(from\s+["'])([^"']+)(["'])/g,(_m,a,s,b)=>a+(s.startsWith('/vendor/')?pathToFileURL(path.resolve('.'+s)).href:s.startsWith('.')?pathToFileURL(path.resolve(path.dirname(file),s)).href:s)+b));
const {deviceObject,tickDeviceVisual,disposeTree}=await import(pathToFileURL(path.join(dir,'objects.mjs')));
test.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
const text=fs.readFileSync(new URL('../home3d/scene.mjs',import.meta.url),'utf8');
const methods=text.slice(text.indexOf('  refreshObservations(catalog,'),text.indexOf('  project(point) {'));
const proto=vm.runInNewContext(text.slice(text.indexOf('function deviceVisualSignature'),text.indexOf('// Touch tablets'))+'\n(class {'+methods+'}).prototype',{deviceObject,disposeTree,resolveAirerLight,tickDeviceVisual,ApplianceModelScene});
const placement={entityId:'cover.synthetic_airer',roomId:'synthetic-room',x:2,z:2,y:2.8,rotation:17,appearance:{type:'airer',style:'standard',material:'default',axisScale:{x:1.2,y:.9,z:1.1}},airer:{liftMapping:'open_up',lightEntityId:'auto'}};
const layout=()=>G.validate({...G.empty(),rooms:[{id:'synthetic-room',name:'演示空间',spaceId:null,x:0,z:0,rotation:0,height:3,points:[{x:0,z:0},{x:5,z:0},{x:5,z:5},{x:0,z:5}],openings:[]}],devices:[structuredClone(placement)]});
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-6,`${a} ≈ ${b}`);

test('airer display settings roundtrip and edits retain placement and reject invalid links',()=>{
 let value=layout();assert.deepEqual(G.validate(JSON.parse(JSON.stringify(value))).devices[0],value.devices[0]);
 const original=structuredClone(value.devices[0]);
 value=G.updateProperty(value,{type:'device',id:placement.entityId},'airer.liftMapping','open_down');
 value=G.updateProperty(value,{type:'device',id:placement.entityId},'airer.lightEntityId','light.synthetic_selected');
 const {airer,...rest}=value.devices[0],{airer:old,...expected}=original;
 assert.deepEqual(rest,expected);assert.deepEqual(airer,{liftMapping:'open_down',lightEntityId:'light.synthetic_selected'});
 for(const bad of ['switch.synthetic_selected','https://example.invalid/light','light.bad/name','light.',17,null])assert.throws(()=>G.updateProperty(value,{type:'device',id:placement.entityId},'airer.lightEntityId',bad));
 assert.throws(()=>G.updateProperty(value,{type:'device',id:placement.entityId},'airer.unrecognized',true));
 const legacy=layout();delete legacy.devices[0].airer;assert.equal(G.validate(legacy).devices[0].airer,undefined);
 const noncover=layout();noncover.devices[0].entityId='switch.synthetic_airer';assert.throws(()=>G.validate(noncover));
});

function fixture(){
 const now=Date.now(),room=new THREE.Group();
 const cover=(position=20,at=now)=>({entity_id:placement.entityId,deviceId:'synthetic-appliance',state:'opening',available:true,attributes:{current_position:position},stateObservation:{status:'fresh',confirmedAt:at}});
 const lamp=(state='on',at=now)=>({entity_id:'light.synthetic_airer',deviceId:'synthetic-appliance',state,attributes:{brightness:220},stateObservation:{status:'fresh',confirmedAt:at}});
 const scene={layout:layout(),deviceNodes:new Map(),deviceFingerprints:new Map(),devicePresentation:new Map(),roomNodes:new Map([[placement.roomId,room]]),roomLighting:{sync(){}},syncFurnitureLightBindings(){},countPerformance(){},motionMaxAgeMs:60000,scaleCameraForView(){},deviceVisible:()=>true,syncApplianceModelDisplays:proto.syncApplianceModelDisplays,refreshObservations:proto.refreshObservations};
 const update=(c=cover(),l=lamp())=>proto.updateDevices.call(scene,{devices:[c,...(l?[l]:[])]});
 update();return {now,scene,room,cover,lamp,update,node:()=>scene.deviceNodes.get(placement.entityId),cleanup:()=>disposeTree(room)};
}

test('real scene cover rebuild preserves interpolated lift position and manual placement',()=>{
 const f=fixture();try{
  const first=f.node(),display=first.userData.airerDisplay;near(display.fraction,.2);
  const before={position:first.position.clone(),rotation:first.rotation.y,axis:{...first.userData.axisScale}};
  f.update(f.cover(80));const rebuilt=f.node();assert.notEqual(rebuilt,first);near(rebuilt.userData.airerDisplay.fraction,.2);
  assert.deepEqual(rebuilt.position,before.position);near(rebuilt.rotation.y,before.rotation);assert.deepEqual(rebuilt.userData.axisScale,before.axis);
  tickDeviceVisual(rebuilt,{now:f.now,delta:.05,animate:true,active:true});assert.ok(rebuilt.userData.airerDisplay.fraction>.2);assert.ok(rebuilt.userData.airerDisplay.fraction<.8);
  const fraction=rebuilt.userData.airerDisplay.fraction;
  f.update(f.cover(80,f.now+1));assert.equal(f.node(),rebuilt);near(f.node().userData.airerDisplay.fraction,fraction);
 }finally{f.cleanup()}
});

test('independent light refresh clears stale or missing light while cover pose and object remain intact',()=>{
 const f=fixture();try{
  const node=f.node(),display=node.userData.airerDisplay;assert.ok(display.diffuser.emissiveIntensity>0);
  const fraction=display.fraction;
  f.update(f.cover(),f.lamp('off'));assert.equal(f.node(),node);tickDeviceVisual(node,{now:f.now,delta:0});assert.equal(display.diffuser.emissiveIntensity,0);near(display.fraction,fraction);
  f.update(f.cover(),f.lamp('on'));tickDeviceVisual(node,{now:f.now,delta:0});assert.ok(display.diffuser.emissiveIntensity>0);
  f.update(f.cover(),f.lamp('on',f.now-60001));tickDeviceVisual(node,{now:f.now,delta:0});assert.equal(display.diffuser.emissiveIntensity,0);
  f.update(f.cover(),null);tickDeviceVisual(node,{now:f.now,delta:0});assert.equal(display.diffuser.emissiveIntensity,0);
  proto.refreshObservations.call(f.scene,{devices:[f.lamp('on')]});tickDeviceVisual(node,{now:f.now,delta:0});assert.equal(display.state.known,false);near(display.fraction,fraction);
 }finally{f.cleanup()}
});
