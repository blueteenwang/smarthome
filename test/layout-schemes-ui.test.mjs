import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import Model from '../home-layout-model.js';
import {layoutSummary,schemeName,schemeComparison,LayoutSchemes} from '../home3d/layout-schemes.mjs';
import {reconcileSave} from '../home3d/display-policy.mjs';
const source=fs.readFileSync(new URL('../home3d/app.mjs',import.meta.url),'utf8').replace(/^import[\s\S]*?;\n/gm,'').replace('export class Home3DApp','class Home3DApp');
const context=vm.createContext({HomeLayout:Model,structuredClone,reconcileSave,console});
vm.runInContext(source+'\nglobalThis.App=Home3DApp;',context);
test('layout comparison reports actual content counts without changing either source',()=>{
  const current={rooms:[{decor:{items:[{id:'example-a'}]}},{decor:{items:[]}}],devices:[{},{}]},next={rooms:[{}],devices:[]};
  const before=JSON.stringify([current,next]);
  assert.deepEqual(layoutSummary(current),{rooms:2,devices:2,furniture:1});
  assert.deepEqual(schemeComparison(current,next),[{key:'rooms',label:'空间',before:2,after:1,delta:-1},{key:'devices',label:'设备',before:2,after:0,delta:-2},{key:'furniture',label:'家具',before:1,after:0,delta:-1}]);
  assert.equal(JSON.stringify([current,next]),before);assert.match(schemeName(new Date(2025,0,2,3,4)),/^布局 /);
});
test('generated draft save opens save-as and never sends the legacy overwrite request',async()=>{
  const app=Object.create(context.App.prototype);let calls=0;
  Object.assign(app,{layout:{...Model.empty(),name:'Example draft'},saved:Model.empty(),newSchemeDraft:true,layoutSchemes:{saveAs:async()=>{calls++;return false;}},el:()=>({}),api:()=>assert.fail('must not PUT layout'),renderButtons(){},status(){}});
  await app.save();assert.equal(calls,1);assert.equal(app.layout.name,'Example draft');assert.equal(app.saved.name,Model.empty().name);assert.equal(app.dirty,true);
});
test('ordinary save stays on existing active scheme and keeps its save revision',async()=>{
  const app=Object.create(context.App.prototype),saved=Model.empty();let request;
  Object.assign(app,{layout:{...saved,name:'Example edit'},saved,active:true,newSchemeDraft:false,busy:false,renderButtons(){},status(){},api:async(path,options)=>{request={path,body:JSON.parse(options.body)};return {...request.body.layout,revision:1};}});
  await app.save();assert.equal(request.path,'/api/home3d/layout');assert.equal(request.body.revision,0);assert.equal(app.saved.revision,1);assert.equal(app.dirty,false);
});
test('pending property input is part of the asynchronous edit fence even before commit',()=>{
  const field={name:'height',dataset:{prop:'height'},value:'2.7',checked:false},app={layout:Model.empty(),saved:Model.empty(),undo:[],redo:[],pendingProperties:true,el:()=>({querySelectorAll:()=>[field]})};
  const schemes=new LayoutSchemes({app}),stamp=schemes.editStamp();
  assert.equal(schemes.sameEdit(stamp),true);field.value='3.2';assert.equal(schemes.sameEdit(stamp),false);field.value='2.7';assert.equal(schemes.sameEdit(stamp),true);
  app.undo.push({});assert.equal(schemes.sameEdit(stamp),false);
});
test('comparison supplies only its own modal as renderer opt-in and labels the canvas read-only',()=>{
  globalThis.HomeLayout=Model;
  const attrs=new Map(),nodes=new Map(),node=key=>{if(!nodes.has(key))nodes.set(key,{replaceChildren(){},setAttribute(name,value){attrs.set(key+':'+name,value);},textContent:'',innerHTML:''});return nodes.get(key);};
  const app={layout:Model.empty(),saved:Model.empty(),catalog:{devices:[],spaces:[]}},manager=new LayoutSchemes({app});
  manager.dialog={open:true,querySelector:node};manager.el=node;manager.snapshot=structuredClone(app.layout);manager.sourceSaved=structuredClone(app.saved);manager.target=Model.empty();manager.targetName='虚构方案';manager.mode='library';
  let callbacks;
  manager.createScene=(_host,supplied)=>{callbacks=supplied;return {renderer:{domElement:{setAttribute:(name,value)=>attrs.set('canvas:'+name,value)}},setLayout(){},setActive(){},dispose(){}};};
  manager.preview('selected');
  assert.equal(callbacks.previewDialog,manager.dialog);assert.match(attrs.get('canvas:aria-label'),/只读预览/);assert.match(attrs.get('canvas:aria-label'),/不操作设备/);
});
test('closing comparison invalidates late images and releases its own WebGL context once',()=>{
  const calls=[],manager=new LayoutSchemes({app:{}}),scene={plan:{},imageId:'example-image',dispose(){assert.equal(this.plan,null);assert.equal(this.imageId,null);calls.push('dispose');},renderer:{forceContextLoss(){calls.push('context-loss');}}};
  manager.previewScene=scene;manager.disposePreview();manager.disposePreview();
  assert.equal(manager.previewScene,null);assert.deepEqual(calls,['dispose','context-loss']);assert.equal(manager.previewVersion,2);
});
