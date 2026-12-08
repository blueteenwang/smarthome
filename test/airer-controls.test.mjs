import test from 'node:test';
import assert from 'node:assert/strict';
import DeviceModel from '../device-model.js';
import {airerControlModel,airerControlsMarkup,syncAirerControls} from '../home3d/airer-controls.mjs';
const now=100000;
const device=(extra={})=>({entity_id:'cover.synthetic_airer',deviceId:'synthetic-appliance',state:'open',stateObservation:{status:'fresh',confirmedAt:now},attributes:{supported_features:15,current_position:40},...extra});
const placement=(mapping='open_up',style='standard',commandMapping='open_up')=>({entityId:'cover.synthetic_airer',appearance:{type:'airer',style,material:'default'},airer:{liftMapping:mapping,commandMapping}});
const model=(d=device(),p=placement(),options={})=>airerControlModel(d,p,DeviceModel,{now,...options});

test('both airer styles map physical controls in order while retaining exact existing capability keys',()=>{
 for(const style of ['standard','concealed'])for(const mapping of ['open_up','open_down']){
  const d=device(),p=placement(mapping,style),before=structuredClone({d,p}),m=model(d,p),original=DeviceModel.describe(d);
  assert.deepEqual(m.actions.map(a=>a.label),['上升','停止','下降']);assert.deepEqual(m.actions.map(a=>a.key),['open','stop','close']);
  for(const a of m.actions){const source=original.actions.find(row=>row.key===a.key);assert.equal(a.service,source.service);assert.deepEqual(a.params,source.params);assert.equal(DeviceModel.panelActionAllowed(d,a.key),true);assert.equal(a.entityId,d.entity_id);}
  assert.equal(m.heightPercent,mapping==='open_up'?40:60);assert.equal(m.ranges[0].value,40);assert.equal(m.ranges[0].label,mapping==='open_up'?'升起程度':'下降程度');assert.deepEqual({d,p},before);
  assert.doesNotMatch(JSON.stringify({value:m.value,actions:m.actions,position:m.positionLabel,ranges:m.ranges}),/窗帘|合拢|打开程度/);
 }
});

test('missing percentage does not infer height from endpoint or motion and unsupported actions stay absent',()=>{
 for(const state of ['closed','open','opening','closing']){
  const m=model(device({state,attributes:{supported_features:8}}));assert.equal(m.heightPercent,null);assert.match(m.positionLabel,/未知/);assert.deepEqual(m.actions.map(a=>a.key),['stop']);assert.deepEqual(m.ranges,[]);
 }
 assert.equal(model(device({state:'opening',attributes:{supported_features:15}})).value,'正在上升');
 assert.equal(model(device({state:'closing',attributes:{supported_features:15}}),placement('open_down')).value,'正在下降');
 assert.equal(model(device({attributes:{supported_features:0}})).actions.length,0);
 for(const value of [null,'50',NaN,Infinity,-1,101])assert.equal(model(device({attributes:{supported_features:15,current_position:value}})).heightPercent,null);
});

test('stale unavailable and future observations disable actions, hide height; busy retains allowed stop',()=>{
 for(const extra of [{stateObservation:{status:'stale',confirmedAt:now}},{stateObservation:{status:'fresh',confirmedAt:now-60001}},{observationAt:now+1,stateObservation:undefined},{available:false},{state:'unknown'},{state:'unavailable'}]){
  const m=model(device(extra));assert.equal(m.available,false);assert.equal(m.heightPercent,null);assert.ok(m.actions.every(a=>a.disabled));assert.ok(m.ranges.every(r=>r.disabled));assert.doesNotMatch(m.positionLabel,/40%/);
 }
 const busy=model(device(),placement(),{busy:true});assert.equal(busy.actions.find(a=>a.key==='stop').disabled,false);assert.ok(busy.actions.filter(a=>a.key!=='stop').every(a=>a.disabled));
 const low=model(device({attributes:{supported_features:15,current_position:0}}),placement('open_down'));assert.equal(low.actions[0].label,'上升');assert.equal(low.actions[0].disabled,false);assert.equal(low.actions[2].disabled,true);assert.equal(low.actions[2].disabledReason,'当前操作不可用');
 const invalid=model(device(),placement('unsupported'));assert.equal(invalid.heightPercent,null);assert.ok(invalid.actions.every(a=>!a.disabled));assert.ok(model(device(),placement('open_up','standard','unsupported')).actions.every(a=>a.disabled));
 assert.deepEqual(model(device(),placement(),{reduced:true}).actions,model().actions);
});

