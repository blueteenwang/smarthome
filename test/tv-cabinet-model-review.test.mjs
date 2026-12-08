import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import * as THREE from '../vendor/three/three.module.min.js';
import Layout from '../home-layout-model.js';
import {inspectOwlnestFurniture,OWLNEST_FURNITURE} from '../home3d/owlnest-furniture.mjs';
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'synthetic-tv-cabinet-review-'));
for(const name of ['objects','cover-state','device-presentation']){
 const source=fs.readFileSync(new URL('../home3d/'+name+'.mjs',import.meta.url),'utf8').replace(/(from\s+["'])([^"']+)(["'])/g,(_all,a,spec,b)=>a+(spec.startsWith('/vendor/')?new URL('..'+spec,import.meta.url).href:spec.startsWith('../')?new URL(spec,import.meta.url).href:spec.startsWith('./')&&!(["./objects.mjs", "./cover-state.mjs", "./device-presentation.mjs"].includes(spec))?new URL('../home3d/'+spec.slice(2),import.meta.url).href:spec)+b).replaceAll("'./chaise-sofa.mjs'",JSON.stringify(new URL('../home3d/chaise-sofa.mjs',import.meta.url).href)).replaceAll("'./angled-sofa.mjs'",JSON.stringify(new URL('../home3d/angled-sofa.mjs',import.meta.url).href)).replaceAll("'./media-wall.mjs'",JSON.stringify(new URL('../home3d/media-wall.mjs',import.meta.url).href)).replaceAll("'./soft-furnishings.mjs'",JSON.stringify(new URL('../home3d/soft-furnishings.mjs',import.meta.url).href)).replaceAll("'./decorative-lights.mjs'",JSON.stringify(new URL('../home3d/decorative-lights.mjs',import.meta.url).href)).replaceAll("'./lighting.mjs'",JSON.stringify(new URL('../home3d/lighting.mjs',import.meta.url).href)).replaceAll("'./bedroom-furnishings.mjs'",JSON.stringify(new URL('../home3d/bedroom-furnishings.mjs',import.meta.url).href)).replaceAll("'./utility-cabinet.mjs'",JSON.stringify(new URL('../home3d/utility-cabinet.mjs',import.meta.url).href)).replaceAll("'./central-air.mjs'",JSON.stringify(new URL('../home3d/central-air.mjs',import.meta.url).href)).replaceAll("'./display-cabinet.mjs'",JSON.stringify(new URL('../home3d/display-cabinet.mjs',import.meta.url).href)).replaceAll("'./laundry-furnishings.mjs'",JSON.stringify(new URL('../home3d/laundry-furnishings.mjs',import.meta.url).href)).replaceAll("'./drying-rack.mjs'",JSON.stringify(new URL('../home3d/drying-rack.mjs',import.meta.url).href)).replaceAll("'./television-screen.mjs'",JSON.stringify(new URL('../home3d/television-screen.mjs',import.meta.url).href)).replaceAll("'../home-appearance-model.js'",JSON.stringify(new URL('../home-appearance-model.js',import.meta.url).href)).replaceAll("'../home-layout-model.js'",JSON.stringify(new URL('../home-layout-model.js',import.meta.url).href)).replaceAll("'../home-device-identity.js'",JSON.stringify(new URL('../home-device-identity.js',import.meta.url).href)).replaceAll("'./xiaoai-speaker-visual.mjs'",JSON.stringify(new URL('../home3d/xiaoai-speaker-visual.mjs',import.meta.url).href)).replaceAll("'./device-visual-motion.mjs'",JSON.stringify(new URL('../home3d/device-visual-motion.mjs',import.meta.url).href)).replace('"/vendor/three/three.module.min.js"',JSON.stringify(new URL('../vendor/three/three.module.min.js',import.meta.url).href));
 fs.writeFileSync(path.join(dir,name+'.mjs'),source);
}
const {furnishingObject,deviceObject,disposeTree}=await import(pathToFileURL(path.join(dir,'objects.mjs')));
const previous=globalThis.HomeLayout;globalThis.HomeLayout=Layout;
test.after(()=>{globalThis.HomeLayout=previous;fs.rmSync(dir,{recursive:true,force:true});});
const room=decor=>({id:'synthetic-room',name:'演示空间',spaceId:null,x:0,z:0,rotation:0,height:3,color:'#445566',points:[{x:-4,z:-4},{x:4,z:-4},{x:4,z:4},{x:-4,z:4}],openings:[],decor});
const meshCount=node=>{let count=0;node.traverse(child=>{if(child.isMesh)count++;});return count;};
const size=node=>{node.updateMatrixWorld(true);return new THREE.Box3().setFromObject(node).getSize(new THREE.Vector3());};
const glb=name=>{const bytes=fs.readFileSync(new URL('../vendor/owlnest/models/'+name+'.glb',import.meta.url));return inspectOwlnestFurniture(bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength)).json;};

