import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import * as THREE from '../vendor/three/three.module.min.js';
import G from '../home-layout-model.js';
import {RoomLighting} from '../home3d/lighting.mjs';

globalThis.HomeLayout=G;
test('architectural key-to-fill contrast improves while night remains legible and no device energy is involved',()=>{
 const source=fs.readFileSync(new URL('../home3d/scene.mjs',import.meta.url),'utf8');
 const start=source.indexOf('function daylightProfile('),end=source.indexOf('\nexport class HomeScene',start);
 const context=vm.createContext({Date,Math});vm.runInContext(source.slice(start,end)+'\nthis.profile=daylightProfile;',context);
 const day=context.profile('day'),night=context.profile('night');
 assert.ok(day.sun/(day.hemisphere+day.fill)>1.4);
 assert.equal(night.sun,0);assert.ok(night.hemisphere>=1);assert.ok(night.environment>=.1);
 for(const key of ['hemisphere','sun','fill','environment'])assert.ok(Number.isFinite(day[key])&&day[key]>=0&&Number.isFinite(night[key])&&night[key]>=0);
});

test('strong lamp is bounded to a quiet footprint and surface glow without adding scene lights; unknown cannot retain it',()=>{
 const room={id:'review-room',name:'Synthetic room',spaceId:'review-area',x:0,z:0,height:2.7,rotation:0,points:[{x:-2,z:-2},{x:2,z:-2},{x:2,z:2},{x:-2,z:2}],openings:[],decor:{kind:'none'}};
 const device={entity_id:'light.synthetic_review',state:'on',available:true,stateObservation:{status:'fresh'},attributes:{friendly_name:'Synthetic ceiling',brightness:255}};
 const layout={...G.empty(),rooms:[room],devices:[{entityId:device.entity_id,roomId:room.id,x:0,z:0,y:2.6,rotation:0,lighting:{type:'ceiling',range:3,intensity:5}}]},catalog={devices:[device]};
 const scene=new THREE.Scene(),group=new THREE.Group(),material=new THREE.MeshStandardMaterial({color:'#bbaa88'}),mesh=new THREE.Mesh(new THREE.BoxGeometry(.4,.2,.4),material);
 mesh.position.set(0,.2,0);mesh.userData.roomSurface=true;group.add(mesh);scene.add(group);
 const lighting=new RoomLighting(THREE,scene,G,{reduced:true,lowPower:true}),nodes=new Map([[room.id,group]]);
 try {
  lighting.sync(layout,catalog,nodes);lighting.tick(.1);
  assert.equal(lighting.slots.length,3);assert.ok(lighting.slots.some(slot=>slot.visible));
  assert.ok(lighting.slots.every(slot=>slot.material.opacity>=0&&slot.material.opacity<=.32));
  assert.ok(mesh.material.emissiveIntensity>0&&mesh.material.emissiveIntensity<=.035);
  assert.equal(scene.children.filter(node=>node.isLight).length,0);
  device.state='unknown';lighting.sync(layout,catalog,nodes);for(let i=0;i<6;i++)lighting.tick(.1);
  assert.equal(lighting.slots.some(slot=>slot.visible),false);assert.equal(mesh.material.emissiveIntensity,0);
 } finally {lighting.dispose();mesh.geometry.dispose();material.dispose();}
});
