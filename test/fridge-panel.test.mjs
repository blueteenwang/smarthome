import test from 'node:test';import assert from 'node:assert/strict';
import model from '../device-model.js';
import {fridgePanel,syncFridgePanel} from '../home3d/fridge-panel.mjs';
const member=(entity_id,name,state,attributes={})=>({entity_id,deviceId:'synthetic-fridge',state,available:true,attributes:{friendly_name:name,...attributes}});
const rows=()=>[
 member('sensor.synthetic_cold','示例冰箱 冷藏室','5'),member('sensor.synthetic_cold_display','示例冰箱 冷藏室显示温度','4',{device_class:'temperature',unit_of_measurement:'°C'}),member('sensor.synthetic_freeze','示例冰箱 冷冻室显示温度','-18',{device_class:'temperature',unit_of_measurement:'°C'}),
 member('binary_sensor.synthetic_door','示例冰箱 冷藏室门','off'),member('switch.synthetic_quick','示例冰箱 速冻','on'),member('switch.synthetic_ice','示例冰箱 制冰','off'),member('select.synthetic_zone','示例冰箱 储鲜空间','珍品',{options:['冰镇','珍品','母婴']}),member('select.synthetic_force','示例冰箱 强制开启杀菌','unknown',{options:['开']})
];
const group=members=>({kind:'fridge',deviceId:'synthetic-fridge',name:'示例冰箱',members});
test('fridge consolidates reported temperatures, doors, common controls and explicit advanced functions',()=>{
 const targets=[],html=fridgePanel(group(rows()),{model,controls:d=>{targets.push(d.entity_id);return `<section data-panel-controls data-device-id="${d.entity_id}"></section>`;}});
 assert.match(html,/data-fridge-temperature-value>4</);assert.match(html,/>-18</);assert.match(html,/冷藏室门<b data-fridge-door-value>已关闭/);
 assert.deepEqual(targets,['switch.synthetic_quick','switch.synthetic_ice','select.synthetic_zone','select.synthetic_force']);
 const more=html.indexOf('<details class="h3-fridge-advanced"');assert.ok(more>html.indexOf('储鲜空间'));assert.ok(more<html.indexOf('强制开启杀菌'));
 assert.doesNotMatch(html,/data-panel-step|data-panel-range|设备电源|temperature-controls/);assert.match(html,/data-active="true"/);
});
test('exact registry ownership excludes same-name foreign device and sensors never become commands',()=>{
 const foreign={...member('switch.synthetic_foreign','示例冰箱 制冰','on'),deviceId:'synthetic-other'},targets=[];
 const html=fridgePanel(group([...rows(),foreign]),{model,controls:d=>{targets.push(d.entity_id);return '';}});
 assert.ok(!targets.includes(foreign.entity_id));assert.ok(targets.every(id=>!id.startsWith('sensor.')&&!id.startsWith('binary_sensor.')));
 assert.equal(fridgePanel({...group(rows()),deviceId:undefined},{model,controls:()=>''}),'');assert.equal(fridgePanel({...group(rows()),kind:'laundry'},{model,controls:()=>''}),'');assert.doesNotMatch(html,/synthetic_foreign/);
});
test('unknown or stale doors never assert a current closed state and stale switches lose active styling',()=>{
 const items=rows();items.find(d=>d.entity_id==='binary_sensor.synthetic_door').state='unknown';items.find(d=>d.entity_id==='switch.synthetic_quick').stateObservation={status:'stale'};items.find(d=>d.entity_id==='sensor.synthetic_cold_display').stateObservation={status:'stale'};
 const html=fridgePanel(group(items),{model,controls:()=>''});assert.match(html,/data-fridge-door-value>状态未报告/);assert.match(html,/data-fridge-temperature-caption>上次报告/);assert.match(html,/data-fridge-control="switch.synthetic_quick" data-active="false"/);assert.match(html,/状态待更新/);
 items.find(d=>d.entity_id==='binary_sensor.synthetic_door').state='off';items.find(d=>d.entity_id==='binary_sensor.synthetic_door').stateObservation={status:'stale'};assert.match(fridgePanel(group(items),{model,controls:()=>''}),/上次报告：已关闭/);
});
test('missing capabilities stay an honest empty state and labels are escaped',()=>{
 const html=fridgePanel(group([member('sensor.synthetic_x','<img>冷藏室温度','unknown')]),{model,controls:()=>{assert.fail('No sensor control');}});assert.match(html,/尚未报告/);assert.match(html,/设备尚未报告可操作功能/);
 const injected=fridgePanel({...group(rows()),name:'<script>'},{model,controls:()=>''});assert.doesNotMatch(injected,/<script>/);assert.match(injected,/&lt;script&gt;/);
});
test('state sync updates only status nodes and does not replace controls or focused selects',()=>{
 const children=()=>new Map(),tempChildren=children();for(const k of ['value','unit','caption'])tempChildren.set('[data-fridge-temperature-'+k+']',{textContent:''});
 const temp={dataset:{fridgeTemperature:'sensor.synthetic_cold_display'},querySelector:s=>tempChildren.get(s)},doorValue={textContent:''},door={dataset:{fridgeDoor:'binary_sensor.synthetic_door'},querySelector:()=>doorValue},switchValue={textContent:''},control={dataset:{fridgeControl:'switch.synthetic_quick'},querySelector:()=>switchValue};
 const root={querySelectorAll:s=>({'[data-fridge-temperature]':[temp],'[data-fridge-door]':[door],'[data-fridge-control]':[control]}[s]),set innerHTML(_){assert.fail('Must preserve control DOM');}};
 const items=rows();syncFridgePanel(root,{group:group(items),model});assert.equal(tempChildren.get('[data-fridge-temperature-value]').textContent,'4');assert.equal(doorValue.textContent,'已关闭');assert.equal(control.dataset.active,'true');
 syncFridgePanel(root,{group:group([]),model});assert.equal(tempChildren.get('[data-fridge-temperature-value]').textContent,'—');assert.equal(doorValue.textContent,'状态未报告');assert.equal(control.dataset.active,'false');
});

test('English appliance prefix cannot misclassify freezer as refrigerator and empty numeric states remain unknown',()=>{
 const members=[member('sensor.synthetic_freezer_en','Demo fridge freezer temperature','-20',{device_class:'temperature',unit_of_measurement:'°C'}),member('sensor.synthetic_cold_en','Demo fridge refrigerator temperature','  ',{device_class:'temperature',unit_of_measurement:'°C'})];
 const html=fridgePanel({...group(members),name:'Demo fridge'},{model,controls:()=>''});
 assert.match(html,/data-fridge-temperature="sensor.synthetic_cold_en"[\s\S]*?data-fridge-temperature-value>—</);assert.match(html,/data-fridge-temperature="sensor.synthetic_freezer_en"[\s\S]*?data-fridge-temperature-value>-20</);
});
