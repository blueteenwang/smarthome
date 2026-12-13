import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import vm from 'node:vm';
import {operationFeedbackSelection,operationFeedbackMarkup} from '../home3d/device-action-feedback.mjs';
const device=id=>({entity_id:id,state:'on',available:true,attributes:{friendly_name:'Synthetic'},stateObservation:{status:'fresh',confirmedAt:Date.now()}});
function fixture(){
 const dispatched=[];const source=fs.readFileSync(new URL('../home3d/app.mjs',import.meta.url),'utf8').replace(/^import[\s\S]*?;\n/gm,'').replace('export class Home3DApp','class Home3DApp');
 const realm=vm.createContext({operationFeedbackSelection,operationFeedbackMarkup,restorePropertyInputs,EditorToolbar,laundryGroups:()=>[],window:{dispatchEvent:e=>dispatched.push(e)},CustomEvent:class{constructor(type,options){this.type=type;this.detail=options.detail}}});vm.runInContext(source+'\nglobalThis.App=Home3DApp;',realm);
 const workspace={},stage={parentElement:workspace,before(node){node.parentElement=workspace;node.nextElementSibling=this},append(node){node.parentElement=this}},body={querySelector:()=>null,append(node){node.parentElement=this}},panel={hidden:false};
 const result={dataset:{},hidden:true,rebuilds:0,html:'',nodes:new Map(),set innerHTML(value){this.html=value;this.rebuilds++;this.nodes.clear();for(const key of ['retry','open'])if(value.includes('data-device-result-'+key+'='))this.nodes.set(key,{disabled:false,listeners:[],addEventListener(type,fn){this.listeners.push(fn)},click(){if(!this.disabled)for(const fn of this.listeners)fn()}})},get innerHTML(){return this.html},replaceChildren(){this.innerHTML=''},querySelector(s){return this.nodes.get(s.includes('retry')?'retry':'open')||null}};
 const first=device('light.synthetic_a'),second=device('light.synthetic_b');
 const app=Object.assign(Object.create(realm.App.prototype),{edit:false,busy:false,selected:{type:'device',id:first.entity_id},catalog:{devices:[first,second]},deviceFeedback:new Map(),controlBusy:new Set(),deviceResult:result,root:{querySelector:selector=>selector==='.h3-stage-shell'?stage:null},el:key=>key==='inspector'?panel:body,renderRoomDeviceFeedback(){},select(selection){this.selected=selection;this.renderDeviceResult();}});
 return{app,result,stage,workspace,body,dispatched,first,second};
}
test('stable feedback retains its actual retry node and single listener across repeated projections',()=>{
 const f=fixture();f.app.deviceFeedback.set(f.first.entity_id,{id:f.first.entity_id,phase:'warning',message:'Read status',retryKind:'read',at:Date.now()});f.app.renderDeviceResult();
 const retry=f.result.querySelector('[data-device-result-retry]');const rebuilt=f.result.rebuilds;
 for(let i=0;i<20;i++)f.app.renderDeviceResult();assert.equal(f.result.rebuilds,rebuilt);assert.equal(f.result.querySelector('[data-device-result-retry]'),retry);assert.equal(retry.listeners.length,1);retry.click();assert.equal(f.dispatched.length,1);
 f.app.controlBusy.add(f.first.entity_id);f.app.renderDeviceResult();retry.click();assert.equal(f.dispatched.length,1);assert.equal(retry.disabled,true);
});
test('switching selection retains unresolved operation as view-only feedback without replaying any command',()=>{
 const f=fixture();f.app.deviceFeedback.set(f.first.entity_id,{id:f.first.entity_id,phase:'accepted',message:'Accepted',retryKind:'read',at:Date.now()});f.app.selected={type:'device',id:f.second.entity_id};f.app.renderDeviceResult();
 assert.equal(f.result.parentElement,f.workspace);assert.equal(f.result.nextElementSibling,f.stage);assert.equal(f.result.dataset.detached,'true');assert.equal(f.result.querySelector('[data-device-result-retry]'),null);
 f.result.querySelector('[data-device-result-open]').click();assert.equal(f.app.selected.id,f.first.entity_id);assert.equal(f.result.parentElement,f.body);assert.equal(f.dispatched.length,0);
});
test('only actual fresh selected confirmation appears briefly; accepted remains unverified and unresolved detached has no retry',()=>{
 const d=device('light.synthetic_a'),now=10000,confirmed={id:d.entity_id,phase:'confirmed',at:5000};
 assert.equal(operationFeedbackSelection(new Map([[d.entity_id,confirmed]]),[d],{selectedIds:[d.entity_id],now}).view.confirmed,true);
 assert.equal(operationFeedbackSelection(new Map([[d.entity_id,confirmed]]),[d],{selectedIds:[d.entity_id],now:11000}),null);
 for(const stale of [{...d,state:'unknown'},{...d,available:false},{...d,stateObservation:{status:'stale'}}])assert.equal(operationFeedbackSelection(new Map([[d.entity_id,confirmed]]),[stale],{selectedIds:[d.entity_id],now}),null);
 const accepted={...confirmed,phase:'accepted',retryKind:'read'};const selection=operationFeedbackSelection(new Map([[d.entity_id,accepted]]),[d],{now});assert.equal(selection.view.confirmed,false);assert.doesNotMatch(operationFeedbackMarkup(selection,{now}),/data-device-result-retry/);
});
import {captureInspectorScroll,restoreInspectorScroll,restorePropertyInputs,syncPropertyActions} from '../home3d/workspace-panels.mjs';
test('inspector keeps scroll only for the same mounted object or opening, without crossing bodies',()=>{
 const body={scrollTop:0},a={type:'furniture',id:'room::synthetic'};
 restoreInspectorScroll(body,a,captureInspectorScroll(body));body.scrollTop=219;const snapshot=captureInspectorScroll(body);body.scrollTop=0;restoreInspectorScroll(body,a,snapshot);assert.equal(body.scrollTop,219);
 restoreInspectorScroll(body,{...a,id:'room::other'},captureInspectorScroll(body));assert.equal(body.scrollTop,0);
 const opening={type:'room',id:'room',openingIndex:0};restoreInspectorScroll(body,opening,captureInspectorScroll(body));body.scrollTop=90;restoreInspectorScroll(body,{...opening,openingIndex:1},captureInspectorScroll(body));assert.equal(body.scrollTop,0);
 const other={scrollTop:155};restoreInspectorScroll(other,a,captureInspectorScroll(other));assert.equal(other.scrollTop,0);
});
test('cancel restores only original property fields and never replaces controls or alters unrelated values',()=>{
 const inputs=[{dataset:{prop:'x'},value:'4.5'},{dataset:{prop:'name'},value:'Changed'},{dataset:{prop:'other'},value:'Leave'}],buttons=[{disabled:false},{disabled:false}];const body={querySelectorAll:s=>s==='[data-prop]'?inputs:buttons},values=new Map([['x','1'],['name','Original']]);
 assert.equal(restorePropertyInputs(body,values),2);assert.deepEqual(inputs.map(i=>i.value),['1','Original','Leave']);assert.equal(restorePropertyInputs(body,values),0);
 syncPropertyActions(body,{pending:false});assert.ok(buttons.every(b=>b.disabled));syncPropertyActions(body,{pending:true,busy:true});assert.ok(buttons.every(b=>b.disabled));syncPropertyActions(body,{pending:true});assert.ok(buttons.every(b=>!b.disabled));
});
import {InspectorToggle} from '../home3d/workspace-panels.mjs';
test('property sheet size, fold and restore preserve selection and focus, and a new opening resets expansion',()=>{
 const doc={activeElement:null,createElement(){return{attributes:{},setAttribute(k,v){this.attributes[k]=v},focus(){doc.activeElement=this}}}},panel={hidden:true,attributes:{},setAttribute(k,v){this.attributes[k]=v}},host={ownerDocument:doc,append(){}},closeButton={before(){}};
 const toggle=new InspectorToggle({host,panel,closeButton}),selection={type:'room',id:'synthetic',openingIndex:0};toggle.sync(selection);toggle.sizeButton.onclick();assert.equal(panel.attributes['data-expanded'],'true');assert.equal(toggle.sizeButton.attributes['aria-expanded'],'true');
 toggle.foldButton.onclick();assert.equal(panel.hidden,true);assert.equal(doc.activeElement,toggle.restoreButton);toggle.restoreButton.onclick();assert.equal(panel.hidden,false);assert.equal(doc.activeElement,toggle.foldButton);assert.equal(panel.attributes['data-expanded'],'true');
 toggle.sync(selection);assert.equal(panel.attributes['data-expanded'],'true');toggle.sync({...selection,openingIndex:1});assert.equal(panel.attributes['data-expanded'],'false');toggle.sync(null);assert.equal(panel.hidden,true);assert.equal(toggle.restoreButton.hidden,true);
});

