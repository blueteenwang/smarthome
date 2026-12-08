import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from '../vendor/three/three.module.min.js';
import Model from '../home-layout-model.js';
import {RoomLighting} from '../home3d/lighting.mjs';
globalThis.HomeLayout=Model;
function fixture({reduced=true,on=false,lowPower=false}={}){
 const room={id:'demo',spaceId:'demo-area',x:0,z:0,height:2.7,rotation:0,points:[{x:-2,z:-2},{x:2,z:-2},{x:2,z:2},{x:-2,z:2}]};
 const layout={rooms:[room],devices:[{entityId:'light.demo',roomId:room.id,x:0,z:0,y:2.4}]},group=new THREE.Group(),scene=new THREE.Scene();scene.add(group);
 const geometry=new THREE.BoxGeometry(.3,.3,.3),original=new THREE.MeshStandardMaterial({color:0xffffff}),mesh=new THREE.Mesh(geometry,original);mesh.userData.roomSurface=true;group.add(mesh);
 let traversals=0,bounds=0,inside=0;const traverse=group.traverse.bind(group),compute=geometry.computeBoundingBox.bind(geometry);group.traverse=(cb)=>{traversals++;return traverse(cb)};geometry.computeBoundingBox=()=>{bounds++;return compute()};
 const effect=new RoomLighting(THREE,scene,{...Model,inside(...args){inside++;return Model.inside(...args)}},{reduced,lowPower}),nodes=new Map([[room.id,group]]);
 const catalog=(state=on?'on':'off',attrs={})=>({devices:[{entity_id:'light.demo',state,space:{id:'demo-area'},attributes:{friendly_name:'Example ceiling light',...attrs}}]});
 return {room,layout,group,scene,geometry,original,mesh,effect,nodes,catalog,counts:()=>({traversals,bounds,inside}),close(){effect.dispose();geometry.dispose();original.dispose();}};
}
test('settled lighting skips material traversal and preserves clones on equivalent HA refresh',()=>{
 const f=fixture();f.effect.sync(f.layout,f.catalog(),f.nodes);f.effect.tick(.05);const start=f.counts(),material=f.mesh.material;
 for(let i=0;i<4;i++)f.effect.tick(.05);
 assert.equal(f.counts().traversals,start.traversals);assert.equal(f.counts().bounds,1);
 f.effect.sync(f.layout,f.catalog(),f.nodes);f.effect.tick(.05);assert.equal(f.mesh.material,material);assert.equal(f.counts().traversals,start.traversals);
 for(let i=0;i<500;i++)f.effect.tick(.1);assert.equal(f.counts().traversals,start.traversals);assert.equal(f.counts().bounds,1);f.close();
});
test('light easing and OFF fades still update each frame without recalculating beam geometry',()=>{
 const f=fixture({reduced:false,on:true});f.effect.sync(f.layout,f.catalog('on'),f.nodes);const inside=f.counts().inside;
 let prior=0;for(let i=0;i<6;i++){f.effect.tick(.05);assert.ok(f.mesh.material.emissiveIntensity>prior);prior=f.mesh.material.emissiveIntensity;}
 assert.equal(f.counts().inside,inside);
 f.effect.sync(f.layout,f.catalog('off'),f.nodes);let old=Infinity;for(let i=0;i<12;i++){f.effect.tick(.05);const sum=[...f.effect.channels.values()].reduce((n,c)=>n+c.current,0);assert.ok(sum<=old);old=sum;}
 assert.equal(f.effect.channels.size,0);assert.equal(f.effect.slots.filter(s=>s.visible).length,0);f.close();
});
test('explicit async furniture invalidation lights the new mesh once and leaves device materials untouched',()=>{
 const f=fixture({on:true});f.effect.sync(f.layout,f.catalog('on'),f.nodes);f.effect.tick(.05);
 const original=new THREE.MeshStandardMaterial({color:0xffffff}),added=new THREE.Mesh(new THREE.BoxGeometry(.1,.1,.1),original);f.group.add(added);
 const device=new THREE.Group();device.userData.type='device';const deviceMaterial=new THREE.MeshStandardMaterial({color:0xabcdef}),deviceMesh=new THREE.Mesh(new THREE.BoxGeometry(),deviceMaterial);device.add(deviceMesh);f.group.add(device);
 const before=f.counts().traversals;f.effect.invalidateMaterials();f.effect.tick(.05);assert.equal(f.counts().traversals,before+1);
 for(let i=0;i<500;i++)f.effect.tick(.1);assert.equal(f.counts().traversals,before+1);
 assert.notEqual(added.material,original);assert.equal(deviceMesh.material,deviceMaterial);assert.equal(deviceMaterial.color.getHex(),0xabcdef);
 f.effect.dispose();assert.equal(added.material,original);added.geometry.dispose();deviceMesh.geometry.dispose();original.dispose();deviceMaterial.dispose();f.geometry.dispose();f.original.dispose();
});
test('source changes, stale state, geometry edits and room rebuild invalidate settled lighting',()=>{
 const f=fixture({on:true});f.effect.sync(f.layout,f.catalog('on'),f.nodes);f.effect.tick(.05);const initial=f.mesh.material;
 f.effect.sync(f.layout,f.catalog('on',{brightness:20,rgb_color:[0,0,255]}),f.nodes);f.effect.tick(.05);assert.equal(f.mesh.material,initial);assert.deepEqual(f.effect.rooms.get('demo').state.color,[0,0,1]);
 const stale=f.catalog('on');stale.devices[0].stateObservation={status:'stale'};f.effect.sync(f.layout,stale,f.nodes);f.effect.tick(.05);assert.equal(f.effect.slots.filter(s=>s.visible).length,0);
 const version=f.effect.syncSignature;f.room.points[0].x=-2.1;f.effect.sync(f.layout,stale,f.nodes);assert.notEqual(f.effect.syncSignature,version);
 const next=new THREE.Group();f.effect.sync(f.layout,stale,new Map([['demo',next]]));assert.equal(f.effect.rooms.get('demo').group,next);f.close();
});

