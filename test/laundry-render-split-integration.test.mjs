import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import * as THREE from '../vendor/three/three.module.min.js';
import Layout from '../home-layout-model.js';
import {splitLaundryFurniture} from '../home3d/laundry-split.mjs';
import {devicePresentations,deviceModelDimensions} from '../home3d/device-presentation.mjs';
import {isRenderedHit} from '../home3d/render-hit.mjs';
const directory=fs.mkdtempSync(path.join(os.tmpdir(),'laundry-render-split-'));
const file=path.resolve('home3d/objects.mjs');
fs.writeFileSync(path.join(directory,'objects.mjs'),fs.readFileSync(file,'utf8').replace(/(from\s+["'])([^"']+)(["'])/g,(_m,a,spec,b)=>a+(spec.startsWith('/vendor/')?pathToFileURL(path.resolve('.'+spec)).href:spec.startsWith('.')?pathToFileURL(path.resolve(path.dirname(file),spec)).href:spec)+b));
const {furnishingObject,deviceObject,disposeTree}=await import(pathToFileURL(path.join(directory,'objects.mjs')));
globalThis.HomeLayout=Layout;
test.after(()=>fs.rmSync(directory,{recursive:true,force:true}));
const near=(a,b)=>assert.ok(Math.abs(a-b)<.00051,`${a} != ${b}`);
function layout(overrides={}){return Layout.validate({version:1,name:'演示家庭',rooms:[{id:'synthetic_room',name:'演示空间',spaceId:null,x:0,z:0,rotation:0,height:4,points:[{x:-4,z:-4},{x:4,z:-4},{x:4,z:4},{x:-4,z:4}],decor:{kind:'none',items:[{id:'synthetic_stack',model:'stacked_washer_overhead',x:0,z:0,rotation:0,scale:1,...overrides}]}}],devices:[]});}
function node(group,key){const result=group.children.find(n=>n.userData.key===key);assert.ok(result,key);return result;}
function bounds(root,name){root.updateMatrixWorld(true);return new THREE.Box3().setFromObject(root.getObjectByName(name));}

test('validated split keeps independently selectable appliances at original heights and lowers only the tower upper cupboard',()=>{
 const input=layout(),before=furnishingObject(input.rooms[0]),out=Layout.validate(splitLaundryFurniture(input,'synthetic_room','synthetic_stack')),after=furnishingObject(out.rooms[0]);
 try{
  const old=node(before,'synthetic_stack'),hidden=node(after,'synthetic_stack');assert.equal(hidden.visible,false);assert.equal(isRenderedHit({object:hidden.getObjectByName('washer_body'),point:new THREE.Vector3()}),false);
  const washer=node(after,'synthetic_stack_washer'),dryer=node(after,'synthetic_stack_dryer'),cabinet=node(after,'synthetic_stack_cabinet');
  assert.equal(new Set([washer.userData.id,dryer.userData.id,cabinet.userData.id]).size,3);
  near(bounds(washer,'washer_body').min.y,.12);near(bounds(dryer,'dryer_body').min.y,1.04);near(bounds(cabinet,'washer_upper_cabinet_case').min.y,1.96);
  assert.equal(washer.getObjectByName('dryer_body'),undefined);assert.equal(dryer.getObjectByName('washer_body'),undefined);assert.equal(cabinet.getObjectByName('washer_body'),undefined);
  for(const [part,name] of [[washer,'washer_body'],[dryer,'dryer_body'],[cabinet,'washer_upper_cabinet_case']]){
   const actual=bounds(part,name),expected=bounds(old,name);near(actual.min.y,expected.min.y-(name==='washer_upper_cabinet_case'?.08*old.scale.y:0));near(actual.max.y,expected.max.y);near(actual.min.x,expected.min.x);near(actual.min.z,expected.min.z);near(actual.max.x,expected.max.x);near(actual.max.z,expected.max.z);
  }
 }finally{disposeTree(before);disposeTree(after);}
});

