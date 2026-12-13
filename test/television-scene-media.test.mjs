import {ApplianceModelScene} from '../home3d/appliance-model-scene.mjs';
import {buildInteriorRoomVisibility,visibleInteriorRoomIds} from '../home3d/interior-room-visibility.mjs';
import {projectSharedWallOpenings,buildSharedWallPlan} from '../home3d/shared-wall-model.mjs';
import {wallSectionMeshes,sharedOpeningShift} from '../home3d/shared-wall-render.mjs';
import {cutawayWallHeight,openingCutawayHeight} from '../home3d/owlnest-scene.mjs';
import {resolveAirerLight} from '../home3d/airer-link.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import HomeLayout from '../home-layout-model.js';
import * as THREE from '../vendor/three/three.module.min.js';
import {createTelevisionScreen,setTelevisionPreviewTexture,televisionScreenState,tickTelevisionScreen} from '../home3d/television-screen.mjs';
import {devicePresentations} from '../home3d/device-presentation.mjs';
import {createRoomTrim,WindowDaylight} from '../home3d/room-environment.mjs';
const clock=Date.now();
const entity=(id,state='playing')=>({entity_id:id,state,observationAt:clock,attributes:{device_class:'tv'}});
const requests=[];
function disposeSyntheticTree(object){
 const geometries=new Set(),materials=new Set();object.traverse(node=>{if(node.geometry)geometries.add(node.geometry);for(const material of Array.isArray(node.material)?node.material:node.material?[node.material]:[])materials.add(material);});
 for(const geometry of geometries)geometry.dispose();for(const material of materials)material.dispose();
}
function screenDevice(e,p,_simple,options={}){
 const screen=createTelevisionScreen(e,options),group=new THREE.Group();group.add(screen.mesh);group.userData.televisionDisplay=screen.display;group.userData.physicalDisplay='television';group.position.set(p.x,p.y,p.z);return group;
}
const context=vm.createContext({ApplianceModelScene,buildInteriorRoomVisibility,visibleInteriorRoomIds,projectSharedWallOpenings,buildSharedWallPlan,wallSectionMeshes,sharedOpeningShift,cutawayWallHeight,openingCutawayHeight,resolveAirerLight,THREE,URL,HomeLayout,devicePresentations,createRoomTrim,WindowDaylight,disposeTree:disposeSyntheticTree,deviceObject:screenDevice,furnishingObject:()=>null,location:{href:'http://synthetic.localhost/',origin:'http://synthetic.localhost'},setTelevisionPreviewTexture,televisionScreenState,
 requestAnimationFrame:callback=>{requests.push(callback);return 1;},cancelAnimationFrame(){},performance,
 document:{hidden:false,querySelector:()=>null},tickDeviceVisual:(object,delta,options)=>{object.userData.options=options;const display=object.userData.televisionDisplay;if(display)tickTelevisionScreen(display,delta,options);},
});
vm.runInContext(fs.readFileSync('home3d/scene.mjs','utf8').replace(/^import[\s\S]*?;\n/gm,'').replace('export class HomeScene','class HomeScene')+'\nglobalThis.Scene=HomeScene;',context);
function fixture(){
 const nodes=new Map(),screens=[];
 for(let i=0;i<4;i++){const screen=createTelevisionScreen(entity('media_player.synthetic_'+i,i===0?'off':'playing'),{now:clock});screens.push(screen);const group=new THREE.Group();group.add(screen.mesh);group.userData.televisionDisplay=screen.display;nodes.set(screen.display.entityId,group);}
 const scene=Object.assign(Object.create(context.Scene.prototype),{active:true,deviceNodes:nodes,presenceOverlay:null,roomLighting:{setPreview(){},tick(){}},controls:{update(){}},frame:null,lastRender:0,lastTime:1000,cb:{},renderer:{render(){}},scene:new THREE.Scene(),camera:new THREE.PerspectiveCamera(),reduced:false,updateCutaway(){},constrainBrowseCamera(){},updateCameraAtmosphere(){}});
 scene.camera.position.set(0,1,5);scene.camera.lookAt(0,.12,0);scene.camera.updateMatrixWorld(true);
 return {scene,screens,cleanup(){scene.clearTelevisionPreview();for(const screen of screens){screen.mesh.material.dispose();screen.mesh.geometry.dispose();}}};
}
class Video extends EventTarget{constructor(src){super();this.src=src;this.tagName='VIDEO';this.pauses=0;this.plays=0;this.paused=false;}pause(){this.pauses++;this.paused=true;}play(){this.plays++;this.paused=false;return Promise.resolve();}}
test('scene accepts only one explicit same-origin opaque preview and releases textures exactly once',()=>{
 const f=fixture(),id='media_player.synthetic_1',video=new Video('/api/ha-media/preview/'+'a'.repeat(32));try{
  assert.equal(f.scene.setTelevisionPreview(id,video),true);const texture=f.scene.televisionPreview.texture;let disposed=0;texture.addEventListener('dispose',()=>disposed++);
  assert.equal(f.screens[1].display.uniforms.uPreview.value,texture);assert.equal(f.scene.setTelevisionPreview(id,new Video('https://invalid.example/private.mp4')),false);assert.equal(disposed,1);assert.equal(video.pauses,1);assert.equal(f.screens[1].display.kind,'local-illustration');f.scene.clearTelevisionPreview();assert.equal(disposed,1);
  f.scene.active=false;assert.equal(f.scene.setTelevisionPreview(id,video),false);
 }finally{f.cleanup();}
});
test('external HA observations refresh screen authority and pause video without sending commands',()=>{
 const f=fixture(),id='media_player.synthetic_1',video=new Video('/api/ha-media/preview/'+'a'.repeat(32));try{
  assert.equal(f.scene.setTelevisionPreview(id,video),true);
  f.scene.refreshObservations({devices:[entity(id,'paused')]});assert.equal(f.screens[1].display.entity.state,'paused');f.scene.tick(1100);assert.ok(video.pauses>0);assert.equal(f.screens[1].display.state,'paused');
  f.scene.refreshObservations({devices:[entity(id,'off')]});f.scene.tick(1200);assert.equal(f.screens[1].display.uniforms.uMode.value,0);assert.equal(f.screens[1].display.uniforms.uUsePreview.value,0);
  f.scene.setActive(false);assert.equal(f.scene.televisionPreview,null);assert.equal(f.screens[1].display.kind,'local-illustration');
 }finally{f.cleanup();}
});
test('scene animation budget skips dark televisions and animates at most two visible screens',()=>{
 const f=fixture();try{f.scene.tick(1100);const values=[...f.scene.deviceNodes.values()].map(object=>object.userData.options.animate);assert.deepEqual(values,[false,true,true,false]);assert.equal(f.screens.filter(s=>s.display.animating).length,2);f.scene.reduced=true;f.scene.tick(1200);assert.equal(f.screens.filter(s=>s.display.animating).length,0);}finally{f.cleanup();}
});
test('public 3D projection carries bounded playback clocks but no signed URLs, artwork tokens or media ids',async()=>{
 const {cleanDevice}=await import('../lib/routes/home3d.js');const result=cleanDevice({entity_id:'media_player.synthetic_1',state:'playing',attributes:{media_title:'Synthetic https://invalid.example/?token=secret',media_duration:100,media_position:10,media_position_updated_at:new Date(clock).toISOString(),media_content_type:'video',entity_picture:'https://invalid.example/private',media_content_id:'https://invalid.example/?api_key=secret'}});
 assert.equal(result.attributes.media_position,10);assert.ok(result.attributes.media_position_updated_at);assert.doesNotMatch(JSON.stringify(result),/invalid.example|secret|media_content_id|entity_picture/);
 const invalid=cleanDevice({entity_id:'media_player.synthetic_1',attributes:{media_duration:Infinity,media_position:-1,media_position_updated_at:'invalid',media_title:{secret:'private'}}});assert.deepEqual(invalid.attributes,{});
});


