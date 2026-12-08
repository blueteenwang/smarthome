import test from 'node:test';
import assert from 'node:assert/strict';
import {deviceGroups,deviceChoices,deviceNames,groupForDevice,groupCommonDevices} from '../home3d/device-groups.mjs';
const d=(entity_id,deviceId,extra={})=>({entity_id,deviceId,attributes:{friendly_name:'Example device'},...extra});
test('consolidates registry states and retains original records and layout',()=>{
 const primary=d('climate.example','a',{displayName:'Example climate',x:12}),sensor=d('sensor.temperature','a'),rows=[sensor,primary],before=structuredClone(rows);
 const [g]=deviceGroups(rows);assert.equal(g.primary,primary);assert.deepEqual(deviceChoices(rows),[primary]);assert.deepEqual(groupCommonDevices(g),[primary]);
 assert.equal(deviceNames(rows).get(sensor.entity_id),'Example climate');assert.equal(groupForDevice([g],sensor),g);assert.deepEqual(rows,before);assert.deepEqual(deviceChoices(rows,{showAux:true}),rows);
});
test('cover retains distinct companion light and fan direct controls',()=>{
 const rows=[d('cover.rack','a'),d('light.rack','a'),d('fan.rack','a'),d('sensor.status','a')];
 const [g]=deviceGroups(rows);assert.equal(g.primary,rows[0]);assert.deepEqual(groupCommonDevices(g),rows.slice(0,3).sort((a,b)=>a===rows[0]?-1:b===rows[0]?1:a.entity_id.localeCompare(b.entity_id)));
});
test('multiple channels and ambiguous diagnostics remain visible',()=>{
 for(const type of ['light','switch','cover','climate']) {
  const rows=[d(`${type}.a`,'a'),d(`${type}.b`,'a'),d('sensor.status','a')];
  assert.deepEqual(deviceChoices(rows),rows);assert.equal(deviceGroups(rows).length,0);
 }
 const rows=[d('cover.a','a'),d('switch.unknown','a'),d('sensor.status','a')];assert.deepEqual(deviceChoices(rows),rows);
});
test('no IDs, exact different IDs, and matching names never imply identity',()=>{
 const rows=[d('sensor.a'),d('sensor.b',''),d('sensor.c',' '),d('sensor.d','one'),d('sensor.e',' one')];assert.deepEqual(deviceChoices(rows),rows);assert.equal(deviceGroups(rows).length,0);
});
test('sensor-only groups have stable selection independent of state and input order',()=>{
 const rows=[d('sensor.temperature','a',{state:'22'}),d('sensor.humidity','a',{state:'40'})];
 const summary=rows=>deviceGroups(rows).map(g=>[g.primary.entity_id,g.members.map(d=>d.entity_id)]);
 assert.deepEqual(summary(rows),summary([...rows].reverse()));assert.deepEqual(summary(rows),summary(rows.map(d=>({...d,state:'unavailable'}))));assert.equal(deviceGroups(rows,{placedIds:['sensor.temperature']})[0].primary,rows[0]);assert.deepEqual(groupCommonDevices(deviceGroups(rows)[0]),[]);
});
test('washer and dryer use laundry policy and explicit power only',()=>{
 const rows=[d('sensor.wash','washer',{attributes:{friendly_name:'Example washing machine'}}),d('switch.power','washer'),d('sensor.dry','dryer',{attributes:{friendly_name:'Example dryer'}}),d('switch.child_lock','dryer')];
 const groups=deviceGroups(rows);assert.equal(groups.length,2);assert.equal(deviceChoices(rows).length,2);assert.deepEqual(groups.flatMap(groupCommonDevices),[rows[1]]);assert.equal(new Set(groups.map(g=>g.name)).size,2);
});


test('conflicting washer and dryer evidence in one registry bucket never collapses either appliance',()=>{
 for(const [washer,dryer] of [
  [{device_class:'washer'},{device_class:'dryer'}],
  [{device_class:'washing_machine'},{device_class:'dryer'}],
  [{friendly_name:'Synthetic washing machine'},{friendly_name:'Synthetic dryer'}],
  [{friendly_name:'示例洗衣机'},{friendly_name:'示例烘干机'}],
  [{model:'Washing machine example'},{model:'Dryer example'}]
 ]){
  const rows=[d('sensor.washer_state','shared',{attributes:washer}),d('sensor.dryer_state','shared',{attributes:dryer}),d('sensor.shared_diagnostic','shared')];
  assert.equal(deviceGroups(rows).length,0);assert.deepEqual(deviceChoices(rows),rows);assert.equal(deviceNames(rows).size,0);
 }
});
