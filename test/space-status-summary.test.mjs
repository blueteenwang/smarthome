import test from 'node:test';
import assert from 'node:assert/strict';
import {roomDeviceSummary} from '../home3d/display-policy.mjs';
const room={id:'synthetic-room'},now=100000;
const d=(entity_id,state,attributes={},extra={})=>({entity_id,state,attributes,...extra});
const summary=(devices,options={},placements=devices.map(d=>({entityId:d.entity_id,roomId:room.id})))=>roomDeviceSummary(room,placements,devices,{now,...options});
test('counts only explicit active domain states and separates lights',()=>{
 const result=summary([d('light.example','on'),d('fan.example','on'),d('cover.example','opening'),d('vacuum.example','cleaning'),d('climate.example','auto',{hvac_action:'cooling'}),d('media_player.example','playing')]);
 assert.deepEqual(result,{running:5,lightOn:1,attention:0,stale:0,offline:0,unknown:0,needsSync:0,label:'亮灯 1 · 运行 5'});
});
test('idle modes, presence and arbitrary readings do not invent operation or alarm',()=>{
 const result=summary([d('vacuum.example','docked'),d('climate.example','auto',{hvac_action:'idle'}),d('media_player.example','idle'),d('camera.example','streaming'),d('sensor.example','25'),d('binary_sensor.motion','on',{device_class:'motion'}),d('binary_sensor.example','on'),d('switch.config','on',{entity_category:'config'}),d('switch.outlet','on'),d('water_heater.example','on')]);
 assert.equal(result.running,0);assert.equal(result.attention,0);assert.doesNotMatch(result.label,/告警|无人/);
});
test('only explicit fresh attention classes count and stale is separate',()=>{
 const result=summary(['smoke','gas','moisture','problem','battery'].map(kind=>d('binary_sensor.'+kind,'on',{device_class:kind})).concat([
  d('binary_sensor.old','on',{device_class:'smoke'},{stateObservation:{status:'stale'}}),d('light.unknown','unknown'),d('fan.offline','on',{}, {available:false})]));
 assert.equal(result.attention,5);assert.equal(result.stale,3);assert.equal(result.running,0);
});
test('observation boundary, future observations and missing clocks remain conservative',()=>{
 assert.equal(summary([d('fan.a','on',{}, {stateObservation:{status:'fresh',confirmedAt:now-60000}})]).running,1);
 assert.equal(summary([d('fan.a','on',{}, {stateObservation:{status:'fresh',confirmedAt:now-60001}})]).stale,1);
 assert.equal(summary([d('fan.a','on',{}, {stateObservation:{status:'fresh',confirmedAt:now+1}})]).stale,1);
 assert.equal(summary([d('fan.a','on',{}, {stateObservation:{status:'fresh'}})]).running,1);
});
test('exact placement ownership prevents duplicate counts and crossing room boundaries',()=>{
 const devices=[d('fan.a','on'),d('fan.b','on')];
 const result=summary(devices,{},[{entityId:'fan.a',roomId:room.id},{entityId:'fan.a',roomId:room.id},{entityId:'fan.b',roomId:'another-room'}]);
 assert.equal(result.running,1);
 assert.equal(summary(devices,{},[{entityId:'fan.a',roomId:room.id},{entityId:'fan.a',roomId:'another-room'}]).running,0);
 assert.equal(summary(devices,{},[{entityId:'fan.missing',roomId:room.id}]).stale,1);
});
test('valid physical groups deduplicate without borrowing unplaced members',()=>{
 const devices=[d('fan.a','on',{}, {deviceId:'synthetic-a'}),d('cover.a','opening',{}, {deviceId:'synthetic-a'}),d('fan.other','on',{}, {deviceId:'synthetic-other'})];
 const groups=[{primary:devices[0],members:devices.slice(0,2)}],before=structuredClone(devices);
 assert.equal(summary(devices,{groups}).running,2);
 assert.equal(summary(devices,{groups},[{entityId:'fan.a',roomId:room.id}]).running,1);
 assert.deepEqual(devices,before);
});
test('different devices and conflicting washer dryer evidence never merge',()=>{
 for(const sameId of [false,true]){
 const devices=[d('fan.washer','on',{device_class:'washer'},{deviceId:'synthetic-washer'}),d('fan.dryer','on',{device_class:'dryer'},{deviceId:sameId?'synthetic-washer':'synthetic-dryer'})];
 assert.equal(summary(devices,{groups:[{primary:devices[0],members:devices}]}).running,2);
 }
});
