import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import * as THREE from '../vendor/three/three.module.min.js';
import Layout from '../home-layout-model.js';
import * as Lighting from '../home3d/lighting.mjs';
import {lightEditorMarkup, bindLightEditor} from '../home3d/light-editor.mjs';
import {reconcileSave} from '../home3d/display-policy.mjs';
globalThis.HomeLayout = Layout;

const settings = {type:'downlight',range:2.4,intensity:1.25,direction:137,tilt:25};
function fixture(domain='light') {
  const layout=Layout.validate({...Layout.empty(), rooms:[{id:'synthetic-light-room',name:'Synthetic room',spaceId:'synthetic-area',
    x:0,z:0,height:3,rotation:0,color:'#445566',points:[{x:-3,z:-3},{x:3,z:-3},{x:3,z:3},{x:-3,z:3}],
    openings:[],decor:{kind:'none',items:[]}}],devices:[{entityId:domain+'.synthetic_light',roomId:'synthetic-light-room',x:0,z:0,y:2.5,rotation:37.25}]}),
    device={entity_id:domain+'.synthetic_light',state:'off',space:{id:'synthetic-area'},attributes:{friendly_name:'Synthetic ceiling light'}};
  return {layout,device,placement:layout.devices[0],selected:{type:'device',id:device.entity_id}};
}

test('legacy layouts keep lighting unset while partial visual settings survive save and restore without moving devices', () => {
  const f=fixture(), before=structuredClone(f.layout);
  assert.equal(Object.hasOwn(f.placement,'lighting'),false);
  let next=Layout.updateProperty(f.layout,f.selected,'lighting.range',settings.range);
  next=Layout.updateProperty(next,f.selected,'lighting.type',settings.type);
  const restored=Layout.validate(JSON.parse(JSON.stringify(next)));
  assert.deepEqual(restored.devices[0].lighting,{range:2.4,type:'downlight'});
  for(const key of ['entityId','roomId','x','z','y','rotation'])assert.equal(restored.devices[0][key],f.placement[key]);
  assert.deepEqual(f.layout,before);
  const reset=Layout.updateProperty(restored,f.selected,'lighting',null);
  assert.equal(Object.hasOwn(reset.devices[0],'lighting'),false);
});

test('the existing property, undo and save path stores display settings without persisting an active preview', async () => {
  const source=fs.readFileSync(new URL('../home3d/app.mjs',import.meta.url),'utf8').replace(/^import[\s\S]*?;\n/gm,'').replace('export class Home3DApp','class Home3DApp'),
    context=vm.createContext({HomeLayout:Layout,console,structuredClone,reconcileSave,JSON});vm.runInContext(source+'\nglobalThis.App=Home3DApp;',context);
  const f=fixture(),app=Object.create(context.App.prototype),input={dataset:{prop:'lighting.range'},type:'range',value:'3.5',checkValidity:()=>true};
  Object.assign(app,{layout:f.layout,saved:structuredClone(f.layout),selected:f.selected,edit:true,active:true,busy:false,undo:[],redo:[],pendingProperties:true,
    propertyValues:new Map(),lightPreviewId:f.device.entity_id,catalog:{devices:[f.device]},
    el:()=>({querySelectorAll:()=>[input],querySelector:()=>null}),render(){},renderButtons(){},status(){},scene:{setDraft(){},setLightingPreview(){return true;}}});
  const originalDevice=JSON.stringify(f.device);let writes=0,saved;
  app.api=async(url,options)=>{assert.equal(url,'/api/home3d/layout');assert.equal(options.method,'PUT');writes++;
    saved=Layout.validate({...JSON.parse(options.body).layout,revision:1});return saved;};
  assert.equal(app.applyProperties(),true);assert.equal(writes,0);assert.equal(app.layout.devices[0].lighting.range,3.5);
  app.history(-1);assert.equal(app.layout.devices[0].lighting,undefined);
  app.history(1);assert.equal(app.layout.devices[0].lighting.range,3.5);
  await app.save();assert.equal(writes,1);
  assert.deepEqual(saved.devices[0].lighting,{range:3.5});assert.equal(JSON.stringify(f.device),originalDevice);
  assert.equal(JSON.stringify(saved).includes('preview'),false);
});

