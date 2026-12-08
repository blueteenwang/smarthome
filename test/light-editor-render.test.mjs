import test from 'node:test';
import assert from 'node:assert/strict';
import G from '../home-layout-model.js';
import * as THREE from '../vendor/three/three.module.min.js';
import {RoomLighting,roomLighting,lightEditorSettings} from '../home3d/lighting.mjs';
globalThis.HomeLayout=G;
const room=(id='synthetic-a',x=0)=>({id,spaceId:id,x,z:0,rotation:0,height:2.7,
  points:[{x:0,z:0},{x:4,z:0},{x:4,z:1.5},{x:1.5,z:1.5},{x:1.5,z:4},{x:0,z:4}]});
const placement=(id='light.synthetic',r='synthetic-a')=>({entityId:id,roomId:r,x:1,z:1,y:2.3,rotation:0,
  lighting:{type:'downlight',range:1.3,intensity:1,direction:90,tilt:20}});
const lamp=(id='light.synthetic',state='on')=>({entity_id:id,state,attributes:{brightness:255}});
function harness({lowPower=false}={}) {
  const rooms=[room(),room('synthetic-b',7)],layout={rooms,devices:[placement()]},catalog={devices:[lamp()]};
  const scene=new THREE.Scene(),nodes=new Map(),base=new THREE.MeshStandardMaterial({color:'#aabbcc'}),meshes=[];
  for(const r of rooms) {
    const group=new THREE.Group();group.position.set(r.x,0,r.z);
    for(const point of [{x:1.1,z:1},{x:.2,z:3.5}]) {
      const mesh=new THREE.Mesh(new THREE.BoxGeometry(.2,.2,.2),[base,base]);mesh.position.set(point.x,.3,point.z);
      group.add(mesh);meshes.push(mesh);
    }
    scene.add(group);nodes.set(r.id,group);
  }
  const effects=new RoomLighting(THREE,scene,G,{reduced:true,lowPower});
  effects.sync(layout,catalog,nodes);
  return {layout,catalog,scene,nodes,base,meshes,effects,dispose(){effects.dispose();
    for(const mesh of meshes)mesh.geometry.dispose();base.dispose();}};
}
test('configured footprints clip to a concave room and never create global lights or alter another room',()=>{
  const h=harness(),before=h.base.color.getHexString();
  try {
    h.effects.tick(.1);assert.equal(h.scene.children.some(node=>node.isLight),false);
    const slot=h.effects.slots.find(node=>node.visible);assert.ok(slot);assert.equal(slot.userData.roomId,'synthetic-a');
    const vertices=slot.geometry.attributes.position;
    for(let i=0;i<vertices.count;i++)assert.ok(G.inside({x:vertices.getX(i),z:vertices.getZ(i)},h.layout.rooms[0].points));
    assert.ok(vertices.count<=12291);
    assert.equal(h.base.color.getHexString(),before);
    assert.ok(h.meshes[0].material[0].color.r>h.meshes[1].material[0].color.r);
    assert.equal(h.meshes[2].material[0].color.getHexString(),before);
    assert.notEqual(h.meshes[0].material[0],h.meshes[2].material[0]);
  } finally{h.dispose();}
});
test('range, direction, tilt and lamp type change actual scoped geometry while intensity zero removes the effect',()=>{
  const h=harness();try {
    h.effects.tick(.1);const initial=h.effects.slots[0].geometry.attributes.position.array.slice();
    h.layout.devices[0].lighting={type:'strip',range:2.6,intensity:1,direction:180,tilt:45};
    h.effects.sync(h.layout,h.catalog,h.nodes);h.effects.tick(.1);
    assert.notDeepEqual([...h.effects.slots[0].geometry.attributes.position.array],[...initial]);
    h.layout.devices[0].lighting.intensity=0;h.effects.sync(h.layout,h.catalog,h.nodes);h.effects.tick(.1);
    assert.ok(h.effects.slots.every(slot=>!slot.visible));
    assert.equal(roomLighting(h.layout,h.catalog)[0].on,true); // Actual reported ON remains true.
  } finally{h.dispose();}
});
test('an explicit OFF preview is renderer-only, reserves a bounded slot and clears when source becomes unavailable',()=>{
  const h=harness({lowPower:true});try {
    h.catalog.devices[0].state='off';
    for(let i=0;i<20;i++) {const id='light.synthetic_'+i;h.layout.devices.push(placement(id));h.catalog.devices.push(lamp(id));}
    const snapshot=JSON.stringify({layout:h.layout,catalog:h.catalog});
    h.effects.sync(h.layout,h.catalog,h.nodes);assert.equal(h.effects.setPreview('light.synthetic'),true);h.effects.tick(.1);
    assert.equal(h.effects.slots.length,3);assert.equal(h.effects.slots[0].userData.sourceId,'light.synthetic');
    assert.equal(h.effects.slots[0].userData.preview,true);
    assert.equal(JSON.stringify({layout:h.layout,catalog:h.catalog}),snapshot);
    h.effects.prepareRebuild();assert.equal(h.effects.previewId,'light.synthetic');
    h.effects.sync(h.layout,h.catalog,h.nodes);assert.equal(h.effects.previewId,'light.synthetic');
    h.catalog.devices[0].available=false;h.effects.sync(h.layout,h.catalog,h.nodes);h.effects.tick(.1);
    assert.equal(h.effects.previewId,null);assert.ok(h.effects.slots.every(slot=>slot.userData.sourceId!=='light.synthetic'||!slot.visible));
  } finally{h.dispose();}
});
test('OFF and unknown sources never illuminate without preview, and disposal restores material owners',()=>{
  const h=harness();
  for(const state of ['off','unknown','unavailable']) {
    h.catalog.devices[0].state=state;h.effects.sync(h.layout,h.catalog,h.nodes);h.effects.tick(.1);
    assert.ok(h.effects.slots.every(slot=>!slot.visible));
  }
  h.effects.dispose();assert.equal(h.meshes[0].material[0],h.base);
  assert.ok([...h.nodes.values()].every(group=>!group.children.some(child=>child.userData.lightingFootprint)));
  h.dispose();assert.equal(lightEditorSettings(lamp(),placement()).type,'downlight');
});

