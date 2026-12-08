import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {execFileSync} from 'node:child_process';
import Model from '../home-layout-model.js';
import {openOpeningEditor} from '../home3d/opening-editor.mjs';
import {openingWallLimits,openingNeighborRooms,addLayoutOpening,removeLayoutOpening,passageBridges} from '../home3d/opening-model.mjs';

const source=fs.readFileSync(new URL('../home3d/app.mjs',import.meta.url),'utf8');
const room=(id,x=0,z=0,w=6,d=4)=>({id,name:'Synthetic '+id,spaceId:null,x,z,rotation:0,height:2.7,color:'#445566',points:[{x:0,z:0},{x:w,z:0},{x:w,z:d},{x:0,z:d}],openings:[],decor:{kind:'none',items:[]}});
test('opening helper links as real browser ESM against the UMD layout module with no default export',()=>{
 const script=`import vm from 'node:vm';import fs from 'node:fs';import assert from 'node:assert/strict';
 const context=vm.createContext({structuredClone});vm.runInContext(fs.readFileSync('home-appearance-model.js','utf8'),context);
 const layout=new vm.SourceTextModule(fs.readFileSync('home-layout-model.js','utf8'),{context}),helper=new vm.SourceTextModule(fs.readFileSync('home3d/opening-model.mjs','utf8'),{context});
 const shared=new vm.SourceTextModule(fs.readFileSync('home3d/shared-wall-model.mjs','utf8'),{context});
 const segmented=new vm.SourceTextModule(fs.readFileSync('home3d/opening-through-wall.mjs','utf8'),{context});
 await helper.link(spec=>{if(spec==='./shared-wall-model.mjs')return shared;if(spec==='./opening-through-wall.mjs')return segmented;assert.equal(spec,'../home-layout-model.js');return layout;});await helper.evaluate();assert.equal(Object.hasOwn(layout.namespace,'default'),false);
 const model=vm.runInContext('HomeLayout.validate({...HomeLayout.empty(),rooms:[${JSON.stringify(room('synthetic'))}]})',context);
 const next=helper.namespace.addLayoutOpening(model,'synthetic',{type:'passage',wall:0},{fullWall:true});assert.equal(next.rooms[0].openings[0].width,6);console.log('browser-esm-ok');`;
 const result=execFileSync(process.execPath,['--experimental-vm-modules','--input-type=module','-e',script],{cwd:new URL('..',import.meta.url),encoding:'utf8',stdio:['ignore','pipe','pipe']});assert.match(result,/browser-esm-ok/);
});
class TaskNode{constructor(){this.nodes=new Map();this.listeners={};this.style={};this.dataset={};this.children=[];this.value='';this.isConnected=true;}querySelector(key){if(!this.nodes.has(key))this.nodes.set(key,new TaskNode());return this.nodes.get(key)}setAttribute(key,value){this[key]=value}append(value){this.children.push(value)}addEventListener(type,fn){this.listeners[type]=fn}dispatchEvent(){}focus(){}remove(){this.isConnected=false}set innerHTML(value){this.html=value}get innerHTML(){return this.html}}
function task(){
 const beforeDocument=globalThis.document,beforeUI=globalThis.HomeUI,errors=[],commits=[];let dialog;
 globalThis.document={createElement:()=>dialog=new TaskNode()};globalThis.HomeUI={open(){},clean(){},busy(){},close(node){node.listeners.close?.()},error(_dialog,error){if(error)errors.push(error)},confirm:async()=>true};
 const layout=Model.validate({...Model.empty(),rooms:[room('living'),room('balcony',.7,4.201,4.676,1.5)]}),app={active:true,layout,selected:{type:'room',id:'balcony',wall:0},root:new TaskNode(),commit(next){commits.push(next);this.layout=next;}};
 const task=openOpeningEditor({app,roomId:'balcony'}),field=name=>dialog.querySelector('[data-'+name+']');
 return{app,task,dialog,field,errors,commits,form:dialog.querySelector('form'),restore(){globalThis.document=beforeDocument;globalThis.HomeUI=beforeUI}};
}
test('the actual visual opening task adds an explicit near full shared passage atomically and preserves room facts',async()=>{
 const f=task();try{const before=structuredClone(f.app.layout);f.field('type').onchange({target:{value:'passage'}});f.field('neighbor').onchange({target:{value:'living'}});f.field('width').onchange({target:{value:'4.676'}});await f.form.onsubmit({preventDefault(){}});
 assert.deepEqual(f.errors,[]);assert.equal(f.commits.length,1);assert.ok(f.app.layout.rooms.every(r=>r.openings.length===1));assert.equal(passageBridges(f.app.layout).length,1);assert.deepEqual(f.app.layout.rooms.map(r=>r.points),before.rooms.map(r=>r.points));assert.deepEqual(f.app.layout.devices,before.devices);assert.deepEqual(f.app.layout.rooms.map(r=>[r.x,r.z,r.rotation,r.height]),before.rooms.map(r=>[r.x,r.z,r.rotation,r.height]));
 const next=removeLayoutOpening(f.app.layout,'balcony',0);assert.ok(next.rooms.every(r=>r.openings.length===0));}finally{f.restore()}
});
test('actual opening task keeps invalid dimensions and original room facts for correction rather than partially applying',async()=>{
 const f=task();try{const original=f.app.layout,before=JSON.stringify(original);f.field('type').onchange({target:{value:'sliding'}});f.field('width').onchange({target:{value:'12'}});await f.form.onsubmit({preventDefault(){}});assert.equal(f.commits.length,0);assert.equal(f.app.layout,original);assert.equal(JSON.stringify(f.app.layout),before);assert.equal(Number(f.field('width').value),12);assert.equal(f.task.draft.input.width,12);assert.ok(f.errors.length);assert.match(f.dialog.innerHTML,/value="sliding"/);assert.match(f.dialog.innerHTML,/value="passage"/);}finally{f.restore()}
});
test('fallback and flat rendering contracts keep full-height passages open and floor bridges separate from saved room boundaries',()=>{
 const scene=fs.readFileSync(new URL('../home3d/scene.mjs',import.meta.url),'utf8'),flat=fs.readFileSync(new URL('../home3d/flat-scene.mjs',import.meta.url),'utf8');
 assert.match(scene,/o\.type==='passage'\?room\.height/);assert.match(scene,/passageBridges\(wallLayout\)/);assert.match(scene,/G\.worldToLocal\(room,p\)/);assert.match(scene,/passageBridge:true/);assert.match(scene,/floorMaterial\(room\)/);assert.match(flat,/opening\.type!=='passage'/);
 const editor=fs.readFileSync(new URL('../home3d/opening-editor.mjs',import.meta.url),'utf8');assert.match(editor,/removeLayoutOpening\(draft\.base,roomId,index\)/);assert.match(source,/openOpeningEditor/);
});
