import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import G from '../home-layout-model.js';
const root=new URL('..',import.meta.url),temp=fs.mkdtempSync(path.join(os.tmpdir(),'wall-mount-check-'));
for(const name of ['objects','model-placement']){
 const from=new URL('home3d/'+name+'.mjs',root);let text=fs.readFileSync(from,'utf8');
 text=text.replace(/(from\s+["'])([^"']+)(["'])/g,(whole,a,spec,b)=>{
  const target=spec==='./objects.mjs'?pathToFileURL(path.join(temp,'objects.mjs')).href:spec.startsWith('/vendor/')?new URL(spec.slice(1),root).href:spec.startsWith('.')?new URL(spec,from).href:spec;return a+target+b;
 });fs.writeFileSync(path.join(temp,name+'.mjs'),text);
}
const {placementForModel,placementForModelAt,objectFootprint,objectPartFootprints,doorClearances}=await import(pathToFileURL(path.join(temp,'model-placement.mjs')));
const {furnishingObject,disposeTree}=await import(pathToFileURL(path.join(temp,'objects.mjs')));
const {footprintInRoom,footprintsOverlap}=await import('../home3d/device-presentation.mjs');
globalThis.HomeLayout=G;test.after(()=>fs.rmSync(temp,{recursive:true,force:true}));
const room=()=>({id:'synthetic-room',name:'Synthetic room',spaceId:null,x:8,z:-4,rotation:37,height:2.7,points:[{x:0,z:0},{x:4,z:0},{x:4,z:4},{x:0,z:4}],openings:[],decor:{kind:'none',items:[]}});
const layout=r=>({...G.empty(),rooms:[r],devices:[],hiddenDevices:[]});
function check(r,model,at){const group=furnishingObject({...r,decor:{kind:'none',items:[{id:'synthetic_candidate',model,...at,scale:1}]}});try{return {box:objectFootprint(group.children[0]),parts:objectPartFootprints(group.children[0])};}finally{disposeTree(group);}}
test('wall panels start at an actual wall with a real metre frame, not the crowded floor center',()=>{
 const r=room();r.decor.items.push({id:'synthetic_bed',model:'bed',x:2,z:2,rotation:0,scale:1});const source=layout(r),before=JSON.stringify(source),at=placementForModel(source,r.id,'panelled_wallpanel');assert.ok(at);assert.equal(at.y,0);assert.equal(at.rotation,0);assert.ok(at.z<.05);const {box,parts}=check(r,'panelled_wallpanel',at);assert.ok(footprintInRoom(box,r));assert.ok(parts.every(p=>!doorClearances(r).some(d=>footprintsOverlap(p,d))));assert.equal(JSON.stringify(source),before);
});
test('window and doorway walls are avoided in favor of another real wall',()=>{
 const r=room();r.openings=[{wall:0,type:'glazing',width:3.9,offset:.5},{wall:1,type:'door',width:3.9,offset:.5}];const at=placementForModel(layout(r),r.id,'wallpanel');assert.ok(at);assert.ok(at.z>3.9||at.x<.05);const {parts}=check(r,'wallpanel',at);assert.ok(parts.every(p=>!doorClearances(r).some(d=>footprintsOverlap(p,d))));
});
test('concave and rotated room placement stays inside its local wall geometry',()=>{
 const r=room();r.points=[{x:0,z:0},{x:4,z:0},{x:4,z:1.2},{x:1.2,z:1.2},{x:1.2,z:4},{x:0,z:4}];const at=placementForModel(layout(r),r.id,'panelled_wallpanel');assert.ok(at);assert.ok(footprintInRoom(check(r,'panelled_wallpanel',at).box,r));
});
test('upper kitchen modules mount above an existing base worktop and persist an editable elevation',()=>{
 const r=room();r.decor.items.push({id:'synthetic_base',model:'kitchen_base',x:2,z:.32,rotation:0,scale:1});const at=placementForModel(layout(r),r.id,'kitchen_upper');assert.ok(at);assert.ok(at.y>1);const candidate=check(r,'kitchen_upper',at);assert.ok(candidate.box.bottom>=1.49&&candidate.box.top<=r.height);const base=furnishingObject(r);try{const obstacles=objectPartFootprints(base.children[0]);assert.ok(candidate.parts.every(p=>obstacles.every(o=>!footprintsOverlap(p,o))));}finally{disposeTree(base);}
});
test('wall placement returns no misleading floor fallback when every wall is unavailable',()=>{
 const r=room();r.openings=[0,1,2,3].map(wall=>({wall,type:'glazing',width:3.99,offset:.5}));assert.equal(placementForModel(layout(r),r.id,'wallpanel'),null);assert.equal(placementForModelAt(layout(r),r.id,'wallpanel',{x:2,z:.1}),null);
});
test('dragging a wall module snaps only the nearest nearby wall; floor objects retain their exact drop anchor',()=>{
 const r=room(),source=layout(r),at=placementForModelAt(source,r.id,'wallpanel',{x:2,z:.2});assert.ok(at);assert.ok(at.z<.05);assert.equal(placementForModelAt(source,r.id,'wallpanel',{x:2,z:2}),null);const floor=placementForModelAt(source,r.id,'chair',{x:2,z:2});assert.ok(floor);assert.equal(floor.x,2);assert.equal(floor.z,2);assert.throws(()=>placementForModel(source,r.id,'not_a_model'),/家具类型/);
});

test('oblique walls align model yaw to the selected wall segment',()=>{const r=room();r.points=[{x:0,z:0},{x:4,z:2},{x:2,z:6},{x:-2,z:4}];const at=placementForModel(layout(r),r.id,'wallpanel');assert.ok(at);assert.ok(Math.abs(at.rotation-26.565)<.002);assert.ok(footprintInRoom(check(r,'wallpanel',at).box,r));});

test('instanced slats use their transformed aggregate mesh bounds for containment and placement',()=>{const r=room();const measured=check(r,'slatted_wallpanel',{x:2,z:1,rotation:0,y:0});assert.ok(measured.box.bottom>=.119&&measured.box.top<=2.521);assert.ok(measured.parts.every(part=>part.bottom>=.119));const at=placementForModel(layout(r),r.id,'slatted_wallpanel');assert.ok(at);assert.ok(footprintInRoom(check(r,'slatted_wallpanel',at).box,r));});
test('wall placement respects explicit window sill and height instead of legacy fixed glass span',()=>{const r=room();r.openings=[{type:'window',wall:0,offset:.5,width:2,sill:2.4,height:.2}];const high=placementForModelAt(layout(r),r.id,'kitchen_upper',{x:2,z:.03});assert.ok(high,'high glass leaves the actual upper cabinet elevation clear');r.openings[0].sill=1.55;r.openings[0].height=.55;assert.equal(placementForModelAt(layout(r),r.id,'kitchen_upper',{x:2,z:.03}),null);});