test('TV locate leaves back/top views and frames the real front for every device and room rotation',()=>{
 for(const roomAngle of [0,37,90])for(const angle of [0,90,180,270])for(const narrow of [false,true]){
  const f=fixture(),id='media_player.synthetic_1',node=f.scene.deviceNodes.get(id),display=f.screens[1].display;
  const room={id:'synthetic-facing-room',x:0,z:0,rotation:roomAngle,height:3},p={entityId:id,roomId:room.id,x:0,z:0,y:1.1,rotation:angle};
  const parent=new THREE.Group();parent.rotation.y=-roomAngle*Math.PI/180;node.position.y=p.y;node.rotation.y=angle*Math.PI/180;node.scale.set(2.08,1.51,.55);node.add(display.mesh);parent.add(node);parent.updateMatrixWorld(true);
  const shell=new THREE.Mesh(new THREE.BoxGeometry(1.2,.68,.075),new THREE.MeshBasicMaterial());shell.position.y=.12;node.add(shell);
  Object.assign(f.scene,{layout:{rooms:[room],devices:[p]},host:{clientWidth:narrow?390:1000,clientHeight:750},top:true,presentation:true});f.scene.camera.aspect=f.scene.host.clientWidth/750;f.scene.camera.zoom=1;f.scene.camera.updateProjectionMatrix();
  f.scene.camera.position.set(0,12,-8);f.scene.controls={target:new THREE.Vector3(),minDistance:3,mouseButtons:{},touches:{}};const before=JSON.stringify(f.scene.layout),point={x:f.scene.host.clientWidth*.4,y:330};
  try{assert.equal(f.scene.focusDevice(id,{screenPoint:point}),true);assert.equal(f.scene.top,false);f.scene.camera.position.copy(f.scene.tween.toCamera);f.scene.controls.target.copy(f.scene.tween.toTarget);f.scene.camera.lookAt(f.scene.controls.target);f.scene.camera.updateMatrixWorld(true);
   const anchor=display.mesh.getWorldPosition(new THREE.Vector3()),ray=new THREE.Raycaster(f.scene.camera.position,anchor.clone().sub(f.scene.camera.position).normalize());const hits=ray.intersectObject(node,true);assert.equal(hits[0]?.object,display.mesh,'front screen must be before the black shell');
   const projected=anchor.project(f.scene.camera);assert.ok(Math.abs((projected.x+1)*f.scene.host.clientWidth/2-point.x)<1e-5);assert.ok(Math.abs((1-projected.y)*750/2-point.y)<1e-5);assert.equal(JSON.stringify(f.scene.layout),before);
   for(const x of [-.55,.55])for(const y of [-.29,.29]){const corner=display.mesh.localToWorld(new THREE.Vector3(x,y,0)).project(f.scene.camera);assert.ok(Math.abs(corner.x)<.99&&Math.abs(corner.y)<.99,'whole screen must fit instead of cropping on phones');}
  }finally{shell.geometry.dispose();shell.material.dispose();f.cleanup();}
 }
});

