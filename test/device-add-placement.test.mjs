import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import {pathToFileURL} from 'node:url';
import Layout from '../home-layout-model.js';
import * as Presentation from '../home3d/device-presentation.mjs';
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'synthetic-device-add-'));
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
const room=()=>({id:'synthetic-room',name:'演示空间',spaceId:null,x:8,z:-5,rotation:37,height:2.7,color:'#445566',points:[{x:-3,z:-3},{x:3,z:-3},{x:3,z:3},{x:-3,z:3}],openings:[],decor:{kind:'none',items:[]}});
const tv={entity_id:'media_player.synthetic_display',state:'off',attributes:{device_class:'tv'}};
const catalog={devices:[tv]};
const layout=r=>({...Layout.empty(),rooms:[r],devices:[],hiddenDevices:[]});
const box=(p,e=tv)=>{const d=Presentation.deviceModelDimensions(p,{entity:e});return {x:p.x,z:p.z,rotation:p.rotation,width:d.width,depth:d.depth,bottom:p.y+d.bottom,top:p.y+d.top};};

test('empty-space device add preserves the chosen local point and does not mutate HA or the source',()=>{
 const l=layout(room()),before=JSON.stringify({l,catalog}),p=place(l,l.rooms[0],tv,catalog,{x:1,z:-1});
 assert.equal(p.markerOnly,false);assert.equal(p.adjusted,false);assert.equal(p.placement.x,1);assert.equal(p.placement.z,-1);
 assert.equal(p.placement.entityId,tv.entity_id);assert.equal(p.placement.featured,true);assert.equal('inferredPosition'in p.placement,false);assert.equal(JSON.stringify({l,catalog}),before);
});
test('a colliding new device finds a nearby physical location without moving an existing device',()=>{
 const l=layout(room());l.devices.push({entityId:'fan.synthetic_fan',roomId:l.rooms[0].id,x:0,z:0,y:.35,rotation:0});
 const before=JSON.stringify(l),p=place(l,l.rooms[0],tv,catalog,{x:0,z:0});assert.equal(p.markerOnly,false);assert.equal(p.adjusted,true);assert.ok(Math.hypot(p.placement.x,p.placement.z)<=2);
 assert.equal(Presentation.footprintsOverlap(box(p.placement),box(l.devices[0],{entity_id:'fan.synthetic_fan'})),false);assert.equal(JSON.stringify(l),before);
});
test('manual furniture is measured once and the new screen avoids its rendered parts',()=>{
 const r=room();r.decor.items=[{id:'synthetic-sofa',model:'sofa',x:0,z:0,rotation:37,scale:1}];const l=layout(r),before=JSON.stringify(l),p=place(l,r,tv,catalog,{x:0,z:0});
 assert.equal(p.markerOnly,false);assert.equal(p.adjusted,true);const group=Objects.furnishingObject(r);
 try {for(const part of Models.objectPartFootprints(group.children[0]))assert.equal(Presentation.footprintsOverlap({...box(p.placement),width:box(p.placement).width+.04,depth:box(p.placement).depth+.04},part),false);}
 finally {Objects.disposeTree(group);}assert.equal(JSON.stringify(l),before);
});
test('near-wall placement respects rotated device bounds rather than putting part of a screen outside',()=>{
 const r=room(),l=layout(r),saved={appearance:{model:'media_player',color:'#aabbcc',axisScale:{x:1.2,y:.9,z:1}},rotation:43,y:.7,name:'演示屏幕',featured:false,inferredPosition:true};
 const p=place(l,r,tv,catalog,{x:2.95,z:0},saved);assert.equal(p.markerOnly,false);assert.equal(p.adjusted,true);assert.ok(Presentation.footprintInRoom(box(p.placement),r));
 assert.deepEqual(JSON.parse(JSON.stringify(p.placement.appearance)),saved.appearance);for(const k of ['rotation','y','name','featured','inferredPosition'])assert.equal(p.placement[k],saved[k]);
});
test('door approach areas remain clear for manually added devices',()=>{
 const r=room();r.openings=[{type:'door',wall:0,offset:.5,width:1}];const l=layout(r),p=place(l,r,tv,catalog,{x:0,z:-2.7});
 assert.equal(p.markerOnly,false);assert.equal(p.adjusted,true);for(const door of Models.doorClearances(r))assert.equal(Presentation.footprintsOverlap(box(p.placement),door),false);
});
test('a crowded room keeps an editable draft position and explains marker fallback',()=>{
 const r=room();r.decor.items=[{id:'synthetic-large-sofa',model:'sofa',x:0,z:0,rotation:0,scale:1,axisScale:{x:10,y:1,z:10}}];const l=layout(r),p=place(l,r,tv,catalog,{x:0,z:0});
 assert.equal(p.markerOnly,true);assert.equal(p.adjusted,false);assert.equal(p.placement.x,0);assert.equal(p.placement.z,0);assert.equal(p.placement.entityId,tv.entity_id);assert.match(context.placementMessage(p),/仅显示标记.*调整位置或尺寸/);
});
test('hidden furniture does not block placement',()=>{
 const r=room();r.decor.items=[{id:'synthetic-hidden-sofa',model:'sofa',x:0,z:0,rotation:0,scale:1,hidden:true}];const l=layout(r),p=place(l,r,tv,catalog,{x:0,z:0});assert.equal(p.adjusted,false);assert.equal(p.markerOnly,false);
});
