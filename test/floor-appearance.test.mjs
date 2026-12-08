import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import {fileURLToPath,pathToFileURL} from 'node:url';
import G from '../home-layout-model.js';
import {createHomeLayoutStore} from '../lib/services/home-layout-store.js';
import {reconcileSave} from '../home3d/display-policy.mjs';
import {devicePresentations} from '../home3d/device-presentation.mjs';
import * as THREE from '../vendor/three/three.module.min.js';
const root=fileURLToPath(new URL('..',import.meta.url));
const room=(id='synthetic_floor_room')=>({id,name:'虚构房间',spaceId:null,x:0,z:0,rotation:0,height:2.7,color:'#445566',points:[{x:-3,z:-2},{x:3,z:-2},{x:3,z:2},{x:-3,z:2}],openings:[]});
const layout=()=>G.validate({...G.empty(),rooms:[room(),{...room('synthetic_other_floor'),x:8}]});
const selection={type:'room',id:'synthetic_floor_room'};
const strip=s=>s.replace(/^import[\s\S]*?;\n/gm,'').replace('export class Home3DApp','class Home3DApp').replace('export class FlatScene','class FlatScene');
const appContext=vm.createContext({HomeLayout:G,reconcileSave,structuredClone,console});
vm.runInContext(strip(fs.readFileSync(path.join(root,'home3d/app.mjs'),'utf8'))+'\nglobalThis.App=Home3DApp;',appContext);
function appFixture(){
 const inputs=[],messages=[],initial=layout(),app=Object.assign(Object.create(appContext.App.prototype),{layout:initial,saved:structuredClone(initial),selected:selection,edit:true,busy:false,pendingProperties:false,undo:[],redo:[],propertyValues:new Map(),el:()=>({querySelectorAll:()=>inputs,querySelector:()=>null}),render(){},renderButtons(){},status:(message,error)=>messages.push({message,error}),scene:{setDraft(){}}});
 return{app,inputs,messages};
}
function input(key,value){return{dataset:{prop:key},value,type:'text',checkValidity:()=>true};}