test('explicit independent 3D content keeps playing when HA is off, paused or unknown and never starts the video itself',()=>{
 const f=fixture(),id='media_player.synthetic_0',video=new Video('/api/ha-media/preview/'+'b'.repeat(32));
 try{
  assert.equal(f.scene.setTelevisionPreview(id,video,{independent:true}),true);assert.equal(f.screens[0].display.kind,'3d-content-playback');
  for(const [index,state] of ['off','paused','unknown'].entries()){
   f.scene.refreshObservations({devices:[entity(id,state)]});f.scene.reduced=true;f.scene.tick(1100+index*100);
   assert.equal(video.pauses,0);assert.equal(video.plays,0);assert.equal(f.screens[0].display.uniforms.uUsePreview.value,1);assert.equal(f.screens[0].display.entity.state,state);assert.equal(f.screens[0].display.isMirror,false);
  }
  video.pause();const pauses=video.pauses;f.scene.tick(1500);assert.equal(video.pauses,pauses,'native local video pause does not trigger automatic resume or redundant HA pauses');assert.equal(video.plays,0);
 }finally{f.cleanup();}
});

test('independent playback cleanup notifies its owner once and is safe against recursive stop callbacks',()=>{
 const f=fixture(),id='media_player.synthetic_0',video=new Video('/api/ha-media/preview/'+'c'.repeat(32)),events=[];
 try{
  f.scene.cb.televisionPlaybackCleared=event=>{events.push(event);f.scene.clearTelevisionPreview('recursive-controller-stop');};
  assert.equal(f.scene.setTelevisionPreview(id,video,{independent:true}),true);const texture=f.scene.televisionPreview.texture;let disposed=0;texture.addEventListener('dispose',()=>disposed++);
  f.scene.setActive(false);assert.equal(f.scene.televisionPreview,null);assert.equal(disposed,1);assert.equal(video.pauses,1);assert.equal(events.length,1);assert.equal(events[0].entityId,id);assert.equal(events[0].reason,'inactive');
  f.scene.clearTelevisionPreview();assert.equal(disposed,1);assert.equal(events.length,1);
 }finally{f.cleanup();}
});

