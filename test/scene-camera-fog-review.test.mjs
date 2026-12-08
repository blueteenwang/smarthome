import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import * as THREE from '../vendor/three/three.module.min.js';
import G from '../home-layout-model.js';
import {frameCamera} from '../home3d/display-policy.mjs';
import {isRenderedHit} from '../home3d/render-hit.mjs';

const raw=fs.readFileSync(new URL('../home3d/scene.mjs',import.meta.url),'utf8');
const scope=vm.createContext({THREE,HomeLayout:G,frameCamera,isRenderedHit,performance});
vm.runInContext(raw.replace(/^import[\s\S]*?;\n/gm,'').replace('export class HomeScene','class HomeScene')+'\nglobalThis.Scene=HomeScene;',scope);
function layout(size=40){return G.validate({...G.empty(),rooms:[{id:'synthetic-room',name:'Synthetic',spaceId:null,x:0,z:0,rotation:0,height:2.7,
  points:[{x:-size/2,z:-size/2},{x:size/2,z:-size/2},{x:size/2,z:size/2},{x:-size/2,z:size/2}],openings:[],decor:{kind:'none'}}],
  devices:[{entityId:'light.synthetic',roomId:'synthetic-room',x:0,z:0,y:1,rotation:0}]});}
function fixture(){const camera=new THREE.PerspectiveCamera(38,390/700,.05,220),world=new THREE.Group(),scene3d=new THREE.Scene();scene3d.fog=new THREE.Fog(0x17212c,45,125);
  const controls={target:new THREE.Vector3(),update(){camera.lookAt(this.target);camera.updateMatrixWorld(true);}};
  const view=Object.assign(Object.create(scope.Scene.prototype),{layout:layout(),camera,world,scene:scene3d,controls,presentation:true,top:false,edit:false,
    viewportWidth:390,viewportHeight:700,ray:new THREE.Raycaster(),ndc:new THREE.Vector2(),ground:new THREE.Plane(new THREE.Vector3(0,1,0),0),outline:new THREE.Group(),
    renderer:{domElement:{getBoundingClientRect:()=>({left:0,top:0,width:390,height:700})}}});return view;}
function clearAt(view,point){view.camera.updateMatrixWorld(true);const depth=-point.clone().applyMatrix4(view.camera.matrixWorldInverse).z;
  assert.equal(THREE.MathUtils.smoothstep(depth,view.scene.fog.near,view.scene.fog.far),0);assert.ok(depth<view.camera.far);}

test('the original valid portrait forty-metre layout keeps its actual selected intersection at zero fog',()=>{
  const view=fixture();assert.equal(G.area(view.layout.rooms[0].points),1600);view.fit();
  const mesh=new THREE.Mesh(new THREE.SphereGeometry(.2),new THREE.MeshStandardMaterial());mesh.position.set(0,1,0);mesh.userData={type:'device',id:'light.synthetic'};view.world.add(mesh);view.world.updateMatrixWorld(true);
  const screen=mesh.position.clone().project(view.camera),event={clientX:(screen.x+1)*195,clientY:(1-screen.y)*350};
  const hit=view.pick(event);assert.equal(hit.id,'light.synthetic');const depth=-hit.world.clone().applyMatrix4(view.camera.matrixWorldInverse).z;
  assert.ok(depth>125,'retain the exact original fixed-fog counterexample');clearAt(view,hit.world);assert.equal(isRenderedHit({object:mesh,point:hit.world}),true);
  mesh.geometry.dispose();mesh.material.dispose();
});
test('rebuilding a smaller layout drops the large cached bounds and restores bounded ordinary far ranges',()=>{
  const view=fixture();view.fit();const oldFar=view.camera.far,oldCorners=view.atmosphereCorners;assert.ok(oldFar>220);
  view.layout=layout(4);view.world.clear();view.camera.position.set(7,8,9);view.controls.target.set(0,0,0);view.camera.lookAt(view.controls.target);
  view.updateCameraAtmosphere({rebuild:true});assert.notEqual(view.atmosphereCorners,oldCorners);assert.equal(view.atmosphereCorners.length,8);
  assert.ok(view.camera.far<oldFar);assert.equal(view.camera.far,220);assert.equal(view.scene.fog.near,45);assert.equal(view.scene.fog.far,125);
});
test('manual camera motion updates cached ranges without moving layout, target, camera or mounted world nodes',()=>{
  const view=fixture(),mesh=new THREE.Mesh(new THREE.BoxGeometry(2,9,2),new THREE.MeshStandardMaterial());mesh.position.set(31,4.5,-13);view.world.add(mesh);view.updateCameraAtmosphere({rebuild:true});
  const before=JSON.stringify(view.layout),corners=view.atmosphereCorners;
  for(const p of [new THREE.Vector3(220,170,-240),new THREE.Vector3(-170,90,180),new THREE.Vector3(4,10,8)]){
    view.camera.position.copy(p);view.controls.target.set(4,1,-3);view.camera.lookAt(view.controls.target);const target=view.controls.target.clone();
    assert.equal(view.updateCameraAtmosphere(),true);assert.deepEqual(view.camera.position.toArray(),p.toArray());assert.deepEqual(view.controls.target.toArray(),target.toArray());
    assert.equal(view.atmosphereCorners,corners);assert.equal(JSON.stringify(view.layout),before);assert.equal(view.world.children[0],mesh);
    clearAt(view,new THREE.Vector3(31,9,-13));clearAt(view,new THREE.Vector3(20,2.7,20));
  }
  mesh.geometry.dispose();mesh.material.dispose();
});
test('rotated plan and full room height are included independently of the visible cutaway height',()=>{
  const view=fixture();view.layout.rooms[0].height=6;view.layout.plan={imageId:'11111111-1111-4111-8111-111111111111',x:45,z:-40,width:50,depth:30,rotation:37,opacity:.7};view.layout=G.validate(view.layout);view.fit();
  for(const point of view.layout.rooms[0].points)clearAt(view,new THREE.Vector3(point.x,6,point.z));
  for(const x of [-25,25])for(const z of [-15,15]){const p=G.localToWorld(view.layout.plan,{x,z});clearAt(view,new THREE.Vector3(p.x,0,p.z));}
});
test('nonfinite far planes are repaired instead of reporting success with an unusable projection',()=>{
  const view=fixture();view.fit();for(const far of [NaN,Infinity,-1,0]){view.camera.far=far;assert.equal(view.updateCameraAtmosphere(),true);assert.ok(Number.isFinite(view.camera.far)&&view.camera.far>view.camera.near);}
});
test('invalid near planes or nonfinite camera positions fail safely without corrupting cached fog ranges',()=>{
  const view=fixture();view.fit();const before={near:view.scene.fog.near,far:view.scene.fog.far};
  view.camera.position.x=NaN;assert.equal(view.updateCameraAtmosphere(),false);assert.deepEqual({near:view.scene.fog.near,far:view.scene.fog.far},before);
  view.camera.position.set(7,8,9);
  for(const near of [NaN,Infinity,-1,0,view.camera.far*2]){view.camera.near=near;const result=view.updateCameraAtmosphere();
    assert.ok(result===false||Number.isFinite(view.camera.near)&&view.camera.near>0&&view.camera.near<view.camera.far,'never claim a safe projection while retaining an invalid near plane');}
});
