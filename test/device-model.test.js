const test=require('node:test'),assert=require('node:assert/strict');
const {describe,command,confirms}=require('../device-model');
const entity=(domain,attributes={},state='on')=>({entity_id:domain+'.fixture',state,attributes});
test('covers expose movement controls rather than power, percentage is open percentage',()=>{
 const d=entity('cover',{supported_features:15,current_position:50},'open'),m=describe(d);
 assert.deepEqual(m.actions.map(a=>a.key),['open','stop','close']);assert.equal(m.quick,null);assert.equal(m.value,'打开 50%');
 assert.equal(command(d,'close').service,'close_cover');assert.equal(command(d,'position',0).body.position,0);
 assert.equal(describe({...d,state:'closed',attributes:{...d.attributes,current_position:0}}).value,'已合拢');
 assert.throws(()=>command(d,'power'));assert.throws(()=>command(d,'position',101));
 assert.equal(confirms(d,command(d,'open')),false);
 assert.equal(confirms({...d,attributes:{...d.attributes,current_position:100}},command(d,'open')),true);
});
test('unreported or missing capabilities do not fabricate controls; sensors and unavailable devices cannot actuate',()=>{
 const limited=entity('cover',{supported_features:3},'open');assert.equal(describe(limited).ranges.length,0);assert.throws(()=>command(limited,'stop'));
 assert.equal(describe(entity('cover')).readonly,true);
 for(const domain of ['sensor','binary_sensor','unsupported']){const d=entity(domain);assert.equal(describe(d).readonly,true);assert.throws(()=>command(d,'power'))}
 assert.throws(()=>command(entity('light',{},'unavailable'),'power'));
 const light=entity('light',{supported_color_modes:['onoff']});assert.equal(describe(light).ranges.length,0);assert.equal(describe(light).color,false);
});
test('light brightness zero stays zero, colors and temperature respect reported support and bounds',()=>{
 const d=entity('light',{brightness:0,supported_color_modes:['hs','color_temp'],min_color_temp_kelvin:2700,max_color_temp_kelvin:6500,color_temp_kelvin:4000});
 assert.equal(describe(d).value,'0%');assert.equal(describe(d).color,true);assert.throws(()=>command(d,'kelvin',1000));
 assert.equal(command(d,'brightness',40).body.brightness_pct,40);
 assert.deepEqual(command(d,'color',[20,30,40]).body.rgb_color,[20,30,40]);assert.throws(()=>command(d,'color',[256,0,0]));
});
test('temperature range boundaries, reported modes and dual targets are validated',()=>{
 const d=entity('climate',{supported_features:3,temperature:22,target_temp_low:20,target_temp_high:25,min_temp:16,max_temp:30,target_temp_step:0.5,hvac_modes:['off','heat']},'heat');
 assert.equal(command(d,'temperature',22.5).body.temperature,22.5);assert.throws(()=>command(d,'temperature',40));assert.throws(()=>command(d,'mode','cool'));
 assert.deepEqual(command(d,'low',21).body,{entity_id:'climate.fixture',target_temp_low:21,target_temp_high:25});assert.throws(()=>command(d,'low',26));
 assert.equal(command(d,'power').body.hvac_mode,'off');
});
test('media playback is distinct from power; fan percentage and oscillation map to their own services',()=>{
 const media=entity('media_player',{supported_features:16397,volume_level:0.2,is_volume_muted:false},'playing');
 assert.equal(command(media,'playback').service,'media_pause');assert.throws(()=>command(media,'power'));
 assert.equal(command(media,'volume',60).body.volume_level,0.6);assert.equal(command(media,'mute').body.is_volume_muted,true);
 const fan=entity('fan',{supported_features:63,percentage:40,percentage_step:20,oscillating:false,preset_modes:['sleep'],preset_mode:'sleep'});
 assert.equal(command(fan,'speed',60).service,'set_percentage');assert.equal(command(fan,'oscillate').body.oscillating,true);assert.throws(()=>command(fan,'preset','unsupported'));
 assert.equal(confirms({...fan,attributes:{...fan.attributes,oscillating:true}},command(fan,'oscillate')),true);
 assert.throws(()=>command(fan,'stop'));
});
test('climate power has a single explicit action and out-of-range reports are not presented as invented current values',()=>{
 const d=entity('climate',{supported_features:385,temperature:10,min_temp:16,max_temp:30,hvac_modes:['heat']},'off');
 assert.equal(describe(d).actions.filter(a=>a.key==='power').length,1);
 assert.equal(describe(d).ranges[0].value,null);
 assert.equal(command(d,'power').service,'turn_on');
});
test('room ownership uses HA metadata and explicit source bindings before labels',()=>{
 const rooms=[{id:'local-a',name:'演示客厅',sources:[{id:'ha-area-a',spaceId:'local-a',available:true}]},{id:'area-b',name:'演示卧室'}];
 assert.equal(require('../device-model').roomId({attributes:{friendly_name:'演示卧室主灯'},space:{registryId:'ha-area-a',name:'演示客厅'}},rooms),'local-a');
 assert.equal(require('../device-model').roomId({attributes:{friendly_name:'无房间名称的设备'},space:{registryId:'area-b'}},rooms),'area-b');
 assert.equal(require('../device-model').roomId({attributes:{friendly_name:'未知设备'}},rooms),'other');
});
test('primary card actions toggle lights and available fans; offline and complex devices open details',()=>{
 const {primaryIntent}=require('../device-model');
 assert.equal(primaryIntent(entity('light',{},'off')),'toggle');
 assert.equal(primaryIntent(entity('fan',{supported_features:48},'off')),'toggle');
 assert.equal(primaryIntent(entity('fan',{supported_features:48},'unavailable')),'details');
 assert.equal(primaryIntent(entity('climate',{hvac_modes:['off','cool']},'cool')),'details');
});