test('hidden 3D scenes release independent video textures instead of leaving video running in the background',()=>{
 const f=fixture(),id='media_player.synthetic_1',video=new Video('/api/ha-media/preview/'+'d'.repeat(32));
 try{
  assert.equal(f.scene.setTelevisionPreview(id,video,{independent:true}),true);const texture=f.scene.televisionPreview.texture;let disposed=0;texture.addEventListener('dispose',()=>disposed++);
  context.document.hidden=true;f.scene.tick(1100);assert.equal(f.scene.televisionPreview,null);assert.equal(video.pauses,1);assert.equal(disposed,1);assert.equal(video.plays,0);
 }finally{context.document.hidden=false;f.cleanup();}
});

test('a safe currentSrc cannot disguise an unsafe pending source for independent 3D playback',()=>{
 const f=fixture(),video=new Video('https://invalid.example/foreign.mp4'),before=f.scene.televisionPreview;video.currentSrc='/api/ha-media/preview/'+'e'.repeat(32);
 try{assert.equal(f.scene.setTelevisionPreview('media_player.synthetic_1',video,{independent:true}),false);assert.equal(f.scene.televisionPreview,before);}finally{f.cleanup();}
});

test('same-TV layout rebuild and HA mesh refresh retain one independently owned texture without pausing or replaying video',()=>{
 const f=fixture(),id='media_player.synthetic_1',video=new Video('/api/ha-media/preview/'+'f'.repeat(32)),events=[];
 const room={id:'synthetic-rebuild-room',name:'Synthetic room',spaceId:null,x:0,z:0,rotation:0,height:3,points:[{x:-3,z:-3},{x:3,z:-3},{x:3,z:3},{x:-3,z:3}],openings:[],decor:{kind:'none',items:[]}},layout={...HomeLayout.empty(),rooms:[room],devices:[{entityId:id,roomId:room.id,x:0,z:0,y:.8,rotation:0}]},catalog={sourceRevision:'synthetic-source',devices:[entity(id)]};
 Object.assign(f.scene,{world:new THREE.Group(),host:{dataset:{}},roomNodes:new Map(),furnitureNodes:new Map(),windowDaylight:new WindowDaylight(THREE),details:{beginLayout(){}},openScene:{clearRetired(){},prepare:()=>({attach(){}}),status:{engine:'synthetic'}},loadPlan(){},setSelection(){}});
 f.scene.scene.background=new THREE.Color();f.scene.scene.fog=new THREE.Fog(0,45,125);f.scene.roomLighting.sync=()=>{};f.scene.cb.televisionPlaybackCleared=event=>events.push(event);
 try{
  f.scene.setLayout(layout,catalog);assert.equal(f.scene.setTelevisionPreview(id,video,{independent:true}),true);const texture=f.scene.televisionPreview.texture;let disposed=0;texture.addEventListener('dispose',()=>disposed++);
  const previous=f.scene.deviceNodes.get(id);f.scene.setLayout(structuredClone(layout),catalog);const rebuilt=f.scene.deviceNodes.get(id);
  assert.notEqual(rebuilt,previous);assert.equal(f.scene.televisionPreview.texture,texture);assert.equal(rebuilt.userData.televisionDisplay.uniforms.uPreview.value,texture);assert.equal(rebuilt.userData.televisionDisplay.previewIndependent,true);assert.equal(video.pauses,0);assert.equal(video.plays,0);assert.equal(disposed,0);assert.equal(events.length,0);
  f.scene.updateDevices({sourceRevision:'synthetic-source',devices:[entity(id,'off')]});assert.equal(f.scene.televisionPreview.texture,texture);assert.equal(f.scene.deviceNodes.get(id).userData.televisionDisplay.previewIndependent,true);assert.equal(video.pauses,0);
  f.scene.setLayout(layout,{...catalog,sourceRevision:'synthetic-replaced-source'});assert.equal(f.scene.televisionPreview,null);assert.equal(disposed,1);assert.equal(events.length,1);assert.equal(video.pauses,1);
 }finally{f.scene.clearTelevisionPreview();f.scene.windowDaylight.dispose();disposeSyntheticTree(f.scene.world);f.cleanup();}
});