test('bundled television cabinet is a separate wooden cabinet asset, not the television screen',()=>{
 assert.equal(OWLNEST_FURNITURE.tvstand,'cabinetTelevision');assert.notEqual(OWLNEST_FURNITURE.tvstand,OWLNEST_FURNITURE.tv);
 const cabinet=glb(OWLNEST_FURNITURE.tvstand),screen=glb(OWLNEST_FURNITURE.tv);
 assert.equal(cabinet.meshes.length,1);assert.deepEqual(cabinet.materials.map(m=>m.name),['wood']);
 assert.equal(cabinet.meshes[0].primitives.length,1);assert.ok(screen.materials.length>1);
 const a=cabinet.accessors[cabinet.meshes[0].primitives[0].attributes.POSITION];
 const w=a.max[0]-a.min[0],h=a.max[1]-a.min[1],d=a.max[2]-a.min[2];assert.ok(h/w<.5&&d/h>.5,'cabinet has a low, deep body rather than an upright screen');
});
test('manual television cabinet and television remain independent selectable furniture models',()=>{
 const group=furnishingObject(room({kind:'none',items:[{id:'synthetic-stand',model:'tvstand',x:-1,z:0,rotation:0,scale:1,color:'#224466'},{id:'synthetic-screen',model:'tv',x:1,z:0,rotation:0,scale:1}]}));
 try{
  assert.equal(group.children.length,2);const stand=group.children.find(n=>n.userData.model==='tvstand'),screen=group.children.find(n=>n.userData.model==='tv');
  assert.ok(stand&&screen);assert.notEqual(stand.userData.id,screen.userData.id);assert.equal(stand.userData.id,'synthetic-room::synthetic-stand');
  const cabinetSize=size(stand);assert.ok(cabinetSize.y<.5&&cabinetSize.x>1.5);assert.ok(size(screen).y>.7);assert.equal(stand.userData.color,'#224466');
 }finally{disposeTree(group);}
});
test('legacy living console keeps its stable identity and edited appearance without a baked-in screen',()=>{
 const group=furnishingObject(room({kind:'living',rotation:0,x:0,z:0,scale:1,items:[{id:'living_console',x:1.2,z:-1.3,rotation:37,scale:.9,color:'#335577',name:'演示电视柜'}]}));
 try{
  const stand=group.children.find(n=>n.userData.key==='living_console');assert.ok(stand);assert.equal(stand.userData.id,'synthetic-room::living_console');assert.equal(stand.userData.label,'演示电视柜');
  assert.equal(stand.position.x,1.2);assert.equal(stand.position.z,-1.3);assert.ok(Math.abs(stand.rotation.y+37*Math.PI/180)<1e-8);assert.equal(stand.userData.color,'#335577');
  assert.equal(meshCount(stand),1,'the legacy console must contain its cabinet body, with no coupled television meshes');assert.ok(size(stand).y/size(stand).x<.4);
 }finally{disposeTree(group);}
});
test('adding a live television does not add another cabinet or merge the household identity into furniture',()=>{
 const r=room({kind:'none',items:[{id:'synthetic-stand',model:'tvstand',x:0,z:0,rotation:0,scale:1}]}),group=furnishingObject(r),entity={entity_id:'media_player.synthetic_tv',state:'off',attributes:{device_class:'tv'}},placement={entityId:entity.entity_id,roomId:r.id,x:0,z:0,y:.8,rotation:0};
 const television=deviceObject(entity,placement);
 try{assert.equal(group.children.length,1);assert.equal(television.userData.id,entity.entity_id);assert.equal(television.userData.type,'device');assert.equal(television.userData.physicalDisplay,'television');assert.notEqual(group.children[0].userData.id,television.userData.id);}
 finally{disposeTree(group);disposeTree(television);}
});