test('one light operation reuses settled room material clones and unchanged light fields',()=>{
 const f=fixture({on:true});f.effect.sync(f.layout,f.catalog('on'),f.nodes);f.effect.tick(.05);
 const material=f.mesh.material,field=f.effect.lightRows[0].field,counts=f.counts();
 for(const brightness of [80,160,240]){f.effect.sync(f.layout,f.catalog('on',{brightness}),f.nodes);f.effect.tick(.05);assert.equal(f.mesh.material,material);assert.equal(f.effect.lightRows[0].field,field);}
 assert.equal(f.counts().inside,counts.inside);
 f.effect.sync(f.layout,f.catalog('on',{brightness:100}),f.nodes);f.effect.tick(.05);assert.ok(f.mesh.material.emissiveIntensity>0);
 f.effect.sync(f.layout,f.catalog('off'),f.nodes);f.effect.tick(.05);assert.equal(f.mesh.material,material);assert.equal(f.effect.slots.filter(s=>s.visible).length,0);f.close();
});

test('low-power stable lighting keeps brightness and skips all repeated room scans until explicit invalidation',()=>{
 const f=fixture({on:true,lowPower:true});f.effect.sync(f.layout,f.catalog('on',{brightness:160}),f.nodes);f.effect.tick(.05);
 const start=f.counts().traversals,color=f.mesh.material.color.clone(),glow=f.mesh.material.emissiveIntensity,material=f.mesh.material;
 for(let i=0;i<500;i++)f.effect.tick(.1);assert.equal(f.counts().traversals,start);assert.equal(f.mesh.material,material);assert.ok(f.mesh.material.color.equals(color));assert.equal(f.mesh.material.emissiveIntensity,glow);
 // Preserve the existing scene loader assignment as a compatible dirty signal.
 f.effect.materialRefreshElapsed=.5;f.effect.tick(.1);assert.equal(f.counts().traversals,start+1);f.effect.tick(.1);assert.equal(f.counts().traversals,start+1);
 f.effect.sync(f.layout,f.catalog('on',{brightness:40}),f.nodes);f.effect.tick(.1);assert.equal(f.counts().traversals,start+1);assert.notEqual(f.mesh.material.emissiveIntensity,glow);f.close();
});

