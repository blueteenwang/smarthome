import {registerHooks} from 'node:module';
import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from '../vendor/three/three.module.min.js';
import G from '../home-layout-model.js';
const hook=registerHooks({resolve(s,c,n){return n(s.startsWith('/vendor/')?new URL('..'+s,import.meta.url).href:s,c)}});
const {objectPartFootprints,partFootprintsOverlap}=await import('../home3d/model-placement.mjs');
const {footprintsOverlap}=await import('../home3d/device-presentation.mjs');
const {HomeScene}=await import('../home3d/scene.mjs');
const {furnishingObject,disposeTree}=await import('../home3d/objects.mjs');
test.after(()=>hook.deregister());
globalThis.HomeLayout=G;
function cylinder(x=0,z=0,y=0,{radius=.5,height=.2,sides=64}={}){
  const root=new T.Group(),mesh=new T.Mesh(new T.CylinderGeometry(radius,radius,height,sides),new T.MeshStandardMaterial());
  mesh.position.y=height/2;root.add(mesh);root.position.set(x,y,z);return root;
}
const part=object=>objectPartFootprints(object)[0];
test('round mesh narrow phase rejects rectangular false positives but retains real cylinder contact',()=>{
  const a=cylinder(),b=cylinder(.8,.8);
  try{
    assert.ok(footprintsOverlap(part(a),part(b)));
    assert.equal(part(a).polygon.length,64);
    assert.equal(partFootprintsOverlap(part(a),part(b)),false);
    b.position.set(.6,0,.6);assert.equal(partFootprintsOverlap(part(a),part(b)),true);
    b.position.set(.8,.3,.8);assert.equal(partFootprintsOverlap(part(a),part(b)),false);
    b.position.set(.6,.1,.6);assert.equal(partFootprintsOverlap(part(a),part(b)),true);
  }finally{disposeTree(a);disposeTree(b);}
});
test('affine ellipse, reflection and shear projections retain separation and real intersections',()=>{
  for(const transform of[
    new T.Matrix4().makeScale(2,1,.5),
    new T.Matrix4().makeRotationY(.71).multiply(new T.Matrix4().makeScale(-2,1,.5)),
    new T.Matrix4().set(1,0,.8,0,0,1,0,0,0,0,1,0,0,0,0,1),
  ]){
    const a=cylinder(),b=cylinder();a.matrixAutoUpdate=false;b.matrixAutoUpdate=false;
    try{
      a.matrix.copy(transform);b.matrix.copy(transform).multiply(new T.Matrix4().makeTranslation(.8,0,.8));
      assert.ok(part(a).polygon);assert.ok(part(b).polygon);
      assert.equal(partFootprintsOverlap(part(a),part(b)),false);
      b.matrix.copy(transform).multiply(new T.Matrix4().makeTranslation(.5,0,.5));
      assert.equal(partFootprintsOverlap(part(a),part(b)),true);
    }finally{disposeTree(a);disposeTree(b);}
  }
});
test('box obstacles, unsupported cylinders and instance matrices use conservative bounds',()=>{
  const a=cylinder(),b=cylinder(.8,.8),box=new T.Group();box.add(new T.Mesh(new T.BoxGeometry(.3,.2,.3),new T.MeshStandardMaterial()));box.position.set(.3,.1,.3);
  try{
    assert.equal(partFootprintsOverlap(part(a),part(box)),true);
    b.children[0].geometry.rotateY(.2);assert.equal(part(b).polygon,undefined);
    assert.equal(partFootprintsOverlap(part(a),part(b)),true,'unsupported cylinder box remains conservative');
    b.position.set(.9,0,.9);assert.equal(partFootprintsOverlap(part(a),part(b)),false,'precise circle can still disprove box intersection');
    b.position.set(.7,0,.7);assert.equal(partFootprintsOverlap(part(a),part(b)),true);
    const unsupported=cylinder(.8,.8,0,{sides:96});try{assert.equal(part(unsupported).polygon,undefined);}finally{disposeTree(unsupported);}
    const instances=new T.Group(),mesh=new T.InstancedMesh(new T.CylinderGeometry(.5,.5,.2,64),new T.MeshStandardMaterial(),2);
    mesh.setMatrixAt(0,new T.Matrix4().makeTranslation(5,.1,5));mesh.setMatrixAt(1,new T.Matrix4().makeTranslation(0,.1,0));instances.add(mesh);
    try{assert.equal(part(instances).polygon,undefined);assert.equal(partFootprintsOverlap(part(a),part(instances)),true);}finally{disposeTree(instances);}
  }finally{disposeTree(a);disposeTree(b);disposeTree(box);}
});
test('split table editor accepts independent circular parts and still rejects actual stem collisions',()=>{
  const layout=G.validate({...G.empty(),rooms:[{id:'synthetic_room',name:'Synthetic room',spaceId:null,x:0,z:0,rotation:0,height:2.7,color:'#667788',points:[{x:-3,z:-3},{x:3,z:-3},{x:3,z:3},{x:-3,z:3}],openings:[],decor:{kind:'none',items:[
    {id:'main',appearance:{type:'coffee_table',style:'drum',material:'marble'},x:0,z:0,y:0,rotation:0,scale:1},
    {id:'side',appearance:{type:'coffee_table',style:'pedestal_side',material:'marble'},x:-.65,z:.4,y:0,rotation:0,scale:1},
  ]}}]});
  const group=furnishingObject(layout.rooms[0]),scene=Object.assign(Object.create(HomeScene.prototype),{layout,furnitureNodes:new Map(group.children.map(n=>[n.userData.id,n]))});
  try{
    const main=group.children.find(n=>n.userData.key==='main'),side=group.children.find(n=>n.userData.key==='side');
    assert.equal(scene.furnitureFits(main.userData.id,{}),true);
    assert.equal(scene.furnitureFits(side.userData.id,{}),true);
    assert.equal(scene.furnitureFits(side.userData.id,{x:0,z:0}),false,'side stem must not pass through main top');
  }finally{disposeTree(group);}
});
