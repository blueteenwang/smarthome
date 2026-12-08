import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import Model from '../home-layout-model.js';

const directory=fs.mkdtempSync(path.join(os.tmpdir(),'furnishing-stability-'));
const threeUrl=new URL('../vendor/three/three.module.min.js',import.meta.url).href;
const source=fs.readFileSync(new URL('../home3d/objects.mjs',import.meta.url),'utf8').replace(/(from\s+["'])([^"']+)(["'])/g,(_all,a,spec,b)=>a+(spec.startsWith('/vendor/')?new URL('..'+spec,import.meta.url).href:spec.startsWith('../')?new URL(spec,import.meta.url).href:spec.startsWith('./')&&!([].includes(spec))?new URL('../home3d/'+spec.slice(2),import.meta.url).href:spec)+b).replaceAll("'./chaise-sofa.mjs'",JSON.stringify(new URL('../home3d/chaise-sofa.mjs',import.meta.url).href)).replaceAll("'./angled-sofa.mjs'",JSON.stringify(new URL('../home3d/angled-sofa.mjs',import.meta.url).href)).replaceAll("'./media-wall.mjs'",JSON.stringify(new URL('../home3d/media-wall.mjs',import.meta.url).href)).replaceAll("'./soft-furnishings.mjs'",JSON.stringify(new URL('../home3d/soft-furnishings.mjs',import.meta.url).href)).replaceAll("'./decorative-lights.mjs'",JSON.stringify(new URL('../home3d/decorative-lights.mjs',import.meta.url).href)).replaceAll("'./lighting.mjs'",JSON.stringify(new URL('../home3d/lighting.mjs',import.meta.url).href)).replaceAll("'./bedroom-furnishings.mjs'",JSON.stringify(new URL('../home3d/bedroom-furnishings.mjs',import.meta.url).href)).replaceAll("'./utility-cabinet.mjs'",JSON.stringify(new URL('../home3d/utility-cabinet.mjs',import.meta.url).href)).replaceAll("'./central-air.mjs'",JSON.stringify(new URL('../home3d/central-air.mjs',import.meta.url).href)).replaceAll("'./display-cabinet.mjs'",JSON.stringify(new URL('../home3d/display-cabinet.mjs',import.meta.url).href)).replaceAll("'./laundry-furnishings.mjs'",JSON.stringify(new URL('../home3d/laundry-furnishings.mjs',import.meta.url).href)).replaceAll("'./drying-rack.mjs'",JSON.stringify(new URL('../home3d/drying-rack.mjs',import.meta.url).href)).replaceAll("'./television-screen.mjs'",JSON.stringify(new URL('../home3d/television-screen.mjs',import.meta.url).href)).replaceAll("'../home-appearance-model.js'",JSON.stringify(new URL('../home-appearance-model.js',import.meta.url).href)).replaceAll("'../home-layout-model.js'",JSON.stringify(new URL('../home-layout-model.js',import.meta.url).href)).replaceAll("'../home-device-identity.js'",JSON.stringify(new URL('../home-device-identity.js',import.meta.url).href)).replaceAll("'./xiaoai-speaker-visual.mjs'",JSON.stringify(new URL('../home3d/xiaoai-speaker-visual.mjs',import.meta.url).href)).replaceAll("'./device-visual-motion.mjs'",JSON.stringify(new URL('../home3d/device-visual-motion.mjs',import.meta.url).href))
  .replace('"/vendor/three/three.module.min.js"',JSON.stringify(threeUrl))
  .replace("'./device-presentation.mjs'",JSON.stringify(new URL('../home3d/device-presentation.mjs',import.meta.url).href));
fs.writeFileSync(path.join(directory,'objects.mjs'),source.replaceAll("'./cover-state.mjs'",JSON.stringify(new URL('../home3d/cover-state.mjs',import.meta.url).href)));
const {furnishingObject}=await import(pathToFileURL(path.join(directory,'objects.mjs')).href);
const THREE=await import(threeUrl);
globalThis.HomeLayout=Model;
test.after(()=>fs.rmSync(directory,{recursive:true,force:true}));

const room=(kind='living',items=[])=>({
  id:'synthetic-stability',name:'示例空间',height:2.7,
  points:[{x:-3,z:-2.5},{x:3,z:-2.5},{x:3,z:2.5},{x:-3,z:2.5}],
  decor:{kind,rotation:27,scale:.9,x:.1,z:-.1,items},
});
function snapshot(object){
  object.updateMatrixWorld(true);
  return new Map(object.children.map(child=>{
    const bounds=new THREE.Box3().setFromObject(child);
    return [child.userData.key,[...child.position,...child.quaternion,...child.scale,...bounds.min,...bounds.max]];
  }));
}
function same(actual,expected){
  assert.equal(actual.length,expected.length);
  actual.forEach((value,index)=>assert.ok(Math.abs(value-expected[index])<1e-8,`${index}: ${value} != ${expected[index]}`));
}

test('adding, moving or resizing manual furniture keeps every preset transform and bound stable',()=>{
  for(const kind of ['living','bedroom','study','kitchen','bath','balcony']){
    const original=snapshot(furnishingObject(room(kind)));
    assert.ok(original.size>1,kind);
    for(const item of [
      {id:'manual_tall',model:'bookcase',x:-2,z:1,rotation:81,scale:3},
      {id:'manual_tall',model:'rug',x:20,z:-20,rotation:13,scale:.4},
    ]){
      const actual=snapshot(furnishingObject(room(kind,[item])));
      for(const [key,bounds] of original)same(actual.get(key),bounds);
      // Manual metre geometry has the same placement and size with or without a preset.
      same(actual.get(item.id),snapshot(furnishingObject(room('none',[item]))).get(item.id));
    }
  }
});

