import test from 'node:test';
import assert from 'node:assert/strict';
import Model from '../home-layout-model.js';
import {axisScaleForDimension,AXIS_SCALE_LIMITS} from '../home3d/furniture-size.mjs';
import {calibrateLayout} from '../home3d/plan-calibration.mjs';

const room=()=>({id:'synthetic-axis-room',name:'示例空间',spaceId:null,x:0,z:0,rotation:0,height:3,color:'#445566',points:[{x:-3,z:-3},{x:3,z:-3},{x:3,z:3},{x:-3,z:3}],openings:[],decor:{kind:'none',items:[{id:'axis_sofa',model:'sofa',name:'示例沙发',x:0,z:0,rotation:37,scale:1.137}]}});
function fixture(){return Model.validate({...Model.empty(),rooms:[room()],devices:[{entityId:'light.synthetic_axis',roomId:'synthetic-axis-room',x:1,z:1,y:1,rotation:37,appearance:{model:'ceiling_light',color:'#aabbcc'}}]});}
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-10,`${a} ≈ ${b}`);

test('legacy layouts are unchanged and all-one factors are omitted for furniture and devices',()=>{
 const source=fixture(),before=structuredClone(source),withOnes=structuredClone(source);
 withOnes.rooms[0].decor.items[0].axisScale={x:1,y:1,z:1};withOnes.devices[0].appearance.axisScale={x:1,y:1,z:1};
 assert.deepEqual(Model.validate(withOnes),before);assert.deepEqual(source,before);
 const deviceOnly=structuredClone(source);deviceOnly.devices[0].appearance={model:'auto',axisScale:{x:1,y:1,z:1}};
 assert.equal(Model.validate(deviceOnly).devices[0].appearance,undefined);
});

test('independent factors round trip with precision, legacy uniform scale and style retained',()=>{
 const source=fixture(),factors={x:1.23456789,y:.5,z:2.34567891};
 source.rooms[0].decor.items[0].axisScale=factors;source.devices[0].appearance.axisScale={x:.1,y:10,z:.5};
 const restored=Model.validate(JSON.parse(JSON.stringify(Model.validate(source))));
 assert.deepEqual(restored.rooms[0].decor.items[0].axisScale,factors);assert.equal(restored.rooms[0].decor.items[0].scale,1.137);
 assert.deepEqual(restored.devices[0].appearance.axisScale,{x:.1,y:10,z:.5});assert.equal(restored.devices[0].appearance.color,'#aabbcc');
 assert.equal(restored.devices[0].entityId,'light.synthetic_axis');
});

test('furniture nested writes update just one axis, preserve source and allow complete reset',()=>{
 const source=fixture(),before=structuredClone(source),selection={type:'furniture',id:'synthetic-axis-room::axis_sofa'};
 const first=Model.updateProperty(source,selection,'axisScale.x',2),second=Model.updateProperty(first,selection,'axisScale.z',.5);
 assert.deepEqual(second.rooms[0].decor.items[0].axisScale,{x:2,y:1,z:.5});assert.deepEqual(source,before);
 const reset=Model.setFurniture(second,selection.id,{axisScale:null});assert.equal(reset.rooms[0].decor.items[0].axisScale,undefined);assert.equal(reset.rooms[0].decor.items[0].scale,1.137);
 assert.throws(()=>Model.updateProperty(source,selection,'axisScale.angle',2));
 const preset=Model.setFurniture(source,'synthetic-axis-room::living_sofa',{axisScale:{y:1.5}});
 assert.deepEqual(preset.rooms[0].decor.items.find(item=>item.id==='living_sofa').axisScale,{x:1,y:1.5,z:1});
});

test('device nested factors preserve appearance and reset without changing actual device identity',()=>{
 const source=fixture(),selection={type:'device',id:'light.synthetic_axis'};
 const next=Model.updateProperty(source,selection,'appearance.axisScale.y',2);
 assert.deepEqual(next.devices[0].appearance.axisScale,{x:1,y:2,z:1});assert.equal(Model.deviceAppearanceModel(next.devices[0].appearance),'ceiling_light');assert.equal(next.devices[0].appearance.model,undefined);
 const reset=Model.updateProperty(next,selection,'appearance.axisScale',null);assert.equal(reset.devices[0].appearance.axisScale,undefined);assert.equal(reset.devices[0].appearance.color,'#aabbcc');
 assert.throws(()=>Model.updateProperty(source,selection,'appearance.axisScale.__proto__',2));
 const auto=Model.updateProperty(Model.updateProperty(source,selection,'appearance',null),selection,'appearance.axisScale.x',2);
 assert.deepEqual(auto.devices[0].appearance,{type:'auto',style:'standard',material:'default',axisScale:{x:2,y:1,z:1}});
});

