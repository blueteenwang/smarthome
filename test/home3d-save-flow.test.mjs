import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import Model from '../home-layout-model.js';
import {reconcileSave} from '../home3d/display-policy.mjs';
const source=fs.readFileSync(new URL('../home3d/app.mjs',import.meta.url),'utf8').replace(/^import[\s\S]*?;\n/gm,'').replace('export class Home3DApp','class Home3DApp');
const ctx=vm.createContext({HomeLayout:Model,structuredClone,reconcileSave,console});
vm.runInContext(source+'\nglobalThis.App=Home3DApp;',ctx);
function fixture(){
  const app=Object.create(ctx.App.prototype),events=[],input={dataset:{prop:'name'},value:'示例空间新名称',type:'text',checkValidity:()=>true};
  const layout=Model.validate({...Model.empty(),rooms:[{id:'synthetic-room',name:'示例空间',spaceId:null,x:0,z:0,rotation:0,height:2.7,color:'#40586b',points:[{x:-2,z:-2},{x:2,z:-2},{x:2,z:2},{x:-2,z:2}],openings:[]}]});
  Object.assign(app,{layout,saved:structuredClone(layout),active:true,pendingProperties:true,busy:false,selected:{type:'room',id:'synthetic-room'},undo:[],redo:[],propertyValues:new Map([['name','示例空间']]),el:()=>({querySelectorAll:()=>[input]}),render:()=>events.push('full-render'),renderButtons(){events.push(this.busy?'busy':'idle');},status:message=>events.push(message),renderScene:()=>events.push('scene'),renderSpaces:()=>events.push('spaces'),renderLabels:()=>events.push('labels'),renderProperties:()=>events.push('properties')});
  let resolve,reject,submitted;const pending=new Promise((yes,no)=>{resolve=yes;reject=no;});
  app.api=async(path,options)=>{events.push('PUT');assert.equal(path,'/api/home3d/layout');const input=JSON.parse(options.body);submitted=input.layout;assert.equal(input.layout.rooms[0].name,'示例空间新名称');assert.equal(input.revision,0);return pending;};
  return {app,events,resolve:()=>resolve({...structuredClone(submitted),revision:1}),reject};
}
test('save sends pending property data before any scene rebuild and writes only once',async()=>{
  const f=fixture(),pending=f.app.save();
  assert.ok(f.events.includes('PUT'));assert.ok(f.events.includes('正在保存布局到本机…'));
  assert.equal(f.events.includes('scene'),false);assert.equal(f.events.includes('full-render'),false);
  assert.equal(f.app.busy,true);assert.equal(f.app.undo.length,1);
  await f.app.save();assert.equal(f.events.filter(v=>v==='PUT').length,1);
  f.resolve();await pending;assert.equal(f.app.saved.revision,1);assert.equal(f.app.dirty,false);assert.equal(f.app.busy,false);
  assert.equal(f.events.filter(v=>v==='scene').length,1);
});
test('save failure and revision conflict preserve pending edits and allow a later retry',async()=>{
  for(const status of [409,503]){const f=fixture(),pending=f.app.save();f.reject(Object.assign(Error('示例保存失败'),{status}));await pending;
    assert.equal(f.app.layout.rooms[0].name,'示例空间新名称');assert.equal(f.app.saved.revision,0);assert.equal(f.app.dirty,true);assert.equal(f.app.busy,false);assert.ok(f.events.includes('scene'));
  }
});
test('save preserves later committed edits and unsubmitted property input without repainting the form',async()=>{
  const f=fixture(),pending=f.app.save(),submitted=structuredClone(f.app.layout);
  f.app.layout={...f.app.layout,name:'Later synthetic edit'};f.app.pendingProperties=true;
  f.resolve();await pending;assert.equal(f.app.layout.name,'Later synthetic edit');assert.equal(f.app.saved.name,submitted.name);assert.equal(f.app.layout.revision,1);assert.equal(f.app.pendingProperties,true);assert.equal(f.events.includes('properties'),false);
});
test('saving existing draft geometry does not rebuild the scene on acknowledgment',async()=>{
  const f=fixture();f.app.pendingProperties=false;f.app.layout.rooms[0].name='示例空间新名称';const pending=f.app.save();f.resolve();await pending;
  assert.equal(f.events.includes('scene'),false);assert.equal(f.events.includes('full-render'),false);
});
test('button and status distinguish a pending save from an already saved layout',()=>{
  const nodes=new Map(),f=fixture();f.app.root={dataset:{}};f.app.edit=true;f.app.el=key=>{if(!nodes.has(key))nodes.set(key,{classList:{toggle(){}},setAttribute(k,v){this[k]=v;}});return nodes.get(key);};
  f.app.busy=true;ctx.App.prototype.renderButtons.call(f.app);
  assert.equal(nodes.get('save').textContent,'正在保存…');assert.equal(nodes.get('save')['aria-busy'],'true');assert.match(nodes.get('savedState').textContent,/正在保存/);
  f.app.busy=false;ctx.App.prototype.renderButtons.call(f.app);assert.equal(nodes.get('save').textContent,'保存布局');assert.equal(nodes.get('save')['aria-busy'],'false');
  f.app.pendingProperties=false;ctx.App.prototype.renderButtons.call(f.app);assert.equal(nodes.get('save').textContent,'已保存');assert.equal(nodes.get('save')['aria-label'],'保存布局');
});
