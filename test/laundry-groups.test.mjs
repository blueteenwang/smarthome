import test from 'node:test';
import assert from 'node:assert/strict';
import {laundryGroups,laundryDeviceChoices,laundryPowerMember,laundryNames} from '../home3d/laundry-groups.mjs';
const d=(entity_id,deviceId,name='功率',extra={})=>({entity_id,deviceId,attributes:{friendly_name:name,...extra}});

test('groups exact registry IDs and prefers switch, keeping original records',()=>{
  const sensor=d('sensor.watts','a','洗衣机功率'),power=d('switch.power','a'),other=d('light.room','b','灯');
  const devices=[sensor,other,power],before=structuredClone(devices);
  const [group]=laundryGroups(devices);
  assert.equal(group.primary,power);assert.deepEqual(group.members,[power,sensor]);
  assert.deepEqual(laundryDeviceChoices(devices),[other,power]);
  assert.deepEqual(devices,before);
  assert.deepEqual(laundryDeviceChoices(devices,{showAux:true}),devices);
});

test('missing IDs and names alone never merge; separate machines stay separate',()=>{
  const devices=[d('sensor.a',null,'洗衣机'),d('sensor.b','','洗衣机'),d('sensor.c',' ','dryer'),d('sensor.d','one','dryer'),d('sensor.e','two','dryer')];
  assert.equal(laundryGroups(devices).length,2);
  assert.deepEqual(laundryDeviceChoices(devices),devices);
  assert.equal(laundryGroups([d('sensor.a','x','洗衣机'),d('sensor.b',' x','洗衣机')]).length,2);
});

test('ordinary dryers, washer model evidence, and device classes classify conservatively',()=>{
  assert.equal(laundryGroups([d('sensor.a','a','空气干燥'),d('sensor.b','b','washer'),d('sensor.c','c','Hairdryer'),d('sensor.d','d','干燥机')]).length,0);
  for(const extra of [{device_class:'washer'},{device_class:'dryer'},{device_class:'washing_machine'},{model:'Washing machine X'},{model:'Dryer X'}])assert.equal(laundryGroups([d('sensor.a','a','设备',extra)]).length,1);
});

test('placement wins and saved siblings remain available through auxiliary view',()=>{
  const a=d('sensor.a','a','洗衣机'),b=d('switch.b','a'),c=d('sensor.c','a');
  assert.equal(laundryGroups([b,c,a],{placedIds:['sensor.a']})[0].primary,a);
  assert.deepEqual(laundryDeviceChoices([a,b,c],{placedIds:['sensor.a','sensor.c']}),[a]);
  assert.deepEqual(laundryDeviceChoices([a,b,c],{placedIds:['sensor.a','sensor.c'],showAux:true}),[a,b,c]);
});

test('representatives and member ordering are stable across catalog order',()=>{
  const devices=[d('sensor.z','a','洗衣机'),d('switch.z','a'),d('switch.a','a'),d('sensor.b','b','dryer')];
  const summarize=rows=>laundryGroups(rows).map(g=>[g.primary.entity_id,g.members.map(d=>d.entity_id),g.name]);
  assert.deepEqual(summarize(devices),summarize([...devices].reverse()));
});

test('child lock is never promoted to main machine power; names omit sensor suffixes',()=>{
 const lock=d('switch.child_lock','one','洗衣机 童锁'),status=d('sensor.run_status','one','洗衣机运行状态');
 const group=laundryGroups([lock,status])[0];
 assert.equal(group.primary,status);assert.equal(laundryPowerMember(group),undefined);
 assert.equal(laundryNames([lock,status]).get(lock.entity_id),'洗衣机');
 const power=d('switch.machine_power','one','洗衣机 电源');
 assert.equal(laundryPowerMember(laundryGroups([lock,status,power])[0]),power);
});


test('conflicting appliances sharing a registry ID remain separate entries without assigning diagnostics',()=>{
 const rows=[d('sensor.washer','shared','Synthetic washing machine'),d('sensor.dryer','shared','Synthetic dryer'),d('sensor.diagnostic','shared','Synthetic diagnostic')];
 assert.equal(laundryGroups(rows).length,0);assert.deepEqual(laundryDeviceChoices(rows),rows);assert.equal(laundryNames(rows).size,0);
 const distinct=[{...rows[0],deviceId:'washer'},{...rows[1],deviceId:'dryer'}];assert.equal(laundryGroups(distinct).length,2);
});
