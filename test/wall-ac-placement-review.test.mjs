import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import {pathToFileURL} from 'node:url';
import Layout from '../home-layout-model.js';
import * as Presentation from '../home3d/device-presentation.mjs';
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'synthetic-wall-ac-review-'));
for(const name of ['objects','model-placement']) {
 let source=fs.readFileSync(new URL('../home3d/'+name+'.mjs',import.meta.url),'utf8').replaceAll("'./chaise-sofa.mjs'",JSON.stringify(new URL('../home3d/chaise-sofa.mjs',import.meta.url).href)).replaceAll("'./angled-sofa.mjs'",JSON.stringify(new URL('../home3d/angled-sofa.mjs',import.meta.url).href)).replaceAll("'./media-wall.mjs'",JSON.stringify(new URL('../home3d/media-wall.mjs',import.meta.url).href)).replaceAll("'./soft-furnishings.mjs'",JSON.stringify(new URL('../home3d/soft-furnishings.mjs',import.meta.url).href)).replaceAll("'./decorative-lights.mjs'",JSON.stringify(new URL('../home3d/decorative-lights.mjs',import.meta.url).href)).replaceAll("'./lighting.mjs'",JSON.stringify(new URL('../home3d/lighting.mjs',import.meta.url).href)).replaceAll("'./bedroom-furnishings.mjs'",JSON.stringify(new URL('../home3d/bedroom-furnishings.mjs',import.meta.url).href)).replaceAll("'./utility-cabinet.mjs'",JSON.stringify(new URL('../home3d/utility-cabinet.mjs',import.meta.url).href)).replaceAll("'./central-air.mjs'",JSON.stringify(new URL('../home3d/central-air.mjs',import.meta.url).href)).replaceAll("'./display-cabinet.mjs'",JSON.stringify(new URL('../home3d/display-cabinet.mjs',import.meta.url).href)).replaceAll("'./laundry-furnishings.mjs'",JSON.stringify(new URL('../home3d/laundry-furnishings.mjs',import.meta.url).href)).replaceAll("'./drying-rack.mjs'",JSON.stringify(new URL('../home3d/drying-rack.mjs',import.meta.url).href)).replaceAll("'./television-screen.mjs'",JSON.stringify(new URL('../home3d/television-screen.mjs',import.meta.url).href)).replaceAll("'../home-appearance-model.js'",JSON.stringify(new URL('../home-appearance-model.js',import.meta.url).href)).replaceAll("'../home-layout-model.js'",JSON.stringify(new URL('../home-layout-model.js',import.meta.url).href)).replaceAll("'../home-device-identity.js'",JSON.stringify(new URL('../home-device-identity.js',import.meta.url).href)).replaceAll("'./device-visual-motion.mjs'",JSON.stringify(new URL('../home3d/device-visual-motion.mjs',import.meta.url).href));
 source=source.replace(/(from\s+["'])([^"']+)(["'])/g,(_all,a,spec,b)=>a+(['./objects.mjs','./model-placement.mjs'].includes(spec)?spec:spec.startsWith('/vendor/')?new URL('..'+spec,import.meta.url).href:spec.startsWith('.')?new URL(spec,new URL('../home3d/'+name+'.mjs',import.meta.url)).href:spec)+b);
 source=source.replaceAll("'./bed-surface-support.mjs'",JSON.stringify(new URL('../home3d/bed-surface-support.mjs',import.meta.url).href)).replaceAll("'./window-opening-metrics.mjs'",JSON.stringify(new URL('../home3d/window-opening-metrics.mjs',import.meta.url).href)).replaceAll('"/vendor/three/three.module.min.js"',JSON.stringify(new URL('../vendor/three/three.module.min.js',import.meta.url).href))
 .replaceAll("'../vendor/three/three.module.min.js'",JSON.stringify(new URL('../vendor/three/three.module.min.js',import.meta.url).href))
 .replaceAll("'./device-presentation.mjs'",JSON.stringify(new URL('../home3d/device-presentation.mjs',import.meta.url).href))
 .replaceAll("'./cover-state.mjs'",JSON.stringify(new URL('../home3d/cover-state.mjs',import.meta.url).href));
 fs.writeFileSync(path.join(dir,name+'.mjs'),source);
}
const previousLayout=globalThis.HomeLayout;globalThis.HomeLayout=Layout;
const Models=await import(pathToFileURL(path.join(dir,'model-placement.mjs')));
const Objects=await import(pathToFileURL(path.join(dir,'objects.mjs')));
const source=fs.readFileSync(new URL('../home3d/object-dialog.mjs',import.meta.url),'utf8').replace(/^import[^\n]*;\n/gm,'').replace('export class ObjectDialog','class ObjectDialog').replace('export function suggestedDevicePlacement','function suggestedDevicePlacement');
const context=vm.createContext({HomeLayout:Layout,...Presentation,...Models,...Objects});
vm.runInContext(source+'\nglobalThis.placeDevice=suggestedDevicePlacement;globalThis.placementMessage=devicePlacementMessage;',context);
const place=(...args)=>context.placeDevice(...args);
test.after(()=>{fs.rmSync(dir,{recursive:true,force:true});globalThis.HomeLayout=previousLayout;});
const room=(height=2.7,points=[{x:-3,z:-2},{x:3,z:-2},{x:3,z:2},{x:-3,z:2}])=>({id:'synthetic-wall-room',name:'演示房间',spaceId:null,x:8,z:-5,rotation:37,height,color:'#445566',points,openings:[],decor:{kind:'none',items:[]}});
const ac={entity_id:'climate.synthetic_wall_unit',state:'cool',attributes:{friendly_name:'演示空调',hvac_modes:['off','cool'],supported_features:1}};
const layout=r=>({...Layout.empty(),rooms:[r],devices:[],hiddenDevices:[]});
const plain=value=>JSON.parse(JSON.stringify(value));
const box=p=>{const d=Presentation.deviceModelDimensions(p,{entity:ac});return {x:p.x,z:p.z,rotation:p.rotation,width:d.width,depth:d.depth,bottom:p.y+d.bottom,top:p.y+d.top};};
function distanceToWall(p,points){return Math.min(...points.map((a,i)=>{const b=points[(i+1)%points.length],dx=b.x-a.x,dz=b.z-a.z,t=Math.max(0,Math.min(1,((p.x-a.x)*dx+(p.z-a.z)*dz)/(dx*dx+dz*dz)));return Math.hypot(p.x-a.x-t*dx,p.z-a.z-t*dz)}));}
test('new wall AC uses a high in-room wall position across rectangular and irregular rooms without changing source or HA',()=>{
 for(const r of [room(),room(2.1),room(2.7,[{x:-3,z:-2},{x:3,z:-2},{x:3,z:0},{x:1,z:0},{x:1,z:2},{x:-3,z:2}])]){
  const l=layout(r),catalog={devices:[ac]},before=JSON.stringify({l,catalog}),result=place(l,r,ac,catalog,{x:0,z:-1});
  assert.equal(result.markerOnly,false);assert.ok(result.placement.y>1.5);assert.ok(box(result.placement).top<=r.height-.1);assert.ok(distanceToWall(result.placement,r.points)<.4);assert.ok(Presentation.footprintInRoom(box(result.placement),r));assert.equal(result.placement.entityId,ac.entity_id);assert.equal(JSON.stringify({l,catalog}),before);
 }
});
test('explicit saved height including zero and custom rotation remain authoritative',()=>{
 for(const y of [0,.35,1.6]){
  const r=room(),l=layout(r),saved={y,rotation:37,name:'演示已校正',featured:false,appearance:{type:'climate',style:'standard',material:'default',color:'#aabbcc',axisScale:{x:1.1,y:1,z:1}}};
  const result=place(l,r,ac,{devices:[ac]},{x:0,z:0},saved);
  for(const k of ['y','rotation','name','featured'])assert.equal(result.placement[k],saved[k]);assert.deepEqual(plain(result.placement.appearance),saved.appearance);assert.equal(result.placement.x,0);assert.equal(result.placement.z,0);
 }
});
test('tower AC is floor-standing and does not inherit wall AC elevation or orientation',()=>{
 const r=room(),l=layout(r),saved={appearance:{type:'climate',style:'tower',material:'default'}};
 const result=place(l,r,ac,{devices:[ac]},{x:1,z:0},saved);assert.equal(result.placement.y,0);assert.equal(result.placement.x,1);assert.equal(result.placement.z,0);assert.equal(result.placement.rotation,0);assert.equal(result.markerOnly,false);assert.equal(box(result.placement).bottom,0);
});
const appSource=fs.readFileSync(new URL('../home3d/app.mjs',import.meta.url),'utf8');
const method=appSource.slice(appSource.indexOf('  repositionDevice(wallMount = false) {'),appSource.indexOf('  async openAddObject(',appSource.indexOf('  repositionDevice(wallMount = false) {')));
assert.ok(method.includes('suggestedDevicePlacement'));
vm.runInContext(`class RepairHarness {${method}};globalThis.RepairHarness=RepairHarness;`,context);
function harness(current,entity=ac){const r=room(),l=layout(r);l.devices=[current];return Object.assign(new context.RepairHarness(),{active:true,edit:true,busy:false,drawing:false,pendingProperties:false,selected:{type:'device',id:current.entityId},layout:l,catalog:{devices:[entity]},commit(next,message){this.layout=next;this.message=message;return true},status(message,error){this.error=message;this.isError=error}});}
test('explicit wall repair excludes the old body, preserves association and appearance, and changes only display placement',()=>{
 const old={entityId:ac.entity_id,roomId:'synthetic-wall-room',x:0,z:0,y:.35,rotation:37,appearance:{type:'climate',style:'standard',material:'default',color:'#aabbcc'},name:'演示空调',nameSource:'custom',featured:true,inferredPosition:true},h=harness(old),before=JSON.stringify(old);
 assert.equal(h.repositionDevice(true),true);const next=h.layout.devices[0];assert.ok(next.y>1.5);assert.ok(distanceToWall(next,h.layout.rooms[0].points)<.4);for(const k of ['entityId','roomId','name','nameSource','featured','inferredPosition'])assert.equal(next[k],old[k]);assert.deepEqual(plain(next.appearance),old.appearance);assert.match(h.message,/壁挂.*可撤销/);assert.equal(JSON.stringify(old),before);
});
test('wall repair refuses a tower unit and leaves its saved placement intact',()=>{
 const old={entityId:ac.entity_id,roomId:'synthetic-wall-room',x:1,z:0,y:0,rotation:12,appearance:{type:'climate',style:'tower',material:'default'}},h=harness(old),before=JSON.stringify(h.layout);
 assert.equal(h.repositionDevice(true),false);assert.equal(JSON.stringify(h.layout),before);assert.match(h.error,/只有壁挂空调/);
});
test('height stepping clamps full lamp and AC bodies without changing identity, color or independent scale',()=>{
 for(const [id,appearance] of [['light.synthetic_lamp',{type:'light',style:'ceiling',material:'default'}],['light.synthetic_lamp',{type:'light',style:'floor',material:'default'}],[ac.entity_id,{type:'climate',style:'standard',material:'default',color:'#aabbcc',axisScale:{x:1.2,y:1.3,z:.9}}],[ac.entity_id,{type:'climate',style:'tower',material:'default'}]]){
  const p={entityId:id,roomId:'synthetic-wall-room',x:0,z:0,y:1,rotation:37,appearance},entity={entity_id:id,state:'on',attributes:{}},r=room(),before=JSON.stringify(p),d=Presentation.deviceModelDimensions(p,{entity});
  const lower=Presentation.deviceHeightStep(p,entity,r,-100),upper=Presentation.deviceHeightStep(p,entity,r,100);
  assert.ok(lower>=0&&lower+d.bottom>=-1e-9);assert.ok(upper+d.top<=r.height+1e-9);assert.ok(upper>=lower);assert.equal(JSON.stringify(p),before);
 }
 const ceiling={entityId:'light.synthetic_ceiling',y:.8,appearance:{type:'light',style:'ceiling',material:'default'}};assert.equal(Presentation.deviceHeightStep(ceiling,{entity_id:ceiling.entityId},room(1),.1),.9);
 const huge={...ceiling,appearance:{type:'light',style:'floor',material:'default',axisScale:{y:3}}};assert.throws(()=>Presentation.deviceHeightStep(huge,{entity_id:huge.entityId},room(),.1),/模型高于空间/);assert.throws(()=>Presentation.deviceHeightStep(ceiling,{entity_id:ceiling.entityId},room(),NaN),/安装高度无效/);
});
const heightMethod=appSource.slice(appSource.indexOf('  adjustDeviceHeight(delta) {'),appSource.indexOf('  repositionDevice(',appSource.indexOf('  adjustDeviceHeight(delta) {')));
assert.ok(heightMethod.includes('deviceHeightStep'));
vm.runInContext(`class HeightHarness extends RepairHarness {${heightMethod}};globalThis.HeightHarness=HeightHarness;`,context);
test('actual height UI method only commits editable display height and refuses view/busy modes',()=>{
 const p={entityId:ac.entity_id,roomId:'synthetic-wall-room',x:0,z:0,y:1,rotation:37,appearance:{type:'climate',style:'standard',material:'default',color:'#aabbcc'}},base=harness(p),h=Object.assign(new context.HeightHarness(),base),before=JSON.stringify(h.layout);
 h.edit=false;assert.equal(h.adjustDeviceHeight(.1),false);assert.equal(JSON.stringify(h.layout),before);h.edit=true;h.busy=true;assert.equal(h.adjustDeviceHeight(.1),false);assert.equal(JSON.stringify(h.layout),before);h.busy=false;
 assert.equal(h.adjustDeviceHeight(.1),true);assert.equal(h.layout.devices[0].y,1.1);for(const k of ['entityId','roomId','x','z','rotation'])assert.equal(h.layout.devices[0][k],p[k]);assert.deepEqual(plain(h.layout.devices[0].appearance),p.appearance);assert.match(h.message,/安装高度.*可撤销/);assert.equal(p.y,1);
});