test('light settings reject non-finite values, oversized beams, unknown fields and persistent simulation state', () => {
  const f=fixture();
  for(const patch of [{range:.29},{range:8.01},{range:NaN},{intensity:Infinity},{intensity:-.01},{intensity:2.01},
    {direction:-1},{direction:360},{tilt:70.01},{type:'constructor'},{type:'script'},{preview:true},{on:true},{state:'on'},
    {brightness:255},{beamAngle:90},{shadow:true}]) {
    const draft=structuredClone(f.layout);draft.devices[0].lighting=patch;
    assert.throws(()=>Layout.validate(draft),JSON.stringify(patch));
  }
  for(const value of [null,[],new Date(),Object.create({range:1})]) {
    const draft=structuredClone(f.layout);draft.devices[0].lighting=value;assert.throws(()=>Layout.validate(draft));
  }
});

test('appearance cannot turn a switch into an actual light or acquire light editing fields', () => {
  const f=fixture('switch');f.placement.appearance={model:'ceiling_light'};
  const draft=structuredClone(f.layout);draft.devices[0].lighting=settings;
  assert.throws(()=>Layout.validate(draft));
  assert.equal(lightEditorMarkup({device:f.device,placement:f.placement}), '');
  assert.equal(Lighting.roomLighting(f.layout,{devices:[{...f.device,state:'on'}]})[0].on,false);
});

test('display settings cannot illuminate actual OFF, unknown, unavailable or cached offline ON lights', () => {
  const f=fixture();f.placement.lighting={...settings,intensity:2};
  for(const device of [{...f.device,state:'off'},{...f.device,state:'unknown'},{...f.device,state:'unavailable'},
    {...f.device,state:'on',available:false}]) {
    const before=JSON.stringify({layout:f.layout,device});
    const result=Lighting.roomLighting(f.layout,{devices:[device]})[0];
    assert.equal(result.on,false,String(device.state));
    assert.equal(result.lights.length,0,String(device.state));
    assert.equal(JSON.stringify({layout:f.layout,device}),before);
  }
});

test('resolved editor defaults are bounded, explicit and read-only', () => {
  const f=fixture(),before=JSON.stringify(f);
  const defaults=Lighting.lightEditorSettings(f.device,f.placement);
  assert.ok(Layout.lightingTypes.includes(defaults.type));
  for(const [key,min,max] of [['range',.3,8],['intensity',0,2],['direction',0,359],['tilt',0,70]])
    assert.ok(Number.isFinite(defaults[key])&&defaults[key]>=min&&defaults[key]<=max,key);
  assert.equal(JSON.stringify(f),before);
  f.placement.lighting=settings;
  for(const [key,value] of Object.entries(settings))assert.equal(Lighting.lightEditorSettings(f.device,f.placement)[key],value);
});

function lightHarness({lowPower=false}={}) {
  const f=fixture(),scene=new THREE.Scene(),group=new THREE.Group(),floor=new THREE.Mesh(new THREE.PlaneGeometry(6,6),
    new THREE.MeshStandardMaterial({color:'#ffffff'}));floor.userData.roomSurface=true;group.add(floor);
  const effects=new Lighting.RoomLighting(THREE,scene,Layout,{reduced:true,lowPower});
  const nodes=new Map([[f.placement.roomId,group]]);
  return {...f,scene,group,floor,effects,nodes,dispose(){effects.dispose();floor.geometry.dispose();floor.material.dispose();}};
}

test('the visual editor retains a fixed light/shadow budget even with many configured lamps', () => {
  for(const lowPower of [false,true]) {
    const f=lightHarness({lowPower});
    try {
      const count=f.effects.slots.length,shadows=f.effects.slots.filter(light=>light.castShadow).length;
      for(let i=0;i<80;i++)f.layout.devices.push({...f.placement,entityId:'light.synthetic_extra_'+i,lighting:{...settings,range:8,intensity:2}});
      const devices=f.layout.devices.map(p=>({...f.device,entity_id:p.entityId,state:'on'}));
      f.effects.sync(f.layout,{devices},f.nodes);f.effects.tick(.1);
      assert.equal(f.effects.slots.length,count);assert.ok(count<=(lowPower?3:6));
      assert.ok(f.effects.slots.filter(light=>light.castShadow).length<=shadows);
      assert.ok(shadows<=(lowPower?0:2));
      for(const slot of f.effects.slots)assert.ok(Number.isFinite(slot.material.opacity)&&slot.material.opacity>=0&&slot.material.opacity<=1);
    } finally {f.dispose();}
  }
});