test('legacy layouts keep optional decoration absent, and material defaults follow the existing room purpose',()=>{
 const original=layout();assert.deepEqual(G.validate(JSON.parse(JSON.stringify(original))),original);assert.equal(original.rooms[0].decor,undefined);
 assert.equal(G.floorAppearance(original.rooms[0]).finish,'oak');assert.equal(G.floorAppearance({...original.rooms[0],name:'虚构厨房'}).finish,'stone');
 for(const option of G.floorCatalog){const next=G.updateProperty(original,selection,'decor.floor',option.id);assert.ok(/^#[a-f0-9]{6}$/.test(G.floorAppearance(next.rooms[0]).color));}
});
test('floor tint is per-room, survives JSON roundtrip and material change, and reset restores the material original',()=>{
 const initial=layout();let next=G.updateProperty(initial,selection,'decor.floor','walnut');next=G.updateProperty(next,selection,'decor.floorColor','#DAAB74');
 assert.equal(next.rooms[0].decor.floorColor,'#daab74');assert.deepEqual(next.rooms[1],initial.rooms[1]);assert.deepEqual(initial,layout());
 next=G.updateProperty(next,selection,'decor.floor','tile');assert.equal(G.floorAppearance(next.rooms[0]).color,'#daab74');
 next=G.validate(JSON.parse(JSON.stringify(next)));next=G.updateProperty(next,selection,'decor.floorColor',null);assert.equal(next.rooms[0].decor.floorColor,undefined);assert.equal(G.floorAppearance(next.rooms[0]).color,'#e7e0d2');
 const clean=G.updateProperty(layout(),selection,'decor.floorColor','#123456');assert.ok(clean.rooms[0].decor);assert.equal(G.updateProperty(clean,selection,'decor.floorColor',null).rooms[0].decor,undefined);
});
test('changing one floor preserves manual furniture, device transforms, openings and other room materials',()=>{
 const source=layout();source.rooms[0].decor={kind:'none',items:[{id:'synthetic_sofa',model:'sofa',x:0,z:0,rotation:17,scale:1,color:'#91abcd'}]};
 source.rooms[0].openings=[{type:'door',wall:0,offset:.5,width:.8}];
 source.devices=[{entityId:'light.synthetic_floor',roomId:selection.id,x:1,z:1,y:2,rotation:37}];
 const initial=G.validate(source),next=G.updateProperty(G.updateProperty(initial,selection,'decor.floor','stone'),selection,'decor.floorColor','#112233');
 assert.deepEqual(next.rooms[0].decor.items,initial.rooms[0].decor.items);assert.deepEqual(next.devices,initial.devices);assert.deepEqual(next.rooms[0].points,initial.rooms[0].points);assert.deepEqual(next.rooms[0].openings,initial.rooms[0].openings);assert.deepEqual(next.rooms[1],initial.rooms[1]);
});
test('invalid colors and materials reject atomically without altering furniture, geometry or the source layout',()=>{
 const initial=layout(),before=JSON.stringify(initial);
 for(const bad of ['#fff','red','url(invalid)','<invalid>',1,{},''])assert.throws(()=>G.updateProperty(initial,selection,'decor.floorColor',bad),/地板颜色/);
 for(const bad of ['invalid',{},1])assert.throws(()=>G.updateProperty(initial,selection,'decor.floor',bad),/地板材质/);
 assert.equal(JSON.stringify(initial),before);
});
test('real property apply, undo, redo and store reload preserve both floor edits without any device command',async t=>{
 const{app,inputs}=appFixture();inputs.push(input('decor.floor','tile'),input('decor.floorColor','#8cc4de'));app.pendingProperties=true;
 assert.equal(app.applyProperties(),true);assert.equal(app.layout.rooms[0].decor.floor,'tile');assert.equal(app.layout.rooms[0].decor.floorColor,'#8cc4de');
 app.history(-1);assert.equal(app.layout.rooms[0].decor,undefined);app.history(1);assert.equal(app.layout.rooms[0].decor.floorColor,'#8cc4de');
 const dataDir=fs.mkdtempSync(path.join(os.tmpdir(),'synthetic-floor-store-'));t.after(()=>fs.rmSync(dataDir,{recursive:true,force:true}));const store=createHomeLayoutStore({dataDir});store.load();let writes=0;
 app.api=async(url,options)=>{assert.equal(url,'/api/home3d/layout');assert.equal(options.method,'PUT');writes++;const payload=JSON.parse(options.body);return store.save(payload.layout,payload.revision);};
 await app.save();assert.equal(writes,1);const loaded=createHomeLayoutStore({dataDir});loaded.load();assert.equal(loaded.get().rooms[0].decor.floorColor,'#8cc4de');assert.equal(loaded.get().rooms[0].decor.floor,'tile');assert.deepEqual(loaded.get().rooms[1],app.layout.rooms[1]);
});
test('invalid floor form keeps pending input and draft; a failed save keeps the editable floor draft',async()=>{
 const{app,inputs}=appFixture();inputs.push(input('decor.floorColor','url(invalid)'));app.pendingProperties=true;const before=JSON.stringify(app.layout);
 assert.equal(app.applyProperties(),false);assert.equal(app.pendingProperties,true);assert.equal(inputs[0].value,'url(invalid)');assert.equal(JSON.stringify(app.layout),before);assert.equal(app.undo.length,0);
 inputs[0].value='#124466';assert.equal(app.applyProperties(),true);app.api=async()=>{throw Error('synthetic save unavailable');};await app.save();assert.equal(app.layout.rooms[0].decor.floorColor,'#124466');assert.equal(app.saved.rooms[0].decor,undefined);assert.equal(app.busy,false);
});

const moduleDir=fs.mkdtempSync(path.join(os.tmpdir(),'synthetic-floor-objects-'));
let objectSource=fs.readFileSync(path.join(root,'home3d/objects.mjs'),'utf8').replace(/(from\s+["'])([^"']+)(["'])/g,(_all,a,spec,b)=>a+(spec.startsWith('/vendor/')?pathToFileURL(path.join(root,spec.slice(1))).href:spec.startsWith('.')?pathToFileURL(path.resolve(root,'home3d',spec)).href:spec)+b);
fs.writeFileSync(path.join(moduleDir,'objects.mjs'),objectSource);const objects=await import(pathToFileURL(path.join(moduleDir,'objects.mjs')));test.after(()=>fs.rmSync(moduleDir,{recursive:true,force:true}));
function recordingCanvas(){const fills=[],strokes=[];const c={globalAlpha:1,fillRect(){fills.push(this.fillStyle)},stroke(){strokes.push(this.strokeStyle)},beginPath(){},moveTo(){},lineTo(){},bezierCurveTo(){}};return{width:0,height:0,getContext:()=>c,fills,strokes};}
test('every floor material keeps custom picker color as texture base with neutral SRGB material rather than multiplying tint',()=>{
 const oldDocument=globalThis.document,oldLayout=globalThis.HomeLayout;globalThis.HomeLayout=G;let canvas;globalThis.document={createElement:()=>canvas=recordingCanvas()};
 try{for(const floor of ['oak','walnut','stone','tile','plain']){const r={...room(),decor:{floor,floorColor:'#90abce'}};const mat=objects.floorMaterial(r);assert.equal(canvas.fills[0],'#90abce',floor);assert.equal(mat.color.getHexString(),'ffffff');assert.equal(mat.map.colorSpace,THREE.SRGBColorSpace);assert.equal(mat.map.image,canvas);if(floor==='plain')assert.equal(canvas.strokes.length,0);mat.map.dispose();mat.dispose();}}
 finally{globalThis.document=oldDocument;globalThis.HomeLayout=oldLayout;}
});
test('reconstruction texture cannot overwrite a user selected floor color, and legacy texture remains intact',()=>{
 const oldDocument=globalThis.document,oldLayout=globalThis.HomeLayout;globalThis.HomeLayout=G;let canvas;globalThis.document={createElement:()=>canvas=recordingCanvas()};
 try{const legacy=objects.floorMaterial({...room(),decor:{floor:'walnut'}});assert.ok(canvas.fills.slice(1,2).every(color=>color.slice(1).match(/../g).every((channel,i)=>Math.abs(parseInt(channel,16)-parseInt(canvas.fills[0].slice(1).match(/../g)[i],16))<=5)));legacy.map.dispose();legacy.dispose();const custom=objects.floorMaterial({...room(),decor:{floor:'tile',floorColor:'#abcd12',reconstruction:{items:[]}}});assert.ok(canvas.fills.every(color=>color==='#abcd12'));custom.map.dispose();custom.dispose();}
 finally{globalThis.document=oldDocument;globalThis.HomeLayout=oldLayout;}
});
test('actual compatibility draw uses the same opaque floor base and omits pattern for plain material',()=>{
 const fills=[],strokes=[],ctx=new Proxy({fill(){fills.push(this.fillStyle)},fillRect(){},stroke(){strokes.push(this.strokeStyle)}},{get(target,key){return key in target?target[key]:()=>{}},set(target,key,value){target[key]=value;return true;}});
 const context=vm.createContext({HomeLayout:G,devicePresentations:()=>new Map(),devicePixelRatio:1,document:{hidden:false}});vm.runInContext(strip(fs.readFileSync(path.join(root,'home3d/flat-scene.mjs'),'utf8'))+'\nglobalThis.Flat=FlatScene;',context);
 const flat=Object.assign(Object.create(context.Flat.prototype),{active:true,ctx,layout:G.updateProperty(G.updateProperty(layout(),selection,'decor.floor','plain'),selection,'decor.floorColor','#ace146'),catalog:{devices:[]},host:{clientWidth:390,clientHeight:600},scale:30,center:{x:0,z:0},draft:[],cb:{},project:p=>({x:p.x*30+150,y:p.z*30+250})});
 flat.draw();assert.equal(fills[0],'#ace146');assert.equal(fills[1],G.floorAppearance(flat.layout.rooms[1]).color);assert.ok(strokes.includes('#00000018'));
});

test('textured compatibility floors redraw each closed room border rather than stroking the final pattern line',()=>{
 const strokes=[],states=[];let current=[];
 const ctx={setTransform(){},fillRect(){},fill(){},clip(){},beginPath(){current=[]},moveTo(x,y){current.push(['M',x,y])},lineTo(x,y){current.push(['L',x,y])},closePath(){current.push(['Z'])},
  save(){states.push({strokeStyle:this.strokeStyle,lineWidth:this.lineWidth})},restore(){Object.assign(this,states.pop())},stroke(){strokes.push({color:this.strokeStyle,path:current.map(row=>[...row])})}};
 const context=vm.createContext({HomeLayout:G,devicePresentations,devicePixelRatio:1,document:{hidden:false}});
 vm.runInContext(strip(fs.readFileSync(path.join(root,'home3d/flat-scene.mjs'),'utf8'))+'\nglobalThis.Flat=FlatScene;',context);
 const source=layout();source.rooms[0].points=[{x:-3,z:-2},{x:3,z:-2},{x:3,z:0},{x:1,z:0},{x:1,z:2},{x:-3,z:2}];
 source.rooms[0].decor={floor:'walnut'};source.rooms[1].decor={floor:'tile'};
 const flat=Object.assign(Object.create(context.Flat.prototype),{active:true,ctx,layout:source,catalog:{devices:[]},host:{clientWidth:390,clientHeight:600},scale:30,center:{x:0,z:0},draft:[],selected:selection,cb:{},project:p=>({x:p.x*30+150,y:p.z*30+250})});
 flat.draw();const borders=strokes.filter(row=>['#7af1d0','#aac5d4'].includes(row.color));
 assert.equal(borders.length,2);assert.ok(strokes.some(row=>row.color==='#00000018'));
 for(let index=0;index<source.rooms.length;index++){
  const r=source.rooms[index],expected=r.points.map((point,i)=>{const p=flat.project(G.localToWorld(r,point));return[i?'L':'M',p.x,p.y]});expected.push(['Z']);
  assert.deepEqual(borders[index].path,expected,'outline must match the whole closed polygon after clipped pattern drawing');
 }
 assert.equal(states.length,0);
});
