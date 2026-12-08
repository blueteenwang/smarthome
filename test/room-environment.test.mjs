import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as THREE from '../vendor/three/three.module.min.js';
import {ROOM_ENVIRONMENT,createRoomEnvironment} from '../home3d/room-environment.mjs';

function fixture({fail=false}={}){
  const scene=new THREE.Scene(),prior=new THREE.Texture(),priorTarget={synthetic:true};scene.environment=prior;scene.environmentIntensity=.6;
  const renderer={xr:{enabled:true},getRenderTarget:()=>priorTarget,getActiveCubeFace:()=>2,getActiveMipmapLevel:()=>1,setRenderTarget(...args){this.restored=args}};
  const calls={bakes:0,generatorDisposed:0,targetDisposed:0,geometryDisposed:0,materialDisposed:0};
  class PMREMGenerator {
    constructor(actual){assert.equal(actual,renderer)}
    fromScene(studio,sigma,near,far,options){
      calls.bakes++;calls.options=options;calls.meshes=[...studio.children];calls.studio=studio;
      assert.equal(sigma,.03);assert.equal(near,.1);assert.equal(far,40);
      const geometries=new Set();for(const mesh of calls.meshes){geometries.add(mesh.geometry);mesh.material.addEventListener('dispose',()=>calls.materialDisposed++)}
      for(const geometry of geometries)geometry.addEventListener('dispose',()=>calls.geometryDisposed++);
      renderer.xr.enabled=false;renderer.restored=null;
      if(fail)throw Error('synthetic unsupported graphics context');
      const target=new THREE.WebGLRenderTarget(384,512);target.texture.mapping=THREE.CubeUVReflectionMapping;target.addEventListener('dispose',()=>calls.targetDisposed++);calls.target=target;return target;
    }
    dispose(){calls.generatorDisposed++}
  }
  return {scene,prior,priorTarget,renderer,calls,namespace:{...THREE,PMREMGenerator}};
}

test('fixed-budget studio bakes once per renderer, retains a valid PBR environment and releases temporary resources immediately',()=>{
  const f=fixture(),environment=createRoomEnvironment(f.namespace,f.renderer,f.scene);
  assert.ok(environment);assert.equal(createRoomEnvironment(f.namespace,f.renderer,f.scene),environment);assert.equal(f.calls.bakes,1);
  assert.deepEqual(f.calls.options,{size:128});assert.equal(ROOM_ENVIRONMENT.size,128);assert.equal(f.scene.environment.isTexture,true);assert.equal(f.scene.environment.mapping,THREE.CubeUVReflectionMapping);
  assert.equal(f.scene.environmentIntensity,.22);assert.ok(f.scene.environmentIntensity<.3);assert.equal(f.calls.meshes.length,ROOM_ENVIRONMENT.panels+1);assert.ok(f.calls.meshes.every(n=>n.isMesh&&!n.isLight));
  assert.equal(f.calls.generatorDisposed,1);assert.equal(f.calls.geometryDisposed,1);assert.equal(f.calls.materialDisposed,4);assert.equal(f.calls.targetDisposed,0);assert.equal(f.calls.studio.children.length,0);
  assert.deepEqual(f.renderer.restored,[f.priorTarget,2,1]);assert.equal(f.renderer.xr.enabled,true);
  environment.dispose();environment.dispose();assert.equal(f.calls.targetDisposed,1);assert.equal(f.scene.environment,f.prior);assert.equal(f.scene.environmentIntensity,.6);
});

test('failed reflection initialization restores renderer state and leaves baseline scene lighting/environment intact',()=>{
  const f=fixture({fail:true}),light=new THREE.PointLight();f.scene.add(light);
  assert.equal(createRoomEnvironment(f.namespace,f.renderer,f.scene),null);
  assert.equal(f.scene.environment,f.prior);assert.equal(f.scene.environmentIntensity,.6);assert.equal(f.scene.children[0],light);assert.equal(light.intensity,1);
  assert.equal(f.calls.generatorDisposed,1);assert.equal(f.calls.geometryDisposed,1);assert.equal(f.calls.materialDisposed,4);assert.equal(f.renderer.xr.enabled,true);assert.deepEqual(f.renderer.restored,[f.priorTarget,2,1]);
});

test('environment disposal respects another active owner and does not invalidate its texture',()=>{
  const f=fixture(),environment=createRoomEnvironment(f.namespace,f.renderer,f.scene),other=new THREE.Texture();let otherDisposed=0;other.addEventListener('dispose',()=>otherDisposed++);
  f.scene.environment=other;f.scene.environmentIntensity=.55;environment.dispose();
  assert.equal(f.scene.environment,other);assert.equal(f.scene.environmentIntensity,.55);assert.equal(otherDisposed,0);assert.equal(f.calls.targetDisposed,1);
});

test('scene integration initializes outside layout/frame loops and restores detail mode before releasing baseline environment',()=>{
  const source=fs.readFileSync(new URL('../home3d/scene.mjs',import.meta.url),'utf8');
  assert.match(source,/new OwlnestScene\(this, disposeTree,\{floorMaterialFactory:floorMaterial\}\)/);
  assert.equal((source.match(/createRoomEnvironment\(THREE,this\.renderer,this\.scene\)/g)||[]).length,1);
  assert.ok(source.indexOf('createRoomEnvironment(THREE')<source.indexOf('this.details = new DetailScene'));
  const dispose=source.slice(source.lastIndexOf('\n  dispose()'));
  assert.ok(dispose.indexOf('this.details.dispose()')<dispose.indexOf('this.roomEnvironment?.dispose()'));
  assert.ok(dispose.indexOf('this.roomEnvironment?.dispose()')<dispose.indexOf('this.renderer.dispose()'));
  const helper=fs.readFileSync(new URL('../home3d/room-environment.mjs',import.meta.url),'utf8');assert.ok(!/fetch\(|requestAnimationFrame|setInterval|https?:/.test(helper));
});