test('light actions target the independently resolved light and keep its freshness and availability separate',()=>{
 const cover=device(),lamp={entity_id:'light.synthetic_airer',deviceId:cover.deviceId,state:'off',attributes:{},stateObservation:{status:'fresh',confirmedAt:now}},catalog={devices:[cover,lamp]},m=model(cover,placement(),{catalog});
 assert.equal(m.light.entityId,lamp.entity_id);assert.equal(m.light.actions[0].key,'power');assert.equal(m.light.actions[0].service,DeviceModel.describe(lamp).actions.find(a=>a.key==='power').service);assert.equal(m.light.actions[0].entityId,lamp.entity_id);assert.equal(m.light.actions[0].disabled,false);
 const staleCover=model({...cover,stateObservation:{status:'stale'}},placement(),{catalog});assert.ok(staleCover.actions.every(a=>a.disabled));assert.equal(staleCover.light.actions[0].disabled,false);
 const staleLamp=model(cover,placement(),{catalog:{devices:[cover,{...lamp,stateObservation:{status:'stale'}}]}});assert.equal(staleLamp.light.actions[0].disabled,true);assert.equal(staleLamp.actions[0].disabled,false);
 assert.equal(model(cover,placement(),{catalog:{devices:[cover,lamp,{...lamp,entity_id:'light.synthetic_other'}]}}).light,null);
 assert.equal(model(cover,{...placement(),airer:{lightEntityId:'none'}},{catalog}).light,null);
 const selected={...lamp,entity_id:'light.synthetic_selected',deviceId:'other'};assert.equal(model(cover,{...placement(),airer:{lightEntityId:selected.entity_id}},{catalog:{devices:[cover,selected]}}).light.entityId,selected.entity_id);
});

test('ordinary curtains and non-cover objects never acquire airer controls',()=>{
 assert.equal(model(device(),{...placement(),appearance:{type:'cover',style:'standard'}}),null);assert.equal(model({...device(),entity_id:'switch.synthetic_airer'}),null);assert.equal(model(device(),{...placement(),entityId:'cover.synthetic_other'}),null);
 for(const legacy of ['drying_rack','concealed_drying_rack'])assert.ok(model(device(),{...placement(),appearance:{model:legacy}}));
});


test('numeric position and command direction remain independent in all four calibration combinations',()=>{
 for(const lift of ['open_up','open_down'])for(const command of ['open_up','open_down']){
  const p=placement(lift,'standard',command),m=model(device({state:'opening'}),p);
  assert.equal(m.heightPercent,lift==='open_up'?40:60);assert.equal(m.commandMapping,command);
  assert.deepEqual(m.actions.map(a=>a.key),command==='open_up'?['open','stop','close']:['close','stop','open']);
  assert.equal(m.value,command==='open_up'?'正在上升':'正在下降');
  assert.equal(model(device({state:'closing'}),p).value,command==='open_up'?'正在下降':'正在上升');
  assert.equal(m.ranges[0].label,lift==='open_up'?'升起程度':'下降程度');assert.equal(m.ranges[0].value,40);
 }
 const xiaomi=model(device({state:'opening',attributes:{supported_features:15,current_position:30}}),placement('open_down'));
 assert.equal(xiaomi.actions[0].key,'open');assert.equal(xiaomi.value,'正在上升');assert.equal(xiaomi.heightPercent,70);
});


test('dedicated markup and refresh retain original action keys and independent lamp target',()=>{
 const cover=device(),lamp={entity_id:'light.synthetic_airer',deviceId:cover.deviceId,state:'off',attributes:{}},controls=model(cover,placement(),{catalog:{devices:[cover,lamp]}}),markup=airerControlsMarkup(controls);
 assert.match(markup,/data-airer-owner="cover.synthetic_airer"/);assert.match(markup,/data-device-action="open" data-device-id="cover.synthetic_airer"/);assert.match(markup,/data-device-action="power" data-device-id="light.synthetic_airer"/);assert.match(markup,/data-airer-status/);assert.match(markup,/data-airer-pct/);assert.doesNotMatch(markup,/data-panel-action|onclick|窗帘|合拢/);
 assert.equal(airerControlsMarkup(null),'');assert.match(airerControlsMarkup({...controls,statusLabel:'<img onerror="bad">'}),/&lt;img onerror=&quot;bad&quot;&gt;/);
 const actions=[...controls.actions,...controls.light.actions],buttons=actions.map(a=>({dataset:{deviceAction:a.key,deviceId:a.entityId},textContent:'old',disabled:false})),nodes=new Map(['[data-airer-status]','[data-airer-pct]','[data-airer-light-status]'].map(k=>[k,{textContent:'old'}]));
 const root={dataset:{airerOwner:cover.entity_id},querySelectorAll:()=>buttons,querySelector:selector=>nodes.get(selector)};
 assert.equal(syncAirerControls(root,controls),true);assert.equal(nodes.get('[data-airer-status]').textContent,controls.statusLabel);assert.deepEqual(buttons.map(b=>b.textContent),actions.map(a=>a.label));
 const stale=model({...cover,stateObservation:{status:'stale'}},placement(),{catalog:{devices:[cover,lamp]}});assert.equal(syncAirerControls(root,stale),true);assert.ok(buttons.slice(0,3).every(b=>b.disabled));assert.equal(buttons.at(-1).disabled,false);
 assert.equal(syncAirerControls(root,{...controls,light:null}),false);assert.ok(buttons.slice(0,3).every(b=>!b.disabled));assert.equal(buttons.at(-1).disabled,true);
 assert.equal(syncAirerControls(root,null),false);
});
