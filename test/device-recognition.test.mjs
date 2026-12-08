import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import * as THREE from '../vendor/three/three.module.min.js';
import { deviceVisualKind, devicePresentations } from '../home3d/device-presentation.mjs';
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'synthetic-device-recognition-'));
const source=fs.readFileSync(new URL('../home3d/objects.mjs',import.meta.url),'utf8').replace(/(from\s+["'])([^"']+)(["'])/g,(_all,a,spec,b)=>a+(spec.startsWith('/vendor/')?new URL('..'+spec,import.meta.url).href:spec.startsWith('../')?new URL(spec,import.meta.url).href:spec.startsWith('./')&&!([].includes(spec))?new URL('../home3d/'+spec.slice(2),import.meta.url).href:spec)+b).replaceAll("'./chaise-sofa.mjs'",JSON.stringify(new URL('../home3d/chaise-sofa.mjs',import.meta.url).href)).replaceAll("'./angled-sofa.mjs'",JSON.stringify(new URL('../home3d/angled-sofa.mjs',import.meta.url).href)).replaceAll("'./media-wall.mjs'",JSON.stringify(new URL('../home3d/media-wall.mjs',import.meta.url).href)).replaceAll("'./soft-furnishings.mjs'",JSON.stringify(new URL('../home3d/soft-furnishings.mjs',import.meta.url).href)).replaceAll("'./decorative-lights.mjs'",JSON.stringify(new URL('../home3d/decorative-lights.mjs',import.meta.url).href)).replaceAll("'./lighting.mjs'",JSON.stringify(new URL('../home3d/lighting.mjs',import.meta.url).href)).replaceAll("'./bedroom-furnishings.mjs'",JSON.stringify(new URL('../home3d/bedroom-furnishings.mjs',import.meta.url).href)).replaceAll("'./utility-cabinet.mjs'",JSON.stringify(new URL('../home3d/utility-cabinet.mjs',import.meta.url).href)).replaceAll("'./central-air.mjs'",JSON.stringify(new URL('../home3d/central-air.mjs',import.meta.url).href)).replaceAll("'./display-cabinet.mjs'",JSON.stringify(new URL('../home3d/display-cabinet.mjs',import.meta.url).href)).replaceAll("'./laundry-furnishings.mjs'",JSON.stringify(new URL('../home3d/laundry-furnishings.mjs',import.meta.url).href)).replaceAll("'./drying-rack.mjs'",JSON.stringify(new URL('../home3d/drying-rack.mjs',import.meta.url).href)).replaceAll("'./television-screen.mjs'",JSON.stringify(new URL('../home3d/television-screen.mjs',import.meta.url).href)).replaceAll("'../home-appearance-model.js'",JSON.stringify(new URL('../home-appearance-model.js',import.meta.url).href)).replaceAll("'../home-layout-model.js'",JSON.stringify(new URL('../home-layout-model.js',import.meta.url).href)).replaceAll("'../home-device-identity.js'",JSON.stringify(new URL('../home-device-identity.js',import.meta.url).href)).replaceAll("'./xiaoai-speaker-visual.mjs'",JSON.stringify(new URL('../home3d/xiaoai-speaker-visual.mjs',import.meta.url).href)).replaceAll("'./device-visual-motion.mjs'",JSON.stringify(new URL('../home3d/device-visual-motion.mjs',import.meta.url).href))
  .replace('"/vendor/three/three.module.min.js"',JSON.stringify(new URL('../vendor/three/three.module.min.js',import.meta.url).href))
  .replace("'./device-presentation.mjs'",JSON.stringify(new URL('../home3d/device-presentation.mjs',import.meta.url).href));
