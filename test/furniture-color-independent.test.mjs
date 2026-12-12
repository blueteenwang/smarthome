import * as inspectorTasks from '../home3d/workspace-panels.mjs';
import * as fridgeBinding from '../home3d/fridge-binding.mjs';
import * as lightCircuit from '../home3d/light-circuit.mjs';
import * as FurnitureLibrary from '../home3d/furniture-library.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import {fileURLToPath, pathToFileURL} from 'node:url';
import * as THREE from '../vendor/three/three.module.min.js';
import Layout from '../home-layout-model.js';
import {OwlnestScene, tintOwlnestFurniture} from '../home3d/owlnest-scene.mjs';
import {furnitureSizeMarkup,bindFurnitureSize} from '../home3d/furniture-size-editor.mjs';
import {reconcileSave} from '../home3d/display-policy.mjs';
import {lightEditorMarkup, bindLightEditor} from '../home3d/light-editor.mjs';
const root = fileURLToPath(new URL('..', import.meta.url)), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'synthetic-furniture-color-'));
const sourceFile = path.join(root, 'home3d/objects.mjs');
const source = fs.readFileSync(sourceFile, 'utf8').replace(/(from\s+["'])([^"']+)(["'])/g,
  (_all, before, spec, after) => before + (spec.startsWith('/vendor/') ? pathToFileURL(path.join(root, spec.slice(1))).href
    : spec.startsWith('.') ? pathToFileURL(path.resolve(path.dirname(sourceFile), spec)).href : spec) + after);
fs.writeFileSync(path.join(dir, 'objects.mjs'), source);
const {furnishingObject, tintFurniture, disposeTree} = await import(pathToFileURL(path.join(dir, 'objects.mjs')));
test.after(() => fs.rmSync(dir, {recursive: true, force: true}));
globalThis.HomeLayout = Layout;
const strip = text => text.replace(/^import[\s\S]*?;\n/gm, '').replace('export class Home3DApp', 'class Home3DApp').replace('export class HomeScene', 'class HomeScene');
const context = vm.createContext({...inspectorTasks,...fridgeBinding,...lightCircuit,HomeLayout:{...Layout,validate:value=>Layout.validate(JSON.parse(JSON.stringify(value)))},FurnitureLibrary, structuredClone, console, THREE, reconcileSave, lightEditorMarkup, bindLightEditor, furnitureSizeMarkup, bindFurnitureSize});
vm.runInContext('(()=>{' + strip(fs.readFileSync(path.join(root, 'home3d/scene.mjs'), 'utf8')) + '\nglobalThis.Scene=HomeScene;})();', context);
vm.runInContext('(()=>{' + strip(fs.readFileSync(path.join(root, 'home3d/app.mjs'), 'utf8')) + '\nglobalThis.App=Home3DApp;})();', context);
function room() {return {id: 'synthetic-color-room', name: 'Synthetic room', spaceId: null, x: 0, z: 0,
  height: 3, rotation: 0, color: '#445566', points: [{x:-3,z:-3},{x:3,z:-3},{x:3,z:3},{x:-3,z:3}], openings: [],
  decor: {kind: 'none', items: [{id: 'synthetic_sofa', model: 'sofa', x: 0, z: 0, rotation: 0, scale: 1}]}};}
function colors(object) {const result=[];object.traverse(node => {for(const material of [node.material].flat())
  if(material?.color) result.push('#' + material.color.getHexString());});return result;}
function dataFor(object) {const scene = Object.assign(Object.create(context.Scene.prototype), {furnitureNodes: new Map([[object.userData.id, object]])});
  return scene.furnitureData(object.userData.id);}

test('default furniture color describes actual blue finish without writing an override', () => {
  const r = room(), before = JSON.stringify(r), group = furnishingObject(r), sofa = group.children[0];
  try {
    const data = dataFor(sofa);
    assert.equal(data.color, null);
    assert.equal(data.defaultColor, '#446c70');
    assert.equal(data.effectiveColor, data.defaultColor);
    assert.ok(colors(sofa).includes(data.effectiveColor));
    assert.equal(JSON.stringify(r), before);
  } finally {disposeTree(group);}
});

