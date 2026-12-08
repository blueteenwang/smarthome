const test = require('node:test');
const assert = require('node:assert/strict');
const {householdActivity, projectHouseholdContext} = require('../lib/household-context');

const NOW = 2000000;
function setup(domain='sensor', attributes={}, extra={}) {
  const id=domain+'.synthetic_metric';
  return {id,directory:new Map([[id,{entity_id:id,attributes:{friendly_name:'演示设备',...attributes},...extra}]]),events:[],changes:[]};
}
function add(input,{id,entityId=input.id,from='off',to='on',field='state',at=NOW,attributes,source={adapter:'ha'}}={}) {
  const eventId=id||'synthetic-event-'+input.events.length;
  input.events.push({id:eventId,type:'device.state.changed',occurredAt:at,receivedAt:at,source,payload:{entity_id:entityId,...(attributes?{attributes}:{})},changes:{[field]:{before:from,after:to}}});
  input.changes.push({id:eventId,type:'device.state.changed',roomId:'synthetic-room',entityId,occurredAt:at,receivedAt:at,label:'演示设备 · '+from+' → '+to,changes:[{field,from,to}],actor:'unknown'});
}
function activity(input) {return householdActivity([...input.changes].sort((a,b)=>b.occurredAt-a.occurredAt),input.directory,input.events);}