fs.writeFileSync(path.join(dir,'objects.mjs'),source.replaceAll("'./cover-state.mjs'",JSON.stringify(new URL('../home3d/cover-state.mjs',import.meta.url).href)));
const { deviceObject, disposeTree }=await import(pathToFileURL(path.join(dir,'objects.mjs')));
test.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
const placement=(domain='light')=>({entityId:domain+'.synthetic',roomId:'synthetic-room',x:.3,z:-.2,y:1.4,rotation:37.25});
const entity=(domain='light',patch={})=>({entity_id:domain+'.synthetic',state:'on',attributes:{},...patch});

test('exact visual descriptors distinguish device types and never infer capabilities from names',()=>{
  const cases=[['light','light'],['climate','climate'],['cover','cover'],['fan','fan'],['camera','camera'],['switch','switch'],['media_player','media']];
  for(const [domain,kind]of cases)assert.equal(deviceVisualKind(entity(domain)).kind,kind);
  for(const kind of ['motion','presence','temperature','humidity'])
    assert.equal(deviceVisualKind(entity('sensor',{attributes:{device_class:kind}})).kind,kind);
  assert.equal(deviceVisualKind(entity('binary_sensor',{attributes:{device_class:'occupancy'}})).kind,'presence');
  assert.equal(deviceVisualKind(entity('sensor',{attributes:{friendly_name:'Synthetic camera lamp'}})).kind,'sensor');
  assert.equal(deviceVisualKind(entity('toString')).kind,'device');
  const visual=deviceVisualKind(entity('switch'),{appearance:{model:'ceiling_light'}});
  assert.equal(visual.kind,'light');assert.ok(Object.isFrozen(visual));
});

test('compact types have distinct visible glyph geometry with bounded size and stable pick identity',()=>{
  const hashes=new Set();
  for(const domain of ['light','climate','cover','fan','camera','switch','media_player','sensor']) {
    const p=placement(domain),object=deviceObject(entity(domain),p,false,{markerOnly:true,markerRadius:.04});
    try {
      assert.equal(object.userData.id,p.entityId);assert.equal(object.userData.markerOnly,true);
      assert.deepEqual(object.position.toArray(),[p.x,p.y,p.z]);
      assert.ok(Math.abs(object.rotation.y-p.rotation*Math.PI/180)<1e-10);
      const glyph=object.children.find(child=>child.userData.deviceGlyph);
      assert.ok(glyph);assert.equal(glyph.material.transparent,false);
      const data=glyph.geometry.attributes.position.array;
      assert.ok(data.every(Number.isFinite));hashes.add(createHash('sha256').update(Buffer.from(data.buffer)).digest('hex'));
      const visible=object.children.filter(child=>child.material.visible!==false);
      assert.equal(visible.length,2); // Base plus one merged glyph, not a mesh per stroke.
      const bounds=new THREE.Box3();
      object.updateMatrixWorld(true);
      for(const child of visible){child.geometry.computeBoundingBox();bounds.union(child.geometry.boundingBox.clone());}
      assert.ok(bounds.max.x<=.041&&bounds.min.x>=-.041);
      assert.ok(bounds.max.z<=.041&&bounds.min.z>=-.041);
      assert.equal(object.userData.hit.material.visible,false);
    } finally { disposeTree(object); }
  }
  assert.equal(hashes.size,8);
});

test('overview uses typed badges, unavailable states stay inactive, and manual visual overrides stay visual',()=>{
  for(const state of ['unknown','unavailable','','0','false','off',null]) {
    const p=placement(),object=deviceObject(entity('light',{state}),p,true);
    assert.equal(object.userData.on,false);assert.equal(object.userData.visualKind,'light');disposeTree(object);
  }
  const p={...placement('switch'),appearance:{model:'washer',color:'#aabbcc'}};
  const before=structuredClone(p),object=deviceObject(entity('switch'),p,true);
  assert.equal(object.userData.visualKind,'washer');assert.equal(object.userData.id,'switch.synthetic');
  assert.equal(object.userData.color,0xaabbcc);assert.deepEqual(p,before);disposeTree(object);
});

