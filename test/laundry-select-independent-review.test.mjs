import test from 'node:test';
import assert from 'node:assert/strict';
import Model from '../device-model.js';
import {deviceGroups} from '../home3d/device-groups.mjs';
import {laundryPanel} from '../home3d/laundry-panel.mjs';
import {devicePanelMarkup,bindDevicePanelControls} from '../home3d/device-panel-controls.mjs';
const program=(suffix,deviceId)=>({entity_id:'select.synthetic_'+suffix,deviceId,state:'标准',attributes:{friendly_name:'示例洗衣机 程序',options:['标准','轻柔','on','"><svg onload=alert(1)>']}});
test('same-name laundry programs retain distinct registry identities and exact service targets',()=>{
 const a=program('a','synthetic-machine-a'),b=program('b','synthetic-machine-b');
 const groups=deviceGroups([a,b]);assert.equal(groups.length,2);
 for(const group of groups){const seen=[];laundryPanel(group,{model:Model,controls:d=>{seen.push(d.entity_id);return devicePanelMarkup(d,{model:Model});}});assert.deepEqual(seen,[group.primary.entity_id]);assert.equal(Model.command(group.primary,'option','轻柔').body.entity_id,group.primary.entity_id);}
 const absent=program('unregistered',null);assert.equal(deviceGroups([a,absent]).flatMap(g=>g.members).includes(absent),false);
});
test('externally supplied enum strings stay inert and cannot turn into different services',()=>{
 const d=program('html','synthetic-machine-a'),option=d.attributes.options.at(-1),markup=devicePanelMarkup(d,{model:Model});
 assert.doesNotMatch(markup,/<svg|onload=alert\(1\)>/);assert.match(markup,/&lt;svg/);
 const cmd=Model.command(d,'option',option);assert.equal(cmd.service,'select_option');assert.deepEqual(cmd.expected,{state:option});assert.equal(cmd.body.option,option);
 assert.equal(Model.confirms({...d,state:'标准',attributes:{...d.attributes,option}},cmd),false);
 assert.equal(Model.confirms({...d,state:option},cmd),true);
 for(const invalid of ['turn_on','select_option',{},['轻柔'],null])assert.throws(()=>Model.command(d,'option',invalid));
});
test('a stale detached or retargeted panel cannot dispatch a program change',()=>{
 const d=program('late','synthetic-machine-a'),input={dataset:{panelSelect:'option'},value:'轻柔',innerHTML:''},sent=[],root={dataset:{deviceId:d.entity_id},isConnected:true,setAttribute(){},querySelectorAll:s=>s==='[data-panel-select]'?[input]:[]};
 let current=d;bindDevicePanelControls(root,{getDevice:()=>current,execute:(...args)=>sent.push(args),model:Model});
 input.value='轻柔';d.stateObservation={status:'stale'};input.onchange();assert.equal(sent.length,0);
 delete d.stateObservation;root.isConnected=false;input.onchange();assert.equal(sent.length,0);
 root.isConnected=true;current=program('other','synthetic-machine-b');input.onchange();assert.equal(sent.length,0);
 current=d;input.onchange();assert.deepEqual(sent,[['option','轻柔']]);
});
