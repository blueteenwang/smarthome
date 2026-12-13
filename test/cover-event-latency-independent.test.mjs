import {ApplianceModelScene} from '../home3d/appliance-model-scene.mjs';
import * as laundryPolicy from '../home3d/laundry-groups.mjs';
import {resolveAirerLight} from '../home3d/airer-link.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import os from 'node:os';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import G from '../home-layout-model.js';
import * as observation from '../home3d/state-observation.mjs';
import {devicePresentations} from '../home3d/device-presentation.mjs';
import * as THREE from '../vendor/three/three.module.min.js';
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'synthetic-cover-event-latency-'));
for(const name of ['objects.mjs','cover-state.mjs','device-presentation.mjs'])fs.writeFileSync(path.join(dir,name),fs.readFileSync('home3d/'+name,'utf8').replace(/(from\s+["'])([^"']+)(["'])/g,(_all,a,spec,b)=>a+(spec.startsWith('/vendor/')?new URL('..'+spec,import.meta.url).href:spec.startsWith('../')?new URL(spec,import.meta.url).href:spec.startsWith('./')&&!(["./objects.mjs", "./cover-state.mjs", "./device-presentation.mjs"].includes(spec))?new URL('../home3d/'+spec.slice(2),import.meta.url).href:spec)+b).replaceAll("'./chaise-sofa.mjs'",JSON.stringify(new URL('../home3d/chaise-sofa.mjs',import.meta.url).href)).replaceAll("'./angled-sofa.mjs'",JSON.stringify(new URL('../home3d/angled-sofa.mjs',import.meta.url).href)).replaceAll("'./media-wall.mjs'",JSON.stringify(new URL('../home3d/media-wall.mjs',import.meta.url).href)).replaceAll("'./soft-furnishings.mjs'",JSON.stringify(new URL('../home3d/soft-furnishings.mjs',import.meta.url).href)).replaceAll("'./decorative-lights.mjs'",JSON.stringify(new URL('../home3d/decorative-lights.mjs',import.meta.url).href)).replaceAll("'./lighting.mjs'",JSON.stringify(new URL('../home3d/lighting.mjs',import.meta.url).href)).replaceAll("'./bedroom-furnishings.mjs'",JSON.stringify(new URL('../home3d/bedroom-furnishings.mjs',import.meta.url).href)).replaceAll("'./utility-cabinet.mjs'",JSON.stringify(new URL('../home3d/utility-cabinet.mjs',import.meta.url).href)).replaceAll("'./central-air.mjs'",JSON.stringify(new URL('../home3d/central-air.mjs',import.meta.url).href)).replaceAll("'./display-cabinet.mjs'",JSON.stringify(new URL('../home3d/display-cabinet.mjs',import.meta.url).href)).replaceAll("'./laundry-furnishings.mjs'",JSON.stringify(new URL('../home3d/laundry-furnishings.mjs',import.meta.url).href)).replaceAll("'./drying-rack.mjs'",JSON.stringify(new URL('../home3d/drying-rack.mjs',import.meta.url).href)).replaceAll("'./television-screen.mjs'",JSON.stringify(new URL('../home3d/television-screen.mjs',import.meta.url).href)).replaceAll("'../home-appearance-model.js'",JSON.stringify(new URL('../home-appearance-model.js',import.meta.url).href)).replaceAll("'../home-layout-model.js'",JSON.stringify(new URL('../home-layout-model.js',import.meta.url).href)).replaceAll("'../home-device-identity.js'",JSON.stringify(new URL('../home-device-identity.js',import.meta.url).href)).replaceAll("'./xiaoai-speaker-visual.mjs'",JSON.stringify(new URL('../home3d/xiaoai-speaker-visual.mjs',import.meta.url).href)).replaceAll("'./device-visual-motion.mjs'",JSON.stringify(new URL('../home3d/device-visual-motion.mjs',import.meta.url).href)).replace('"/vendor/three/three.module.min.js"',JSON.stringify(pathToFileURL(path.resolve('vendor/three/three.module.min.js')).href)));
const {deviceObject,tickDeviceVisual,disposeTree}=await import(pathToFileURL(path.join(dir,'objects.mjs')));test.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
const strip=(source,name)=>source.replace(/^import[\s\S]*?;\n/gm,'').replace('export class '+name,'class '+name);
function fixture(){
 const id='cover.synthetic_event_latency',stamp=Date.now()-1000;
 const make=(state,position,offset=0)=>({entity_id:id,state,last_updated:new Date(stamp+offset).toISOString(),attributes:{friendly_name:'Synthetic event curtain',current_position:position,supported_features:15}});
 const room={id:'synthetic-event-room',height:2.7,points:[{x:-3,z:-3},{x:3,z:-3},{x:3,z:3},{x:-3,z:3}]},placement={entityId:id,roomId:room.id,x:0,z:0,y:1.2,rotation:0},layout={rooms:[room],devices:[placement]},initial=make('opening',0);
 let modal=null,renders=0,frames=0;const document={hidden:false,activeElement:null,querySelector:selector=>['dialog[open]:not(#deviceBackdrop)','dialog[open]'].includes(selector)?['task','both'].includes(modal)?{}:null:selector==='#deviceBackdrop[open]'?['device','both'].includes(modal)?{}:null:null};let stream;const queued=new Map();const realm=vm.createContext({ApplianceModelScene,...laundryPolicy,resolveAirerLight,HomeLayout:G,...observation,document,requestAnimationFrame:callback=>{queued.set(++frames,callback);return frames;},cancelAnimationFrame:id=>queued.delete(id),deviceObject,tickDeviceVisual,disposeTree,EventSource:class{constructor(){stream=this}},Map,JSON});
 vm.runInContext('(function(){'+strip(fs.readFileSync('home3d/scene.mjs','utf8'),'HomeScene')+'\nglobalThis.Scene=HomeScene;})()',realm);
 vm.runInContext('(function(){'+strip(fs.readFileSync('home3d/app.mjs','utf8'),'Home3DApp')+'\nglobalThis.App=Home3DApp;})()',realm);
 const roomNode=new THREE.Group(),initialSource=observation.observeCatalog({devices:[initial],spaces:[]}),initialDisplay=observation.displayCatalog(initialSource),node=deviceObject(initialDisplay.devices[0],placement);roomNode.add(node);
 const scene=Object.assign(Object.create(realm.Scene.prototype),{layout,presentation:true,edit:false,deviceNodes:new Map([[id,node]]),deviceFingerprints:new Map([[id,JSON.stringify(initialDisplay.devices[0])]]),roomNodes:new Map([[room.id,roomNode]]),devicePresentation:devicePresentations(layout),updateCutaway:()=>false,updateCameraAtmosphere(){},roomLighting:{ticks:0,sync(){},tick(){this.ticks++}},active:true,lastRender:0,lastTime:0,controls:{enabled:true,updates:0,update(){this.updates++}},renderer:{render(){renders++}},scene:{},camera:{},cb:{},tick(){}});
 let propertyRenders=0;const connection={},properties={contains:()=>false},app=Object.assign(Object.create(realm.App.prototype),{active:true,edit:false,selected:null,scene,catalogSource:initialSource,catalog:initialDisplay,labelNodes:[],el:key=>key==='connection'?connection:properties,updatePinStates(){},refreshRoomSummaries(){},updateInlineStates(){},renderProperties(){propertyRenders++},renderDeviceResult(){},experience:{context:{tick(){},invalidate(){},fail(){}},updateStates(){}}});
 scene.updateDevices(initialDisplay);app.connect();return {app,scene,id,make,renderCount:()=>propertyRenders,paintCount:()=>renders,modal:value=>modal=value,frameCount:()=>queued.size,document,tick:time=>realm.Scene.prototype.tick.call(scene,time),event:device=>{stream.onmessage({data:JSON.stringify({type:'device',device})});const id=app.deviceProjectionFrame,callback=queued.get(id);if(callback){queued.delete(id);callback();}},cleanup:()=>{for(const object of scene.deviceNodes.values())disposeTree(object)}};
}
test('actual SSE→App→Scene projects same-state position events in the next animation frame without waiting for the catalog polling interval',()=>{
 const f=fixture();try{f.event(f.make('opening',35,100));let display=f.scene.deviceNodes.get(f.id).userData.coverDisplay;assert.equal(display.target,.35);assert.equal(display.state.position,35);
 f.event(f.make('opening',65,200));display=f.scene.deviceNodes.get(f.id).userData.coverDisplay;assert.equal(display.target,.65);assert.equal(display.displayFraction,0);
 for(let i=0;i<3;i++)tickDeviceVisual(f.scene.deviceNodes.get(f.id),.1,{now:Date.now()});assert.equal(display.displayFraction,.65,'the only intentional geometry easing finishes within 300ms of animation time');
 }finally{f.cleanup()}
});
test('actual SSE chain rejects only strictly older HA timestamps and keeps same-state attribute-only updates',()=>{
 const f=fixture();try{f.event(f.make('opening',70,500));const latest=f.scene.deviceNodes.get(f.id);f.event(f.make('opening',20,100));assert.equal(f.scene.deviceNodes.get(f.id),latest);assert.equal(latest.userData.coverDisplay.target,.7);
 f.event(f.make('opening',80,500));assert.equal(f.scene.deviceNodes.get(f.id).userData.coverDisplay.target,.8,'an equal timestamp does not suppress an attribute update');
 }finally{f.cleanup()}
});
test('selected-cover event reaches the inspector and physical target in the same dispatch',()=>{
 const f=fixture();try{f.app.selected={type:'device',id:f.id};f.event(f.make('closing',45,100));assert.equal(f.scene.deviceNodes.get(f.id).userData.coverDisplay.target,.45);assert.ok(f.renderCount()>=1);}finally{f.cleanup()}
});

