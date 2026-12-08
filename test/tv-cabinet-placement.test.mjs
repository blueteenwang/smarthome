import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import {pathToFileURL} from 'node:url';
import Layout from '../home-layout-model.js';
import {deviceModelDimensions} from '../home3d/device-presentation.mjs';
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'synthetic-tv-cabinet-'));
for(const name of ['objects','model-placement','device-presentation']){
 let source=fs.readFileSync(new URL('../home3d/'+name+'.mjs',import.meta.url),'utf8').replaceAll("'./chaise-sofa.mjs'",JSON.stringify(new URL('../home3d/chaise-sofa.mjs',import.meta.url).href)).replaceAll("'./angled-sofa.mjs'",JSON.stringify(new URL('../home3d/angled-sofa.mjs',import.meta.url).href)).replaceAll("'./media-wall.mjs'",JSON.stringify(new URL('../home3d/media-wall.mjs',import.meta.url).href)).replaceAll("'./soft-furnishings.mjs'",JSON.stringify(new URL('../home3d/soft-furnishings.mjs',import.meta.url).href)).replaceAll("'./decorative-lights.mjs'",JSON.stringify(new URL('../home3d/decorative-lights.mjs',import.meta.url).href)).replaceAll("'./lighting.mjs'",JSON.stringify(new URL('../home3d/lighting.mjs',import.meta.url).href)).replaceAll("'./bedroom-furnishings.mjs'",JSON.stringify(new URL('../home3d/bedroom-furnishings.mjs',import.meta.url).href)).replaceAll("'./utility-cabinet.mjs'",JSON.stringify(new URL('../home3d/utility-cabinet.mjs',import.meta.url).href)).replaceAll("'./central-air.mjs'",JSON.stringify(new URL('../home3d/central-air.mjs',import.meta.url).href)).replaceAll("'./display-cabinet.mjs'",JSON.stringify(new URL('../home3d/display-cabinet.mjs',import.meta.url).href)).replaceAll("'./laundry-furnishings.mjs'",JSON.stringify(new URL('../home3d/laundry-furnishings.mjs',import.meta.url).href)).replaceAll("'./drying-rack.mjs'",JSON.stringify(new URL('../home3d/drying-rack.mjs',import.meta.url).href)).replaceAll("'./television-screen.mjs'",JSON.stringify(new URL('../home3d/television-screen.mjs',import.meta.url).href)).replaceAll("'../home-appearance-model.js'",JSON.stringify(new URL('../home-appearance-model.js',import.meta.url).href)).replaceAll("'../home-layout-model.js'",JSON.stringify(new URL('../home-layout-model.js',import.meta.url).href)).replaceAll("'../home-device-identity.js'",JSON.stringify(new URL('../home-device-identity.js',import.meta.url).href)).replaceAll("'./device-visual-motion.mjs'",JSON.stringify(new URL('../home3d/device-visual-motion.mjs',import.meta.url).href));
 source=source.replace(/(from\s+["'])([^"']+)(["'])/g,(_all,a,spec,b)=>a+(['./objects.mjs','./model-placement.mjs'].includes(spec)?spec:spec.startsWith('/vendor/')?new URL('..'+spec,import.meta.url).href:spec.startsWith('.')?new URL(spec,new URL('../home3d/'+name+'.mjs',import.meta.url)).href:spec)+b);
 source=source.replaceAll("'./bed-surface-support.mjs'",JSON.stringify(new URL('../home3d/bed-surface-support.mjs',import.meta.url).href)).replaceAll("'./window-opening-metrics.mjs'",JSON.stringify(new URL('../home3d/window-opening-metrics.mjs',import.meta.url).href)).replaceAll('"/vendor/three/three.module.min.js"',JSON.stringify(pathToFileURL(path.resolve('vendor/three/three.module.min.js')).href))
  .replaceAll("'../vendor/three/three.module.min.js'",JSON.stringify(pathToFileURL(path.resolve('vendor/three/three.module.min.js')).href))
  .replaceAll("'./device-presentation.mjs'",JSON.stringify(new URL('../home3d/device-presentation.mjs',import.meta.url).href))
  .replaceAll("'./cover-state.mjs'",JSON.stringify(new URL('../home3d/cover-state.mjs',import.meta.url).href));
 fs.writeFileSync(path.join(dir,name+'.mjs'),source);
}
const {placementOnFurniture,objectFootprint}=await import(pathToFileURL(path.join(dir,'model-placement.mjs')));
const {furnishingObject,deviceObject,disposeTree}=await import(pathToFileURL(path.join(dir,'objects.mjs')));
const THREE=await import('../vendor/three/three.module.min.js');
globalThis.HomeLayout=Layout;
test.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
const room=(extra={})=>({id:'synthetic-room',name:'Synthetic room',x:9,z:-7,rotation:35,height:2.7,points:[{x:-4,z:-4},{x:4,z:-4},{x:4,z:4},{x:-4,z:4}],openings:[],decor:{kind:'none',items:[]},...extra});
const placement=(extra={})=>({entityId:'media_player.synthetic_tv',roomId:'synthetic-room',name:'Synthetic exact TV',x:-2,z:1,y:1.8,rotation:17,inferredPosition:true,featured:true,appearance:{model:'auto',color:'#aabbcc',axisScale:{x:1,y:1,z:1}},...extra});
const entity=(extra={})=>({entity_id:'media_player.synthetic_tv',state:'off',attributes:{device_class:'tv',manufacturer:'Sony'},...extra});
const support=(extra={})=>({id:'synthetic-room::synthetic-cabinet',model:'tvstand',key:'synthetic-cabinet',roomId:'synthetic-room',x:.5,z:-.5,width:1.6,depth:.45,rotation:0,bottom:.12,top:.57,...extra});
const place=(extra={})=>placementOnFurniture({placement:placement(),entity:entity(),room:room(),support:support(),...extra});
const close=(a,b)=>assert.ok(Math.abs(a-b)<1e-5,a+' versus '+b);

