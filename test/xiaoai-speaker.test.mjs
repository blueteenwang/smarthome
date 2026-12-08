import test from 'node:test';import assert from 'node:assert/strict';import * as T from '../vendor/three/three.module.min.js';
import {registerHooks} from 'node:module';
import Appearance from '../home-appearance-model.js';import {createXiaoaiSpeaker,XIAOAI_SPEAKERS} from '../home3d/xiaoai-speaker-visual.mjs';import {resolvedDeviceModel,deviceModelDimensions,deviceVisualKind} from '../home3d/device-presentation.mjs';
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-6,`${a} != ${b}`),dispose=root=>{const gs=new Set(),ms=new Set();root.traverse(n=>{if(n.geometry)gs.add(n.geometry);if(n.material)ms.add(n.material)});gs.forEach(g=>g.dispose());ms.forEach(m=>m.dispose());};
for(const style of Object.keys(XIAOAI_SPEAKERS))test(style+' uses its official compact envelope and static one-batch perforations',()=>{
 const root=createXiaoaiSpeaker(T,{style}),spec=XIAOAI_SPEAKERS[style];try{const b=new T.Box3().setFromObject(root),size=b.getSize(new T.Vector3());near(size.x,spec.width);near(size.z,spec.depth);near(size.y,spec.height);near(b.min.y,spec.bottom);near(b.max.y,spec.top);assert.equal(root.children.length,5);
 const grille=root.getObjectByName('xiaoai_single_batch_perforated_grille');assert.ok(grille.isInstancedMesh);assert.ok(grille.count>500);assert.ok(grille.count<1000);let triangles=0;
 root.traverse(n=>{assert.ok(!n.isLight);assert.equal(n.userData.animated,undefined);if(n.material){assert.equal(n.material.emissiveIntensity??0,1);assert.equal(n.material.emissive?.getHex()??0,0);for(const value of Object.values(n.material))assert.ok(!value?.isTexture);}if(n.geometry)triangles+=(n.geometry.index?.count??n.geometry.attributes.position.count)/3*(n.count??1);});assert.ok(triangles<7000);assert.equal(root.userData.xiaoaiSpeaker.staticAppearance,true);
 }finally{dispose(root)}
});
test('speaker styles roundtrip independently from TV with media identity and accurate scaled dimensions',()=>{
 for(const style of Object.keys(XIAOAI_SPEAKERS)){
  const appearance=Appearance.normalizeDevice({type:'media_player',style,material:'default'}),entity={entity_id:'media_player.synthetic_speaker',state:'unavailable',available:false,attributes:{device_class:'speaker'}},placement={entityId:entity.entity_id,appearance};
  assert.equal(resolvedDeviceModel(entity,placement),style+'_speaker');assert.equal(deviceVisualKind(entity,placement).kind,'media');assert.equal(appearance.mount,undefined);assert.throws(()=>Appearance.normalizeDevice({...appearance,mount:'wall'}));
  const dims=deviceModelDimensions(placement,{entity});near(dims.width,XIAOAI_SPEAKERS[style].width);near(dims.height,XIAOAI_SPEAKERS[style].height);
  placement.appearance={...appearance,axisScale:{x:1.2,y:2,z:.5}};const scaled=deviceModelDimensions(placement,{entity});near(scaled.width,dims.width*1.2);near(scaled.height,dims.height*2);near(scaled.depth,dims.depth*.5);
  const exported=Appearance.toLegacyLayout({rooms:[],devices:[placement]});assert.equal(Appearance.deviceModel(exported.devices[0].appearance),style+'_speaker');
 }
 assert.equal(Appearance.deviceModel({type:'media_player',style:'standard',material:'default'}),'media_player');assert.equal(Appearance.deviceModel({type:'media_player',style:'cylinder',material:'default'}),'cylinder_speaker');
});
test('custom shell tint preserves fixed grille and top marks, and malformed style or colour is refused',()=>{
 const root=createXiaoaiSpeaker(T,{style:'xiaoai_pro',color:'#aabbcc'});try{assert.equal(root.getObjectByName('xiaoai_rounded_square_shell').material.color.getHexString(),'aabbcc');assert.equal(root.getObjectByName('xiaoai_single_batch_perforated_grille').material.color.getHexString(),'090b0d');}finally{dispose(root)}assert.throws(()=>createXiaoaiSpeaker(T,{style:'other'}));assert.throws(()=>createXiaoaiSpeaker(T,{color:'blue'}));
});

test('actual offline speaker nodes retain the HA identity and never build a TV or emissive activity light',async()=>{
 const hook=registerHooks({resolve(specifier,context,nextResolve){return nextResolve(specifier.startsWith('/vendor/')?new URL('../'+specifier.slice(1),import.meta.url).href:specifier,context);}});
 let deviceObject;try{({deviceObject}=await import('../home3d/objects.mjs'));}finally{hook.deregister();}
 for(const style of Object.keys(XIAOAI_SPEAKERS)){
  const entity={entity_id:'media_player.synthetic_offline',state:'unavailable',available:false,attributes:{friendly_name:'Synthetic speaker',device_class:'speaker'}},placement={entityId:entity.entity_id,x:0,z:0,y:.9,rotation:0,appearance:{type:'media_player',style,material:'default'}},root=deviceObject(entity,placement);
  try{assert.equal(root.userData.id,entity.entity_id);assert.equal(root.userData.physicalDisplay,style+'_speaker');assert.equal(root.userData.televisionDisplay,undefined);assert.equal(root.userData.on,false);assert.equal(root.userData.visualKind,'media');
   const b=new T.Box3().setFromObject(root.userData.modelRoot),size=b.getSize(new T.Vector3());near(size.x,XIAOAI_SPEAKERS[style].width);near(size.z,XIAOAI_SPEAKERS[style].depth);near(size.y,XIAOAI_SPEAKERS[style].height);
   root.userData.modelRoot.traverse(n=>{assert.ok(!n.isLight);assert.equal(n.material?.emissive?.getHex()??0,0);});
  }finally{dispose(root)}
 }
});


test('top controls sit on the visible shell surface with depth offset rather than inside it',()=>{
 for(const style of Object.keys(XIAOAI_SPEAKERS)){
  const root=createXiaoaiSpeaker(T,{style});try{
   root.updateWorldMatrix(true,true);const top=XIAOAI_SPEAKERS[style].top,ring=root.getObjectByName('xiaoai_neutral_top_control_circle');
   near(ring.position.y,top);assert.equal(ring.material.polygonOffset,true);assert.ok(ring.material.polygonOffsetFactor<0);
   const ray=new T.Raycaster(new T.Vector3(XIAOAI_SPEAKERS[style].width*.19+.00015,top+.1,0),new T.Vector3(0,-1,0)),hits=ray.intersectObject(ring,false);
   assert.ok(hits.length>0);near(hits[0].point.y,top);
   for(const name of ['xiaoai_top_four_control_marks','xiaoai_top_microphone_ports']){
    const mesh=root.getObjectByName(name),m=new T.Matrix4();mesh.getMatrixAt(0,m);near(m.elements[13],top);assert.equal(mesh.material.polygonOffset,true);
   }
  }finally{dispose(root)}
 }
});
