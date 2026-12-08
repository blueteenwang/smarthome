import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import {pathToFileURL} from 'node:url';
import * as THREE from '../vendor/three/three.module.min.js';
import Layout from '../home-layout-model.js';
import * as Library from '../home3d/furniture-library.mjs';
import {OwlnestScene} from '../home3d/owlnest-scene.mjs';
import {reconcileSave} from '../home3d/display-policy.mjs';

globalThis.HomeLayout=Layout;
const root=path.resolve(new URL('..',import.meta.url).pathname),dir=fs.mkdtempSync(path.join(os.tmpdir(),'synthetic-chaise-review-'));
for(const name of fs.readdirSync(path.join(root,'home3d')).filter(name=>name.endsWith('.mjs'))){
 const text=fs.readFileSync(path.join(root,'home3d',name),'utf8').replace(/(from\s+["'])([^"']+)(["'])/g,(_all,a,spec,b)=>a+(spec.startsWith('/vendor/')?new URL('..'+spec,import.meta.url).href:spec.startsWith('../')?new URL(spec,import.meta.url).href:spec.startsWith('./')&&!(true)?new URL('../home3d/'+spec.slice(2),import.meta.url).href:spec)+b).replaceAll("'../home-appearance-model.js'",JSON.stringify(new URL('../home-appearance-model.js',import.meta.url).href)).replaceAll("'../home-layout-model.js'",JSON.stringify(new URL('../home-layout-model.js',import.meta.url).href)).replaceAll("'../home-device-identity.js'",JSON.stringify(new URL('../home-device-identity.js',import.meta.url).href)).replace(/(['"])(\/vendor\/[^'"]+|\.\.\/vendor\/[^'"]+)\1/g,(_match,_quote,url)=>JSON.stringify(pathToFileURL(path.resolve(root,url.startsWith('/')?'.'+url:'home3d/'+url)).href));
 fs.writeFileSync(path.join(dir,name),text);
}
const {furnishingObject,disposeTree}=await import(pathToFileURL(path.join(dir,'objects.mjs')));
const {objectFootprint}=await import(pathToFileURL(path.join(dir,'model-placement.mjs')));
const {CHAISE_SOFA,createChaiseSofa}=await import(pathToFileURL(path.join(dir,'chaise-sofa.mjs')));
test.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-5,`${a} ≈ ${b}`);
const appearance=side=>({type:'sofa',style:'chaise_'+side,material:'fabric'});
function fixture(side,extra={}){
 const room={id:'synthetic-chaise-review',name:'示例空间',spaceId:null,x:0,z:0,rotation:0,height:4,color:'#445566',points:[{x:-8,z:-8},{x:8,z:-8},{x:8,z:8},{x:-8,z:8}],openings:[],decor:{kind:'none',items:[{id:'sofa',appearance:appearance(side),x:.4,z:-.7,rotation:37,scale:1.137,...extra}]}};
 const layout=Layout.validate({...Layout.empty(),rooms:[room]}),group=furnishingObject(layout.rooms[0]);
 return {layout,group,node:group.children[0]};
}
function vertices(group,mirror=false){
 group.updateMatrixWorld(true);const result=[];
 group.traverse(mesh=>{if(!mesh.isMesh)return;const p=mesh.geometry.attributes.position;
  for(let i=0;i<p.count;i++){const v=new THREE.Vector3().fromBufferAttribute(p,i).applyMatrix4(mesh.matrixWorld);result.push([mirror?-v.x:v.x,v.y,v.z].map(x=>Math.round(x*1e5)).join(','));}});
 return result.sort();
}
test('both chaise styles share the sofa card and all add/edit choices',()=>{
 const sofa=Library.appearanceCatalog('furniture').filter(row=>row.id==='sofa');assert.equal(sofa.length,1);
 for(const side of ['left','right']){
  assert.ok(sofa[0].styles.some(row=>row.id==='chaise_'+side));
  for(const opts of [{},{attribute:'data-library-appearance',prefix:'',includeType:false}])assert.match(Library.appearanceEditor('furniture',appearance(side),opts),new RegExp(`value="chaise_${side}" selected`));
 }
});
test('actual left and right meshes mirror exactly and match declared metre dimensions',()=>{
 const left=createChaiseSofa(THREE,{side:'left'}),right=createChaiseSofa(THREE,{side:'right'});
 try{assert.deepEqual(vertices(left,true),vertices(right));assert.notDeepEqual(vertices(left),vertices(right));
  for(const node of [left,right]){const b=new THREE.Box3().setFromObject(node),s=b.getSize(new THREE.Vector3());near(s.x,CHAISE_SOFA.width);near(s.z,CHAISE_SOFA.depth);near(s.y,CHAISE_SOFA.height);near(b.min.y,0);}
 }finally{disposeTree(left);disposeTree(right);}
});
test('generic size, angle and color overrides apply to both chaise meshes with dark feet preserved',()=>{
 for(const side of ['left','right']){
  const f=fixture(side,{axisScale:{x:1.3,y:.8,z:.7},color:'#ee4499'});
  try{const p=objectFootprint(f.node);near(p.width,CHAISE_SOFA.width*1.137*1.3);near(p.depth,CHAISE_SOFA.depth*1.137*.7);near(p.top-p.bottom,CHAISE_SOFA.height*1.137*.8);near(f.node.rotation.y,-37*Math.PI/180);near(f.node.position.x,.4);near(f.node.position.z,-.7);
   const colors=[];f.node.traverse(mesh=>{if(mesh.isMesh&&mesh.material.color)colors.push(mesh.material.color.getHexString());});assert.ok(colors.includes('ee4499'));assert.ok(colors.some(color=>color!=='ee4499'),'feet keep their dark finish');assert.equal(f.node.userData.effectiveColor,'#ee4499');
   f.node.traverse(mesh=>{if(!/^fabric_chaise/.test(mesh.material?.name||''))return;
    assert.equal(mesh.material.color.getHexString(),'ee4499');assert.equal(mesh.material.sheenColor.getHexString(),'ee4499');const shader={vertexShader:'#include <common>\n#include <begin_vertex>',fragmentShader:'#include <common>\n#include <roughnessmap_fragment>'};mesh.material.onBeforeCompile(shader);assert.match(shader.fragmentShader,/clothPhase/);assert.doesNotMatch(shader.fragmentShader,/diffuseColor/);
   });
  }finally{disposeTree(f.group);}
 }
});
test('ordinary chaise style edits use the existing layout save endpoint without creating a scheme',async()=>{
 const source=fs.readFileSync(path.join(root,'home3d/app.mjs'),'utf8'),method=source.slice(source.indexOf('  async save() {'),source.indexOf('  async reload() {'));
 const save=vm.runInNewContext('({'+method+'}).save',{G:{validate:input=>Layout.validate(JSON.parse(JSON.stringify(input)))},reconcileSave,clone:structuredClone});
 const f=fixture('left');try{
  const original=f.layout,calls=[],app={layout:Layout.updateProperty(original,{type:'furniture',id:'synthetic-chaise-review::sofa'},'appearance.style','chaise_right'),saved:original,dirty:true,busy:false,newSchemeDraft:false,pendingProperties:false,active:false,
   layoutSchemes:{saveAs:()=>assert.fail('plain style edit must retain the active scheme')},renderButtons(){},status(){},api:async(url,options)=>{calls.push({url,options});return {...JSON.parse(options.body).layout,revision:original.revision+1};}};
  await save.call(app);assert.equal(calls.length,1);assert.equal(calls[0].url,'/api/home3d/layout');assert.equal(calls[0].options.method,'PUT');assert.equal(app.saved.rooms[0].decor.items[0].appearance.style,'chaise_right');assert.equal(app.newSchemeDraft,false);
 }finally{disposeTree(f.group);}
});
test('legacy sofas retain transforms and finish across style edits and canonical save/reload',()=>{
 const f=fixture('left',{color:'#aabbcc',axisScale:{x:1.3,y:.8,z:.7}});
 try{const legacy=Layout.Appearance.toLegacyLayout(f.layout);legacy.rooms[0].decor.items[0].model='sofa';delete legacy.rooms[0].decor.items[0].appearance;
  const original=Layout.validate(legacy),before=JSON.stringify(original),selection={type:'furniture',id:'synthetic-chaise-review::sofa'};
  for(const style of ['chaise_left','chaise_right','standard']){
   const edited=Layout.updateProperty(original,selection,'appearance.style',style),saved=Layout.validate(JSON.parse(JSON.stringify(edited))),item=saved.rooms[0].decor.items[0];
   assert.equal(item.appearance.style,style);assert.equal(item.appearance.material,'fabric');for(const key of ['id','x','z','rotation','scale','color'])assert.equal(item[key],original.rooms[0].decor.items[0][key]);assert.deepEqual(item.axisScale,original.rooms[0].decor.items[0].axisScale);
  }assert.equal(JSON.stringify(original),before);
 }finally{disposeTree(f.group);}
});
test('local GLB enhancement never replaces chaise geometry with a standard sofa',async()=>{
 for(const side of ['left','right']){
  const f=fixture(side),before=vertices(f.node);let loads=0;
  const adapter=new OwlnestScene({details:{enabled:false},setSelection(){}},disposeTree,{loadModel:async()=>{loads++;return new THREE.Group();}});adapter.modelCount=0;
  try{adapter.furniture(f.layout.rooms[0],f.group);await adapter.settled();assert.equal(loads,0);assert.deepEqual(vertices(f.node),before);}
  finally{adapter.dispose();disposeTree(f.group);}
 }
});