test('invalid, inherited and executable factor fields fail instead of silently vanishing',()=>{
 const values=[null,[],2,'2',{x:0},{x:.09999},{y:10.0001},{z:NaN},{x:Infinity},{x:'2'},{x:null},{x:undefined},{width:2},Object.create({x:2})];
 const getter=Object.defineProperty({},'x',{enumerable:true,get(){assert.fail('must not execute getters')}});values.push(getter);
 for(const axisScale of values){
  const source=fixture();source.rooms[0].decor.items[0].axisScale=axisScale;assert.throws(()=>Model.validate(source));
  const device=fixture();device.devices[0].appearance.axisScale=axisScale;assert.throws(()=>Model.validate(device));
 }
});

test('a duplicate, room rebase and plan calibration preserve independent factors',()=>{
 const source=fixture(),factors={x:1.7,y:.8,z:.6};source.rooms[0].decor.items[0].axisScale=factors;source.devices[0].appearance.axisScale={x:2,y:.5,z:1.5};
 const copied=Model.setFurniture(source,'synthetic-axis-room::axis_copy',{...source.rooms[0].decor.items[0],id:'axis_copy',x:-1,z:-1});
 assert.deepEqual(copied.rooms[0].decor.items[1].axisScale,factors);
 const candidate={...room(),x:.1,rotation:17};delete candidate.decor;
 const rebased=Model.rebuildRoomLayout(source,[candidate],[]).layout;
 assert.deepEqual(rebased.rooms[0].decor.items[0].axisScale,factors);assert.deepEqual(rebased.devices[0].appearance.axisScale,{x:2,y:.5,z:1.5});
 const planned={...source,plan:{imageId:'11111111-1111-4111-8111-111111111111',width:12,depth:12,x:0,z:0,rotation:0,opacity:.5}};
 const calibrated=calibrateLayout(planned,{start:{u:.25,v:.5},end:{u:.75,v:.5},lengthMeters:9},Model).layout;
 assert.deepEqual(calibrated.rooms[0].decor.items[0].axisScale,factors);assert.equal(calibrated.rooms[0].decor.items[0].scale,1.137);assert.deepEqual(calibrated.devices[0].appearance.axisScale,{x:2,y:.5,z:1.5});
});

test('metre dimension changes update exactly one independent factor at arbitrary object yaw',()=>{
 const shape={width:2.4,depth:1.6,height:1.2,rotation:37},initial={x:2,y:.5,z:4},before=structuredClone(initial);
 assert.deepEqual(axisScaleForDimension({shape,axisScale:initial,dimension:'width',target:3.6}),{x:3,y:.5,z:4});
 assert.deepEqual(axisScaleForDimension({shape,axisScale:initial,dimension:'depth',target:.8}),{x:2,y:.5,z:2});
 assert.deepEqual(axisScaleForDimension({shape,axisScale:initial,dimension:'height',target:2.4}),{x:2,y:1,z:4});
 assert.deepEqual(initial,before);assert.deepEqual(axisScaleForDimension({shape,dimension:'width',target:1.2}),{x:.5,y:1,z:1});
 assert.deepEqual(AXIS_SCALE_LIMITS,{min:.1,max:10});
});

test('independent target limits reject real overflow and invalid metadata while tolerating endpoint arithmetic noise',()=>{
 const shape={width:1,depth:2,height:3};
 near(axisScaleForDimension({shape,dimension:'width',target:.1}).x,.1);near(axisScaleForDimension({shape,dimension:'width',target:10}).x,10);
 near(axisScaleForDimension({shape,axisScale:{x:(.4168*.1)/.4168},dimension:'width',target:1}).x,.1);
 for(const target of [0,-1,NaN,Infinity,.0999,10.0001])assert.throws(()=>axisScaleForDimension({shape,dimension:'width',target}));
 for(const axisScale of [null,[],{width:2},{y:20},{z:'2'}])assert.throws(()=>axisScaleForDimension({shape,axisScale,dimension:'width',target:1}));
 for(const dimension of ['angle','__proto__',['width']])assert.throws(()=>axisScaleForDimension({shape,dimension,target:1}));
});
