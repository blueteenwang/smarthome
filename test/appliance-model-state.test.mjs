import test from 'node:test';
import assert from 'node:assert/strict';
import {applianceModelState} from '../home3d/appliance-model-state.mjs';
const now=1800000000000;
const entity=(entity_id,state,name,attributes={},extra={})=>({entity_id,state,deviceId:'synthetic-machine',attributes:{friendly_name:name,...attributes},stateObservation:{status:'fresh',confirmedAt:now-100},...extra});
const fridgeRows=()=>[entity('sensor.synthetic_cold','4','冰箱 冷藏温度',{device_class:'temperature',unit_of_measurement:'°C'}),entity('sensor.synthetic_freezer','-18','冰箱 冷冻温度',{device_class:'temperature',unit_of_measurement:'°C'}),entity('binary_sensor.synthetic_door','off','冰箱门',{device_class:'door'})];
const opts=members=>({members,deviceId:'synthetic-machine',now});
test('fridge screen uses exact registry reported temperature and door, not power',()=>{
 const rows=fridgeRows(),s=applianceModelState('fridge',opts(rows));assert.deepEqual(s.lines,[{label:'冷藏',value:'4°C'},{label:'冷冻',value:'-18°C'},{label:'电源',value:'--'}]);assert.equal(s.doorOpen,false);
 rows.push(entity('switch.synthetic_power','on','电源'));rows[2].state='on';assert.equal(applianceModelState('fridge',opts(rows)).doorOpen,true);assert.equal(applianceModelState('fridge',opts(rows)).power,true);
 assert.equal(applianceModelState('fridge',opts([rows[3]])).doorOpen,null);
 assert.equal(applianceModelState('fridge',{...opts(rows),deviceId:'other'}).available,false);
});
test('per-reading freshness clears only affected fields and never closes unknown door',()=>{
 for(const extra of [{available:false},{stateObservation:{status:'stale',confirmedAt:now-100}},{stateObservation:{status:'fresh',confirmedAt:now+1}},{stateObservation:{status:'fresh',confirmedAt:now-60001}},{stateObservation:null}]){
  const rows=fridgeRows();Object.assign(rows[0],extra);const s=applianceModelState('fridge',opts(rows));assert.equal(s.lines[0].value,'--');assert.equal(s.lines[1].value,'-18°C');
 }
 const rows=fridgeRows();rows[2].state='unknown';assert.equal(applianceModelState('fridge',opts(rows)).doorOpen,null);
 assert.equal(applianceModelState('fridge',{...opts(rows),ready:false}).available,false);
});
test('ambiguous sensor role and invalid number cannot fabricate a refrigerator value',()=>{
 const rows=fridgeRows();rows.push({...rows[0],entity_id:'sensor.synthetic_cold_duplicate'});assert.equal(applianceModelState('fridge',opts(rows)).lines[0].value,'--');
 for(const raw of ['',null,[],true,'NaN','Infinity']){const rows=fridgeRows();rows[0].state=raw;assert.equal(applianceModelState('fridge',opts(rows)).lines[0].value,'--');}
});
test('washer explicit phase drives motion while remaining and progress stay reported',()=>{
 const rows=[entity('sensor.synthetic_phase','spinning','洗衣机 运行阶段'),entity('sensor.synthetic_remaining','121','洗衣机 剩余时间',{unit_of_measurement:'s'}),entity('sensor.synthetic_progress','70','洗衣机 进度',{unit_of_measurement:'%'})];
 const s=applianceModelState('washer',opts(rows));assert.equal(s.phase,'spin');assert.equal(s.working,true);assert.equal(s.remainingMinutes,121/60);assert.equal(s.lines[1].value,'3min');assert.equal(s.progress,70);
 rows[0].state='paused';assert.equal(applianceModelState('washer',opts(rows)).working,false);
 rows[0].state='on';assert.equal(applianceModelState('washer',opts(rows)).phase,null);assert.equal(applianceModelState('washer',opts(rows)).working,false);
 rows[2].state='101';assert.equal(applianceModelState('washer',opts(rows)).progress,null);
 rows[1].attributes.unit_of_measurement='';assert.equal(applianceModelState('washer',opts(rows)).remainingMinutes,null);
});
test('washer power and unrelated registry data do not imply running or progress',()=>{
 const s=applianceModelState('washer',opts([entity('switch.synthetic_washer','on','洗衣机电源'),entity('sensor.synthetic_foreign','washing','洗衣机 阶段',{}, {deviceId:'other'})]));assert.equal(s.phase,null);assert.equal(s.working,false);assert.equal(s.progress,null);
});
test('climate screen distinguishes room temperature from setpoint and action from enabled mode',()=>{
 const d=entity('climate.synthetic_aircon','cool','空调',{current_temperature:27.5,temperature:24,temperature_unit:'°C'}),options={entity:d,now};
 const s=applianceModelState('climate',options);assert.deepEqual(s.lines,[{label:'模式',value:'制冷'},{label:'设定',value:'24°C'},{label:'室温',value:'27.5°C'}]);assert.equal(s.working,false);assert.equal(s.indicator,'active');
 d.attributes.hvac_action='cooling';assert.equal(applianceModelState('climate',options).working,true);d.state='off';assert.equal(applianceModelState('climate',options).working,false);
 d.stateObservation.status='stale';const stale=applianceModelState('climate',options);assert.equal(stale.available,false);assert.equal(stale.lines[0].value,'--');
});
test('unknown model and unobserved climate fail closed',()=>{
 assert.equal(applianceModelState('unsupported',{now}).available,false);
 const d=entity('climate.synthetic_aircon','cool','空调',{temperature:24});delete d.stateObservation;assert.equal(applianceModelState('climate',{entity:d,now}).available,false);
});

test('explicit reported washer faults show warning without invented numeric error meanings',()=>{for(const raw of ['error','fault','alarm','故障']){const state=applianceModelState('washer',opts([entity('sensor.synthetic_phase',raw,'洗衣机 阶段')]));assert.equal(state.phase,'error');assert.equal(state.lines[0].value,'故障');assert.equal(state.indicator,'warning');assert.equal(state.working,false);}assert.equal(applianceModelState('washer',opts([entity('sensor.synthetic_phase','3','洗衣机 阶段')])).phase,null);});
