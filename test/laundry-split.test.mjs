import test from 'node:test';
import assert from 'node:assert/strict';
import {splitLaundryFurniture} from '../home3d/laundry-split.mjs';
const A=globalThis.HomeObjectAppearance;
const layout=()=>({rooms:[{id:'example_room',height:4,decor:{items:[{id:'example_stack',model:'stacked_washer_overhead',x:2,z:3,y:.15,rotation:42,scale:.8,axisScale:{x:1.2,y:1.3,z:.9},color:'#334455'}]}}],devices:[]});
test('split preserves source frame, color, independent appliance geometry and empty tower cabinet',()=>{
  const input=layout(),before=structuredClone(input),out=splitLaundryFurniture(input,'example_room','example_stack');
  assert.deepEqual(input,before);
  const [old,washer,dryer,cabinet]=out.rooms[0].decor.items;
  assert.equal(old.hidden,true);assert.equal(A.furnitureModel(washer),'washer');assert.equal(A.furnitureModel(dryer),'dryer');assert.equal(A.furnitureModel(cabinet),'laundry_tower_cabinet');
  for(const part of [washer,dryer,cabinet]){assert.equal(part.x,2);assert.equal(part.z,3);assert.equal(part.rotation,42);assert.equal(part.scale,.8);assert.equal(part.color,part===cabinet?undefined:'#334455');assert.deepEqual(part.axisScale,{x:1.2,y:1.3,z:.9});}
  assert.equal(washer.y,.15);assert.equal(dryer.y,.15+.92*.8*1.3);assert.equal(cabinet.y,.15);
  assert.throws(()=>splitLaundryFurniture(out,'example_room','example_stack'),/已隐藏/);
});
test('both explicitly selected real entities replace illustrations without duplicate placements',()=>{
  const input=layout();input.devices=[{entityId:'sensor.example_washer',roomId:'other',x:0,z:0,y:1,rotation:0,name:'示例自定名称',nameSource:'custom',featured:true,inferredPosition:true}];input.hiddenDevices=['sensor.example_washer','sensor.example_other'];
  const out=splitLaundryFurniture(input,'example_room','example_stack',{washerEntityId:'sensor.example_washer',dryerEntityId:'switch.example_dryer'});
  assert.equal(out.devices.length,2);assert.equal(out.rooms[0].decor.items.length,2);
  const washer=out.devices[0],dryer=out.devices[1];
  assert.equal(washer.entityId,'sensor.example_washer');assert.equal(washer.roomId,'example_room');assert.equal(washer.name,'示例自定名称');assert.equal(washer.featured,true);assert.equal(washer.inferredPosition,undefined);
  assert.equal(washer.y,.15+.12);assert.equal(dryer.y,.15+.92*.8*1.3+.12);assert.equal(washer.rotation,-42);assert.equal(dryer.rotation,-42);
  assert.equal(washer.appearance.type,'washer');assert.equal(dryer.appearance.type,'dryer');assert.deepEqual(washer.appearance.axisScale,{x:.96,y:1.04,z:.7200000000000001});
  assert.deepEqual(out.hiddenDevices,['sensor.example_other']);assert.equal(input.devices[0].roomId,'other');
});
test('rendered snapshot permits a fitted preset without inventing HA device identities',()=>{
  const input={rooms:[{id:'example_room',decor:{items:[]}}],devices:[]};
  const out=splitLaundryFurniture(input,'example_room','preset_washer',{sourceModel:'stacked_washer',sourceFrame:{x:1,z:2,y:0,rotation:-30,scale:.6}});
  assert.equal(out.rooms[0].decor.items.length,3);assert.equal(out.devices.length,0);assert.equal(out.rooms[0].decor.items[2].y,.92*.6);
});
test('invalid source, partial/repeated entity selection and colliding output IDs fail without changes',()=>{
  const input=layout(),before=structuredClone(input);
  for(const options of [{washerEntityId:'sensor.example_washer'},{washerEntityId:'sensor.example_same',dryerEntityId:'sensor.example_same'},{washerEntityId:'invalid',dryerEntityId:'switch.example_dryer'},{sourceModel:'washer'}])assert.throws(()=>splitLaundryFurniture(input,'example_room','example_stack',options));
  assert.throws(()=>splitLaundryFurniture(input,'missing_room','example_stack'));assert.throws(()=>splitLaundryFurniture(input,'example_room','missing_item'));
  assert.deepEqual(input,before);
  input.rooms[0].decor.items.push({id:'example_stack_dryer',model:'dryer'});assert.throws(()=>splitLaundryFurniture(input,'example_room','example_stack'),/标识已存在/);
});
test('new typed appearances round trip through legacy export',()=>{
  assert.deepEqual(A.normalizeFurniture({model:'laundry_tower_cabinet'}),{type:'sideboard',style:'laundry_tower',material:'default'});
  assert.equal(A.deviceModel({type:'dryer'}),'dryer');
  const out=splitLaundryFurniture(layout(),'example_room','example_stack');
  const legacy=A.toLegacyLayout(out);assert.equal(legacy.rooms[0].decor.items[2].model,'dryer');assert.equal(legacy.rooms[0].decor.items[3].model,'laundry_tower_cabinet');
});
