import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from '../vendor/three/three.module.min.js';
import {createOpeningCasing} from '../home3d/opening-casing.mjs';
import {updateWallSectionCaps} from '../home3d/shared-wall-render.mjs';
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-6,`${a} ≈ ${b}`);
test('cutaway post sections close only the two metal jambs and leave the passage open',()=>{
 const plane=new T.Plane(new T.Vector3(0,-1,0),1.3),root=createOpeningCasing(T,{width:2.4,height:2.5,casing:{width:.16,depth:.32},clippingPlane:plane,base:.11});root.position.y=.11;root.updateMatrixWorld(true);
 assert.equal(root.openingCasingSections.length,2);assert.equal(root.children.filter(n=>n.name==='casing_lintel').length,1);
 for(const {cap} of root.openingCasingSections){assert.equal(cap.visible,true);assert.deepEqual(cap.material.clippingPlanes,[]);assert.equal(cap.material.depthTest,true);assert.equal(cap.material.color.getHexString(),'424648');const b=new T.Box3().setFromObject(cap);near(b.min.y,1.3001);near(b.max.y,1.3001);near(b.max.z-b.min.z,.32);assert.ok(b.max.x<=-1.2+1e-6||b.min.x>=1.2-1e-6);}
});
test('section height follows overview, top and edit clipping; full room mode hides extra caps',()=>{
 const base=.11,height=2.5,plane=new T.Plane(new T.Vector3(0,-1,0),.43),root=createOpeningCasing(T,{width:2.4,height,clippingPlane:plane,base});root.position.set(4.2,base,-1.7);root.rotation.y=.65;
 for(const cut of [.29,.43,1.86,2.58]){plane.constant=cut;updateWallSectionCaps(root.openingCasingSections);root.updateMatrixWorld(true);for(const {cap} of root.openingCasingSections){assert.equal(cap.visible,true);near(cap.getWorldPosition(new T.Vector3()).y,cut-.0001);const normal=new T.Vector3(0,0,1).applyQuaternion(cap.getWorldQuaternion(new T.Quaternion()));near(normal.y,1);}}
 for(const cut of [base-.01,base,base+height,base+height+.2]){plane.constant=cut;updateWallSectionCaps(root.openingCasingSections);assert.ok(root.openingCasingSections.every(s=>!s.cap.visible));}
 assert.equal(root.children.filter(n=>!n.userData.openingCasingSectionCap).length,3);
});