test('one-time cabinet placement preserves identity, appearance and uncertainty without mutating inputs',()=>{
 const input={placement:placement(),entity:entity(),room:room(),support:support(),obstacles:[]},before=structuredClone(input),next=placementOnFurniture(input);
 assert.ok(next);assert.notEqual(next,input.placement);close(next.x,input.support.x);close(next.z,input.support.z);close(next.rotation,input.support.rotation);
 const dimensions=deviceModelDimensions(next,{entity:input.entity});assert.ok(next.y+dimensions.bottom>=input.support.top+.004);
 assert.equal(next.inferredPosition,true);assert.equal(next.entityId,input.placement.entityId);assert.equal(next.name,input.placement.name);assert.equal(next.featured,true);assert.deepEqual(next.appearance,{...input.placement.appearance,mount:'stand'});assert.deepEqual(input,before);
 const again=placementOnFurniture({...input,placement:next});assert.deepEqual(again,next,'repeating alignment is idempotent and not a parent binding');
});

test('placing a wall-mounted television on a cabinet restores its stand and measures the complete standing body',()=>{
 const p=placement({appearance:{model:'auto',mount:'wall',color:'#aabbcc',axisScale:{x:1,y:1.3,z:1.1}}}),before=structuredClone(p),s=support();
 const next=place({placement:p,support:s});assert.ok(next);assert.equal(next.appearance.mount,'stand');assert.equal(next.appearance.color,p.appearance.color);assert.deepEqual(next.appearance.axisScale,p.appearance.axisScale);
 const d=deviceModelDimensions(next,{entity:entity()});close(next.y,Math.round((s.top-d.bottom+.005)*1000)/1000);assert.deepEqual(p,before);
 assert.equal(place({placement:p,support:support({depth:.15})}),null,'a thin wall panel fitting does not imply the restored stand fits');
});

test('real rotated and nonuniformly resized cabinet geometry sets room-local center, height and device yaw',()=>{
 for(const rotation of [37.5,-53,90]){
  const r=room();r.decor.items=[{id:'synthetic-cabinet',model:'tvstand',x:1,z:-1,rotation,scale:1.2,axisScale:{x:1.3,y:.8,z:1.1}}];
  const furniture=furnishingObject(r),parent=new THREE.Group();parent.position.set(r.x,0,r.z);parent.rotation.y=-r.rotation*Math.PI/180;parent.add(furniture);
  try{
   const cabinet=furniture.children[0],shape={...objectFootprint(cabinet),id:cabinet.userData.id,model:cabinet.userData.model,key:cabinet.userData.key,roomId:r.id},p=placement({appearance:{model:'auto',axisScale:{x:1.2,y:.7,z:1.1}}});
   const next=place({room:r,support:shape,placement:p});assert.ok(next);close(next.x,shape.x);close(next.z,shape.z);close(next.rotation,-rotation);
   const television=deviceObject(entity(),next),targetParent=new THREE.Group();parent.add(targetParent);targetParent.add(television);
   try{
    close(television.rotation.y,cabinet.rotation.y);television.updateWorldMatrix(true,true);
    const bounds=new THREE.Box3().setFromObject(television.userData.modelRoot),d=deviceModelDimensions(next,{entity:entity()});
    assert.ok(next.y+d.bottom>shape.top);assert.ok(next.y+d.top<r.height);assert.ok(bounds.min.y>shape.top);assert.ok(bounds.max.y<r.height);
   }finally{disposeTree(television);}
  }finally{disposeTree(furniture);}
 }
});

test('a cabinet must support the complete conservatively sized television, not just its center',()=>{
 assert.equal(place({support:support({width:1})}),null);assert.equal(place({support:support({depth:.2})}),null);
 assert.equal(place({placement:placement({appearance:{model:'auto',axisScale:{x:2,y:1,z:1}}})}),null);
 assert.ok(place({placement:placement({appearance:{model:'auto',axisScale:{x:.5,y:1,z:.5}}}),support:support({width:.8,depth:.3})}));
 assert.equal(place({support:support({width:.8,depth:2,rotation:90})}),null,'rotating a narrow cabinet does not make its width sufficient');
});

