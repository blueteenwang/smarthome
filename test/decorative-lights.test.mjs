import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from '../vendor/three/three.module.min.js';
import {DECORATIVE_LIGHTS,createDecorativeLight,syncDecorativeLight} from '../home3d/decorative-lights.mjs';
import {syncLightDiffuser,lightEditorSettings,roomLighting} from '../home3d/lighting.mjs';
import {deviceModelDimensions} from '../home3d/device-presentation.mjs';
const lamp=(state='on',attributes={},patch={})=>({entity_id:'light.synthetic_decorative',state,attributes,...patch});
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-5,`${a} versus ${b}`);
function resources(root){const geometries=new Set(),materials=new Set();root.traverse(n=>{if(n.geometry)geometries.add(n.geometry);if(n.material)materials.add(n.material);});return {geometries,materials};}
function dispose(root){const {geometries,materials}=resources(root);for(const g of geometries)g.dispose();for(const m of materials)m.dispose();}
test('three offset pendant rings and one oval match their measured bounds with independent metal wires',()=>{
 for(const kind of ['ring_pendant','oval_pendant']){
  const root=createDecorativeLight(THREE,kind,{entity:lamp('off')}),d=DECORATIVE_LIGHTS[kind];try{
   const b=new THREE.Box3().setFromObject(root),s=b.getSize(new THREE.Vector3());near(s.x,d.width);near(s.z,d.depth);near(b.min.y,d.bottom);near(b.max.y,d.top);
   const presentation=deviceModelDimensions({appearance:{model:kind}},{entity:lamp()});near(presentation.width,d.width);near(presentation.depth,d.depth);near(presentation.bottom,d.bottom);near(presentation.top,d.top);
   const faces=root.children.filter(n=>/diffuser$/.test(n.name));assert.equal(faces.length,kind==='ring_pendant'?3:1);assert.equal(new Set(faces.map(n=>new THREE.Box3().setFromObject(n).getCenter(new THREE.Vector3()).y)).size,faces.length);
   assert.equal(root.children.filter(n=>n.name==='suspension_wire').length,kind==='ring_pendant'?9:4);assert.ok(root.children.every(n=>!n.isLight));
   for(const n of root.children){if(n.material.emissive){assert.equal(n.material.emissiveIntensity,0);if(!/diffuser$/.test(n.name))assert.equal(n.material.emissive.getHexString(),'000000');}else{assert.equal(n.name,'light_halo');assert.equal(n.visible,false);assert.equal(n.material.opacity,0);}}
  }finally{dispose(root);}
 }
});
test('diffusers follow actual light brightness RGB and temperature and clear off unavailable stale states',()=>{
 const root=createDecorativeLight(THREE,'ring_pendant',{entity:lamp('on',{brightness:128,rgb_color:[255,64,0]})}),material=root.userData.decorativeLight.diffuser;
 try{
  near(material.emissiveIntensity,.9*128/255);near(material.emissive.r,1);near(material.emissive.g,64/255);assert.equal(material.emissive.b,0);assert.equal(material.color.getHexString(),'f4f3ec');
  syncDecorativeLight(root,lamp('on',{brightness:255,color_temp_kelvin:2700}));near(material.emissive.g,207/255);near(material.emissiveIntensity,.9);
  syncDecorativeLight(root,lamp('on',{color_temp_kelvin:6500}));near(material.emissive.r,216/255);
  for(const e of [lamp('off'),lamp('unavailable'),lamp('unknown'),lamp('on',{}, {available:false}),lamp('on',{}, {stateObservation:{status:'stale'}}),lamp('on',{brightness:0}),{...lamp(),entity_id:'sensor.synthetic_light_appearance'}]){syncDecorativeLight(root,e);assert.equal(material.emissiveIntensity,0);}
  syncDecorativeLight(root,lamp('on',{brightness:255},{stateObservation:{status:'fresh'},last_updated:'2000-01-01T00:00:00Z'}));assert.equal(material.emissiveIntensity,.9,'old last_updated alone does not make a continuously on lamp stale');
  for(const n of root.children.filter(n=>n.material!==material&&n.material.emissive))assert.equal(n.material.emissiveIntensity,0);
 }finally{dispose(root);}
});
test('existing glow materials use the same reported-state rule without changing their selected diffuse color',()=>{
 const glow=new THREE.MeshStandardMaterial({color:'#aabbcc',emissive:'#ffaa00',emissiveIntensity:.04}),source=lamp('off');try{syncLightDiffuser(glow,source);assert.equal(glow.emissiveIntensity,0);assert.equal(glow.color.getHexString(),'aabbcc');assert.equal(source.state,'off');syncLightDiffuser(glow,lamp('on',{brightness:64}));near(glow.emissiveIntensity,.9*64/255);}finally{glow.dispose();}
});
test('state synchronization allocates no geometry materials textures or lights and reuses bounded resources',()=>{
 for(const kind of Object.keys(DECORATIVE_LIGHTS)){
  const root=createDecorativeLight(THREE,kind,{entity:lamp()}),before=resources(root),children=[...root.children];let triangles=0;
  for(const geometry of before.geometries)triangles+=(geometry.index?.count||geometry.attributes.position.count)/3;assert.ok(triangles<14000);assert.equal(before.materials.size,3);
  for(let i=0;i<1000;i++)syncDecorativeLight(root,lamp(i%2?'on':'off',{brightness:i%256}));assert.deepEqual(root.children,children);assert.deepEqual(resources(root),before);for(const m of before.materials)for(const v of Object.values(m))assert.ok(!v?.isTexture);
  let geometries=0,materials=0;for(const g of before.geometries)g.addEventListener('dispose',()=>geometries++);for(const m of before.materials)m.addEventListener('dispose',()=>materials++);dispose(root);assert.equal(geometries,before.geometries.size);assert.equal(materials,before.materials.size);
 }
});
test('thin matching halos show only confirmed HA emission, keep native bounds and never light the room',()=>{
 for(const kind of Object.keys(DECORATIVE_LIGHTS)){
  const root=createDecorativeLight(THREE,kind,{entity:lamp('off')}),display=root.userData.decorativeLight;try{
   assert.equal(display.halos.length,kind==='ring_pendant'?3:1);const off=new THREE.Box3().setFromObject(root);
   for(const h of display.halos){assert.equal(h.visible,false);assert.equal(h.material.isMeshBasicMaterial,true);assert.equal(h.material.blending,THREE.AdditiveBlending);assert.equal(h.material.depthWrite,false);assert.equal(h.material.toneMapped,false);assert.equal(h.castShadow,false);}
   syncDecorativeLight(root,lamp('on',{brightness:128,rgb_color:[12,128,255]}));near(display.haloMaterial.opacity,.24*128/255);assert.ok(display.haloMaterial.color.equals(display.diffuser.emissive));assert.ok(display.halos.every(h=>h.visible));assert.ok(new THREE.Box3().setFromObject(root).equals(off));
   for(const e of [lamp('off'),lamp('on',{}, {available:false}),lamp('on',{}, {stateObservation:{status:'stale'}})]){syncDecorativeLight(root,e);assert.equal(display.haloMaterial.opacity,0);assert.ok(display.halos.every(h=>!h.visible));}
   assert.ok(root.children.every(n=>!n.isLight));
  }finally{dispose(root);}
 }
});
test('both styles reuse the existing pendant illumination profile and do not change HA room-state projection',()=>{
 for(const style of ['ring','oval','globe','dome']){const e=lamp(),p={entityId:e.entity_id,roomId:'synthetic-room',appearance:{type:'light',style,material:'default'}};const settings=lightEditorSettings(e,p);assert.equal(settings.resolvedType,'pendant');assert.equal(settings.range,2.5);assert.equal(settings.intensity,1);
  const layout={rooms:[{id:'synthetic-room'}],devices:[p]};assert.equal(roomLighting(layout,{devices:[lamp('off')]})[0].on,false);assert.equal(roomLighting(layout,{devices:[e]})[0].on,true);
 }
});