test('selected procedural finish is exact material color and reset regenerates original finish', () => {
  const r = room(), baseline = furnishingObject(r), initial = dataFor(baseline.children[0]);
  const coloredRoom = structuredClone(r); coloredRoom.decor.items[0].color = '#ff3366';
  const colored = furnishingObject(coloredRoom), loaded = furnishingObject(Layout.validate({...Layout.empty(), rooms:[coloredRoom]}).rooms[0]);
  try {
    for (const group of [colored, loaded]) {
      const data = dataFor(group.children[0]);
      assert.equal(data.defaultColor, initial.defaultColor);
      assert.equal(data.effectiveColor, '#ff3366');
      assert.ok(colors(group.children[0]).includes('#ff3366'));
    }
    delete coloredRoom.decor.items[0].color;
    const reset = furnishingObject(coloredRoom);
    try {assert.equal(dataFor(reset.children[0]).effectiveColor, initial.defaultColor);
      assert.deepEqual(colors(reset.children[0]), colors(baseline.children[0]));}
    finally {disposeTree(reset);}
  } finally {disposeTree(baseline);disposeTree(colored);disposeTree(loaded);}
});

test('dark blue primary upholstery retints exactly while black and metallic trim remain intact', () => {
  const group = new THREE.Group(), body = new THREE.Mesh(new THREE.BoxGeometry(2,.5,1),
    new THREE.MeshStandardMaterial({color: '#14324f', metalness: .03})),
    black = new THREE.Mesh(new THREE.BoxGeometry(.1,.1,.1), new THREE.MeshStandardMaterial({color: '#101010'})),
    metal = new THREE.Mesh(new THREE.BoxGeometry(.1,.1,.1), new THREE.MeshStandardMaterial({color: '#bbbbbb', metalness: .95}));
  metal.material.name = 'metalTrim'; group.add(body, black, metal);
  const originalBody = body.material, originalBlack = black.material, originalMetal = metal.material;
  try {
    tintFurniture(group, '#ee4499');
    assert.equal(body.material.color.getHexString(), 'ee4499');
    assert.equal(black.material.color.getHexString(), '101010');
    assert.equal(metal.material.color.getHexString(), 'bbbbbb');
    assert.equal(originalBody.color.getHexString(), '14324f');
    assert.equal(originalBlack.color.getHexString(), '101010');
    assert.equal(originalMetal.color.getHexString(), 'bbbbbb');
    tintFurniture(group, '#000000'); tintFurniture(group, '#aaddff');
    assert.equal(body.material.color.getHexString(), 'aaddff', 'a dark pick must not permanently freeze finish tinting');
  } finally {disposeTree(group);originalBody.dispose();originalBlack.dispose();originalMetal.dispose();}
});

test('photo-reference dark upholstery keeps its source default while accepting an exact manual finish', () => {
  const r = room(); r.decor = {kind:'none', items:[{id:'observed_0',color:'#dd4488'}], reconstruction:{items:[{
    kind:'sofa',name:'Synthetic dark sofa',color:'#14324f',x:0,z:0,y:0,width:1.8,depth:.8,height:.8,rotation:0,
  }]}};
  const group = furnishingObject(r);
  try {const data = dataFor(group.children[0]);
    assert.equal(data.defaultColor,'#14324f');
    assert.equal(data.effectiveColor,'#dd4488');
    assert.ok(colors(group.children[0]).includes('#dd4488'));}
  finally {disposeTree(group);}
});

test('Owlnest finish uses the same exact selected base color while retaining metal details', () => {
  const group = new THREE.Group(), fabric = new THREE.Mesh(new THREE.BoxGeometry(2,1,1), new THREE.MeshStandardMaterial({color:'#14324f'})),
    trim = new THREE.Mesh(new THREE.BoxGeometry(.1,.1,.1), new THREE.MeshStandardMaterial({color:'#bbbbbb',metalness:.95}));
  fabric.material.name = 'carpetDark'; trim.material.name = 'metalDark'; group.add(fabric, trim);
  try {tintOwlnestFurniture(group, 'sofa', '#bb3377');
    assert.equal(fabric.material.color.getHexString(), 'bb3377');
    assert.equal(trim.material.color.getHexString(), 'bbbbbb');}
  finally {disposeTree(group);}
});

test('asynchronous local model replacement preserves the effective default color even with no explicit override', async () => {
  const r = room(), group = furnishingObject(r), sofa = group.children[0], before = dataFor(sofa);
  let loads = 0;
  const adapter = new OwlnestScene({details:{enabled:false}, setSelection() {}}, disposeTree, {loadModel: async () => {
    loads++; const model = new THREE.Group(), material = new THREE.MeshStandardMaterial({color:'#cc99aa'});
    material.name = 'carpetWarm'; model.add(new THREE.Mesh(new THREE.BoxGeometry(1,1,1), material)); return model;
  }});
  adapter.modelCount = 0;
  try {adapter.furniture(r, group); await adapter.settled();
    assert.equal(loads, 1);
    assert.equal(dataFor(sofa).effectiveColor, before.effectiveColor);
    assert.ok(colors(sofa).includes(before.effectiveColor));}
  finally {adapter.dispose();disposeTree(group);}
});

