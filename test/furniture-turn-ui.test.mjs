import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import Model from '../home-layout-model.js';
import {reconcileSave} from '../home3d/display-policy.mjs';
const source=fs.readFileSync(new URL('../home3d/app.mjs',import.meta.url),'utf8').replace(/^import[\s\S]*?;\n/gm,'').replace('export class Home3DApp','class Home3DApp');
const context=vm.createContext({HomeLayout:Model,structuredClone,reconcileSave,console});
vm.runInContext(source+'\nglobalThis.App=Home3DApp;',context);
function fixture(rotation=0){
 const app=Object.create(context.App.prototype),feedback={textContent:'',dataset:{}},messages=[];
 const layout=Model.validate({...Model.empty(),rooms:[{id:'synthetic-turn',name:'示例空间',spaceId:null,x:0,z:0,rotation:0,height:2.7,color:'#445566',points:[{x:-3,z:-3},{x:3,z:-3},{x:3,z:3},{x:-3,z:3}],openings:[],decor:{kind:'none',items:[{id:'custom_sofa',model:'sofa',x:0,z:0,rotation,scale:1}]}}]});
 Object.assign(app,{layout,saved:structuredClone(layout),edit:true,busy:false,active:true,pendingProperties:false,selected:{type:'furniture',id:'synthetic-turn::custom_sofa'},undo:[],redo:[],el:()=>({querySelector:()=>feedback}),render(){},renderButtons(){},status:(text,error)=>messages.push({text,error}),scene:{furnitureData:()=>({rotation:app.layout.rooms[0].decor.items[0].rotation}),furnitureFits:()=>true,setDraft(){}}});
 return {app,feedback,messages};
}
test('left/right turns wrap around, preserve position and support undo and redo',()=>{
 const {app,feedback}=fixture();
 assert.equal(app.turnFurniture(-90),true);assert.equal(app.layout.rooms[0].decor.items[0].rotation,-90);assert.match(feedback.textContent,/已左转/);
 assert.equal(app.turnFurniture(90),true);assert.equal(app.layout.rooms[0].decor.items[0].rotation,0);
 app.history(-1);assert.equal(app.layout.rooms[0].decor.items[0].rotation,-90);app.history(1);assert.equal(app.layout.rooms[0].decor.items[0].rotation,0);
 for(let i=0;i<4;i++)assert.equal(app.turnFurniture(90),true);
 assert.equal(app.layout.rooms[0].decor.items[0].rotation,0);assert.equal(app.layout.rooms[0].decor.items[0].x,0);assert.equal(app.layout.rooms[0].decor.items[0].z,0);
});
test('a real collision preserves geometry and shows the reason beside the buttons',()=>{
 const {app,feedback}=fixture(),before=JSON.stringify(app.layout);app.scene.furnitureFits=()=>false;
 assert.equal(app.turnFurniture(90),false);assert.equal(JSON.stringify(app.layout),before);assert.equal(app.undo.length,0);assert.equal(app.dirty,false);
 assert.equal(feedback.dataset.error,'true');assert.match(feedback.textContent,/请先移动或缩小/);
});
test('pending invalid input stays intact and prevents rotation',()=>{
 const {app,feedback}=fixture();app.pendingProperties=true;let applied=0;app.applyProperties=()=>{applied++;return false;};app.scene.furnitureFits=()=>{throw Error('must not run');};
 assert.equal(app.turnFurniture(-90),false);assert.equal(applied,1);assert.equal(app.pendingProperties,true);assert.equal(app.undo.length,0);assert.match(feedback.textContent,/输入已保留/);
});
test('turning applies pending valid properties without discarding the draft',()=>{
 const {app}=fixture();app.pendingProperties=true;app.applyProperties=()=>{app.commit(Model.setFurniture(app.layout,app.selected.id,{name:'示例新名称'}));return true;};
 assert.equal(app.turnFurniture(90),true);assert.equal(app.layout.rooms[0].decor.items[0].name,'示例新名称');assert.equal(app.layout.rooms[0].decor.items[0].rotation,90);
});
test('turns do not execute devices and persist through the layout save/read path',async()=>{
 const {app}=fixture();let saved,requests=0;
 app.api=async(url,options)=>{requests++;assert.equal(url,'/api/home3d/layout');assert.equal(options.method,'PUT');const input=JSON.parse(options.body);saved=Model.validate({...input.layout,revision:1});return saved;};
 assert.equal(app.turnFurniture(-90),true);assert.equal(requests,0);await app.save();assert.equal(requests,1);assert.equal(app.dirty,false);
 assert.equal(Model.validate(JSON.parse(JSON.stringify(saved))).rooms[0].decor.items[0].rotation,-90);
});
test('read-only, busy, stale and invalid turn requests cannot change a layout',()=>{
 for(const mode of ['readonly','busy','stale','invalid']){
  const {app}=fixture(),before=JSON.stringify(app.layout);if(mode==='readonly')app.edit=false;if(mode==='busy')app.busy=true;if(mode==='stale')app.scene.furnitureData=()=>null;
  assert.equal(app.turnFurniture(mode==='invalid'?45:90),false);assert.equal(JSON.stringify(app.layout),before);assert.equal(app.undo.length,0);
 }
});