test('rotated scaled split preserves appliance envelopes and cabinet roof with an explicitly lower cupboard bottom',()=>{
 const input=layout({rotation:37,scale:.8,axisScale:{x:1.2,y:1.3,z:.9},color:'#345678'}),before=furnishingObject(input.rooms[0]),after=furnishingObject(Layout.validate(splitLaundryFurniture(input,'synthetic_room','synthetic_stack')).rooms[0]);
 try{
  const source=node(before,'synthetic_stack');
  for(const [key,name] of [['washer','washer_body'],['dryer','dryer_body'],['cabinet','washer_upper_cabinet_case']]){
   const part=node(after,`synthetic_stack_${key}`),actual=bounds(part,name),expected=bounds(source,name);
   for(const side of ['min','max'])for(const axis of ['x','y','z'])near(actual[side][axis],expected[side][axis]-(key==='cabinet'&&side==='min'&&axis==='y'?.08*source.scale.y:0));
   near(part.rotation.y,source.rotation.y);
   if(key!=='cabinet')assert.equal(part.getObjectByName(name).material.color.getHexString(),source.getObjectByName(name).material.color.getHexString());
  }
 }finally{disposeTree(before);disposeTree(after);}
});

test('bound real units keep floor origins and presentation collision checks allow the stacked slots',()=>{
 const input=layout(),out=Layout.validate(splitLaundryFurniture(input,'synthetic_room','synthetic_stack',{washerEntityId:'sensor.synthetic_washer',dryerEntityId:'sensor.synthetic_dryer'}));
 const catalog={devices:out.devices.map(p=>({entity_id:p.entityId,state:'idle',attributes:{}}))},presentation=devicePresentations(out,catalog),furniture=furnishingObject(out.rooms[0]),nodes=[];
 try{
  for(const p of out.devices){const dimensions=deviceModelDimensions(p,catalog.devices.find(e=>e.entity_id===p.entityId));near(dimensions.width,.65);near(dimensions.depth,.68);near(dimensions.height,.9);near(dimensions.bottom,0);assert.equal(presentation.get(p.entityId).markerOnly,false);const entity=catalog.devices.find(e=>e.entity_id===p.entityId),placement=p;nodes.push(deviceObject(entity,placement));}
  const washer=nodes[0],dryer=nodes[1];near(bounds(washer,'washer_body').min.y,.12);near(bounds(dryer,'dryer_body').min.y,1.04);
  assert.ok(bounds(washer,'washer_body').max.y<bounds(dryer,'dryer_body').min.y);
  for(const [index,name] of [[0,'washer_body'],[1,'dryer_body']]){const size=bounds(nodes[index],name).getSize(new THREE.Vector3());near(size.x,.65);near(size.y,.9);near(size.z,.62);}
  const cabinet=node(furniture,'synthetic_stack_cabinet');near(bounds(cabinet,'washer_upper_cabinet_case').min.y,1.96);
 }finally{disposeTree(furniture);nodes.forEach(disposeTree);}
});


test('binding a rotated stack preserves appliance orientation and full model dimensions',()=>{
 const input=layout({rotation:37,scale:.8,axisScale:{x:1.2,y:1.3,z:.9},color:'#345678'}),source=furnishingObject(input.rooms[0]);
 const out=Layout.validate(splitLaundryFurniture(input,'synthetic_room','synthetic_stack',{washerEntityId:'sensor.synthetic_washer',dryerEntityId:'sensor.synthetic_dryer'})),nodes=[];
 try{
  const legacy=node(source,'synthetic_stack');
  for(const [index,kind] of ['washer','dryer'].entries()){
   const placement=out.devices[index],root=deviceObject({entity_id:placement.entityId,state:'idle',attributes:{}},placement);nodes.push(root);
   near(root.rotation.y,legacy.rotation.y);
   const expected=bounds(legacy,`${kind}_body`),actual=bounds(root,`${kind}_body`);
   for(const side of ['min','max'])for(const axis of ['x','y','z'])near(actual[side][axis],expected[side][axis]);
  }
 }finally{disposeTree(source);nodes.forEach(disposeTree);}
});
