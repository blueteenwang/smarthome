import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from '../vendor/three/three.module.min.js';
import {createOpeningCasing} from '../home3d/opening-casing.mjs';
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-6,`${a} ≈ ${b}`);
test('three-sided casing keeps every point of the original passage clear and has exact editable dimensions',()=>{
 const root=createOpeningCasing(T,{width:2.4,height:2.5,casing:{style:'dark_steel',width:.13,depth:.17,color:'#454545'}});
 assert.equal(root.children.length,3);assert.equal(root.userData.openingCasing,true);
 const bounds=new T.Box3().setFromObject(root);near(bounds.min.x,-1.33);near(bounds.max.x,1.33);near(bounds.min.y,0);near(bounds.max.y,2.63);near(bounds.min.z,-.085);near(bounds.max.z,.085);
 for(const child of root.children){const b=new T.Box3().setFromObject(child);assert.ok(b.max.x<=-1.2+1e-6||b.min.x>=1.2-1e-6||b.min.y>=2.5-1e-6);assert.equal(child.userData.openingCasing,true);assert.equal(child.material.color.getHexString(),'454545');assert.equal(child.material.metalness,.72);assert.equal(child.material.userData.furnitureFinish,false);}
 assert.equal(new Set(root.children.map(x=>x.geometry)).size,1);assert.equal(new Set(root.children.map(x=>x.material)).size,1);
 let lights=0;root.traverse(x=>{if(x.isLight)lights++;if(x.isMesh)assert.equal(x.material.map,null);});assert.equal(lights,0);
});
test('casing defaults remain neutral steel and reject malformed configurations',()=>{
 const root=createOpeningCasing(T,{width:1,height:2});assert.equal(root.children[0].material.color.getHexString(),'424648');near(root.children[0].scale.x,.16);near(root.children[0].scale.z,.14);
 for(const options of [{width:0,height:2},{width:1,height:NaN},{width:1,height:2,casing:{width:-.1}},{width:1,height:2,casing:{style:'door'}},{width:1,height:2,casing:{color:'red'}}])assert.throws(()=>createOpeningCasing(T,options),RangeError);
});
