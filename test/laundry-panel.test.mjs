import test from 'node:test';import assert from 'node:assert/strict';
import {laundryPanel} from '../home3d/laundry-panel.mjs';
const model={describe:d=>({name:d.attributes.friendly_name,value:d.state}),panelControls:d=>({actions:d.entity_id.startsWith('switch.')?[{key:'power'}]:[]})};
const member=(entity_id,name,state)=>({entity_id,attributes:{friendly_name:name},state});
test('one machine combines real status and controls without another machine or invented commands',()=>{
 const group={kind:'laundry',name:'示例洗衣机',members:[member('sensor.a','示例洗衣机 剩余时间','12分钟'),member('switch.a','示例洗衣机 电源','on'),member('sensor.b','示例洗衣机 固件版本','v1')]};
 const targets=[];const html=laundryPanel(group,{model,controls:d=>{targets.push(d.entity_id);return '<button>电源</button>';}});
 assert.deepEqual(targets,['switch.a']);assert.match(html,/12分钟/);assert.doesNotMatch(html,/v1|data-edit-object|data-room-device-details/);assert.match(html,/不代表启动程序/);
 assert.equal(laundryPanel({...group,kind:'registry'},{model,controls:()=>''}),'');
});
test('dryer remains independent and escapes externally supplied labels',()=>{
 const html=laundryPanel({kind:'laundry',name:'示例干衣机',members:[member('sensor.d','<img>状态','<script>')]},{model,controls:()=>''});assert.match(html,/独立干衣机/);assert.match(html,/&lt;script&gt;/);assert.doesNotMatch(html,/<img>|<script>/);
});

test('laundry includes select-only capabilities and keeps state sensors read only',async()=>{
 const {default:realModel}=await import('../device-model.js');
 const group={kind:'laundry',name:'示例洗衣机',members:[member('sensor.synthetic_program','示例洗衣机 当前程序','标准'),{...member('select.synthetic_program','示例洗衣机 程序','标准'),attributes:{friendly_name:'示例洗衣机 程序',options:['标准','轻柔']}}]};
 const targets=[];laundryPanel(group,{model:realModel,controls:d=>{targets.push(d.entity_id);return '<select></select>';}});
 assert.deepEqual(targets,['select.synthetic_program']);
});