test('different room illumination cannot overwrite a shared original furniture material', () => {
  const f=lightHarness(),other={...structuredClone(f.layout.rooms[0]),id:'synthetic-other-room',spaceId:'synthetic-other-area',x:8};
  const material=new THREE.MeshStandardMaterial({color:'#ffffff'}),first=new THREE.Mesh(new THREE.BoxGeometry(),material),
    second=new THREE.Mesh(new THREE.BoxGeometry(),material),secondGroup=new THREE.Group();
  f.group.add(first);secondGroup.add(second);f.layout.rooms.push(other);f.nodes.set(other.id,secondGroup);
  try {
    f.effects.sync(f.layout,{devices:[{...f.device,state:'on'}, {...f.device,entity_id:'light.synthetic_other',state:'off',space:{id:other.spaceId}}]},f.nodes);
    f.effects.tick(.1);
    assert.equal(material.color.getHexString(),'ffffff','shared model template stays untouched');
    assert.notEqual(first.material,second.material,'room lighting owns its material effects');
    assert.notEqual(first.material.color.getHexString(),second.material.color.getHexString());
  } finally {f.dispose();first.geometry.dispose();second.geometry.dispose();material.dispose();}
});

test('large angled footprints stay within a concave room instead of spilling into its notch', () => {
  const f=lightHarness();f.layout.rooms[0].points=[{x:-3,z:-3},{x:3,z:-3},{x:3,z:-1},{x:-1,z:-1},{x:-1,z:3},{x:-3,z:3}];
  Object.assign(f.placement,{x:-2,z:-2,lighting:{...settings,range:8,intensity:2,direction:135,tilt:70}});
  try {
    f.effects.sync(f.layout,{devices:[{...f.device,state:'on'}]},f.nodes);f.effects.tick(.1);
    const slots=f.effects.slots.filter(slot=>slot.visible);assert.equal(slots.length,1);
    const positions=slots[0].geometry.getAttribute('position');assert.ok(positions.count>0&&positions.count<13000);
    for(let i=0;i<positions.count;i+=3) {
      const center={x:(positions.getX(i)+positions.getX(i+1)+positions.getX(i+2))/3,
        z:(positions.getZ(i)+positions.getZ(i+1)+positions.getZ(i+2))/3};
      assert.equal(Layout.inside(center,f.layout.rooms[0].points),true);
    }
    assert.equal(slots[0].userData.roomId,f.placement.roomId);
    f.effects.dispose();assert.ok(f.effects.slots.every(slot=>slot.parent===null));
  } finally {f.dispose();}
});

function editorDom({valid=true,allowed=true}={}) {
  const feedback={textContent:'',dataset:{}},button={attrs:{},setAttribute(key,value){this.attrs[key]=value;},getAttribute(key){return this.attrs[key]??null;}},reset={};
  const output={textContent:'2米'},input={type:'range',value:'2',dataset:{lightRange:'range'}};
  const section={querySelector:selector=>selector==='[data-light-status]'?feedback:selector==='[data-light-preview]'?button:
    selector==='[data-light-reset]'?reset:selector.includes('data-light-output')?output:null,
    querySelectorAll:()=>[input]},root={querySelector:()=>section};
  const calls={apply:0,preview:[],reset:0};
  bindLightEditor({root,apply(){calls.apply++;return valid;},preview(value){calls.preview.push(value);return allowed;},reset(){calls.reset++;}});
  return {root,section,input,output,feedback,button,reset,calls};
}

test('range input changes only the form output until confirmed, and invalid form cannot start preview or reset', () => {
  const f=editorDom();f.input.value='3.5';f.input.oninput();
  assert.equal(f.output.textContent,'3.5米');assert.equal(f.calls.apply,0);assert.equal(f.calls.preview.length,0);
  f.input.onchange();assert.equal(f.calls.apply,1);
  const invalid=editorDom({valid:false});invalid.button.onclick();invalid.reset.onclick();
  assert.equal(invalid.calls.preview.length,0);assert.equal(invalid.calls.reset,0);
  assert.equal(invalid.feedback.dataset.error,'true');
});

test('preview toggles only through the injected visual callback and a rejected preview remains inactive', () => {
  const f=editorDom();f.button.onclick();f.button.onclick();
  assert.deepEqual(f.calls.preview,[true,false]);assert.equal(f.button.attrs['aria-pressed'],'false');
  assert.match(f.feedback.textContent,/实际状态/);
  const rejected=editorDom({allowed:false});rejected.button.onclick();
  assert.notEqual(rejected.button.attrs['aria-pressed'],'true');assert.equal(rejected.feedback.dataset.error,'true');
  f.button.setAttribute('aria-pressed','false');f.button.onclick();
  assert.equal(f.calls.preview.at(-1),true,'an external lifecycle clear cannot leave the preview toggle reversed');
});