test('known actual OFF fades briefly while unknown and preview stop remove simulated energy immediately',()=>{
  const h=harness();try {
    h.effects.reduced=false;
    for(let i=0;i<12;i++)h.effects.tick(.1);
    const before=h.effects.slots[0].material.opacity;
    h.catalog.devices[0].state='off';h.effects.sync(h.layout,h.catalog,h.nodes);h.effects.tick(.05);
    assert.equal(roomLighting(h.layout,h.catalog)[0].on,false);
    assert.ok(h.effects.slots[0].material.opacity>0 && h.effects.slots[0].material.opacity<before);
    for(let i=0;i<6;i++)h.effects.tick(.1);
    assert.ok(h.effects.slots.every(slot=>!slot.visible));
    h.effects.setPreview('light.synthetic');h.effects.tick(.1);assert.ok(h.effects.slots[0].visible);
    h.effects.setPreview(null);h.effects.tick(.1);assert.ok(h.effects.slots.every(slot=>!slot.visible));
    h.catalog.devices[0].state='on';h.effects.sync(h.layout,h.catalog,h.nodes);h.effects.tick(.1);
    h.catalog.devices[0].state='unknown';h.effects.sync(h.layout,h.catalog,h.nodes);h.effects.tick(.1);
    assert.ok(h.effects.slots.every(slot=>!slot.visible));
  } finally{h.dispose();}
});