test('real cancel-input action keeps applied draft and undo while clearing only the pending property task',()=>{
 const f=fixture(),input={dataset:{prop:'x'},value:'9'},layout={revision:7},undo=[{revision:6}],selection={type:'furniture',id:'synthetic'};let renders=0;
 Object.assign(f.app,{edit:true,pendingProperties:true,layout,undo,selected:selection,propertyValues:new Map([['x','2']]),clearAnglePreview(){},clearLightPreview(){},renderProperties(){renders++},renderButtons(){},status(){}});f.body.querySelectorAll=()=>[input];
 assert.equal(f.app.cancelPropertyInputs(),true);assert.equal(input.value,'2');assert.equal(f.app.pendingProperties,false);assert.equal(f.app.layout,layout);assert.equal(f.app.undo,undo);assert.equal(f.app.selected,selection);assert.equal(renders,1);
 assert.equal(f.app.cancelPropertyInputs(),false);assert.equal(renders,1);
});
test('responsive CSS declares independent feedback flow and scrollable edit sheets for portrait and wide short touchscreens',()=>{
 const css=fs.readFileSync(new URL('../home3d/workspace.css',import.meta.url),'utf8');
 const marker=css.lastIndexOf('/* 3D-UX');
 const scope=marker>=0?css.slice(marker):css.slice(-13000);
 assert.match(scope,/\.h3-workspace>\.h3-device-result\[data-detached="true"\][\s\S]*?position:relative/);
 assert.match(scope,/\.h3-inspector>\.h3-inspector-body[^}]*min-height:0[^}]*overflow:auto/);
 assert.match(scope,/@media\(max-width:900px\) and \(orientation:portrait\)/);
 assert.match(scope,/max-height:min\(58%,calc\(100% - 84px\)\)/);assert.match(scope,/data-expanded="true"[^}]*max-height:min\(78%/);
 assert.match(scope,/@media\(any-pointer:coarse\) and \(min-width:560px\) and \(max-height:500px\)/);
 assert.match(scope,/width:min\(340px,44%\)/);assert.match(scope,/\.h3-actions[^}]*overflow-x:auto/);assert.match(scope,/\.h3-actions button[^}]*min-height:44px/);
});
test('final narrow toolbar and feedback contracts keep focused actions reachable without stealing a modal focus',()=>{
 const appSource=fs.readFileSync(new URL('../home3d/app.mjs',import.meta.url),'utf8'),start=appSource.indexOf('    const move=(node,parent)=>{',appSource.indexOf('  syncSpaceToolbar()'));
 const moveSource=appSource.slice(start,appSource.indexOf('    const hide=',start));
 const summary={focus(){doc.activeElement=this}},menu={append(node){node.parentNode=this}},state={moves:new Map(),more:{open:false,querySelector:()=>summary},node:{querySelector:()=>menu}},doc={activeElement:null,modal:false,querySelector:()=>doc.modal?{}:null,createComment:()=>({})};
 const realm=vm.createContext({doc,state});vm.runInContext(moveSource+'\nglobalThis.move=move;',realm);
 const action={parentNode:{},before(){},focus(){doc.activeElement=this}};doc.activeElement=action;realm.move(action,menu);assert.equal(doc.activeElement,summary);
 action.parentNode={};doc.activeElement=action;doc.modal=true;realm.move(action,menu);assert.equal(doc.activeElement,action,'modal-owned focus is not moved by toolbar reflow');
 const css=fs.readFileSync(new URL('../home3d/workspace.css',import.meta.url),'utf8');const final=css.slice(css.lastIndexOf('/* Narrow portrait separates'));
 assert.match(final,/@media\(max-width:600px\) and \(orientation:portrait\)/);assert.match(final,/\.h3-space-toolbar \{flex-wrap:wrap/);assert.match(final,/\.h3-space-context \{flex:1 0 100%/);
 assert.match(css,/max-height:min\(128px,24dvh\);overflow:auto;overscroll-behavior:contain/);
});
test('real edit transition publishes edit mode before property and scene rendering, not after the form has rendered',async()=>{
 const source=fs.readFileSync(new URL('../home3d/app.mjs',import.meta.url),'utf8').replace(/^import[\s\S]*?;\n/gm,'').replace('export class Home3DApp','class Home3DApp');
 const context=vm.createContext({HomeUI:{confirm:async()=>true}});vm.runInContext(source+'\nglobalThis.App=Home3DApp;',context);
 const root={dataset:{edit:'false'},querySelector:()=>null},seen=[];const app=Object.assign(Object.create(context.App.prototype),{root,edit:false,pendingProperties:false,scene:{setEdit(){seen.push(['scene',root.dataset.edit])}},renderScene(){seen.push(['scene-render',root.dataset.edit])},viewButtons(){},renderLabels(){},renderSpaces(){},renderProperties(){seen.push(['form',root.dataset.edit])},renderButtons(){seen.push(['buttons',root.dataset.edit])},status(){}});Object.defineProperty(app,'dirty',{get:()=>false});
 await app.setEdit(true);assert.equal(app.edit,true);assert.equal(root.dataset.edit,'true');assert.ok(seen.every(([,value])=>value==='true'),'every renderer must see the edit CSS mode');
 app.clearLightPreview=()=>{};seen.length=0;await app.setEdit(false);assert.equal(root.dataset.edit,'false');assert.ok(seen.every(([,value])=>value==='false'));
});
test('editing clears operation feedback through the real renderer without dereferencing a false selection',()=>{
 const f=fixture();f.app.edit=true;f.result.innerHTML='Old result';assert.doesNotThrow(()=>f.app.renderDeviceResult());assert.equal(f.result.hidden,true);assert.equal(f.result.innerHTML,'');
});
test('real setEdit and renderButtons transition complete when properties render real operation feedback',async()=>{
 const f=fixture(),nodes=new Map();const node=()=>({hidden:false,disabled:false,textContent:'',dataset:{},setAttribute(){},classList:{toggle(){}},querySelector:()=>null});
 const originalEl=f.app.el.bind(f.app);f.app.el=key=>{if(['inspector','properties'].includes(key))return originalEl(key);if(!nodes.has(key))nodes.set(key,node());return nodes.get(key)};
 f.app.root.dataset={edit:'false'};Object.assign(f.app,{layout:{rooms:[],plan:null},undo:[],redo:[],edit:false,active:true,scene:{setEdit(value){this.edit=value}},clearLightPreview(){},renderScene(){},viewButtons(){},renderLabels(){},renderSpaces(){},renderProperties(){this.renderDeviceResult()},syncWallTopologyButton(){},syncInteriorViewButton(){},syncEditNavigationControls(){},syncFamilyControls(){},syncFamilyViewTools(){this.root.dataset.unifiedToolbar=String(!this.edit)},status(){}});Object.defineProperty(f.app,'dirty',{get:()=>false});
 await f.app.setEdit(true);assert.equal(f.app.edit,true);assert.equal(f.app.scene.edit,true);assert.equal(f.app.root.dataset.edit,'true');assert.equal(f.app.root.dataset.unifiedToolbar,'false');assert.equal(nodes.get('save').hidden,false);assert.equal(nodes.get('edit').textContent,'结束编辑');
 await f.app.setEdit(false);assert.equal(f.app.scene.edit,false);assert.equal(f.app.root.dataset.edit,'false');assert.equal(nodes.get('save').hidden,true);assert.equal(nodes.get('edit').textContent,'编辑布局');
});
test('blocked edit transitions retain the previous mode and never start scene or feedback rendering',async()=>{
 for(const block of ['overlay','invalid-properties','unfinished-outline']){
  const f=fixture();f.app.root.dataset={edit:block==='unfinished-outline'?'true':'false'};Object.assign(f.app,{edit:block==='unfinished-outline',status(){},renderScene(){assert.fail('blocked transition must not render')},scene:{setEdit(){assert.fail('blocked transition must not enter scene edit')}}});
  if(block==='overlay')f.app.experience={overlayEditor:{active:true,canLeave:()=>false}};
  if(block==='invalid-properties'){f.app.pendingProperties=true;f.app.applyProperties=()=>false;}
  if(block==='unfinished-outline')f.app.drawing={points:[{}]};
  const before=f.app.edit;assert.equal(await f.app.setEdit(!before),false);assert.equal(f.app.edit,before);assert.equal(f.app.root.dataset.edit,String(before));
 }
});
import {EditorToolbar} from '../home3d/editor-toolbar.mjs';
test('compact editor reuses original actions and handlers and restores their original order after repeated transitions',()=>{
 const doc={activeElement:null,querySelector:()=>null,addEventListener(){},createComment:()=>new Node('marker')};
 class Node{constructor(key){this.dataset={h3:key};this.children=[];this.ownerDocument=doc;this.attributes={};this.onclick=()=>key}append(n){n.remove();n.parentNode=this;this.children.push(n)}remove(){const p=this.parentNode;if(p)p.children.splice(p.children.indexOf(this),1);this.parentNode=null}before(n){const p=this.parentNode;n.remove();n.parentNode=p;p.children.splice(p.children.indexOf(this),0,n)}after(n){const p=this.parentNode;n.remove();n.parentNode=p;p.children.splice(p.children.indexOf(this)+1,0,n)}contains(n){return n===this||this.children.some(c=>c.contains(n))}querySelectorAll(){return this.children.filter(n=>n.dataset.h3!=='marker')}addEventListener(){}setAttribute(k,v){this.attributes[k]=v}focus(){doc.activeElement=this}}
 const root=new Node('root'),actions=new Node('actions'),menu=new Node('menu');root.append(actions);root.append(menu);const keys=['addObject','import','calibrate','edit','save','more','immersive'],controls=new Map(keys.map(key=>[key,new Node(key)]));for(const n of controls.values())actions.append(n);
 const original=[...actions.children],handlers=original.map(n=>n.onclick),app=fixture().app;root.querySelector=selector=>selector==='.h3-actions'?actions:null;Object.assign(app,{root,edit:true,el:key=>key==='menu'?menu:controls.get(key)});const toolbar={sync:edit=>app.syncEditorToolbar(edit)};
 for(let cycle=0;cycle<3;cycle++){toolbar.sync(true);for(let i=0;i<20;i++)toolbar.sync(true);assert.deepEqual(actions.querySelectorAll().map(n=>n.dataset.h3),['addObject','edit','save','more']);assert.equal(menu.children.length,3);toolbar.sync(false);assert.deepEqual(actions.querySelectorAll(),original);assert.deepEqual(original.map(n=>n.onclick),handlers);assert.equal(menu.hidden,true);}
});
test('only short portrait relinquishes the sticky property footer while preserving full-size operation targets',()=>{
 const css=fs.readFileSync(new URL('../home3d/workspace.css',import.meta.url),'utf8');assert.match(css,/#home3d-root \.h3-editor-actions\{position:sticky;bottom:0/);
 const at=css.lastIndexOf('/* On short portrait screens');assert.ok(at>0);const override=css.slice(at);assert.match(override,/@media\(max-width:900px\) and \(max-height:700px\) and \(orientation:portrait\)/);assert.match(override,/#home3d-root\[data-edit="true"\] \.h3-editor-actions \{position:static\}/);assert.doesNotMatch(override,/height:0|min-height:0|display:none/);
 assert.match(css,/#home3d-root \.h3-editor-actions button \{[^}]*min-height:44px/);
 const app=fs.readFileSync(new URL('../home3d/app.mjs',import.meta.url),'utf8');assert.match(app,/if\(this.familyNavigationBound!==true\)this.syncEditorToolbar\(this.edit\)/);assert.match(app,/this.syncEditorToolbar\(false,\{preserveOpen:this.edit\}\)/);
});

test('visible room row owns one notice; closing its panel restores the unresolved detached notice without a command',()=>{
 const f=fixture(),row={hidden:false,dataset:{roomFeedback:f.first.entity_id},closest:()=>null};f.app.root.querySelectorAll=()=>[row];f.app.selected={type:'room',id:'synthetic-room'};f.app.deviceFeedback.set(f.first.entity_id,{id:f.first.entity_id,phase:'warning',message:'Await status',retryKind:'read',at:Date.now()});f.app.renderDeviceResult();assert.equal(f.result.hidden,true);f.app.el('inspector').hidden=true;f.app.renderDeviceResult();assert.equal(f.result.hidden,false);assert.match(f.result.innerHTML,/查看设备/);assert.doesNotMatch(f.result.innerHTML,/data-device-result-retry/);assert.equal(f.dispatched.length,0);
});
test('a room-local notice never swallows another devices unresolved operation',()=>{
 const f=fixture();f.app.root.querySelectorAll=()=>[{hidden:false,dataset:{roomFeedback:f.first.entity_id},closest:()=>null}];f.app.selected={type:'room',id:'synthetic-room'};for(const d of [f.first,f.second])f.app.deviceFeedback.set(d.entity_id,{id:d.entity_id,phase:'warning',message:'Await status',retryKind:'read',at:Date.now()});f.app.renderDeviceResult();assert.equal(f.result.hidden,false);assert.match(f.result.innerHTML,/light.synthetic_b/);assert.doesNotMatch(f.result.innerHTML,/light.synthetic_a/);
});