test('one light transition reuses material targets and sample positions across twenty easing frames',()=>{
 const f=fixture({reduced:false});f.effect.sync(f.layout,f.catalog('off'),f.nodes);f.effect.tick(.05);
 const count=f.counts().traversals,targets=f.effect.rooms.get('demo').materialTargets,material=f.mesh.material;
 let matrices=0;const update=f.group.updateWorldMatrix.bind(f.group);f.group.updateWorldMatrix=(...args)=>{matrices++;return update(...args)};
 f.effect.sync(f.layout,f.catalog('on',{brightness:200}),f.nodes);const syncMatrices=matrices;
 let before=0;for(let i=0;i<20;i++){f.effect.tick(.05);assert.ok(f.mesh.material.emissiveIntensity>before);before=f.mesh.material.emissiveIntensity;}
 assert.equal(f.counts().traversals,count);assert.equal(matrices,syncMatrices);assert.equal(f.mesh.material,material);assert.equal(f.effect.rooms.get('demo').materialTargets,targets);
 f.effect.sync(f.layout,f.catalog('on',{brightness:20,rgb_color:[0,0,255]}),f.nodes);f.effect.tick(.05);assert.notEqual(f.mesh.material.emissiveIntensity,before);assert.equal(f.counts().traversals,count);
 f.close();
});
test('explicit geometry invalidation refreshes sample positions and detached targets are not shaded',()=>{
 const f=fixture({on:true});f.effect.sync(f.layout,f.catalog('on'),f.nodes);f.effect.tick(.05);
 const first=f.effect.rooms.get('demo').materialTargets[0].local.x;
 f.mesh.position.x=1;f.effect.invalidateMaterials();f.effect.tick(.05);
 assert.equal(f.effect.rooms.get('demo').materialTargets[0].local.x,first+1);
 const material=f.mesh.material,glow=material.emissiveIntensity,color=material.color.clone();f.group.remove(f.mesh);
 f.effect.sync(f.layout,f.catalog('off'),f.nodes);f.effect.tick(.05);
 assert.equal(material.emissiveIntensity,glow);assert.ok(material.color.equals(color));f.close();
});

test('disposed cached materials are never written by subsequent light transitions',()=>{
 const f=fixture({on:true});f.effect.sync(f.layout,f.catalog('on'),f.nodes);f.effect.tick(.05);const material=f.mesh.material,color=material.color.clone(),glow=material.emissiveIntensity;material.dispose();
 f.effect.sync(f.layout,f.catalog('on',{brightness:20}),f.nodes);f.effect.tick(.05);assert.ok(material.color.equals(color));assert.equal(material.emissiveIntensity,glow);f.close();
});

test('settled light footprints keep scene membership and only reparent when their room group changes',()=>{
 const f=fixture({on:true});f.effect.sync(f.layout,f.catalog('on'),f.nodes);f.effect.tick(.05);
 const slot=f.effect.slots.find(node=>node.visible),children=[...f.group.children];
 let added=0,removed=0;slot.addEventListener('added',()=>added++);slot.addEventListener('removed',()=>removed++);
 for(let i=0;i<100;i++)f.effect.tick(.05);
 assert.equal(added,0);assert.equal(removed,0);assert.deepEqual(f.group.children,children);
 const replacement=new THREE.Group();f.scene.add(replacement);
 f.effect.sync(f.layout,f.catalog('on'),new Map([[f.room.id,replacement]]));f.effect.tick(.05);
 assert.equal(slot.parent,replacement);assert.equal(added,1);assert.equal(removed,1);
 for(let i=0;i<100;i++)f.effect.tick(.05);
 assert.equal(added,1);assert.equal(removed,1);
 f.effect.sync(f.layout,f.catalog('off'),new Map([[f.room.id,replacement]]));f.effect.tick(.05);
 assert.equal(slot.visible,false);f.close();
});

