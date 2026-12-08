import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from '../vendor/three/three.module.min.js';
import {createLaundryAppliance,createLaundryTowerCabinet,createStackedWasher} from '../home3d/laundry-furnishings.mjs';
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-6,`${a} != ${b}`);
function dispose(root){const resources=new Set();root.traverse(n=>{if(n.geometry)resources.add(n.geometry);if(n.material)resources.add(n.material);});for(const resource of resources)resource.dispose();}

test('separate washer and dryer contain one unit at a floor origin with distinct controls',()=>{
 for(const kind of ['washer','dryer']){
  const root=createLaundryAppliance(THREE,{kind});
  try{
   const bounds=new THREE.Box3().setFromObject(root),size=bounds.getSize(new THREE.Vector3());
   near(bounds.min.y,0);near(size.y,.9);near(size.x,.65);near(size.z,.68);
   assert.ok(root.getObjectByName(`${kind}_circular_door`));assert.ok(root.getObjectByName(`${kind}_control_display`));
   assert.equal(root.getObjectByName(`${kind==='washer'?'dryer':'washer'}_body`),undefined);
   assert.equal(root.getObjectByName('stacking_connector'),undefined);assert.equal(root.userData.laundryFurniture.kind,kind);
  }finally{dispose(root);}
 }
 assert.throws(()=>createLaundryAppliance(THREE,{kind:'unknown'}),RangeError);
});

test('independent tower lowers only the upper cabinet to a two-centimetre dryer gap while preserving appliance geometry',()=>{
 const tower=createLaundryTowerCabinet(THREE),washer=createLaundryAppliance(THREE,{kind:'washer'}),dryer=createLaundryAppliance(THREE,{kind:'dryer'}),legacy=createStackedWasher(THREE,{overhead:true});
 try{
  dryer.position.y=.92;dryer.updateMatrixWorld(true);
  assert.equal(tower.getObjectByName('washer_body'),undefined);assert.equal(tower.getObjectByName('dryer_body'),undefined);
  near(new THREE.Box3().setFromObject(tower.getObjectByName('washer_upper_cabinet_case')).min.y,1.84);
  for(const [unit,name] of [[washer,'washer_body'],[dryer,'dryer_body'],[tower,'washer_upper_cabinet_case']]){
   const actual=new THREE.Box3().setFromObject(unit.getObjectByName(name)),expected=new THREE.Box3().setFromObject(legacy.getObjectByName(name));
   near(actual.min.y,expected.min.y-(name==='washer_upper_cabinet_case'?.08:0));near(actual.max.y,expected.max.y);near(actual.min.z,expected.min.z);near(actual.max.x,expected.max.x);near(actual.max.z,expected.max.z);
  }
  assert.equal(tower.userData.laundryFurniture.height,2.55);
 }finally{for(const root of [tower,washer,dryer,legacy])dispose(root);}
});