test('replacing a preset keeps the remaining preset objects stable and uses the manual metre dimensions',()=>{
  const original=snapshot(furnishingObject(room()));
  const key=original.keys().next().value;
  const item={id:key,model:'bookcase',x:1,z:1,rotation:40,scale:1.3};
  const object=furnishingObject(room('living',[item]));
  const actual=snapshot(object);
  assert.equal(object.children.length,original.size);
  for(const [other,bounds] of original)if(other!==key)same(actual.get(other),bounds);
  same(actual.get(key),snapshot(furnishingObject(room('none',[item]))).get(key));
});

test('manual furniture remains finite at its own dimensions in a small room and beside reconstruction',()=>{
  const item={id:'manual_fixture',model:'fridge',x:.1,z:.1,rotation:16,scale:.8};
  const small=room('none',[item]);
  small.points=[{x:0,z:0},{x:.3,z:0},{x:.3,z:.3},{x:0,z:.3}];
  const expected=snapshot(furnishingObject(room('none',[item]))).get(item.id);
  const actual=snapshot(furnishingObject(small)).get(item.id);
  assert.ok(actual.every(Number.isFinite));same(actual,expected);
  const reconstructed=room('none',[item]);
  reconstructed.decor.reconstruction={items:[{kind:'bed',name:'示例床',x:0,z:0,y:0,width:1.6,depth:2,height:.6,rotation:0,color:'#aabbcc'}]};
  const result=furnishingObject(reconstructed);
  assert.equal(result.children.length,2);
  same(snapshot(result).get(item.id),expected);
});

test('hiding, deleting overrides and replacing every preset preserve canonical fit without changing source data',()=>{
  const base=room(),original=snapshot(furnishingObject(base));
  const hidden=room('living',[{id:'living_sofa',hidden:true}]);
  for(const [key,bounds] of snapshot(furnishingObject(hidden)))same(bounds,original.get(key));
  hidden.decor.items=[];
  for(const [key,bounds] of snapshot(furnishingObject(hidden)))same(bounds,original.get(key));
  const items=[...original.keys()].map((id,index)=>({id,model:'chair',x:index,z:1,rotation:index*10,scale:.8,color:'#abcdef'}));
  const source=room('living',items),saved=JSON.stringify(source);
  const replaced=furnishingObject(source),actual=snapshot(replaced);
  assert.equal(replaced.children.length,items.length);
  for(const item of items){
    same(actual.get(item.id),snapshot(furnishingObject(room('none',[item]))).get(item.id));
    const rendered=replaced.children.find(child=>child.userData.key===item.id);
    assert.equal(rendered.userData.baseScale,1);
  }
  assert.equal(JSON.stringify(source),saved);
  assert.equal(furnishingObject(room('none')),null);
});

test('canonical fitting remains stable through narrow, low and concave rooms for all six presets',()=>{
  const shapes=[
    [{x:0,z:0},{x:1.6,z:0},{x:1.6,z:7},{x:0,z:7}],
    [{x:0,z:0},{x:6,z:0},{x:6,z:2},{x:2,z:2},{x:2,z:6},{x:0,z:6}],
  ];
  for(const kind of ['living','bedroom','study','kitchen','bath','balcony']){
    for(const points of shapes){
      const base=room(kind);base.points=points;base.height=.4;base.decor.rotation=73;
      const original=snapshot(furnishingObject(base));
      const edited=structuredClone(base);
      edited.decor.items=[{id:'manual_bookcase',model:'bookcase',x:1,z:1,scale:2}];
      const actual=snapshot(furnishingObject(edited));
      for(const [key,bounds] of original){
        assert.ok(bounds.every(Number.isFinite));same(actual.get(key),bounds);
      }
    }
  }
});

test('the rendered bedroom wardrobe clears the bed at different fit scales and rotations',()=>{
  for(const [width,depth,height,rotation] of [[6,5,2.7,0],[1.5,7,2.7,0],[6,5,.4,31],[2,4,2.7,73]]){
    const source=room('bedroom');
    source.points=[{x:0,z:0},{x:width,z:0},{x:width,z:depth},{x:0,z:depth}];
    source.height=height;source.decor.rotation=rotation;
    const rendered=furnishingObject(source);rendered.updateMatrixWorld(true);
    const bed=rendered.children.find(child=>child.userData.key==='bedroom_bed');
    const wardrobe=rendered.children.find(child=>child.userData.key==='bedroom_wardrobe');
    // Compare actual mesh bounds in the bed's horizontal frame, so rotating
    // furniture does not cause world axis-aligned boxes to invent collisions.
    const unrotate=new THREE.Matrix4().makeRotationFromQuaternion(bed.quaternion.clone().invert());
    function boundsInBedFrame(object){
      const bounds=new THREE.Box3();
      object.traverse(mesh=>{
        if(!mesh.geometry)return;
        mesh.geometry.computeBoundingBox();
        bounds.union(mesh.geometry.boundingBox.clone().applyMatrix4(
          new THREE.Matrix4().multiplyMatrices(unrotate,mesh.matrixWorld)));
      });
      return bounds;
    }
    const bedBounds=boundsInBedFrame(bed),wardrobeBounds=boundsInBedFrame(wardrobe);
    assert.ok(wardrobeBounds.max.x<bedBounds.min.x-1e-5,`${width}/${depth}/${rotation}: cabinet must clear bed`);
    assert.ok(wardrobeBounds.max.y>bedBounds.min.y&&wardrobeBounds.min.y<bedBounds.max.y);
  }
});