test('relative easing settles exact reported energy in one second and then stops material writes',()=>{
 for(const brightness of [1,64,255]){
  const f=fixture({reduced:false,on:true}),catalog=f.catalog('on',{brightness});
  f.effect.sync(f.layout,catalog,f.nodes);const target=f.effect.lightRows[0].source.energy;
  let ticks=0;while(ticks<100){f.effect.tick(.05);ticks++;if(f.effect.channels.get('light.demo').current===target)break;}
  assert.equal(ticks,20);assert.equal(f.effect.channels.get('light.demo').current,target);
  // Compare the previous absolute threshold using the same easing cadence.
  let previous=0,oldTicks=0;while(Math.abs(previous-target)>=1e-6){previous+=(target-previous)*(1-Math.exp(-.05*7));oldTicks++;}
  assert.ok(oldTicks>ticks);
  const response=f.effect.rooms.get('demo').materialResponse;
  let writes=0;const copy=f.mesh.material.color.copy.bind(f.mesh.material.color);
  f.mesh.material.color.copy=(value)=>{writes++;return copy(value)};
  for(let i=0;i<100;i++)f.effect.tick(.05);
  assert.equal(writes,0);assert.equal(f.effect.rooms.get('demo').materialResponse,response);
  f.close();
 }
});

test('relative easing snap remains below one 8-bit color step during brighten and dim transitions',()=>{
 const f=fixture({reduced:false,on:true});
 for(const brightness of [255,1,64,255]){
  f.effect.sync(f.layout,f.catalog('on',{brightness}),f.nodes);
  const target=f.effect.lightRows[0].source.energy;
  for(let i=0;i<100;i++){
   const before=f.effect.channels.get('light.demo')?.current||0;
   const eased=before+(target-before)*(1-Math.exp(-.05*7));
   f.effect.tick(.05);const actual=f.effect.channels.get('light.demo').current;
   const surface=(energy)=>.22+(1-Math.exp(-energy*1.65))*.78;
   assert.ok(Math.abs(surface(actual)-surface(eased))<1/255);
   assert.ok(Math.abs(Math.min(.55,actual*.42)-Math.min(.55,eased*.42))<1/255);
   if(actual===target)break;
  }
  assert.equal(f.effect.channels.get('light.demo').current,target);
 }
 f.close();
});

test('flat additive footprints retain geometry and double-sided visibility with one render pass',()=>{
 for(const lowPower of [true,false]){
  const f=fixture({on:true,lowPower});f.effect.sync(f.layout,f.catalog('on'),f.nodes);f.effect.tick(.05);
  assert.equal(f.effect.slots.length,lowPower?3:6);
  const slot=f.effect.slots.find(slot=>slot.visible),positions=slot.geometry.attributes.position;
  assert.ok(positions.count>0);
  for(let i=0;i<positions.count;i++)assert.equal(positions.getY(i),0);
  assert.equal(slot.material.forceSinglePass,true);assert.equal(slot.material.side,THREE.DoubleSide);
  assert.equal(slot.material.blending,THREE.AdditiveBlending);assert.equal(slot.material.depthWrite,false);
  assert.equal(slot.material.transparent,true);assert.equal(slot.material.vertexColors,true);
  assert.ok(slot.material.opacity>0);assert.equal(slot.position.y,.145);
  f.close();
 }
});
