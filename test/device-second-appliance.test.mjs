import test from 'node:test';
import assert from 'node:assert/strict';
import model from '../device-model.js';
import {fridgePanel,syncFridgePanel} from '../home3d/fridge-panel.mjs';
import {laundryPanel,syncLaundryPanel} from '../home3d/laundry-panel.mjs';
const member=(id,name,state,attributes={})=>({entity_id:id,deviceId:'synthetic_second_appliance',state,attributes:{friendly_name:name,...attributes}});
const fridge=members=>({kind:'fridge',deviceId:'synthetic_second_appliance',name:'Synthetic fridge',members});
const laundry=members=>({kind:'laundry',deviceId:'synthetic_second_appliance',name:'Synthetic washing machine',members});
const cold=()=>member('sensor.synthetic_second_cold','Synthetic fridge refrigerator temperature','4',{device_class:'temperature',unit_of_measurement:'°C'});
const door=()=>member('binary_sensor.synthetic_second_door','Synthetic fridge door','off');

test('fridge attention prioritizes fresh open doors without guessing temperature alarms or elapsed time',()=>{
 const d=door();d.state='on';const c=cold();c.state='45';
 const html=fridgePanel(fridge([d,c]),{model,controls:()=>''});
 assert.match(html,/data-fridge-attention data-state="open"/);assert.match(html,/箱门已打开/);assert.doesNotMatch(html,/温度过高|已打开\d+分钟|持续\d+/);
 d.stateObservation={status:'stale'};const old=fridgePanel(fridge([d,c]),{model,controls:()=>''});assert.match(old,/data-fridge-attention data-state="unknown"/);assert.match(old,/上次报告：已打开/);
 c.state='bad reading';d.stateObservation=undefined;d.state='off';assert.match(fridgePanel(fridge([d,c]),{model,controls:()=>''}),/data-fridge-attention data-state="unknown"/);
 c.state=false;assert.match(fridgePanel(fridge([d,c]),{model,controls:()=>''}),/data-fridge-temperature-value>—</,'boolean state is not zero degrees');
});

test('fridge attention readback changes only its status nodes and preserves function controls',()=>{
 const title={textContent:''},detail={textContent:''},attention={dataset:{},querySelector:s=>s.includes('title')?title:detail};
 const root={querySelector:()=>attention,querySelectorAll:()=>[],set innerHTML(_){assert.fail('No panel rebuild');}};
 const d=door();d.state='on';syncFridgePanel(root,{group:fridge([d,cold()]),model});assert.equal(attention.dataset.state,'open');assert.equal(title.textContent,'箱门已打开');
 d.state='unknown';syncFridgePanel(root,{group:fridge([d,cold()]),model});assert.equal(attention.dataset.state,'unknown');assert.equal(title.textContent,'部分状态待确认');
});

test('laundry percentages require fresh valid numeric percent readings, not duration, unknown or partial observations',()=>{
 const progress=member('sensor.synthetic_second_progress','Synthetic washing machine progress','38',{unit_of_measurement:'%'});
 const view=d=>laundryPanel(laundry([d]),{model,controls:()=>''});
 assert.match(view(progress),/data-laundry-progress="sensor.synthetic_second_progress" data-known="true"/);assert.match(view(progress),/<progress max="100" value="38"/);
 for(const value of ['unknown','unavailable','', ' ', '-1','101','NaN'])assert.match(view({...progress,state:value}),/data-known="false"/);
 assert.doesNotMatch(view({...progress,attributes:{...progress.attributes,unit_of_measurement:'min'}}),/<progress/);
 assert.match(view({...progress,stateObservation:{status:'stale'}}),/上次报告 · 待更新/);assert.match(view({...progress,stateObservation:{status:'stale'}}),/<progress max="100" value="0" hidden/);
});

test('laundry readback hides stale progress, keeps the last observation labelled, and never rewrites controls',()=>{
 const d=member('sensor.synthetic_second_progress','Synthetic washing machine progress','52',{unit_of_measurement:'%'});
 const output={textContent:''},bar={hidden:false,value:0},state={dataset:{laundryState:d.entity_id},textContent:''},caption={dataset:{laundryCaption:d.entity_id},textContent:''};
 const progress={dataset:{laundryProgress:d.entity_id},querySelector:s=>s==='progress'?bar:output};
 const root={querySelectorAll:s=>({'[data-laundry-state]':[state],'[data-laundry-caption]':[caption],'[data-laundry-progress]':[progress]}[s]),set innerHTML(_){assert.fail('Preserve controls');}};
 syncLaundryPanel(root,{getDevice:()=>d,model});assert.equal(output.textContent,'52%');assert.equal(bar.value,52);assert.equal(bar.hidden,false);
 d.stateObservation={status:'stale'};syncLaundryPanel(root,{getDevice:()=>d,model});assert.equal(bar.hidden,true);assert.equal(caption.textContent,'上次报告 · 待更新');
 syncLaundryPanel(root,{getDevice:()=>null,model});assert.equal(state.textContent,'状态未报告');assert.equal(output.textContent,'进度待确认');
});

test('laundry explicit ownership excludes foreign actions and secondary controls remain discoverable',()=>{
 const actions=Array.from({length:4},(_,i)=>member('switch.synthetic_second_function_'+i,'Synthetic washing machine function '+i,'off'));
 const foreign={...member('switch.synthetic_second_foreign','Synthetic washing machine function','on'),deviceId:'synthetic_other'},targets=[];
 const html=laundryPanel(laundry([...actions,foreign]),{model,controls:d=>{targets.push(d.entity_id);return '<button>'+d.entity_id+'</button>';}});
 assert.equal(targets.length,4);assert.ok(!targets.includes(foreign.entity_id));assert.match(html,/<details class="h3-laundry-more">/);assert.doesNotMatch(html,/synthetic_second_foreign/);
 assert.ok(html.indexOf('h3-laundry-more')<html.indexOf('switch.synthetic_second_function_2'));
});
