import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import * as FurnitureLibrary from '../home3d/furniture-library.mjs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import * as THREE from '../vendor/three/three.module.min.js';
import Appearance from '../home-appearance-model.js';
import Layout from '../home-layout-model.js';
import {appearanceEditor} from '../home3d/furniture-library.mjs';
import {deviceModelDimensions,resolvedDeviceModel,deviceVisualKind,devicePresentations} from '../home3d/device-presentation.mjs';
import {isRenderedHit} from '../home3d/render-hit.mjs';
const root=fileURLToPath(new URL('..',import.meta.url)),dir=fs.mkdtempSync(path.join(os.tmpdir(),'synthetic-camera-review-'));
const sourceFile=path.join(root,'home3d/objects.mjs');
const source=fs.readFileSync(sourceFile,'utf8').replace(/(from\s+["'])([^"']+)(["'])/g,(_all,before,spec,after)=>before+(spec.startsWith('/vendor/')?pathToFileURL(path.join(root,spec.slice(1))).href:spec.startsWith('.')?pathToFileURL(path.resolve(path.dirname(sourceFile),spec)).href:spec)+after);
fs.writeFileSync(path.join(dir,'objects.mjs'),source);
const {createCameraVisual,deviceObject,disposeTree}=await import(pathToFileURL(path.join(dir,'objects.mjs')));
test.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
const entity={entity_id:'camera.fiction_camera',state:'idle',available:true,attributes:{friendly_name:'虚构摄像头'}};
const placement=style=>({entityId:entity.entity_id,roomId:'fiction-room',x:1,z:1,y:1.6,rotation:0,appearance:{type:'camera',style,material:'default'}});
const fixture=()=>Layout.validate({...Layout.empty(),rooms:[{id:'fiction-room',name:'虚构空间',spaceId:null,x:0,z:0,height:2.7,rotation:0,color:'#445566',points:[{x:0,z:0},{x:4,z:0},{x:4,z:4},{x:0,z:4}],openings:[],decor:{kind:'none'}}],devices:[placement('standard')]});

test('all camera styles are reachable through one canonical selector and retain device identity over saved layout reload',()=>{
 let layout=fixture();const styles=Appearance.catalog('device').find(r=>r.id==='camera').styles.map(s=>s.id);
 assert.deepEqual(styles,['standard','bullet','dome','compact','c6wi']);
 const html=appearanceEditor('device',Appearance.normalizeDevice(placement('standard').appearance));
 for(const style of styles){assert.match(html,new RegExp('value="'+style+'"'));layout=Layout.updateProperty(layout,{type:'device',id:entity.entity_id},'appearance.style',style);layout=Layout.validate(JSON.parse(JSON.stringify(layout)));assert.equal(layout.devices[0].appearance.style,style);assert.equal(layout.devices[0].entityId,entity.entity_id);assert.equal(resolvedDeviceModel(entity,layout.devices[0]),'camera');}
 assert.throws(()=>Appearance.normalizeDevice({type:'camera',style:'private-network-url'}));
});

test('physical camera variants do not create lights, emissive status claims, or mutate source facts',()=>{
 for(const style of ['standard','bullet','dome','compact','c6wi']){const p=placement(style),before=JSON.stringify({p,entity}),node=deviceObject(entity,p),body=node.userData.modelRoot;let meshes=0;
 body.traverse(n=>{assert.equal(Boolean(n.isLight),false);if(!n.isMesh)return;meshes++;assert.ok(isRenderedHit({object:n}));for(const m of [n.material].flat()){assert.ok(!m.emissive||m.emissive.getHex()===0);assert.ok(m.roughness>=0&&m.roughness<=1);}});
 if(style==='c6wi')assert.equal(meshes,8);else assert.ok(meshes>8&&meshes<45);assert.equal(node.userData.cameraStyle,style);assert.equal(JSON.stringify({p,entity}),before);disposeTree(node);}
});

test('C6 reference has a visible dark tilt face rather than a dark shell hidden inside the white ball',()=>{
 const node=createCameraVisual();node.updateMatrixWorld(true);
 for(const [x,y] of [[0,-.008],[.018,.025],[-.018,.025]]){const hit=new THREE.Raycaster(new THREE.Vector3(x,y,1),new THREE.Vector3(0,0,-1)).intersectObject(node,true)[0];assert.equal(hit?.object.name,'tilt_face');}
 const size=new THREE.Box3().setFromObject(node).getSize(new THREE.Vector3());assert.ok(Math.abs(size.x-.1)<.001);assert.ok(Math.abs(size.y-.0965)<.001);assert.ok(Math.abs(size.z-.1)<.001);disposeTree(node);
});

