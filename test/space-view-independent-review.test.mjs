import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import * as THREE from '../vendor/three/three.module.min.js';
const source=fs.readFileSync(new URL('../home3d/scene.mjs',import.meta.url),'utf8');
const method=source.slice(source.indexOf('  scaleCameraForView('),source.indexOf('  setLayout(',source.indexOf('  scaleCameraForView(')));
const scope=vm.createContext({});vm.runInContext('class Scene{'+method+'}\nthis.Scene=Scene;',scope);
test('camera browse emphasis is idempotent, preserves anisotropic metres and restores editing exactly',()=>{
 const scene=new scope.Scene(),axis={x:1.4,y:.8,z:2};
 const camera={userData:{physicalDisplay:'camera',modelRoot:new THREE.Group(),axisScale:axis}};
 const before=JSON.stringify(axis);scene.edit=false;
 for(let i=0;i<20;i++)scene.scaleCameraForView(camera);
 assert.ok(camera.userData.modelRoot.scale.toArray().every((v,i)=>Math.abs(v-[4.9,2.8,7][i])<1e-12));
 scene.edit=true;scene.scaleCameraForView(camera);assert.deepEqual(camera.userData.modelRoot.scale.toArray(),[1.4,.8,2]);
 assert.equal(JSON.stringify(axis),before);
 scene.edit=false;scene.scaleCameraForView(camera);assert.ok(camera.userData.modelRoot.scale.toArray().every((v,i)=>Math.abs(v-[4.9,2.8,7][i])<1e-12));
});
test('camera emphasis never enlarges non-camera devices, compact locators or stored placement',()=>{
 const scene=new scope.Scene();scene.edit=false;
 const ordinary={userData:{physicalDisplay:'light',modelRoot:new THREE.Group(),axisScale:{x:2,y:3,z:4}}};
 ordinary.userData.modelRoot.scale.set(2,3,4);scene.scaleCameraForView(ordinary);assert.deepEqual(ordinary.userData.modelRoot.scale.toArray(),[2,3,4]);
 const marker={userData:{physicalDisplay:'camera'}},before=JSON.stringify(marker);scene.scaleCameraForView(marker);assert.equal(JSON.stringify(marker),before);
 // Both creation paths must use the same projection instead of repeatedly multiplying a prior scale.
 assert.match(source,/this\.scaleCameraForView\(object\);/);assert.match(source,/this\.scaleCameraForView\(next\);/);
});

const Navigation=(await import('../family-navigation.js')).default;
const {RoomScanView}=await import('../home3d/room-scan.mjs');
function navFixture(t){
 const old=globalThis.window;globalThis.window=new EventTarget();t.after(()=>{globalThis.window=old;});
 const element=()=>({dataset:{},attributes:{},children:[],classList:{toggle(){}},setAttribute(k,v){this.attributes[k]=v;},replaceChildren(...rows){this.children=rows;}});
 const choose=element(),notice=element(),tools=element(),buttons=['plan','devices','live','photo'].map(view=>Object.assign(element(),{dataset:{familyView:view}}));
 const tasks=['overview','space'].map(homeSection=>Object.assign(element(),{dataset:{homeSection}}));
 const navNode=element();navNode.querySelector=s=>({'[data-family-space]':choose,'[data-family-notice]':notice,'[data-family-space-tools]':tools}[s]);navNode.querySelectorAll=s=>s==='[data-family-view]'?buttons:tasks;
 const doc={documentElement:{dataset:{view:'home3d'}},createElement:tag=>tag==='section'?navNode:element()};let state={roomId:'fiction-room',spaceId:'fiction-area',view:'live'},requests=[];
 const nav=Navigation.create({document:doc,read:()=>state,write:v=>state=v,spaces:()=>[{id:'fiction-area',name:'虚构空间'}],activate:page=>{doc.documentElement.dataset.view=page;nav.sync(page);},renderDevices(){},spaceOf:()=>null});
 nav.sync('home3d');window.addEventListener('homesense-family-request',event=>requests.push(event));
 const announce=detail=>window.dispatchEvent(new CustomEvent('homesense-family-selection',{detail:{spaceId:'fiction-area',roomId:'fiction-room',...detail}}));
 return {nav,buttons,requests,announce,state:()=>state};
}
test('secondary scan never leaves the camera tab falsely pressed or persists scan as a primary view',t=>{
 const f=navFixture(t);f.announce({view:'scan'});
 assert.ok(f.buttons.every(b=>b.attributes['aria-pressed']==='false'));
 assert.equal(f.state().view,'live');
 window.dispatchEvent(new CustomEvent('homesense-family-model',{detail:{rooms:[{id:'fiction-room',spaceId:'fiction-area',name:'虚构空间'}],placements:[]}}));
 assert.equal(f.requests.length,0,'background model update must not reopen the prior camera view');
 assert.equal(f.nav.openView('live'),true);
 assert.equal(f.buttons.find(b=>b.dataset.familyView==='live').attributes['aria-pressed'],'true');
 assert.equal(f.requests.at(-1).detail.view,'live');
});
test('rejected camera navigation preserves secondary scan state until an explicit allowed request',t=>{
 const f=navFixture(t);f.announce({view:'scan'});
 const block=e=>e.preventDefault();window.addEventListener('homesense-family-request',block);
 assert.equal(f.nav.openView('photo'),false);assert.ok(f.buttons.every(b=>b.attributes['aria-pressed']==='false'));
 assert.equal(f.state().view,'live');window.removeEventListener('homesense-family-request',block);
 assert.equal(f.nav.openView('photo'),true);assert.equal(f.state().view,'photo');
 assert.equal(f.buttons.find(b=>b.dataset.familyView==='photo').attributes['aria-pressed'],'true');
});
test('empty and failed scan states expose status without an empty canvas or unusable panorama action',async t=>{
 const old=globalThis.document;globalThis.document={hidden:false};t.after(()=>globalThis.document=old);
 for(const failure of [false,true]){
  const nodes=new Map(),view=Object.assign(Object.create(RoomScanView.prototype),{rx:{active:true,mode:'scan',roomId:'fiction'},roomId:'fiction',active:true,sequence:0,host:{hidden:true},q(s){if(!nodes.has(s))nodes.set(s,{hidden:false});return nodes.get(s);},read:async()=>{if(failure)throw Error('fiction offline');return {asset:null};}});
  await view.show('fiction');assert.equal(nodes.get('.rx-scan-stage').hidden,true);assert.equal(nodes.get('[data-scan-fit]').hidden,true);
  assert.ok(nodes.get('[data-scan-status]').textContent.length>0);
  if(failure)assert.equal(nodes.get('[data-scan-retry]').hidden,false);
 }
});
