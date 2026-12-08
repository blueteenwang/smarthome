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
const root=path.resolve(new URL('..',import.meta.url).pathname),dir=fs.mkdtempSync(path.join(os.tmpdir(),'synthetic-angled-review-'));
for(const name of fs.readdirSync(path.join(root,'home3d')).filter(name=>name.endsWith('.mjs'))){
 const text=fs.readFileSync(path.join(root,'home3d',name),'utf8').replace(/(from\s+["'])([^"']+)(["'])/g,(_all,a,spec,b)=>a+(spec.startsWith('/vendor/')?new URL('..'+spec,import.meta.url).href:spec.startsWith('../')?new URL(spec,import.meta.url).href:spec.startsWith('./')&&!(true)?new URL('../home3d/'+spec.slice(2),import.meta.url).href:spec)+b).replaceAll("'../home-appearance-model.js'",JSON.stringify(new URL('../home-appearance-model.js',import.meta.url).href)).replaceAll("'../home-layout-model.js'",JSON.stringify(new URL('../home-layout-model.js',import.meta.url).href)).replaceAll("'../home-device-identity.js'",JSON.stringify(new URL('../home-device-identity.js',import.meta.url).href)).replace(/(['"])(\/vendor\/[^'"]+|\.\.\/vendor\/[^'"]+)\1/g,(_match,_quote,url)=>JSON.stringify(pathToFileURL(path.resolve(root,url.startsWith('/')?'.'+url:'home3d/'+url)).href));
 fs.writeFileSync(path.join(dir,name),text);
}
const {furnishingObject,disposeTree}=await import(pathToFileURL(path.join(dir,'objects.mjs')));
const {objectFootprint,placementForModel,placementForModelAt}=await import(pathToFileURL(path.join(dir,'model-placement.mjs')));
const {ANGLED_SOFA,createAngledSofa}=await import(pathToFileURL(path.join(dir,'angled-sofa.mjs')));
test.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-5,`${a} ≈ ${b}`);
const appearance=side=>({type:'sofa',style:'angled_'+side,material:'fabric'});
function fixture(side,extra={}){
 const room={id:'synthetic-angled-review',name:'示例空间',spaceId:null,x:0,z:0,rotation:0,height:4,color:'#445566',points:[{x:-8,z:-8},{x:8,z:-8},{x:8,z:8},{x:-8,z:8}],openings:[],decor:{kind:'none',items:[{id:'sofa',appearance:appearance(side),x:.4,z:-.7,rotation:37,scale:1.137,...extra}]}};
 const layout=Layout.validate({...Layout.empty(),rooms:[room]}),group=furnishingObject(layout.rooms[0]);
 return {layout,group,node:group.children[0]};
}
function vertices(group,mirror=false){
 group.updateMatrixWorld(true);const result=[];
 group.traverse(mesh=>{if(!mesh.isMesh)return;const p=mesh.geometry.attributes.position;
  for(let i=0;i<p.count;i++){const v=new THREE.Vector3().fromBufferAttribute(p,i).applyMatrix4(mesh.matrixWorld);result.push([mirror?-v.x:v.x,v.y,v.z].map(x=>Math.round(x*1e5)).join(','));}});
 return result.sort();
}
function assertMirrored(left,right){
 left.updateMatrixWorld(true);right.updateMatrixWorld(true);
 const rmesh=[];right.traverse(mesh=>{if(mesh.isMesh)rmesh.push(mesh);});let count=0;
 left.traverse(mesh=>{if(!mesh.isMesh)return;const other=rmesh[count++];assert.equal(other.name,mesh.name);const p=mesh.geometry.attributes.position,q=other.geometry.attributes.position;assert.equal(p.count,q.count);
  const points=[];for(let i=0;i<q.count;i++)points.push(new THREE.Vector3().fromBufferAttribute(q,i).applyMatrix4(other.matrixWorld));
  for(let i=0;i<p.count;i++){const v=new THREE.Vector3().fromBufferAttribute(p,i).applyMatrix4(mesh.matrixWorld);v.x=-v.x;assert.ok(points.some(w=>v.distanceToSquared(w)<1e-12),`${mesh.name} mirrored vertex mismatch`);}
 });assert.equal(count,rmesh.length);
}
test('both angled styles share the sofa card and all add/edit choices',()=>{
 const sofa=Library.appearanceCatalog('furniture').filter(row=>row.id==='sofa');assert.equal(sofa.length,1);
 for(const side of ['left','right']){
  assert.ok(sofa[0].styles.some(row=>row.id==='angled_'+side));
  for(const opts of [{},{attribute:'data-library-appearance',prefix:'',includeType:false}])assert.match(Library.appearanceEditor('furniture',appearance(side),opts),new RegExp(`value="angled_${side}" selected`));
 }
});
test('actual automatic and point placement accept every canonical sofa variant without changing the source',()=>{
 const f=fixture('left');try{
  const layout=structuredClone(f.layout);layout.rooms[0].decor.items=[];const roomId=layout.rooms[0].id,before=JSON.stringify(layout);
  const models=['angled_sofa_left','angled_sofa_right','angled_sofa_left_wood','angled_sofa_right_wood','angled_sofa_left_marble','angled_sofa_right_marble','chaise_sofa_left','chaise_sofa_right'];
  for(const model of models){
   const automatic=placementForModel(layout,roomId,model);assert.ok(automatic,`${model} automatic placement`);assert.ok(Object.values(automatic).every(Number.isFinite));
   const point=placementForModelAt(layout,roomId,model,{x:1.125,z:-.875},37);assert.deepEqual(point,{x:1.125,z:-.875,rotation:37},`${model} exact point placement`);
   assert.equal(JSON.stringify(layout),before);
  }
  for(const model of ['unknown_sofa','../vendor/sofa.glb','/vendor/sofa.glb','https://invalid.example/sofa.glb','__proto__','constructor','toString','sofa/../bed','angled_sofa_left_unknown','',null,{},['sofa']]){
   assert.throws(()=>placementForModel(layout,roomId,model),/家具类型或布局无效/);assert.throws(()=>placementForModelAt(layout,roomId,model,{x:0,z:0}),/家具类型或布局无效/);assert.equal(JSON.stringify(layout),before);
  }
 }finally{disposeTree(f.group);}
});
test('actual left and right meshes mirror exactly and match declared metre dimensions',()=>{
 for(const accentMaterial of ['marble','wood']){const left=createAngledSofa(THREE,{side:'left',accentMaterial}),right=createAngledSofa(THREE,{side:'right',accentMaterial});
 try{assertMirrored(left,right);assert.notDeepEqual(vertices(left),vertices(right));
  for(const node of [left,right]){const b=new THREE.Box3().setFromObject(node),s=b.getSize(new THREE.Vector3());near(s.x,ANGLED_SOFA.width);near(s.z,ANGLED_SOFA.depth);near(s.y,ANGLED_SOFA.height);near(b.min.y,0);}
 }finally{disposeTree(left);disposeTree(right);}}
});
test('the physical outline turns diagonally into a separate low stone terminal',()=>{
 const group=createAngledSofa(THREE);try{
  group.updateMatrixWorld(true);const meshes=Object.fromEntries(group.children.map(mesh=>[mesh.name,mesh]));
  near(new THREE.Box3().setFromObject(meshes.main_arm).getSize(new THREE.Vector3()).z,1.02);near(ANGLED_SOFA.width,4.25);near(ANGLED_SOFA.mainDepth,1.02);
  const seat=meshes.angled_seat,p=seat.geometry.attributes.position;
  // The cushion now has a rounded, indexed surface. Inspect its complete
  // outline rather than treating each consecutive vertex triple as a face.
  const points=[...new Map(Array.from({length:p.count},(_,i)=>({x:p.getX(i),z:p.getZ(i)})).map(v=>[v.x+','+v.z,v])).values()].sort((a,b)=>a.x-b.x||a.z-b.z);
  const cross=(a,b,c)=>(b.x-a.x)*(c.z-a.z)-(b.z-a.z)*(c.x-a.x),half=values=>{const h=[];for(const v of values){while(h.length>1&&cross(h.at(-2),h.at(-1),v)<=1e-8)h.pop();h.push(v);}return h.slice(0,-1);};
  const hull=half(points).concat(half([...points].reverse()));let diagonalLength=0;
  for(let i=0;i<hull.length;i++){const a=hull[i],b=hull[(i+1)%hull.length],dx=Math.abs(a.x-b.x),dz=Math.abs(a.z-b.z),length=Math.hypot(dx,dz);if(dx/length>.6&&dz/length>.6)diagonalLength+=length;}
  assert.ok(diagonalLength>ANGLED_SOFA.mainDepth,'length='+diagonalLength+' rounded cushion retains long actual diagonal side walls rather than axis-aligned faces');
  const table=meshes.marble_tail,tbox=new THREE.Box3().setFromObject(table),sbox=new THREE.Box3().setFromObject(seat),center=tbox.getCenter(new THREE.Vector3());
  assert.ok(tbox.max.y<sbox.max.y-.15,'stone is a low platform rather than a full height cushion');assert.equal(table.material.userData.furnitureFinish,false);
  assert.ok(center.x>sbox.getCenter(new THREE.Vector3()).x);assert.ok(center.z<sbox.getCenter(new THREE.Vector3()).z);
  const ray=new THREE.Raycaster(new THREE.Vector3(center.x,2,center.z),new THREE.Vector3(0,-1,0));assert.equal(ray.intersectObject(group,true)[0]?.object,table,'stone terminal stays exposed');
  ray.ray.origin.set(-1.3,2,-.3);assert.equal(ray.intersectObject(group,true).length,0,'straight section does not become a long chaise');
 }finally{disposeTree(group);}
});
test('both side table finishes stay within the sofa family and transition safely between styles',()=>{
 for(const side of ['left','right'])for(const material of ['fabric','fabric_marble','fabric_wood']){
  const f=fixture(side,{appearance:{...appearance(side),material}});try{
   const before=f.layout.rooms[0].decor.items[0],selection={type:'furniture',id:'synthetic-angled-review::sofa'};
   const flipped=Layout.updateProperty(f.layout,selection,'appearance.style','angled_'+(side==='left'?'right':'left'));assert.equal(flipped.rooms[0].decor.items[0].appearance.material,material);
   const saved=Layout.validate(JSON.parse(JSON.stringify(flipped)));assert.equal(saved.rooms[0].decor.items[0].appearance.material,material);
   const straight=Layout.updateProperty(f.layout,selection,'appearance.style','standard');assert.equal(straight.rooms[0].decor.items[0].appearance.material,'fabric');assert.doesNotThrow(()=>Layout.validate(straight));
   const reangled=Layout.updateProperty(straight,selection,'appearance.style','angled_'+side);assert.equal(reangled.rooms[0].decor.items[0].appearance.material,'fabric');
   for(const key of ['x','z','rotation','scale','color'])assert.equal(straight.rooms[0].decor.items[0][key],before[key]);
   const originalAppearance=JSON.stringify(before.appearance),html=Library.appearanceEditor('furniture',before.appearance),displayedMaterial=material==='fabric'?'fabric_marble':material;assert.match(html,/边几材质/);assert.match(html,new RegExp(`value="${displayedMaterial}" selected`));assert.equal(JSON.stringify(before.appearance),originalAppearance);
   const finishes=/<select[^>]*data-prop="appearance.material"[^>]*>([\s\S]*?)<\/select>/.exec(html)[1];assert.equal([...finishes.matchAll(/<option /g)].length,2);assert.doesNotMatch(finishes,/value="fabric"/);assert.doesNotMatch(Library.appearanceEditor('furniture',straight.rooms[0].decor.items[0].appearance),/fabric_wood|fabric_marble/);
  }finally{disposeTree(f.group);}
 }
});
test('wood terminal and integrated platform retain their finish after an upholstery color edit',()=>{
 for(const side of ['left','right']){
  const extra={appearance:{...appearance(side),material:'fabric_wood'}},plain=fixture(side,extra),colored=fixture(side,{...extra,color:'#153bd2'});
  try{const before=new Map();plain.node.traverse(mesh=>{if(mesh.name==='wood_tail'||mesh.name==='wood_platform')before.set(mesh.name,mesh);});assert.equal(before.size,2);
   let checked=0;colored.node.traverse(mesh=>{if(!before.has(mesh.name))return;checked++;const original=before.get(mesh.name);assert.equal(mesh.material.userData.furnitureFinish,false);assert.equal(mesh.material.color.getHexString(),original.material.color.getHexString());assert.notEqual(mesh.material.color.getHexString(),'153bd2');assert.equal(mesh.material.onBeforeCompile.toString(),original.material.onBeforeCompile.toString());});assert.equal(checked,2);
   const hasMarble=[];colored.node.traverse(mesh=>{if(mesh.name==='marble_tail')hasMarble.push(mesh);});assert.equal(hasMarble.length,0);
  }finally{disposeTree(plain.group);disposeTree(colored.group);}
 }
});
test('upholstery color edits preserve marble veining, stone color and the entire metal finish',()=>{
 for(const side of ['left','right']){
  const plain=fixture(side),colored=fixture(side,{color:'#153bd2'});
  try{const original=new Map();plain.node.traverse(mesh=>{if(mesh.isMesh&&(/stone|metal/.test(mesh.material.name)))original.set(mesh.name,mesh.material);});let checked=0;
   colored.node.traverse(mesh=>{if(!mesh.isMesh||!(/stone|metal/.test(mesh.material.name)))return;checked++;const before=original.get(mesh.name);assert.ok(before);assert.equal(mesh.material.color.getHexString(),before.color.getHexString());assert.equal(mesh.material.metalness,before.metalness);if(mesh.name==='marble_tail'){assert.equal(mesh.material.userData.furnitureFinish,false);assert.equal(mesh.material.customProgramCacheKey(),before.customProgramCacheKey());assert.match(mesh.material.onBeforeCompile.toString(),/vein/);}});assert.ok(checked>2);
  }finally{disposeTree(plain.group);disposeTree(colored.group);}
 }
});
test('generic size, angle and color overrides apply to both angled meshes with dark feet preserved',()=>{
 for(const side of ['left','right']){
  const f=fixture(side,{axisScale:{x:1.3,y:.8,z:.7},color:'#ee4499'});
  try{const p=objectFootprint(f.node);near(p.width,ANGLED_SOFA.width*1.137*1.3);near(p.depth,ANGLED_SOFA.depth*1.137*.7);near(p.top-p.bottom,ANGLED_SOFA.height*1.137*.8);near(f.node.rotation.y,-37*Math.PI/180);near(f.node.position.x,.4);near(f.node.position.z,-.7);
   const colors=[];f.node.traverse(mesh=>{if(mesh.isMesh&&mesh.material.color)colors.push(mesh.material.color.getHexString());});assert.ok(colors.includes('ee4499'));assert.ok(colors.some(color=>color!=='ee4499'),'feet keep their dark finish');assert.equal(f.node.userData.effectiveColor,'#ee4499');
   let fabrics=0;f.node.traverse(mesh=>{if(!/^fabric_/.test(mesh.material?.name||'')||mesh.material.userData.furnitureFinish===false)return;fabrics++;
    assert.equal(mesh.material.color.getHexString(),'ee4499');assert.equal(mesh.material.sheenColor.getHexString(),'ee4499');const shader={vertexShader:'#include <common>\n#include <begin_vertex>',fragmentShader:'#include <common>\n#include <roughnessmap_fragment>'};mesh.material.onBeforeCompile(shader);assert.match(shader.fragmentShader,/clothPhase/);assert.doesNotMatch(shader.fragmentShader,/diffuseColor/);
   });assert.ok(fabrics>0);
  }finally{disposeTree(f.group);}
 }
});
test('ordinary angled style edits use the existing layout save endpoint without creating a scheme',async()=>{
 const source=fs.readFileSync(path.join(root,'home3d/app.mjs'),'utf8'),method=source.slice(source.indexOf('  async save() {'),source.indexOf('  async reload() {'));
 const save=vm.runInNewContext('({'+method+'}).save',{G:{validate:input=>Layout.validate(JSON.parse(JSON.stringify(input)))},reconcileSave,clone:structuredClone});
 const f=fixture('left');try{
  const original=f.layout,calls=[],app={layout:Layout.updateProperty(original,{type:'furniture',id:'synthetic-angled-review::sofa'},'appearance.style','angled_right'),saved:original,dirty:true,busy:false,newSchemeDraft:false,pendingProperties:false,active:false,
   layoutSchemes:{saveAs:()=>assert.fail('plain style edit must retain the active scheme')},renderButtons(){},status(){},api:async(url,options)=>{calls.push({url,options});return {...JSON.parse(options.body).layout,revision:original.revision+1};}};
  await save.call(app);assert.equal(calls.length,1);assert.equal(calls[0].url,'/api/home3d/layout');assert.equal(calls[0].options.method,'PUT');assert.equal(app.saved.rooms[0].decor.items[0].appearance.style,'angled_right');assert.equal(app.newSchemeDraft,false);
 }finally{disposeTree(f.group);}
});
test('legacy sofas retain transforms and finish across style edits and canonical save/reload',()=>{
 const f=fixture('left',{color:'#aabbcc',axisScale:{x:1.3,y:.8,z:.7}});
 try{const legacy=Layout.Appearance.toLegacyLayout(f.layout);legacy.rooms[0].decor.items[0].model='sofa';delete legacy.rooms[0].decor.items[0].appearance;
  const original=Layout.validate(legacy),before=JSON.stringify(original),selection={type:'furniture',id:'synthetic-angled-review::sofa'};
  for(const style of ['angled_left','angled_right','chaise_left','chaise_right','standard']){
   const edited=Layout.updateProperty(original,selection,'appearance.style',style),saved=Layout.validate(JSON.parse(JSON.stringify(edited))),item=saved.rooms[0].decor.items[0];
   assert.equal(item.appearance.style,style);assert.equal(item.appearance.material,'fabric');for(const key of ['id','x','z','rotation','scale','color'])assert.equal(item[key],original.rooms[0].decor.items[0][key]);assert.deepEqual(item.axisScale,original.rooms[0].decor.items[0].axisScale);
  }assert.equal(JSON.stringify(original),before);
 }finally{disposeTree(f.group);}
});
test('local GLB enhancement never replaces angled geometry with a standard sofa',async()=>{
 for(const side of ['left','right'])for(const material of ['fabric','fabric_wood','fabric_marble']){
  const f=fixture(side,{appearance:{...appearance(side),material}}),before=vertices(f.node);let loads=0;
  const adapter=new OwlnestScene({details:{enabled:false},setSelection(){}},disposeTree,{loadModel:async()=>{loads++;return new THREE.Group();}});adapter.modelCount=0;
  try{adapter.furniture(f.layout.rooms[0],f.group);await adapter.settled();assert.equal(loads,0);assert.deepEqual(vertices(f.node),before);}
  finally{adapter.dispose();disposeTree(f.group);}
 }
});