test('selected visible television takes the first animation slot without increasing the two-screen budget',()=>{
 const f=fixture();try{
  f.scene.selected={type:'device',id:'media_player.synthetic_3'};f.scene.tick(1100);
  assert.deepEqual([...f.scene.deviceNodes.values()].map(object=>object.userData.options.animate),[false,true,false,true]);assert.equal(f.screens.filter(screen=>screen.display.animating).length,2);
  f.scene.refreshObservations({devices:[entity('media_player.synthetic_3','paused')]});f.scene.tick(1200);
  assert.deepEqual([...f.scene.deviceNodes.values()].map(object=>object.userData.options.animate),[false,true,true,false]);assert.equal(f.screens[3].display.state,'paused');
 }finally{f.cleanup();}
});

test('off-screen televisions do not consume animation slots even when selected, and camera movement refreshes the frustum',()=>{
 const f=fixture();try{
  f.scene.deviceNodes.get('media_player.synthetic_1').position.x=100;f.scene.selected={type:'device',id:'media_player.synthetic_1'};f.scene.tick(1100);
  assert.deepEqual([...f.scene.deviceNodes.values()].map(object=>object.userData.options.animate),[false,false,true,true]);
  f.scene.camera.position.set(100,1,5);f.scene.camera.lookAt(100,.12,0);f.scene.tick(1200);
  assert.deepEqual([...f.scene.deviceNodes.values()].map(object=>object.userData.options.animate),[false,true,false,false]);
 }finally{f.cleanup();}
});

test('animation view checks reuse frustum, matrix, eligibility set and geometry bounds across frames',()=>{
 const f=fixture();try{
  f.scene.tick(1100);const frustum=f.scene.televisionViewFrustum,matrix=f.scene.televisionClipMatrix,ids=f.scene.televisionAnimationIds,sphere=f.screens[1].mesh.geometry.boundingSphere;
  assert.ok(frustum instanceof THREE.Frustum);assert.ok(matrix instanceof THREE.Matrix4);assert.ok(sphere instanceof THREE.Sphere);
  f.scene.tick(1200);assert.equal(f.scene.televisionViewFrustum,frustum);assert.equal(f.scene.televisionClipMatrix,matrix);assert.equal(f.scene.televisionAnimationIds,ids);assert.equal(f.screens[1].mesh.geometry.boundingSphere,sphere);
  f.scene.deviceNodes.get('media_player.synthetic_1').visible=false;f.scene.tick(1300);assert.equal(f.scene.televisionAnimationIds.has('media_player.synthetic_1'),false);assert.equal(f.scene.televisionAnimationIds.size,2);
 }finally{f.cleanup();}
});
