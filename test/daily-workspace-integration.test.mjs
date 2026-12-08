import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import * as THREE from '../vendor/three/three.module.min.js';
import Model from '../home-layout-model.js';
globalThis.HomeLayout=Model;
const root=process.cwd(),dir=fs.mkdtempSync(path.join(os.tmpdir(),'synthetic-daily-workspace-'));
for(const name of fs.readdirSync(path.join(root,'home3d')).filter(name=>name.endsWith('.mjs'))){
 const text=fs.readFileSync(path.join(root,'home3d',name),'utf8').replace(/(from\s+["'])([^"']+)(["'])/g,(_all,a,spec,b)=>a+(spec.startsWith('/vendor/')?new URL('..'+spec,import.meta.url).href:spec.startsWith('../')?new URL(spec,import.meta.url).href:spec.startsWith('./')&&!(true)?new URL('../home3d/'+spec.slice(2),import.meta.url).href:spec)+b).replace(/(['"])\.\.\/(home-appearance-model|home-device-identity|home-layout-model)\.js\1/g,(_m,_q,name)=>JSON.stringify(pathToFileURL(path.join(root,name+'.js')).href)).replace("'../device-feedback-policy.js'",JSON.stringify(pathToFileURL(path.join(root,'device-feedback-policy.js')).href)).replace(/(['"])(\/vendor\/[^'"]+|\.\.\/vendor\/[^'"]+)\1/g,(_m,_q,url)=>JSON.stringify(pathToFileURL(path.resolve(root,url.startsWith('/')?'.'+url:'home3d/'+url)).href));
 fs.writeFileSync(path.join(dir,name),text);
}
const {HomeScene}=await import(pathToFileURL(path.join(dir,'scene.mjs')));
const {Home3DApp}=await import(pathToFileURL(path.join(dir,'app.mjs')));
const {furnishingObject,disposeTree}=await import(pathToFileURL(path.join(dir,'objects.mjs')));
const {captureFurnitureDrag,furnitureMove,duplicateFurnitureLayout}=await import(pathToFileURL(path.join(dir,'furniture-editor.mjs')));
test.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
const base=()=>Model.validate({...Model.empty(),rooms:[{id:'synthetic-room',name:'示例空间',spaceId:null,x:0,z:0,rotation:37,height:3,color:'#445566',points:[{x:-5,z:-5},{x:5,z:-5},{x:5,z:5},{x:-5,z:5}],openings:[],decor:{kind:'none',items:[{id:'synthetic_sofa',model:'sofa',x:0,z:0,scale:1.237,rotation:23.123456,color:'#aabbcc'},{id:'synthetic_rug',model:'rug',x:0,z:2,scale:1,rotation:0}]}}]});
function renderer(layout){
 const scene=Object.create(HomeScene.prototype),group=furnishingObject(layout.rooms[0]);
 Object.assign(scene,{layout,furnitureNodes:new Map(group.children.map(node=>[node.userData.id,node]))});
 return {scene,group};
}
test('renderer metadata preserves rug semantics and live mesh parts through the actual assistance adapter',()=>{
 const layout=base(),{scene,group}=renderer(layout);
 try{
  const context=captureFurnitureDrag({layout,scene,id:'synthetic-room::synthetic_rug'});
  assert.equal(context.shape.model,'rug');assert.equal(context.shape.key,'synthetic_rug');assert.ok(context.shape.parts.length);
  assert.equal(furnitureMove({context,point:{x:0,z:0},enabled:false}).valid,true,'rug can remain beneath a sofa');
  assert.equal(furnitureMove({context,point:{x:9,z:9},enabled:false}).valid,false,'actual room boundaries still apply');
 }finally{disposeTree(group)}
});
test('copy adapter retains exact stored angle, scale and color and never moves the source',()=>{
 const layout=base(),before=JSON.stringify(layout),{scene,group}=renderer(layout);
 try{
  const result=duplicateFurnitureLayout({layout,scene,id:'synthetic-room::synthetic_sofa',makeId:()=> 'synthetic_copy'});
  const copy=result.layout.rooms[0].decor.items.find(item=>item.id==='copy_synthetic_copy');
  assert.equal(copy.rotation,layout.rooms[0].decor.items[0].rotation);assert.equal(copy.scale,1.237);assert.equal(copy.color,'#aabbcc');
  assert.notDeepEqual({x:copy.x,z:copy.z},{x:0,z:0});assert.equal(JSON.stringify(layout),before);
  assert.deepEqual(result.layout.rooms[0].decor.items[0],layout.rooms[0].decor.items[0]);
  assert.equal(result.selection.type,'furniture');
 }finally{disposeTree(group)}
});
test('actual drag rejects an out-of-room preview, clears guides and preserves undo and source layout',()=>{
 const layout=base(),{scene,group}=renderer(layout),app=Object.create(Home3DApp.prototype),before=JSON.stringify(layout);let guides=0,restored=0,commands=0;
 scene.setGuides=()=>guides++;scene.setFurnitureConflict=()=>{};
 Object.assign(app,{layout,scene,undo:[],redo:[],snap:true,selected:{type:'furniture',id:'synthetic-room::synthetic_sofa'},placementHint:{hidden:true,dataset:{}},renderScene(){restored++},control(){commands++},status(){}});
 const start=Model.localToWorld(layout.rooms[0],{x:0,z:0}),outside=Model.localToWorld(layout.rooms[0],{x:15,z:15});
 try{
  app.drag({phase:'start',hit:app.selected,point:start});
  app.drag({phase:'move',hit:app.selected,start,point:outside});assert.equal(app.placementHint.dataset.error,'true');
  app.drag({phase:'end',hit:app.selected,start,point:outside});
  assert.equal(JSON.stringify(layout),before);assert.equal(app.undo.length,0);assert.equal(restored,1);assert.equal(app.placementHint.hidden,true);assert.ok(guides>=2);assert.equal(commands,0);
 }finally{disposeTree(group)}
});
test('copy editing guard never writes outside edit mode or with invalid pending properties',()=>{
 for(const mode of ['readonly','busy','invalid']){
  const app=Object.create(Home3DApp.prototype);Object.assign(app,{edit:mode!=='readonly',busy:mode==='busy',selected:{type:'furniture',id:'synthetic-room::synthetic_sofa'},pendingProperties:mode==='invalid',applyProperties:()=>false});
  assert.equal(app.copyFurniture(),false);
 }
});

test('editing a selected object preserves a folded inspector, while selecting another object restores its controls',()=>{
 globalThis.matchMedia=()=>({matches:false});
 for(const mode of ['same','other','browse']){
  let restored=0;const app=Object.create(Home3DApp.prototype);
  const selection={type:'furniture',id:'synthetic-room::synthetic_sofa'};
  Object.assign(app,{edit:mode!=='browse',selected:selection,pendingProperties:false,inspectorToggle:{collapsed:true,restore(){restored++},fold(){}},scene:{setSelection(){}},renderProperties(){},renderSpaces(){},updatePinStates(){},syncEditNavigationControls(){},clearLightPreview(){}});
  assert.equal(app.select(mode==='other'?{...selection,id:'synthetic-room::other'}:selection),true);
  assert.equal(restored,mode==='same'?0:1);
 }
});

test('local feedback survives its parent content refresh and busy changes without replacing user inputs',()=>{
 const id='cover.synthetic_daily',device={entity_id:id,state:'open',attributes:{friendly_name:'演示窗帘',current_position:100}},retry={disabled:false,addEventListener(){}},body={formValue:'用户尚未提交的输入',append(node){node.parentElement=this},querySelector(){return null}};
 const resultNode={dataset:{},innerHTML:'',hidden:true,parentElement:null,querySelector(){return retry},replaceChildren(){this.innerHTML=''}};
 const app=Object.create(Home3DApp.prototype);
 Object.assign(app,{edit:false,busy:false,selected:{type:'device',id},deviceResult:resultNode,deviceFeedback:new Map([[id,{id,message:'已受理，等待确认',phase:'accepted',at:Date.now(),retryKind:'read'}]]),catalog:{devices:[device]},controlBusy:new Set([id]),el:key=>key==='inspector'?{hidden:false}:body,root:{querySelector:()=>({append(){}})}});
 app.renderDeviceResult();assert.equal(resultNode.parentElement,body);assert.equal(retry.disabled,true);
 app.controlBusy.clear();app.renderDeviceResult();assert.equal(retry.disabled,false);
 resultNode.parentElement=null;app.renderDeviceResult();assert.equal(resultNode.parentElement,body);assert.equal(body.formValue,'用户尚未提交的输入');
});

test('a precise real furniture scale is not rounded before validating a small shrink',()=>{
 const room={id:'synthetic-precise-room',height:3,points:[{x:-.617,z:-1},{x:.617,z:-1},{x:.617,z:1},{x:-.617,z:1}]},object=new THREE.Group();
 object.userData={id:'synthetic-precise-room::precise',roomId:room.id,key:'precise',baseScale:1,label:'精确尺寸示例'};
 object.scale.setScalar(1.234);object.position.y=.617;object.add(new THREE.Mesh(new THREE.BoxGeometry(1,1,1),new THREE.MeshStandardMaterial()));
 const scene=Object.assign(Object.create(HomeScene.prototype),{layout:{rooms:[room]},furnitureNodes:new Map([[object.userData.id,object]])});
 try{assert.equal(scene.furnitureData(object.userData.id).scale,1.234);assert.equal(scene.furnitureFits(object.userData.id,{scale:1.232}),true);assert.equal(scene.furnitureFits(object.userData.id,{scale:1.236}),false);}finally{disposeTree(object)}
});

test('external light editor status updates in place without replacing pending light fields',()=>{
 const app=Object.create(Home3DApp.prototype),status={dataset:{},textContent:'旧提示'},body={pendingRange:'4.7',querySelector:()=>status},device={entity_id:'light.synthetic_external',state:'on',attributes:{brightness:64}};
 Object.assign(app,{edit:true,selected:{type:'device',id:device.entity_id},catalog:{devices:[device]},el:()=>body});
 app.syncLightEditorState();assert.match(status.textContent,/25%/);device.state='off';app.syncLightEditorState();assert.match(status.textContent,/光影已关闭/);assert.equal(body.pendingRange,'4.7');
 app.lightPreviewId=device.entity_id;status.textContent='明确模拟中';device.state='on';app.syncLightEditorState();assert.equal(status.textContent,'明确模拟中');
});