test('actual render loop keeps cover state and lighting live during the device drawer while camera controls remain paused',()=>{
 const f=fixture();try{f.event(f.make('opening',80,100));const display=f.scene.deviceNodes.get(f.id).userData.coverDisplay;f.modal('device');
 for(let time=100;time<=500;time+=100)f.tick(time);
 assert.equal(display.target,.8);assert.equal(display.displayFraction,.8);assert.equal(f.paintCount(),5);assert.equal(f.scene.roomLighting.ticks,5);assert.equal(f.scene.controls.updates,0);assert.equal(f.scene.controls.enabled,false);
 f.modal(null);f.tick(600);assert.equal(f.paintCount(),6);assert.equal(f.scene.controls.enabled,true);assert.equal(f.scene.controls.updates,1);
 }finally{f.cleanup()}
});
test('actual low-FPS loop finishes a reported target at the first frame after the 280ms easing deadline',()=>{
 const f=fixture();try{f.event(f.make('opening',80,100));const display=f.scene.deviceNodes.get(f.id).userData.coverDisplay;
 f.tick(1000);assert.equal(display.displayFraction,.8,'reported geometry uses real elapsed time rather than a capped animation step');
 }finally{f.cleanup()}
});

test('ordinary task modals still pause all background scene rendering even when a device drawer also exists',()=>{
 const f=fixture();try{f.event(f.make('opening',80,100));const display=f.scene.deviceNodes.get(f.id).userData.coverDisplay;
 for(const mode of ['task','both']){f.modal(mode);f.tick(1000);assert.equal(f.paintCount(),0);assert.equal(display.displayFraction,0);assert.equal(f.scene.controls.updates,0);}
 f.modal(null);f.tick(1100);assert.equal(f.paintCount(),1);assert.equal(display.displayFraction,.8);
 }finally{f.cleanup()}
});
test('device drawer freezes camera tween and restores the prior Orbit enabled state when closed',()=>{
 const f=fixture();try{let moves=0;f.scene.controls.enabled=false;f.scene.controls.target={lerpVectors(){moves++}};f.scene.camera.position={lerpVectors(){moves++}};
 f.scene.tween={start:0,fromTarget:{},toTarget:{},fromCamera:{},toCamera:{}};f.modal('device');f.tick(100);f.tick(200);assert.equal(moves,0);assert.equal(f.scene.tween.start,200);
 f.modal(null);f.tick(250);assert.equal(moves,2);assert.equal(f.scene.controls.enabled,false,'a previously locked scene must not be unlocked by closing the drawer');
 }finally{f.cleanup()}
});
test('hidden and inactive scenes schedule no frames; resuming catches the measured target without exploding spin delta',()=>{
 const f=fixture();try{f.event(f.make('opening',80,100));const display=f.scene.deviceNodes.get(f.id).userData.coverDisplay,spin={userData:{spinActive:true,spin:{rotation:{z:0}}}};f.scene.deviceNodes.set('synthetic-spin',spin);
 f.document.hidden=true;f.tick(1000);assert.equal(f.frameCount(),0);assert.equal(f.paintCount(),0);f.document.hidden=false;f.scene.active=false;f.tick(2000);assert.equal(f.frameCount(),0);
 f.scene.active=true;f.tick(3000);assert.equal(display.displayFraction,.8);assert.equal(spin.userData.spin.rotation.z,-.5);f.scene.deviceNodes.delete('synthetic-spin');
 }finally{f.scene.deviceNodes.delete('synthetic-spin');f.cleanup()}
});
test('reduced motion and missing HA position remain truthful after delayed frames',()=>{
 const f=fixture();try{f.scene.reduced=true;f.event(f.make('opening',80,100));f.tick(100);assert.equal(f.scene.deviceNodes.get(f.id).userData.coverDisplay.displayFraction,.8);
 f.event(f.make('opening',null,200));f.tick(3000);const display=f.scene.deviceNodes.get(f.id).userData.coverDisplay;assert.equal(display.displayFraction,null);assert.equal(display.target,null);assert.equal(display.motionIllustration,false);
 }finally{f.cleanup()}
});

test('observation-clock-only updates keep an in-flight cover mesh and interpolation alive',()=>{
 const f=fixture();try{
  f.event(f.make('opening',70,500));const first=f.scene.deviceNodes.get(f.id);
  tickDeviceVisual(first,.1,{now:Date.now()});const display=first.userData.coverDisplay,elapsed=display.elapsed;
  const next=structuredClone(f.app.catalog);next.devices[0].observationAt+=10;next.devices[0].stateObservation.confirmedAt+=10;
  f.scene.updateDevices(next);
  assert.equal(f.scene.deviceNodes.get(f.id),first);assert.equal(display.elapsed,elapsed);
  assert.equal(display.entity,next.devices[0]);
 }finally{f.cleanup()}
});
