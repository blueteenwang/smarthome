import {retainRoomConnections} from '../home3d/room-connections.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import G from '../home-layout-model.js';
const source=fs.readFileSync(new URL('../home3d/app.mjs',import.meta.url),'utf8').replace(/^import[\s\S]*?;\n/gm,'').replace('export class Home3DApp','class Home3DApp');
function fixture(){
 const errors=[],requests=[];const scope=vm.createContext({retainRoomConnections,HomeLayout:G,structuredClone,console,HomeUI:{busy(){},close(){},error(_dialog,text){errors.push(text);}}});vm.runInContext(source+'\nglobalThis.App=Home3DApp;',scope);
 const layout=G.schematic([{id:'synthetic-area',name:'示例旧空间'}]);layout.rooms[0].decor={kind:'living'};layout.devices=[{entityId:'light.synthetic',roomId:layout.rooms[0].id,x:0,z:0,y:1,rotation:0}];layout.hiddenDevices=['switch.synthetic_hidden'];layout.revision=7;
 const app=Object.create(scope.App.prototype);Object.assign(app,{layout:G.validate(layout),saved:G.validate(layout),active:true,undo:[],redo:[],planDialog:{open:true},planFile:{files:[{}]},planWidth:{value:'12'},recognizeChoice:{checked:true},png:async()=>({blob:'synthetic-image',width:120,height:100}),api:async(path,opts)=>{requests.push({path,method:opts.method});return {id:'11111111-1111-4111-8111-111111111111'};},render(){},renderButtons(){this.buttonRenders=(this.buttonRenders||0)+1;},status(){},setEdit(){},select(){},calibratePlan:async()=>true,recognizePlan:async()=>{app.recognized=(app.recognized||0)+1;},scene:{fit(){},setDraft(){}}});return {app,errors,requests,before:structuredClone(app.layout)};
}
test('new floor plan replaces every old 3D room, furnishing and placement only in an undoable draft, then starts recognition',async()=>{
 const {app,requests,before}=fixture();await app.submitPlan();assert.equal(app.layout.rooms.length,0);assert.equal(app.layout.devices.length,0);assert.equal(app.layout.hiddenDevices.length,0);assert.equal(app.layout.revision,7);assert.equal(app.recognized,1);assert.equal(app.newSchemeDraft,true,'a new floorplan saves as a new scheme');assert.ok(app.buttonRenders>0);assert.deepEqual(app.saved,before);assert.deepEqual(requests,[{path:'/api/home3d/image',method:'POST'}]);app.history(-1);assert.equal(JSON.stringify(app.layout),JSON.stringify(before));
});
test('failed image upload cannot clear the existing floor plan or create an undo entry',async()=>{
 const {app,errors,before}=fixture();app.api=async()=>{throw Error('synthetic upload failed');};await app.submitPlan();assert.deepEqual(app.layout,before);assert.equal(app.undo.length,0);assert.notEqual(app.newSchemeDraft,true);assert.equal(app.recognized,undefined);assert.match(errors[0],/upload failed/);
});
test('a changed draft or closed import dialog rejects a late upload without clearing the current layout',async()=>{
 for(const change of ['draft','close']){const {app,errors,before}=fixture();app.api=async()=>{if(change==='draft')app.layout.name='newer synthetic edit';else app.planDialog.open=false;return {id:'11111111-1111-4111-8111-111111111111'};};await app.submitPlan();assert.equal(app.layout.rooms.length,before.rooms.length);assert.equal(app.undo.length,0);assert.equal(app.recognized,undefined);assert.match(errors[0],/未替换旧布局/);}
});
test('disabling recognition still replaces the old layout but does not call a model or auto-save',async()=>{
 const {app,requests}=fixture();app.recognizeChoice.checked=false;await app.submitPlan();assert.equal(app.layout.rooms.length,0);assert.equal(app.recognized,undefined);assert.equal(requests.length,1);assert.equal(requests[0].path,'/api/home3d/image');
});

test('cancelling dimension calibration keeps the imported draft and defers room generation',async()=>{const {app,requests}=fixture();app.calibratePlan=async()=>false;await app.submitPlan();assert.ok(app.layout.plan);assert.equal(app.layout.rooms.length,0);assert.equal(app.recognized,undefined);assert.equal(requests.length,1);});

test('configured model opens explicit analysis flow after import instead of starting local segmentation or a paid request',async()=>{
 const {app,requests}=fixture();let opened=0;app.semanticReview={refresh:async()=>({configured:true}),open:async()=>{opened++}};await app.submitPlan();assert.equal(opened,1);assert.equal(app.recognized,undefined);assert.deepEqual(requests,[{path:'/api/home3d/image',method:'POST'}]);assert.equal(app.layout.rooms.length,0);
});
test('no configured model uses complete existing local path after import',async()=>{
 const {app}=fixture();let opened=0;app.semanticReview={refresh:async()=>({configured:false}),open:async()=>{opened++}};await app.submitPlan();assert.equal(opened,0);assert.equal(app.recognized,1);
});
test('late model configuration response cannot start recognition on a changed draft',async()=>{
 const {app}=fixture();let opened=0;app.semanticReview={refresh:async()=>{app.layout.name='new synthetic draft';return {configured:true}},open:async()=>{opened++}};await app.submitPlan();assert.equal(opened,0);assert.equal(app.recognized,undefined);
});