test('late catalog responses cannot overwrite a more recent device event',()=>{
 const recent={entity_id:'light.fixture',state:'on',last_updated:'2026-01-01T01:00:02Z',space:{id:'fixture-room'}};
 const stale={entity_id:'light.fixture',state:'off',last_updated:'2026-01-01T01:00:01Z'};
 assert.equal(require('../device-model').mergeState(recent,stale).state,'on');
 assert.equal(require('../device-model').mergeState(stale,recent).state,'on');
});


test('explicit off remains available when a light or switch reports off incorrectly',()=>{
 for(const domain of ['light','switch']){
  const d={entity_id:domain+'.fixture',state:'off',attributes:{}};
  const model=require('../device-model');
  assert.equal(model.command(d,'force_off').service,'turn_off');
  assert.equal(model.command(d,'power').service,'turn_on');
  assert.ok(model.describe(d).actions.some(a=>a.label.startsWith('关闭')));
 }
});


test('inline controls share capability policy and never infer safety from a switch name',()=>{
 const {inlineActions,primaryIntent}=require('../device-model');
 assert.deepEqual(inlineActions(entity('light',{},'off')),[{key:'power',label:'开启灯光'}]);
 assert.deepEqual(inlineActions(entity('fan',{supported_features:0},'off')),[]);
 for(const domain of ['switch','sensor','binary_sensor','media_player']){
  const d=entity(domain,{friendly_name:'演示灯光',supported_features:65535});
  assert.deepEqual(inlineActions(d),[]);assert.equal(primaryIntent(d),'details');
 }
 for(const state of ['unknown','unavailable',''])assert.deepEqual(inlineActions(entity('light',{},state)),[]);
 const offline={...entity('light'),available:false};assert.deepEqual(inlineActions(offline),[]);assert.throws(()=>command(offline,'power'));assert.equal(confirms(offline,{expected:{state:'on'}}),false);
});

test('inline curtains expose supported movement only while door-like covers require details',()=>{
 const {inlineActions}=require('../device-model');
 assert.deepEqual(inlineActions(entity('cover',{supported_features:3},'open')).map(a=>a.key),['open','close']);
 assert.deepEqual(inlineActions(entity('cover',{supported_features:15},'closing')).map(a=>a.key),['open','stop','close']);
 for(const device_class of ['door','garage','gate','window','damper'])assert.deepEqual(inlineActions(entity('cover',{supported_features:15,device_class},'open')),[]);
});

test('inline target temperature steps require a valid active single target and honor limits',()=>{
 const {inlineActions}=require('../device-model');
 const attributes={supported_features:1,temperature:22,min_temp:16,max_temp:30,target_temp_step:0.5};
 assert.deepEqual(inlineActions(entity('climate',attributes,'cool')).map(a=>a.value),[21.5,22.5]);
 assert.deepEqual(inlineActions(entity('climate',{...attributes,temperature:16},'heat')).map(a=>a.value),[16.5]);
 assert.deepEqual(inlineActions(entity('climate',{...attributes,temperature:30},'cool')).map(a=>a.value),[29.5]);
 for(const override of [{temperature:null},{temperature:50},{supported_features:2},{min_temp:undefined}])assert.deepEqual(inlineActions(entity('climate',{...attributes,...override},'cool')),[]);
 assert.deepEqual(inlineActions(entity('climate',attributes,'off')),[]);
});

test('inline temperature buttons state the precise target and reported unit',()=>{
 const {inlineActions}=require('../device-model');
 const d=entity('climate',{supported_features:1,temperature:22,min_temp:16,max_temp:30,target_temp_step:.5,temperature_unit:'°C'},'cool');
 assert.deepEqual(inlineActions(d).map(a=>a.label),['调低至 21.5°C','调高至 22.5°C']);
});

test('HA select uses only reported exact options and confirms the entity state',()=>{
 const {panelControls,panelActionAllowed,quickActionAllowed}=require('../device-model');
 const d=entity('select',{friendly_name:'示例洗衣机 程序',options:['标准','on','<轻柔>',42]},'标准');
 const m=describe(d);assert.equal(m.kind,'选项');assert.deepEqual(m.selects[0].options,['标准','on','<轻柔>']);assert.equal(m.readonly,false);
 const c=command(d,'option','on');assert.deepEqual(c.body,{entity_id:'select.fixture',option:'on'});assert.equal(c.service,'select_option');assert.deepEqual(c.expected,{state:'on'});
 assert.equal(confirms({...d,state:'on'},c),true);assert.equal(confirms({...d,attributes:{...d.attributes,option:'on'}},c),false);
 assert.equal(panelControls(d).selects.length,1);assert.equal(panelActionAllowed(d,'option','<轻柔>'),true);assert.equal(quickActionAllowed(d,'option','on'),false);
 for(const value of ['unreported',42,{service:'turn_on'}]){assert.throws(()=>command(d,'option',value));assert.equal(panelActionAllowed(d,'option',value),false);}
 for(const state of ['unknown','unavailable']){const unavailable={...d,state};assert.throws(()=>command(unavailable,'option','标准'));assert.equal(panelActionAllowed(unavailable,'option','标准'),false);assert.equal(confirms(unavailable,c),false);}
 assert.equal(panelActionAllowed({...d,stateObservation:{status:'stale'}},'option','标准'),false);
 assert.equal(describe(entity('select',{options:[42,null]})).readonly,true);
 assert.equal(describe(entity('select')).readonly,true);
});