test('shell tint preserves black optics and each new model owns releasable resources',()=>{
 for(const style of ['standard','bullet','dome','compact','c6wi']){const node=createCameraVisual({style,color:0xaa3366}),glass=node.getObjectByName(style==='c6wi'?'c6wi_optical_glass':'optical_glass');assert.ok(glass);assert.notEqual(glass.material.color.getHex(),0xaa3366);if(style==='c6wi'){assert.equal(node.getObjectByName('c6wi_silver_lower_hemisphere').material.color.getHex(),0xaa3366);assert.notEqual(node.getObjectByName('c6wi_black_pan_tilt_hood').material.color.getHex(),0xaa3366);}const resources=new Set();node.traverse(n=>{if(n.geometry)resources.add(n.geometry);for(const m of [n.material].flat().filter(Boolean))resources.add(m);});let disposed=0;for(const resource of resources)resource.addEventListener('dispose',()=>disposed++);disposeTree(node);assert.equal(disposed,resources.size);}
});

test('appearance override never grants camera identity to a sensor or camera controls to another domain',()=>{
 const sensor={...entity,entity_id:'sensor.fiction_reading',state:'24',attributes:{device_class:'temperature'}};assert.equal(deviceVisualKind(sensor,placement('bullet')).kind,'camera');const before=JSON.stringify(sensor);const node=deviceObject(sensor,{...placement('bullet'),entityId:sensor.entity_id});assert.equal(JSON.stringify(sensor),before);assert.equal(node.userData.physicalDisplay,'camera');disposeTree(node);
});

test('measured render geometry stays within advertised per-style dimensions through per-axis scaling',()=>{
 for(const style of ['standard','bullet','dome','compact','c6wi'])for(const axisScale of [{x:1,y:1,z:1},{x:1.8,y:.6,z:1.3}]){
  const p=placement(style);p.appearance.axisScale=axisScale;const node=deviceObject(entity,p);node.updateMatrixWorld(true);const bounds=new THREE.Box3().setFromObject(node.userData.modelRoot),size=bounds.getSize(new THREE.Vector3()),dims=deviceModelDimensions(p,{entity});
  for(const [actual,expected] of [[size.x,dims.width],[size.z,dims.depth],[size.y,dims.height],[bounds.min.y-p.y,dims.bottom],[bounds.max.y-p.y,dims.top]])assert.ok(Math.abs(actual-expected)<.00002,style+' '+actual+' vs '+expected);
  disposeTree(node);
 }
});

const appSource=fs.readFileSync(path.join(root,'home3d/app.mjs'),'utf8').replace(/^import[\s\S]*?;\n/gm,'').replace('export class Home3DApp','class Home3DApp');
const context=vm.createContext({HomeLayout:{...Layout,validate:value=>Layout.validate(JSON.parse(JSON.stringify(value)))},FurnitureLibrary,resolvedDeviceModel,deviceModelDimensions,devicePresentations,structuredClone,console});
vm.runInContext(appSource+'\nthis.App=Home3DApp;',context);
function editing(input,entityId='camera.fiction_camera'){
 const layout=fixture();layout.devices[0].entityId=entityId;delete layout.devices[0].appearance;
 const inputs=Object.entries(input).map(([prop,value])=>({dataset:{prop},value,type:'text',checkValidity:()=>true})),messages=[];
 const app=Object.assign(Object.create(context.App.prototype),{layout,selected:{type:'device',id:entityId},catalog:{devices:[{...entity,entity_id:entityId}]},propertyValues:new Map([['appearance.style','standard'],['appearance.type',entityId.startsWith('camera.')?'camera':'auto']]),pendingProperties:true,undo:[],redo:[],el:()=>({querySelectorAll:()=>inputs,querySelector:()=>null}),render(){},renderButtons(){},status:(m,e)=>messages.push({m,e}),renderScene(){},renderProperties(){}});
 return {app,messages};
}
test('automatic camera style edit infers camera once, while no-op and reset preserve automatic mode',()=>{
 const changed=editing({'appearance.style':'bullet'});assert.equal(changed.app.applyProperties(),true);assert.equal(changed.app.layout.devices[0].appearance.type,'camera');assert.equal(changed.app.layout.devices[0].appearance.style,'bullet');assert.equal(changed.app.undo.length,1);
 const noop=editing({'appearance.style':'standard'});const before=JSON.stringify(noop.app.layout);assert.equal(noop.app.applyProperties(),true);assert.equal(JSON.stringify(noop.app.layout),before);assert.equal(noop.app.undo.length,0);
 const reset=Layout.updateProperty(changed.app.layout,{type:'device',id:entity.entity_id},'appearance',null);assert.equal(reset.devices[0].appearance,undefined);assert.equal(resolvedDeviceModel(entity,reset.devices[0]),'camera');
});
test('camera inference cannot override explicit non-camera choice or silently grant it to a sensor',()=>{
 const explicit=editing({'appearance.type':'climate'});assert.equal(explicit.app.applyProperties(),true);assert.equal(explicit.app.layout.devices[0].appearance.type,'climate');
 const sensor=editing({'appearance.style':'bullet'},'sensor.fiction_reading'),before=JSON.stringify(sensor.app.layout);assert.equal(sensor.app.applyProperties(),false);assert.equal(JSON.stringify(sensor.app.layout),before);assert.equal(sensor.app.undo.length,0);assert.ok(sensor.messages.some(m=>m.e));
});