function appFixture() {
  const layout = Layout.validate({...Layout.empty(), rooms:[room()]}), app = Object.create(context.App.prototype), nodes = new Map();
  const reset = {listeners:{}, addEventListener(event, handler) {this.listeners[event]=handler;}};
  const body = {dataset:{},html:'', fields:[], get innerHTML(){return this.html;}, set innerHTML(value){this.html=value;
    const color= /data-prop="color" type="color" value="([^"]+)"/.exec(value)?.[1];
    this.fields=color?[{dataset:{prop:'color'},type:'color',value:color,checkValidity:()=>true,
      matches:selector=>selector==='[data-prop]'||selector.includes('input[type=color]')}]:[];},
    querySelectorAll(selector){return selector==='[data-prop]'?this.fields:[];},
    querySelector(selector){if(selector==='[data-reset-furniture-color]')return reset;
      if(selector==='[data-prop="color"]')return this.fields[0];return null;}};
  const metadata = () => {const saved=app.layout.rooms[0].decor.items[0];return {id:'synthetic-color-room::synthetic_sofa',
    label:'Synthetic sofa',model:'sofa',x:0,z:0,rotation:0,scale:1,color:saved.color||null,
    defaultColor:'#446c70',effectiveColor:saved.color||'#446c70'};};
  Object.assign(app,{syncRoomCardPanel(){},syncRoomPowerIcons(){},layout,saved:structuredClone(layout),edit:true,busy:false,active:true,
    selected:{type:'furniture',id:'synthetic-color-room::synthetic_sofa'},catalog:{devices:[],spaces:[]},undo:[],redo:[],pendingProperties:false,
    el:id=>id==='properties'?body:nodes.get(id)||nodes.set(id,{dataset:{},querySelector:()=>null}).get(id),render(){},renderButtons(){},status(){},bindDeviceList(){},
    scene:{furnitureData:metadata,furnitureFits:()=>true,setDraft(){}}});
  return {app,body,reset};
}

test('opening the real inspector shows the model default and never stores its displayed fallback', () => {
  const {app,body}=appFixture(), before=JSON.stringify(app.layout);
  app.renderProperties();
  assert.equal(body.fields[0].value,'#446c70');
  assert.match(body.innerHTML,/模型默认主体颜色/);
  assert.equal(JSON.stringify(app.layout),before);
  assert.equal(app.undo.length,0);
  assert.equal(app.applyProperties(),true);
  assert.equal(JSON.stringify(app.layout),before);
});

test('native picker commits on change, supports undo/save/reload/reset, and emits no device commands', async () => {
  const {app,body,reset}=appFixture(); let writes=0,saved;
  app.api=async(url,options)=>{assert.equal(url,'/api/home3d/layout');assert.equal(options.method,'PUT');writes++;
    saved=Layout.validate({...JSON.parse(options.body).layout,revision:1});return saved;};
  app.renderProperties(); const input=body.fields[0];input.value='#cc4477';
  body.oninput({target:input});
  assert.equal(app.layout.rooms[0].decor.items[0].color,undefined);
  assert.equal(writes,0);assert.equal(app.undo.length,0);
  body.onchange({target:input});
  assert.equal(app.layout.rooms[0].decor.items[0].color,'#cc4477');assert.equal(writes,0);assert.equal(app.undo.length,1);
  app.history(-1);assert.equal(app.layout.rooms[0].decor.items[0].color,undefined);
  app.history(1);assert.equal(app.layout.rooms[0].decor.items[0].color,'#cc4477');
  await app.save();assert.equal(writes,1);assert.equal(saved.rooms[0].decor.items[0].color,'#cc4477');
  app.renderProperties();reset.listeners.click();
  assert.equal(app.layout.rooms[0].decor.items[0].color,undefined);assert.equal(writes,1);
  app.history(-1);assert.equal(app.layout.rooms[0].decor.items[0].color,'#cc4477');assert.equal(writes,1);
});

test('cancelling native color selection leaves the original layout and undo history untouched', () => {
  const {app,body}=appFixture(), before=JSON.stringify(app.layout);
  app.api=()=>{throw Error('color selection must not send any request');};
  app.renderProperties();const input=body.fields[0], original=input.value;
  input.value='#dd4488';body.oninput({target:input});
  assert.equal(JSON.stringify(app.layout),before);assert.equal(app.undo.length,0);
  input.value=original;body.oninput({target:input});
  assert.equal(app.pendingProperties,false);
  assert.equal(JSON.stringify(app.layout),before);assert.equal(app.undo.length,0);
});
