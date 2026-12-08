import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from '../vendor/three/three.module.min.js';
import {isRenderedHit} from '../home3d/render-hit.mjs';
test('registered device touch proxies remain selectable while hidden device groups do not',()=>{
  const group=new THREE.Group();group.userData.type='device';
  const marker=new THREE.Mesh(new THREE.SphereGeometry(.02),new THREE.MeshBasicMaterial());
  const proxy=new THREE.Mesh(new THREE.SphereGeometry(.2),new THREE.MeshBasicMaterial({visible:false}));
  group.add(marker,proxy);group.userData.hit=proxy;group.updateMatrixWorld(true);
  const ray=new THREE.Raycaster(new THREE.Vector3(.1,0,1),new THREE.Vector3(0,0,-1));
  const hits=ray.intersectObject(group,true);assert.equal(hits.some(hit=>hit.object===marker),false);
  assert.equal(hits.some(isRenderedHit),true);
  group.visible=false;assert.equal(hits.some(isRenderedHit),false);
  group.visible=true;delete group.userData.hit;assert.equal(hits.some(isRenderedHit),false);
});
test('material clipping intersection semantics match the visible portion',()=>{
  const object=new THREE.Mesh(new THREE.BoxGeometry(),new THREE.MeshStandardMaterial());
  object.material.clippingPlanes=[new THREE.Plane(new THREE.Vector3(1,0,0),0),new THREE.Plane(new THREE.Vector3(0,1,0),0)];
  const hit={object,point:new THREE.Vector3(-1,1,0)};
  assert.equal(isRenderedHit(hit),false);object.material.clipIntersection=true;assert.equal(isRenderedHit(hit),true);
  hit.point.set(-1,-1,0);assert.equal(isRenderedHit(hit),false);
});

test('reference furniture keeps observed upholstery color without recoloring metal parts',async()=>{
 const {tintOwlnestFurniture}=await import('../home3d/owlnest-scene.mjs');
 const group=new THREE.Group(),cloth=new THREE.MeshStandardMaterial({name:'carpetBlue',color:'#112233'}),metal=new THREE.MeshStandardMaterial({name:'metal',color:'#8899aa'});
 group.add(new THREE.Mesh(new THREE.BoxGeometry(),cloth),new THREE.Mesh(new THREE.BoxGeometry(),metal));
 tintOwlnestFurniture(group,'sofa','#abcdef');
 const renderedCloth=group.children[0].material,renderedMetal=group.children[1].material;
 assert.notEqual(renderedCloth,cloth);assert.equal(renderedCloth.color.getHexString(),'abcdef');
 assert.equal(cloth.color.getHexString(),'112233');assert.equal(metal.color.getHexString(),'8899aa');
 assert.equal(renderedMetal.color.getHexString(),'8899aa');
 for(const mesh of group.children){mesh.geometry.dispose();mesh.material.dispose();}
});

test('fully transparent visual effects cannot steal clicks from visible geometry behind them',()=>{const mesh=new THREE.Mesh(new THREE.BoxGeometry(),new THREE.MeshBasicMaterial({transparent:true,opacity:0})),hit={object:mesh,point:new THREE.Vector3()};assert.equal(isRenderedHit(hit),false);mesh.material.opacity=.3;assert.equal(isRenderedHit(hit),true);mesh.material.opacity=0;mesh.material.transparent=false;assert.equal(isRenderedHit(hit),true);mesh.material.transparent=true;const device=new THREE.Group();device.userData={type:'device',hit:mesh};device.add(mesh);assert.equal(isRenderedHit(hit),true,'registered touch proxy remains an explicit fallback');});