test('network counters, rate sensors and unknown metrics do not crowd out family activity',()=>{
  for(const attributes of [{device_class:'data_rate',unit_of_measurement:'B/s'},{state_class:'total_increasing',unit_of_measurement:'packets'},{unit_of_measurement:'packets/s'},{device_class:'data_size'},{device_class:'unknown_metric'}]){
    const input=setup('sensor',attributes);add(input,{from:'2623.39403741112',to:'3394.251096580742'});assert.deepEqual(activity(input),[]);
  }
});
test('semantic metadata, not words in a device name, determines visibility',()=>{
  const input=setup('sensor',{device_class:'temperature',unit_of_measurement:'°C',friendly_name:'演示网络路由吞吐量'});add(input,{from:'20',to:'21'});assert.equal(activity(input).length,1);
  const unrelated=setup('sensor',{device_class:'data_rate',friendly_name:'演示房间温度'});add(unrelated,{from:'20',to:'21'});assert.deepEqual(activity(unrelated),[]);
});
test('diagnostic and config routine updates are omitted without losing safety alerts',()=>{
  for(const entity_category of ['diagnostic','config']){
    const noisy=setup('sensor',{device_class:'temperature',entity_category});add(noisy,{from:20,to:22});assert.deepEqual(activity(noisy),[]);
    const alarm=setup('binary_sensor',{device_class:'smoke',entity_category});add(alarm,{from:'off',to:'on'});add(alarm,{from:'on',to:'off',at:NOW+100});assert.equal(activity(alarm).length,2);assert.ok(activity(alarm).every(row=>row.category==='alert'));
  }
});
test('functional device offline, recovery and removal remain visible even with diagnostic category',()=>{
  const input=setup('switch',{entity_category:'diagnostic'});add(input,{from:'7',to:'unavailable'});add(input,{from:'unavailable',to:'8',at:NOW+100});assert.equal(activity(input).length,2);assert.ok(activity(input).every(row=>row.category==='alert'));
  input.changes=[{...input.changes[0],type:'device.removed',changes:[]}];assert.equal(activity(input).length,1);
});
test('temperature and humidity suppress small fluctuations and keep material changes',()=>{
  for(const [device_class,unit,from,small,large] of [['temperature','°C',20,20.1,20.5],['temperature','°F',70,70.2,71],['humidity','%',45,47,50]]){
    const input=setup('sensor',{device_class,unit_of_measurement:unit});add(input,{from,to:small});assert.deepEqual(activity(input),[]);
    input.events=[];input.changes=[];add(input,{from,to:large});assert.equal(activity(input).length,1);assert.match(activity(input)[0].label,new RegExp(unit.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')));
  }
});
test('small environmental increments accumulate within their window without mutating raw records',()=>{
  const input=setup('sensor',{device_class:'temperature',unit_of_measurement:'°C'});add(input,{from:20,to:20.2,at:NOW});add(input,{from:20.2,to:20.4,at:NOW+20000});add(input,{from:20.4,to:20.6,at:NOW+40000});const before=JSON.stringify(input.changes);const rows=activity(input);assert.equal(rows.length,1);assert.equal(rows[0].count,3);assert.deepEqual(rows[0].changes,[{field:'state',from:20,to:20.6}]);assert.equal(JSON.stringify(input.changes),before);
});
test('environmental grouping cannot span its two-minute boundary or merge devices and sources',()=>{
  const input=setup('sensor',{device_class:'temperature',unit_of_measurement:'°C'});const other='sensor.synthetic_other';input.directory.set(other,{entity_id:other,attributes:{friendly_name:'演示第二设备',device_class:'temperature',unit_of_measurement:'°C'}});
  add(input,{from:20,to:21,at:NOW});add(input,{from:21,to:22,at:NOW+121000});add(input,{from:20,to:21,entityId:other,at:NOW+122000});add(input,{from:22,to:23,at:NOW+123000,source:{adapter:'independent-synthetic'}});assert.equal(activity(input).length,4);
});
test('movement sensor stopping does not claim the person has left or the room is vacant',()=>{
  const input=setup('binary_sensor',{device_class:'motion'});add(input,{from:'on',to:'off'});const row=activity(input)[0];assert.match(row.label,/未检测到移动/);assert.doesNotMatch(row.label,/无人|离开|未检测到人/);
});
test('target temperature is an action and is not suppressed by the environmental threshold',()=>{
  const input=setup('climate',{temperature_unit:'°C'});add(input,{from:24,to:24.1,field:'temperature'});assert.equal(activity(input).length,1);assert.match(activity(input)[0].label,/目标温度 24.1°C/);
});
test('climate current temperature follows the reading threshold and its reported unit',()=>{
  const input=setup('climate',{temperature_unit:'°F'});add(input,{from:70,to:70.2,field:'current_temperature'});assert.deepEqual(activity(input),[]);input.events=[];input.changes=[];add(input,{from:70,to:71,field:'current_temperature'});assert.match(activity(input)[0].label,/71°F/);
});
test('switch direction reversals, occupancy and identity observations are never collapsed',()=>{
  const input=setup('light');add(input,{from:'off',to:'on'});add(input,{from:'on',to:'off',at:NOW+100});assert.equal(activity(input).length,2);
  input.changes.push({id:'synthetic-identity',type:'person.identity.observed',roomId:'synthetic-room',occurredAt:NOW+200,receivedAt:NOW+200,label:'收到身份观察',changes:[]},{id:'synthetic-occupancy',type:'space.occupancy.observed',roomId:'synthetic-room',occurredAt:NOW+300,receivedAt:NOW+300,label:'等待离开确认',changes:[]});assert.equal(activity(input).length,4);
});
test('current event metadata takes precedence over catalog metadata when explaining history',()=>{
  const input=setup('sensor',{device_class:'data_rate'});add(input,{from:20,to:21,attributes:{device_class:'temperature',unit_of_measurement:'°C'}});assert.equal(activity(input).length,1);
});
test('continuous controls retain a concise final value and coalesce only same-source updates',()=>{
  const input=setup('cover');add(input,{from:0,to:30,field:'current_position'});add(input,{from:30,to:60,field:'current_position',at:NOW+1000});add(input,{from:60,to:90,field:'current_position',at:NOW+2000,source:{adapter:'other-synthetic'}});const rows=activity(input);assert.equal(rows.length,2);assert.match(rows[1].label,/60%/);assert.equal(rows[1].count,2);
});
test('full context retains raw recentChanges independently of the display-only filtered projection',()=>{
  const input=setup('sensor',{device_class:'data_rate',unit_of_measurement:'B/s'});add(input,{from:'100.123456',to:'200.123456'});
  const entry=input.directory.get(input.id);entry.space={id:'synthetic-area',provenance:'ha-registry'};
  const context=projectHouseholdContext({now:NOW+1000,layout:{rooms:[{id:'synthetic-room',spaceId:'synthetic-area',name:'演示空间'}]},catalog:{devices:[entry]},household:{devices:{[input.id]:{state:{value:'200.123456',updatedAt:NOW},attributes:entry.attributes}}},events:input.events});
  assert.equal(context.recentChanges.length,1);assert.equal(context.rooms[0].recentChanges.length,1);assert.deepEqual(context.activityChanges,[]);assert.deepEqual(context.rooms[0].activityChanges,[]);assert.match(context.recentChanges[0].label,/100.123456/);
});

test('continuous cover position reversal remains two distinct movement summaries',()=>{
  const input=setup('cover');add(input,{from:0,to:50,field:'current_position'});add(input,{from:50,to:0,field:'current_position',at:NOW+1000});const rows=activity(input);assert.equal(rows.length,2);assert.deepEqual(rows.map(row=>row.changes[0].to),[0,50]);
});
test('historical event category is not overwritten by current catalog category',()=>{
  const input=setup('sensor',{device_class:'temperature',unit_of_measurement:'°C'},{entity_category:'diagnostic'});add(input,{from:20,to:21,attributes:{device_class:'temperature',unit_of_measurement:'°C',entity_category:null}});assert.equal(activity(input).length,1);
});

test('derived duration and network metric recovery do not become household alerts',()=>{
 for(const device_class of ['duration','data_rate']){const input=setup('sensor',{device_class,entity_category:'diagnostic'});add(input,{from:'unavailable',to:'1234'});assert.deepEqual(activity(input),[]);}
});