test('physical switches, HA UI and independent automation state changes share the same light and reflection path',()=>{
 for(const origin of ['synthetic-physical-switch','synthetic-ha-ui','synthetic-independent-automation']){
  const h=harness();try{
   h.meshes[0].userData.roomSurface=true;
   h.catalog.devices[0].context={id:origin};
   h.effects.sync(h.layout,h.catalog,h.nodes);h.effects.tick(.1);
   assert.ok(h.effects.slots.some(slot=>slot.visible));assert.ok(h.meshes[0].material[0].emissiveIntensity>0);
   h.catalog.devices[0].state='off';h.effects.sync(h.layout,h.catalog,h.nodes);h.effects.tick(.1);
   assert.ok(h.effects.slots.every(slot=>!slot.visible&&slot.material.opacity===0));
   assert.equal(h.meshes[0].material[0].emissiveIntensity,0);assert.equal(h.effects.channels.size,0);
   h.catalog.devices[0].state='on';h.catalog.devices[0].attributes.brightness=64;
   h.effects.sync(h.layout,h.catalog,h.nodes);h.effects.tick(.1);
   assert.ok(h.effects.slots.some(slot=>slot.visible));assert.ok(h.meshes[0].material[0].emissiveIntensity>0);
   assert.equal(h.effects.channels.get('light.synthetic').source.brightness,64/255);
   assert.ok(h.effects.slots.filter(slot=>slot.visible).every(slot=>slot.userData.roomId==='synthetic-a'));
   assert.equal(h.scene.children.some(node=>node.isLight),false);
  }finally{h.dispose()}
 }
});

test('stale reported ON cannot retain emitted light, reflection or visual preview',()=>{
 const h=harness();try{
  h.effects.reduced=false;h.meshes[0].userData.roomSurface=true;
  for(let i=0;i<8;i++)h.effects.tick(.1);
  assert.ok(h.effects.slots.some(slot=>slot.visible));
  h.catalog.devices[0].stateObservation={status:'stale'};
  h.effects.sync(h.layout,h.catalog,h.nodes);h.effects.tick(.1);
  assert.equal(roomLighting(h.layout,h.catalog)[0].on,false);assert.equal(roomLighting(h.layout,h.catalog)[0].known,false);
  assert.ok(h.effects.slots.every(slot=>!slot.visible&&slot.material.opacity===0));
  assert.equal(h.meshes[0].material[0].emissiveIntensity,0);assert.equal(h.effects.channels.size,0);
  assert.equal(h.effects.setPreview('light.synthetic'),false);
  h.catalog.devices[0].stateObservation={status:'fresh'};
  h.effects.sync(h.layout,h.catalog,h.nodes);h.effects.tick(.1);assert.ok(h.effects.slots.some(slot=>slot.visible));
 }finally{h.dispose()}
});

test('external source facts end visual preview while unchanged heartbeats and layout-only edits preserve it',()=>{
 for(const mutation of [d=>d.state='off',d=>d.attributes.brightness=80,d=>d.attributes.rgb_color=[25,75,125],d=>d.stateObservation={status:'stale'}]){
  const h=harness();try{
   assert.equal(h.effects.setPreview('light.synthetic'),true);h.effects.tick(.1);
   h.catalog.devices[0].observationAt=Date.now();h.effects.sync(h.layout,h.catalog,h.nodes);
   assert.equal(h.effects.previewId,'light.synthetic','fresh observation alone is not a source fact change');
   h.layout.devices[0].lighting.range=2;h.effects.sync(h.layout,h.catalog,h.nodes);
   assert.equal(h.effects.previewId,'light.synthetic','editing light geometry remains a renderer preview');
   mutation(h.catalog.devices[0]);h.effects.sync(h.layout,h.catalog,h.nodes);h.effects.tick(.1);
   assert.equal(h.effects.previewId,null);assert.ok(h.effects.slots.every(slot=>!slot.visible||slot.userData.preview===false));
   if(h.catalog.devices[0].state==='off'||h.catalog.devices[0].stateObservation?.status==='stale')assert.ok(h.effects.slots.every(slot=>!slot.visible));
   else assert.equal(h.effects.channels.get('light.synthetic').source.preview,false);
  }finally{h.dispose()}
 }
});
