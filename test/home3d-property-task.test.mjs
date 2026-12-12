import test from 'node:test';import assert from 'node:assert/strict';
import {captureInspectorScroll,restoreInspectorScroll,restorePropertyInputs,syncPropertyActions} from '../home3d/workspace-panels.mjs';
const device={type:'device',id:'light.synthetic'};
test('same-selection refresh restores scroll while a different object or wall opening starts at the top',()=>{
 const body={scrollTop:0};restoreInspectorScroll(body,device,captureInspectorScroll(body));body.scrollTop=320;const prior=captureInspectorScroll(body);body.scrollTop=0;restoreInspectorScroll(body,{...device},prior);assert.equal(body.scrollTop,320);
 restoreInspectorScroll(body,{type:'device',id:'light.synthetic_other'},captureInspectorScroll(body));assert.equal(body.scrollTop,0);
 const opening={type:'room',id:'synthetic-room',openingIndex:0};restoreInspectorScroll(body,opening,captureInspectorScroll(body));body.scrollTop=180;restoreInspectorScroll(body,{...opening,openingIndex:1},captureInspectorScroll(body));assert.equal(body.scrollTop,0);
 body.scrollTop=90;restoreInspectorScroll(body,null,captureInspectorScroll(body));assert.equal(body.scrollTop,0);restoreInspectorScroll(body,device,captureInspectorScroll(body));assert.equal(body.scrollTop,0);
});
test('cancel restores invalid and valid unapplied inputs without mutating the saved values, draft or undo history',()=>{
 const fields=[{dataset:{prop:'x'},value:''},{dataset:{prop:'rotation'},value:'45'},{dataset:{prop:'name'},value:'Synthetic new'},{dataset:{prop:'untracked'},value:'keep'}],values=new Map([['x','1.2'],['rotation','0'],['name','Synthetic item']]);
 const draft={x:1.2,rotation:0,name:'Synthetic item'},undo=[{x:1}],before=JSON.stringify({draft,undo,values:[...values]});
 assert.equal(restorePropertyInputs({querySelectorAll:()=>fields},values),3);assert.deepEqual(fields.map(f=>f.value),['1.2','0','Synthetic item','keep']);assert.equal(JSON.stringify({draft,undo,values:[...values]}),before);assert.equal(restorePropertyInputs({querySelectorAll:()=>fields},values),0);
});
test('property actions expose only applicable work and remain disabled during a busy task',()=>{
 const buttons=[{},{}],body={querySelectorAll:()=>buttons};syncPropertyActions(body);assert.ok(buttons.every(b=>b.disabled));syncPropertyActions(body,{pending:true});assert.ok(buttons.every(b=>!b.disabled));syncPropertyActions(body,{pending:true,busy:true});assert.ok(buttons.every(b=>b.disabled));syncPropertyActions(body,{pending:false});assert.ok(buttons.every(b=>b.disabled));
});

test('actual property apply failure keeps pending inputs; explicit cancel then clears only the unapplied transaction',async()=>{
 const {default:fs}=await import('node:fs'),{default:vm}=await import('node:vm'),tasks=await import('../home3d/workspace-panels.mjs');
 const source=fs.readFileSync(new URL('../home3d/app.mjs',import.meta.url),'utf8').replace(/^import[\s\S]*?;\n/gm,'').replace('export class Home3DApp','class Home3DApp');
 const context=vm.createContext({HomeLayout:{},...tasks});vm.runInContext(source+'\nglobalThis.App=Home3DApp',context);
 const input={dataset:{prop:'x'},value:'',type:'number',checkValidity:()=>false},body={querySelectorAll:()=>[input],querySelector:()=>null},layout={revision:2,x:1.2},undo=[{x:1}],selected={type:'device',id:'light.synthetic'},messages=[];let rendered=0;
 const app=Object.assign(Object.create(context.App.prototype),{edit:true,pendingProperties:true,busy:false,layout,undo,selected,propertyValues:new Map([['x','1.2']]),el:()=>body,clearAnglePreview(){},clearLightPreview(){},renderButtons(){},renderProperties(){rendered++;},status:(message,error)=>messages.push({message,error}),commit(){assert.fail('cancel must never commit or append undo');}});
 assert.equal(app.applyProperties(),false);assert.equal(app.pendingProperties,true);assert.equal(input.value,'');assert.equal(rendered,0);assert.equal(messages.at(-1).error,true);
 assert.equal(app.cancelPropertyInputs(),true);assert.equal(input.value,'1.2');assert.equal(app.pendingProperties,false);assert.equal(rendered,1);assert.equal(app.layout,layout);assert.equal(app.undo,undo);assert.equal(app.selected,selected);assert.equal(app.cancelPropertyInputs(),false);
 app.pendingProperties=true;app.busy=true;input.value='9';assert.equal(app.cancelPropertyInputs(),false);assert.equal(input.value,'9');assert.equal(app.pendingProperties,true);
});

test('invalid pending fields and failed save keep the original edit mode across the real transition guard',async()=>{
 const {default:fs}=await import('node:fs'),{default:vm}=await import('node:vm');
 const source=fs.readFileSync(new URL('../home3d/app.mjs',import.meta.url),'utf8').replace(/^import[\s\S]*?;\n/gm,'').replace('export class Home3DApp','class Home3DApp');const context=vm.createContext({HomeLayout:{},HomeUI:{confirm:async()=>true}});vm.runInContext(source+'\nglobalThis.App=Home3DApp',context);
 const input={dataset:{prop:'x'},value:'',type:'number',checkValidity:()=>false},body={querySelectorAll:()=>[input],querySelector:()=>null},root={dataset:{edit:'false'},querySelector:()=>null};let sceneCalls=0,unsaved=false;
 const app=Object.assign(Object.create(context.App.prototype),{root,edit:false,pendingProperties:true,propertyValues:new Map([['x','1']]),el:()=>body,layout:{},scene:{setEdit(){sceneCalls++}},clearAnglePreview(){},status(){}});Object.defineProperty(app,'dirty',{get:()=>unsaved});
 assert.equal(await app.setEdit(true),false);assert.equal(app.edit,false);assert.equal(root.dataset.edit,'false');assert.equal(sceneCalls,0);assert.equal(app.pendingProperties,true);
 app.pendingProperties=false;app.edit=true;root.dataset.edit='true';unsaved=true;app.save=async()=>{};assert.equal(await app.setEdit(false),false);assert.equal(app.edit,true);assert.equal(root.dataset.edit,'true');assert.equal(sceneCalls,0);
});
