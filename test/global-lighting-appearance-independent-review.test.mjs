import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import * as THREE from '../vendor/three/three.module.min.js';
import G from '../home-layout-model.js';
import {RoomLighting} from '../home3d/lighting.mjs';
globalThis.HomeLayout=G;
const sceneSource=fs.readFileSync(new URL('../home3d/scene.mjs',import.meta.url),'utf8');
function sceneFixture(){
 let dialogs=[];const document={querySelector:()=>dialogs[0]||null,querySelectorAll:()=>dialogs};
 const context=vm.createContext({Date,Math,document,console,globalThis:{HomeLayout:G}});
 vm.runInContext(sceneSource.slice(sceneSource.indexOf('function shadowPoseChanged')).replaceAll('export ','')+'\nthis.Subject=HomeScene;',context);
 const v=Object.create(context.Subject.prototype),calls=[];Object.assign(v,{scene:new THREE.Scene(),hemisphereLight:new THREE.HemisphereLight(0xdde8f2,0x50463c),sunLight:new THREE.DirectionalLight(0xfff0da),fillLight:new THREE.DirectionalLight(0xc7d9ed),roomLighting:{setAppearance(value){calls.push(value)}},cb:{},host:{ownerDocument:document}});
 return {v,calls,document,setDialogs(value){dialogs=value}};
}
test('scene rejects malformed appearance atomically and preserves valid preferences over daylight changes',()=>{
 const {v}=sceneFixture();assert.equal(v.setLightingAppearance({strength:1.5,warmth:.5}),true);const before=JSON.stringify(v.lightingAppearance),color=v.sunLight.color.clone();
 for(const input of [null,[],{},'bright',{strength:'1',warmth:0},{strength:Infinity,warmth:0},{strength:1,warmth:NaN},{strength:.24,warmth:0},{strength:2.51,warmth:0},{strength:1,warmth:1.01},{strength:1,warmth:0,extra:true}]){assert.equal(v.setLightingAppearance(input),false);assert.equal(JSON.stringify(v.lightingAppearance),before);assert.ok(v.sunLight.color.equals(color));}
 v.setDaylightMode('day');const day=v.sunLight.intensity;v.setDaylightMode('night');assert.equal(v.sunLight.intensity,0);assert.ok(v.hemisphereLight.intensity>0);v.setDaylightMode('day');assert.equal(v.sunLight.intensity,day);assert.equal(JSON.stringify(v.lightingAppearance),before);
});
test('repeated warm neutral adjustments restore exact base colors without cumulative tint or new lights',()=>{
 const {v}=sceneFixture();v.setDaylightMode('day');const lights=[v.hemisphereLight,v.sunLight,v.fillLight],base=lights.map(light=>light.color.clone()),ground=v.hemisphereLight.groundColor.clone();v.shadowDirty=false;
 for(let i=0;i<100;i++){v.setLightingAppearance({strength:2,warmth:1});v.setLightingAppearance({strength:.5,warmth:-1});v.setLightingAppearance({strength:1,warmth:0});}
 assert.deepEqual([v.hemisphereLight,v.sunLight,v.fillLight],lights);lights.forEach((light,index)=>assert.ok(light.color.equals(base[index])));assert.ok(v.hemisphereLight.groundColor.equals(ground));assert.equal(v.shadowDirty,false);
});
function appFixture(saved,{throwRead=false,throwWrite=false}={}){
 const stored=[],applied=[],nodes=new Map(),button={dataset:{},setAttribute(){}};let appended=0,opens=0;
 const makeDialog=()=>({events:{},setAttribute(){},addEventListener(type,listener){this.events[type]=listener},querySelector(selector){if(!nodes.has(selector))nodes.set(selector,{});return nodes.get(selector)},querySelectorAll(){return [{},{}]}});
 const document={createElement:tag=>tag==='dialog'?makeDialog():button,body:{append(){appended++}}};
 const localStorage={getItem(){if(throwRead)throw Error('denied');return saved},setItem(key,value){if(throwWrite)throw Error('denied');stored.push({key,value})}};
 const source=fs.readFileSync(new URL('../home3d/app.mjs',import.meta.url),'utf8').replace(/^import[\s\S]*?;\n/gm,'').replace('export class Home3DApp','class Home3DApp');
 const context=vm.createContext({HomeLayout:G,document,localStorage,HomeUI:{open(dialog){dialog.open=true;opens++},close(dialog){dialog.open=false;dialog.events.close?.()}}});vm.runInContext(source+'\nthis.Subject=Home3DApp;',context);
 const app=Object.assign(Object.create(context.Subject.prototype),{scene:{cb:{},setLightingAppearance:value=>{applied.push({...value});return true}},root:{dataset:{},querySelector:()=>({insertBefore(){}})},el:()=>button});
 app.setupLightingAppearance();return {app,stored,applied,nodes,get appended(){return appended},get opens(){return opens}};
}
test('local storage only accepts complete bounded numeric schema and storage failure never prevents setup',()=>{
 for(const saved of ['null','[]','{}','"x"','not json','{"strength":"2","warmth":0}','{"strength":1e999,"warmth":0}','{"strength":1,"warmth":2}','{"strength":1,"warmth":0,"other":1}'])assert.equal(JSON.stringify(appFixture(saved).app.lightingAppearance),'{"strength":1,"warmth":0}');
 assert.equal(JSON.stringify(appFixture(null,{throwRead:true}).app.lightingAppearance),'{"strength":1,"warmth":0}');
 for(const value of [{strength:.25,warmth:-1},{strength:2.5,warmth:1}])assert.equal(JSON.stringify(appFixture(JSON.stringify(value)).app.lightingAppearance),JSON.stringify(value));
});
test('dialog reopening reuses nodes, keeps immediate saved values and reports persistence failure without losing active effect',()=>{
 const f=appFixture('{"strength":1,"warmth":0}');f.app.openLightingAppearance();const dialog=f.app.lightingDialog;f.nodes.get('[data-lighting-strength]').oninput({target:{value:'175'}});f.nodes.get('[data-lighting-warmth]').oninput({target:{value:'50'}});
 assert.equal(f.applied.at(-1).strength,1.75);assert.equal(f.applied.at(-1).warmth,.5);assert.equal(JSON.parse(f.stored.at(-1).value).strength,1.75);f.app.openLightingAppearance();assert.equal(f.app.lightingDialog,dialog);assert.equal(f.appended,1);assert.equal(f.nodes.get('[data-lighting-strength]').value,'175');assert.equal(f.app.root.dataset.lightAdjusting,'true');dialog.events.close();assert.equal(f.app.root.dataset.lightAdjusting,'false');
 f.nodes.get('[data-lighting-reset]').onclick();assert.equal(JSON.stringify(f.app.lightingAppearance),'{"strength":1,"warmth":0}');
 const denied=appFixture(null,{throwWrite:true});denied.app.openLightingAppearance();denied.nodes.get('[data-lighting-strength]').oninput({target:{value:'200'}});assert.equal(denied.applied.at(-1).strength,2);assert.match(denied.nodes.get('[data-lighting-save-status]').textContent,/未能保存/);
});
test('only the explicit sole connected same-document lighting dialog permits scene rendering',()=>{
 const {v,document,setDialogs}=sceneFixture(),dialog={open:true,isConnected:true,ownerDocument:document};setDialogs([dialog]);assert.equal(v.modalBlocksRendering(),true);v.cb.lightingDialog=dialog;assert.equal(v.modalBlocksRendering(),false);
 setDialogs([dialog,{}]);assert.equal(v.modalBlocksRendering(),true);setDialogs([dialog]);dialog.isConnected=false;assert.equal(v.modalBlocksRendering(),true);dialog.isConnected=true;dialog.ownerDocument={};assert.equal(v.modalBlocksRendering(),true);
});
test('render tint and intensity never mutate reported lamp color and cannot relight unknown source',()=>{
 const room={id:'review-room',spaceId:'review-area',x:0,z:0,height:2.7,rotation:0,points:[{x:-2,z:-2},{x:2,z:-2},{x:2,z:2},{x:-2,z:2}],openings:[],decor:{kind:'none'}},device={entity_id:'light.synthetic_tint_review',state:'on',available:true,stateObservation:{status:'fresh'},attributes:{friendly_name:'Synthetic ceiling',brightness:255,rgb_color:[255,200,140]}};
 const layout={...G.empty(),rooms:[room],devices:[{entityId:device.entity_id,roomId:room.id,x:0,z:0,y:2.6,lighting:{type:'ceiling',range:3,intensity:1}}]},scene=new THREE.Scene(),group=new THREE.Group();scene.add(group);const lighting=new RoomLighting(THREE,scene,G,{realLights:true,reduced:true}),original=JSON.stringify(device.attributes);
 try{lighting.sync(layout,{devices:[device]},new Map([[room.id,group]]));lighting.tick(.1);const light=lighting.spotSlots[0],baseline=light.intensity;assert.ok(baseline>0);assert.equal(lighting.setAppearance({strength:2,tint:[1,.8,.6]}),true);lighting.tick(.1);assert.equal(light.intensity,baseline*2);assert.equal(JSON.stringify(device.attributes),original);assert.equal(lighting.setAppearance({strength:NaN,tint:[1,1,1]}),false);device.state='unknown';lighting.tick(.01);assert.ok(lighting.spotSlots.every(slot=>slot.intensity===0&&!slot.visible));}finally{lighting.dispose();}
});
