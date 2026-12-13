import {ApplianceModelScene} from '../home3d/appliance-model-scene.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import {fileURLToPath,pathToFileURL} from 'node:url';
import * as THREE from '../vendor/three/three.module.min.js';
import G from '../home-layout-model.js';
import DeviceModel from '../device-model.js';
import {deviceModelDimensions,devicePresentations,footprintInRoom,footprintsOverlap} from '../home3d/device-presentation.mjs';
import {isRenderedHit} from '../home3d/render-hit.mjs';
const root=fileURLToPath(new URL('..',import.meta.url)),temp=fs.mkdtempSync(path.join(os.tmpdir(),'synthetic-central-integration-'));
for(const name of ['objects','model-placement']){
  const from=path.join(root,'home3d',name+'.mjs');
  const source=fs.readFileSync(from,'utf8').replace(/(from\s+["'])([^"']+)(["'])/g,(_all,a,s,b)=>a+(s==='./objects.mjs'?pathToFileURL(path.join(temp,'objects.mjs')).href:s.startsWith('/vendor/')?pathToFileURL(path.join(root,s.slice(1))).href:s.startsWith('.')?pathToFileURL(path.resolve(path.dirname(from),s)).href:s)+b);
  fs.writeFileSync(path.join(temp,name+'.mjs'),source);
}
const O=await import(pathToFileURL(path.join(temp,'objects.mjs'))),M=await import(pathToFileURL(path.join(temp,'model-placement.mjs')));
test.after(()=>fs.rmSync(temp,{recursive:true,force:true}));
const now=100000,entity=(extra={})=>({entity_id:'climate.synthetic_duct',state:'cool',attributes:{hvac_action:'cooling'},stateObservation:{status:'fresh',confirmedAt:now},...extra});
const placement=(extra={})=>({entityId:'climate.synthetic_duct',roomId:'synthetic_room',x:.3,z:-.2,y:2.4,rotation:37,appearance:{type:'climate',style:'duct',material:'default',color:'#e1e3df',axisScale:{x:2,y:1.5,z:.8}},...extra});
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-5,`${a} ≈ ${b}`);
function resources(node){const set=new Set();node.traverse(n=>{if(n.geometry)set.add(n.geometry);for(const m of [n.material].flat().filter(Boolean))set.add(m);});return set;}

test('actual duct device keeps pose and axes, excludes airflow and locator from physical bounds, and remains pickable',()=>{
  const e=entity(),p=placement(),before=structuredClone(p),node=O.deviceObject(e,p,false,{now}),display=node.userData.centralAirDisplay;
  try{
    assert.equal(node.userData.physicalDisplay,'duct_ac');assert.equal(node.userData.id,e.entity_id);assert.deepEqual(p,before);
    assert.equal(node.userData.modelRoot.children[0],display.root);assert.equal(display.effect.parent,node);
    assert.equal(display.root.children[0].material.color.getHexString(),'e1e3df');
    const expected=deviceModelDimensions(p),shape=M.objectFootprint(node.userData.modelRoot);
    near(shape.width,expected.width);near(shape.depth,expected.depth);near(shape.top-shape.bottom,expected.height);
    // Reset only this isolated rendering node's orientation for a direct
    // front hit; placement data and the production scene are untouched.
    node.rotation.y=0;node.updateMatrixWorld(true);
    const ray=new THREE.Raycaster(new THREE.Vector3(p.x,p.y+.02,2),new THREE.Vector3(0,0,-1));
    assert.ok(ray.intersectObject(node.userData.modelRoot,true).some(isRenderedHit));
    assert.equal(ray.intersectObject(display.effect,true).length,0);
    for(const active of [true,false]){display.effect.visible=active;const bounds=M.objectFootprint(node.userData.modelRoot);near(bounds.width,expected.width);near(bounds.depth,expected.depth);}
  }finally{O.disposeTree(node);}
});

test('real scene observation refresh updates central display evidence in place and tick honors off stale reduced and hidden states',()=>{
  const context=vm.createContext({ApplianceModelScene,HomeLayout:G,THREE,...O,...M,footprintInRoom,footprintsOverlap});
  vm.runInContext(fs.readFileSync(path.join(root,'home3d/scene.mjs'),'utf8').replace(/^import[\s\S]*?;\n/gm,'').replace('export class HomeScene','class HomeScene')+'\nglobalThis.Scene=HomeScene;',context);
  const e=entity(),node=O.deviceObject(e,placement(),false,{now}),scene=Object.create(context.Scene.prototype),display=node.userData.centralAirDisplay,before=resources(node);
  scene.deviceNodes=new Map([[e.entity_id,node]]);
  try{
    for(const [sample,options,expected] of [[e,{},true],[entity({state:'off'}),{},false],[entity({attributes:{}}),{},false],[entity({stateObservation:{status:'stale',confirmedAt:now}}),{},false],[e,{reduced:true},false],[e,{active:false},false],[e,{animate:false},false]]){
      scene.refreshObservations({devices:[sample]});assert.equal(display.entity,sample);
      assert.equal(O.tickDeviceVisual(node,.016,{now,...options}),expected);assert.equal(display.effect.visible,expected);
    }
    scene.refreshObservations({devices:[e]});assert.equal(O.tickDeviceVisual(node,.016,{now:now+60001}),false);
    node.visible=false;assert.equal(O.tickDeviceVisual(node,.016,{now}),false);node.visible=true;
    for(let i=0;i<1000;i++)O.tickDeviceVisual(node,.016,{now});assert.deepEqual(resources(node),before);
    const counts=new Map();for(const resource of before){counts.set(resource,0);resource.addEventListener('dispose',()=>counts.set(resource,counts.get(resource)+1));}
    O.disposeTree(node);for(const count of counts.values())assert.equal(count,1);
  }catch(error){O.disposeTree(node);throw error;}
});

test('existing physical collision and height policies accept safe duct placement without granting sensor controls',()=>{
  const room={id:'synthetic_room',name:'演示空间',height:3,points:[{x:-4,z:-4},{x:4,z:-4},{x:4,z:4},{x:-4,z:4}]};
  const e=entity(),p=placement(),decision=next=>devicePresentations({rooms:[room],devices:[next]},{devices:[e]}).get(e.entity_id);
  assert.equal(decision(p).markerOnly,false);assert.equal(decision(p).physicalKind,'duct_ac');
  assert.equal(decision({...p,y:2.95}).reason,'room-boundary');assert.equal(decision({...p,x:4}).reason,'room-boundary');
  const sensor={...e,entity_id:'sensor.synthetic_display'},node=O.deviceObject(sensor,{...p,entityId:sensor.entity_id},false,{now});
  try{assert.equal(node.userData.centralAirDisplay.motionActive,false);assert.deepEqual(DeviceModel.panelControls({...sensor,appearance:p.appearance}),DeviceModel.panelControls(sensor));assert.equal(DeviceModel.panelControls(sensor).actions.length,0);}
  finally{O.disposeTree(node);}
});