test('recognition changes preserve conservative collision decisions and detailed models when they fit',()=>{
  const p=placement('camera'),room={id:'synthetic-room',height:2.7,points:[{x:-2,z:-2},{x:2,z:-2},{x:2,z:2},{x:-2,z:2}]};
  const decision=devicePresentations({rooms:[room],devices:[p]}).get(p.entityId);
  assert.equal(decision.markerOnly,false);
  const object=deviceObject(entity('camera'),p,false,decision);
  let visibleBodyBoxes=0;
  object.traverseVisible(child=>{
    const materials=Array.isArray(child.material)?child.material:[child.material];
    if(child.isMesh&&child.geometry?.type==='BoxGeometry'&&materials.some(material=>material?.visible!==false))visibleBodyBoxes++;
  });
  assert.ok(visibleBodyBoxes>0,'a visible physical device body remains present below its transform group');
  assert.equal(object.userData.markerOnly,undefined);assert.equal(object.userData.id,p.entityId);assert.equal(object.userData.visualKind,'camera');disposeTree(object);
});

test('numeric sensor readings never claim active power through a visual appearance override',()=>{
  for(const appearance of [undefined,{model:'light',color:'#aabbcc'}]) {
    const object=deviceObject(entity('sensor',{state:'24',attributes:{device_class:'temperature'}}),
      {...placement('sensor'),appearance},true);
    assert.equal(object.userData.on,false);assert.equal(object.userData.id,'sensor.synthetic');
    assert.equal(object.userData.visualKind,appearance?'light':'temperature');disposeTree(object);
  }
});

test('structured media class selects matching physical mesh; explicit appearance wins without changing identity',()=>{
 const television=entity('media_player',{attributes:{device_class:'tv',manufacturer:'Sony'}}),speaker=entity('media_player',{attributes:{device_class:'speaker',manufacturer:'Sony'}}),receiver=entity('media_player',{attributes:{device_class:'receiver'}});
 const p={...placement('media_player'),rotation:0};
 const tv=deviceObject(television,p),audio=deviceObject(speaker,p),amp=deviceObject(receiver,p),override=deviceObject(speaker,{...p,appearance:{model:'media_player'}});
 const bounds=o=>new THREE.Box3().setFromObject(o.userData.modelRoot).getSize(new THREE.Vector3());
 assert.ok(bounds(tv).x>.5);assert.ok(bounds(audio).x<.3);assert.ok(bounds(amp).x<.3);assert.ok(bounds(override).x>.5);
 for(const object of [tv,audio,amp,override]){assert.equal(object.userData.id,television.entity_id);disposeTree(object);}
});
test('suggested televisions and explicit models display fitting bodies while preserving inference and collision fallback',()=>{
 const p={...placement('media_player'),x:0,z:0,y:1,inferredPosition:true},room={id:p.roomId,height:2.7,points:[{x:-3,z:-3},{x:3,z:-3},{x:3,z:3},{x:-3,z:3}]};
 const layout={rooms:[room],devices:[p]};
 assert.equal(devicePresentations(layout).get(p.entityId).markerOnly,false);
 assert.equal(devicePresentations(layout).get(p.entityId).positionInferred,true);
 assert.equal(devicePresentations(layout).get(p.entityId).physicalKind,'television');
 const explicit={...p,appearance:{model:'media_player'}};layout.devices=[explicit];const before=JSON.stringify(layout);
 assert.equal(devicePresentations(layout).get(p.entityId).markerOnly,false);assert.equal(devicePresentations(layout).get(p.entityId).positionInferred,true);
 assert.equal(JSON.stringify(layout),before);
 layout.devices=[{...explicit,x:2.95}];assert.equal(devicePresentations(layout).get(p.entityId).reason,'room-boundary');
 layout.devices=[explicit,{...explicit,entityId:'media_player.second'}];assert.equal(devicePresentations(layout).get(p.entityId).reason,'device-overlap');
});