test('globe and dome styles have matching placement envelopes, shared HA light response and bounded geometry',()=>{
 for(const kind of ['globe_pendant','dome_pendant']){
  const root=createDecorativeLight(THREE,kind,{entity:lamp('off')}),d=DECORATIVE_LIGHTS[kind];
  try{const b=new THREE.Box3().setFromObject(root),s=b.getSize(new THREE.Vector3());near(s.x,d.width);near(s.z,d.depth);near(b.min.y,d.bottom);near(b.max.y,d.top);
   const p=deviceModelDimensions({appearance:{model:kind}},{entity:lamp()});near(p.width,d.width);near(p.depth,d.depth);near(p.bottom,d.bottom);near(p.top,d.top);
   assert.ok(root.children.length<=5);assert.ok(root.children.every(n=>!n.isLight));
   syncDecorativeLight(root,lamp('on',{brightness:128}));near(root.userData.decorativeLight.diffuser.emissiveIntensity,.9*128/255);
   syncDecorativeLight(root,lamp('on',{}, {stateObservation:{status:'stale'}}));assert.equal(root.userData.decorativeLight.diffuser.emissiveIntensity,0);
  }finally{dispose(root)}
 }
});

test('crystal pendant bands have distinct tilted ring planes and a capsule with long straight sides',()=>{
 const rings=createDecorativeLight(THREE,'ring_pendant',{entity:lamp('off')}),oval=createDecorativeLight(THREE,'oval_pendant',{entity:lamp('off')});
 try{
  const planes=rings.children.filter(n=>n.name==='ring_frame').map(mesh=>{
   const a=mesh.geometry.attributes.position,points=[];for(let i=0;i<a.count;i++)points.push(new THREE.Vector3().fromBufferAttribute(a,i));
   const center=points.reduce((s,p)=>s.add(p),new THREE.Vector3()).divideScalar(points.length);
   // A least-squares plane y = ax + bz + c distinguishes actual band tilt
   // from merely moving an otherwise horizontal ring up or down.
   let xx=0,zz=0,xz=0,xy=0,zy=0;for(const p of points){const x=p.x-center.x,y=p.y-center.y,z=p.z-center.z;xx+=x*x;zz+=z*z;xz+=x*z;xy+=x*y;zy+=z*y;}
   const determinant=xx*zz-xz*xz;assert.ok(determinant>0);return new THREE.Vector3(-(xy*zz-zy*xz)/determinant,1,-(zy*xx-xy*xz)/determinant).normalize();
  });
  assert.equal(planes.length,3);for(let i=0;i<planes.length;i++){assert.ok(Math.hypot(planes[i].x,planes[i].z)>.08,'ring must actually tilt');for(let j=0;j<i;j++)assert.ok(planes[i].angleTo(planes[j])>.08,'each ring has a distinct plane');}
  const frame=oval.getObjectByName('oval_frame'),a=frame.geometry.attributes.position,b=new THREE.Box3().setFromObject(frame),width=b.max.x-b.min.x,depth=b.max.z-b.min.z;
  for(const edge of[b.min.z,b.max.z]){const xs=[];for(let i=0;i<a.count;i++)if(Math.abs(a.getZ(i)-edge)<depth*.03)xs.push(a.getX(i));assert.ok(Math.max(...xs)-Math.min(...xs)>width*.65,'capsule long sides stay straight across most of its length, unlike an ellipse');}
  assert.equal(oval.children.filter(n=>n.name==='suspension_wire').length,4);
 }finally{dispose(rings);dispose(oval);}
});
