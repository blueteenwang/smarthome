import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from '../vendor/three/three.module.min.js';
import Model from '../home-layout-model.js';
import {ENTRY_LIGHT_LAYOUT} from '../home3d/recessed-entry-cabinet.mjs';
import {getCabinetLightPreset,generateShelfLights} from '../home3d/furniture-light-presets.mjs';
import {createDecorativeLightFixtures} from '../home3d/decorative-light-fixtures.mjs';

const host={id:'synthetic_entry',name:'Synthetic entry cabinet',appearance:{type:'shoe_cabinet',style:'recessed_console',material:'default'},x:.4,y:.1,z:-.5,rotation:37,scale:1.2,axisScale:{x:1.3,y:.8,z:1.1}};
const generator=()=>{let id=0;return()=>String(++id)};
test('canonical and legacy entry cabinets offer four editable original-metre niche lights',()=>{
 const preset=getCabinetLightPreset(host);
 assert.deepEqual(preset,getCabinetLightPreset({model:'recessed_console_shoe_cabinet'}));
 assert.equal(getCabinetLightPreset({appearance:{type:'shoe_cabinet',style:'standard'}}),null);
 assert.equal(preset.id,'entry_vertical_strips');assert.equal(preset.slots.length,4);assert.equal(preset.color,'#fff2df');assert.match(preset.buttonLabel,/端景/);
 assert.deepEqual(preset.slots,ENTRY_LIGHT_LAYOUT);assert.notEqual(preset.slots[0],ENTRY_LIGHT_LAYOUT[0]);
 for(const slot of preset.slots){
  assert.equal(slot.rotation,0);assert.equal(slot.tilt,0);assert.ok(slot.height>slot.width*20);
  assert.ok(slot.x-slot.width/2>-.9&&slot.x+slot.width/2<.9);
  assert.ok(slot.y-slot.height/2>0&&slot.y+slot.height/2<2.5);
  assert.ok(slot.z-slot.depth/2>-.19&&slot.z+slot.depth/2<.19);
  const canonicalY=2.5/2.6;
  assert.ok(slot.y+slot.height/2<=.85*canonicalY||slot.y-slot.height/2>=1.28*canonicalY,'floating drawer splits upper and lower lights');
 }
 assert.equal(new Set(preset.slots.map(s=>s.x)).size,2);
 preset.slots[0].x=0;assert.notEqual(getCabinetLightPreset(host).slots[0].x,0,'consumer edits cannot mutate shared slots');
});
test('entry lights use explicit source only, generation is idempotent and preserves existing edits',()=>{
 const preset=getCabinetLightPreset(host),makeId=generator(),lights=generateShelfLights(preset,{makeId,lightEntityId:'switch.synthetic_entry_strip'});
 assert.equal(lights.length,4);assert.ok(lights.every(l=>l.style==='strip'&&l.lightEntityId==='switch.synthetic_entry_strip'&&l.color==='#fff2df'));
 const before=structuredClone(lights);assert.deepEqual(generateShelfLights(preset,{makeId,existing:lights,lightEntityId:'light.synthetic_other'}),[]);assert.deepEqual(lights,before);
 const edited=structuredClone(lights);edited[0].x+=.04;edited[0].name='Synthetic edited strip';edited[0].color='#123456';edited[0].lightEntityId='light.synthetic_other';
 const editedBefore=structuredClone(edited),missing=generateShelfLights(preset,{makeId,existing:edited});assert.equal(missing.length,1);assert.equal(missing[0].lightEntityId,undefined);assert.deepEqual(edited,editedBefore);
 assert.ok(generateShelfLights(preset,{makeId}).every(l=>!Object.hasOwn(l,'lightEntityId')));
 const existing=Array.from({length:13},(_,i)=>({id:'dl_synthetic_'+i,style:'panel'}));let calls=0;
 assert.throws(()=>generateShelfLights(preset,{makeId:()=>{calls++;return 'x'},existing}),/16/);assert.equal(calls,0);
});
test('generated entry lights persist through the shared layout editor without changing host transform or adding a control entity',()=>{
 const room={id:'synthetic_room',name:'Synthetic room',spaceId:null,x:0,z:0,rotation:0,height:3,points:[{x:-3,z:-3},{x:3,z:-3},{x:3,z:3},{x:-3,z:3}],openings:[],decor:{kind:'none',items:[host]}};
 const original=Model.validate({...Model.empty(),rooms:[room]}),lights=generateShelfLights(getCabinetLightPreset(host),{makeId:generator(),lightEntityId:'switch.synthetic_entry_strip'});
 const saved=Model.setFurniture(original,'synthetic_room::synthetic_entry',{decorativeLights:lights}),roundtrip=Model.validate(JSON.parse(JSON.stringify(saved))),item=roundtrip.rooms[0].decor.items[0];
 assert.deepEqual(roundtrip,saved);assert.deepEqual(item.axisScale,host.axisScale);for(const k of['x','y','z','scale','rotation'])assert.equal(item[k],host[k]);assert.deepEqual(roundtrip.devices,original.devices);
 assert.equal(item.decorativeLights.length,4);for(const l of item.decorativeLights)assert.equal(l.lightEntityId,'switch.synthetic_entry_strip');
 assert.deepEqual(generateShelfLights(getCabinetLightPreset(item),{makeId:generator(),existing:item.decorativeLights}),[]);
 assert.equal(original.rooms[0].decor.items[0].decorativeLights,undefined);
 const yaw=-item.rotation*Math.PI/180,world=(x,y,z)=>[item.x+item.scale*(x*item.axisScale.x*Math.cos(yaw)+z*item.axisScale.z*Math.sin(yaw)),.12+item.y+y*item.scale*item.axisScale.y,item.z+item.scale*(-x*item.axisScale.x*Math.sin(yaw)+z*item.axisScale.z*Math.cos(yaw))];
 for(let i=0;i<4;i++){const a=lights[i],b=item.decorativeLights[i];world(a.x,a.y,a.z).forEach((v,k)=>assert.ok(Math.abs(v-world(b.x,b.y,b.z)[k])<.001));}
});
test('entry template makes passive unlit fixtures, never native lights or always-on model effects',()=>{
 const root=createDecorativeLightFixtures(T,generateShelfLights(getCabinetLightPreset(host),{makeId:generator()}));
 try{assert.equal(root.children.length,4);root.traverse(n=>{assert.ok(!n.isLight);if(n.isMesh){assert.equal(n.material.emissiveIntensity,0);assert.equal(n.material.map,null);}})}finally{const gs=new Set(),ms=new Set();root.traverse(n=>{if(n.geometry)gs.add(n.geometry);for(const m of Array.isArray(n.material)?n.material:n.material?[n.material]:[])ms.add(m)});for(const g of gs)g.dispose();for(const m of ms)m.dispose();}
});