test('editor labels distinguish actual OFF and simulation without adding a device execution control', () => {
  const f=fixture(),actual=lightEditorMarkup({device:f.device,placement:f.placement}),
    simulated=lightEditorMarkup({device:f.device,placement:f.placement,previewActive:true});
  assert.match(actual,/实际灯光已关闭/);assert.match(simulated,/正在预览/);assert.match(simulated,/不操作设备/);
  assert.equal(/data-device-action|data-control|data-light-on|data-service/.test(actual),false);
});

test('scene rejects non-editing, foreign selection and unavailable light previews without modifying actual facts', () => {
  const source=fs.readFileSync(new URL('../home3d/scene.mjs',import.meta.url),'utf8').replace(/^import[\s\S]*?;\n/gm,'').replace('export class HomeScene','class HomeScene');
  const context=vm.createContext({HomeLayout:Layout,THREE,console});vm.runInContext(source+'\nglobalThis.Scene=HomeScene;',context);
  for(const mode of ['readonly','foreign','unavailable','switch']) {
    const f=fixture(mode==='switch'?'switch':'light'),scene=Object.create(context.Scene.prototype);
    const before=JSON.stringify({layout:f.layout,device:f.device});
    const effects=new Lighting.RoomLighting(THREE,new THREE.Scene(),Layout,{reduced:true});
    effects.sync(f.layout,{devices:[{...f.device,...(mode==='unavailable'?{available:false}:{})}]},new Map());
    Object.assign(scene,{layout:f.layout,catalog:{devices:[{...f.device,...(mode==='unavailable'?{available:false}:{})}]},
      edit:mode!=='readonly',active:true,selected:mode==='foreign'?{type:'device',id:'light.synthetic_foreign'}:f.selected,
      roomLighting:effects});
    assert.equal(scene.setLightingPreview(f.device.entity_id),false,mode);
    assert.equal(effects.previewId,null,mode);effects.dispose();
    assert.equal(JSON.stringify({layout:f.layout,device:f.device}),before);
  }
});

test('a valid OFF light previews only visually and clears on selection, hiding and source loss', () => {
  const source=fs.readFileSync(new URL('../home3d/scene.mjs',import.meta.url),'utf8').replace(/^import[\s\S]*?;\n/gm,'').replace('export class HomeScene','class HomeScene'),
    context=vm.createContext({HomeLayout:Layout,THREE,console});vm.runInContext(source+'\nglobalThis.Scene=HomeScene;',context);
  const f=lightHarness(),scene=Object.create(context.Scene.prototype),before=JSON.stringify({layout:f.layout,device:f.device});
  f.effects.sync(f.layout,{devices:[f.device]},f.nodes);
  Object.assign(scene,{layout:f.layout,catalog:{devices:[f.device]},edit:true,active:true,selected:f.selected,
    roomLighting:f.effects,outline:new THREE.Group()});
  try {
    assert.equal(scene.setLightingPreview(f.device.entity_id),true);f.effects.tick(.1);
    assert.ok(f.effects.slots.some(slot=>slot.visible&&slot.userData.preview));
    assert.equal(JSON.stringify({layout:f.layout,device:f.device}),before);
    assert.equal(Lighting.roomLighting(f.layout,{devices:[f.device]})[0].on,false);
    scene.setSelection(null);assert.equal(f.effects.previewId,null);
    scene.selected=f.selected;assert.equal(scene.setLightingPreview(f.device.entity_id),true);
    Object.assign(scene,{setGuides(){},controls:{mouseButtons:{}},grid:{},setTop(){},setLayout(){}});
    scene.setEdit(false);assert.equal(f.effects.previewId,null);
    scene.edit=true;assert.equal(scene.setLightingPreview(f.device.entity_id),true);
    scene.setActive(false);assert.equal(f.effects.previewId,null);
    scene.active=true;assert.equal(scene.setLightingPreview(f.device.entity_id),true);
    f.effects.sync(f.layout,{devices:[{...f.device,state:'unavailable'}]},f.nodes);
    assert.equal(f.effects.previewId,null);
    assert.equal(JSON.stringify(f.layout).includes('preview'),false);
  } finally {f.dispose();}
});