test('room height, concave boundaries, foreign-room and invalid surface geometry reject safely',()=>{
 assert.equal(place({room:room({height:1})}),null);
 assert.equal(place({support:support({x:3.8})}),null);
 const concave=room({points:[{x:-3,z:-3},{x:3,z:-3},{x:3,z:0},{x:0,z:0},{x:0,z:3},{x:-3,z:3}]});
 assert.equal(place({room:concave,support:support({x:0,z:0})}),null);
 assert.equal(place({support:support({roomId:'synthetic-other-room'})}),null);
 assert.equal(place({support:support({id:'synthetic-other-room::cabinet',roomId:undefined})}),null);
 for(const patch of [{top:NaN},{width:Infinity},{rotation:NaN},{width:0},{bottom:1,top:.5}])assert.equal(place({support:support(patch)}),null);
});

test('existing furniture and devices obstruct the candidate, while the supporting cabinet itself is excluded',()=>{
 const s=support(),next=place({support:s,obstacles:[s]});assert.ok(next);
 const obstacle={id:'synthetic-other',x:s.x,z:s.z,width:.5,depth:.5,rotation:0,bottom:.6,top:2};
 assert.equal(place({obstacles:[obstacle]}),null);assert.ok(place({obstacles:[{...obstacle,x:3}]}));
 assert.ok(place({obstacles:[{...obstacle,id:placement().entityId}]}),'old TV position does not collide with itself');
 assert.equal(place({obstacles:[{...obstacle,width:NaN}]}),null,'invalid collision data cannot establish safe placement');
 assert.ok(place({obstacles:[{...obstacle,roomId:'synthetic-other-room'}]}));
});

test('structured device type and real furniture kind take precedence over names or manufacturer',()=>{
 for(const device_class of ['speaker','receiver'])assert.equal(place({entity:entity({attributes:{device_class,manufacturer:'Sony',friendly_name:'TV'}})}),null);
 assert.equal(place({entity:entity({entity_id:'sensor.synthetic_tv'})}),null);
 assert.equal(place({support:support({model:'sofa',key:'synthetic_console'})}),null);
 assert.equal(place({support:support({model:'sideboard'})}),null);
 assert.equal(place({support:support({model:null,key:'console'})})?.entityId,placement().entityId);
 assert.equal(place({support:support({model:null,key:'living_console'})})?.entityId,placement().entityId);
 assert.equal(place({support:support({model:null,key:'unknown'})}),null);
});

test('actual application cabinet choices exclude hidden, foreign-room and overridden console models and select the nearest first',()=>{
 const appSource=fs.readFileSync('home3d/app.mjs','utf8').replace(/^import[\s\S]*?;\n/gm,'').replace('export class Home3DApp','class Home3DApp');
 const sceneSource=fs.readFileSync('home3d/scene.mjs','utf8'),start=sceneSource.indexOf('  listFurniture(roomId) {'),end=sceneSource.indexOf('  furnitureData(id) {',start);
 assert.ok(start>=0&&end>start);
 const realm=vm.createContext({HomeLayout:Layout});
 vm.runInContext(appSource+'\nglobalThis.App=Home3DApp;',realm);
 vm.runInContext('globalThis.Scene=class {'+sceneSource.slice(start,end)+'}',realm);
 const items=[
  {id:'synthetic-room::far',roomId:'synthetic-room',model:'tvstand',key:'far',x:3,z:0,hidden:false},
  {id:'synthetic-room::near',roomId:'synthetic-room',model:'tvstand',key:'near',x:.3,z:0,hidden:false},
  {id:'synthetic-room::legacy',roomId:'synthetic-room',model:null,key:'living_console',x:1,z:0,hidden:false},
  {id:'synthetic-room::hidden',roomId:'synthetic-room',model:'tvstand',key:'hidden',x:.1,z:0,hidden:true},
  {id:'synthetic-room::override',roomId:'synthetic-room',model:'tv',key:'living_console',x:.2,z:0,hidden:false},
  {id:'synthetic-other-room::foreign',roomId:'synthetic-other-room',model:'tvstand',key:'foreign',x:0,z:0,hidden:false},
 ],before=structuredClone(items);
 const scene=Object.assign(Object.create(realm.Scene.prototype),{
  furnitureNodes:new Map(items.map(item=>[item.id,{userData:{id:item.id,roomId:item.roomId}}])),
  furnitureData:id=>items.find(item=>item.id===id),
 });
 const app=Object.assign(Object.create(realm.App.prototype),{scene});
 const choices=app.televisionSupports(placement({x:0,z:0}));
 assert.deepEqual(Array.from(choices,item=>item.id),['synthetic-room::near','synthetic-room::legacy','synthetic-room::far']);
 assert.deepEqual(items,before);assert.deepEqual(Array.from(app.televisionSupports(placement({roomId:'synthetic-empty-room'}))),[]);
});
