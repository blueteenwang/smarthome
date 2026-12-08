import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import DeviceModel from '../device-model.js';
import {devicePanelFacts,devicePanelMarkup,syncDevicePanelControls} from '../home3d/device-panel-controls.mjs';
const device=(domain,state,attributes={})=>({entity_id:domain+'.synthetic_experience',state,attributes:{friendly_name:'Synthetic '+domain,...attributes}});
const facts=d=>devicePanelFacts(d,{model:DeviceModel});
const markup=(d,opts={})=>devicePanelMarkup(d,{model:DeviceModel,presentation:'full',...opts});

test('device operating surfaces distinguish reported readings and preserve native capability boundaries',()=>{
 const light=device('light','on',{brightness:128,supported_color_modes:['brightness']});
 assert.deepEqual(facts(light).facts,[{label:'亮度',value:'50%'}]);
 const basic=device('light','on');assert.equal(facts(basic).facts.length,0);assert.doesNotMatch(markup(basic),/data-panel-range=/);
 const climate=device('climate','cool',{current_temperature:26,temperature:23,temperature_unit:'°C',min_temp:16,max_temp:30,supported_features:1,hvac_modes:['off','cool']});
 assert.deepEqual(facts(climate).facts,[{label:'当前温度',value:'26°C'},{label:'目标温度',value:'23°C'}]);
 const html=markup(climate);assert.match(html,/data-panel-step="-1"/);assert.match(html,/data-panel-temperature-value>23°C/);assert.match(html,/data-domain="climate"/);
 const fan=device('fan','on',{supported_features:51,percentage:65,oscillating:true});assert.deepEqual(facts(fan).facts,[{label:'设备回报风速',value:'65%'},{label:'摇头',value:'已开启'}]);assert.match(markup(fan),/data-panel-action="oscillate"/);
 const media=device('media_player','playing',{supported_features:5,media_title:'<Synthetic title>',volume_level:.4});assert.match(markup(media),/&lt;Synthetic title&gt;/);assert.match(markup(media),/data-panel-range="volume"/);media.state='paused';assert.equal(facts(media).facts[0].label,'媒体内容');
});

test('camera, vacuum and environmental sensors show only reported observations rather than fabricated controls',()=>{
 const vacuum=device('vacuum','cleaning',{battery_level:76,cleaning_status:'Synthetic zone'}),camera=device('camera','idle',{motion_detection:false});
 assert.deepEqual(facts(vacuum).facts,[{label:'电量',value:'76%'},{label:'清洁任务',value:'Synthetic zone'}]);assert.equal(facts(vacuum).status,'正在清扫');
 assert.doesNotMatch(markup(vacuum),/data-panel-action=|data-panel-range=|data-panel-select=/);assert.doesNotMatch(markup(camera),/PTZ|data-panel-action=|data-panel-range=/);assert.match(markup(camera),/房间实景入口/);
 const sensor=device('sensor','21.4',{unit_of_measurement:'°C',device_class:'temperature'});assert.equal(facts(sensor).status,'21.4°C');assert.equal(facts(sensor).facts.length,0,'one readable value, no duplicate sensor card');
 const compact=devicePanelMarkup(camera,{model:DeviceModel});assert.equal(compact,'','readonly observations do not create empty nested native controls');
});

test('missing and stale values remain unknown or explicitly historical, never invented zero or closed',()=>{
 const cover=device('cover','unknown',{supported_features:15,current_position:0});assert.equal(facts(cover).status,'状态未报告');assert.equal(facts(cover).facts[0].value,'—');
 const stale=device('fan','on',{supported_features:51,percentage:60,oscillating:false});stale.stateObservation={status:'stale'};assert.equal(facts(stale).caption,'上次报告 · 状态待更新');assert.equal(facts(stale).available,false);
 const unavailable=device('climate','unavailable',{current_temperature:21,temperature:23,temperature_unit:'°C',min_temp:16,max_temp:30,supported_features:1});assert.ok(facts(unavailable).facts.every(r=>r.value==='—'));
 const invalid=device('vacuum','docked',{battery_level:150});assert.equal(facts(invalid).facts.length,0);
});

test('background readback keeps a focused mode draft while changing capabilities replace and revoke removed options',()=>{
 const d=device('select','A',{options:['A','B']}),input={dataset:{panelSelect:'option'},value:'A',innerHTML:'',matches:()=>false},root={dataset:{deviceId:d.entity_id},setAttribute(){},querySelectorAll:s=>s==='[data-panel-select]'?[input]:[]};
 syncDevicePanelControls(root,{device:d,model:DeviceModel});input.matches=()=>true;input.value='B';syncDevicePanelControls(root,{device:d,model:DeviceModel});assert.equal(input.value,'B');
 d.attributes.options=['C'];d.state='C';syncDevicePanelControls(root,{device:d,model:DeviceModel});assert.equal(input.value,'C');assert.match(input.innerHTML,/>C</);assert.doesNotMatch(input.innerHTML,/>B</);
});

test('drawer reported facts are type-specific, bounded and do not add service targets',()=>{
 const document={addEventListener(){}},window={DeviceModel};vm.runInNewContext(fs.readFileSync('device-controls.js','utf8'),{window,document,setTimeout,clearTimeout,AbortController});
 const m=device('media_player','playing',{supported_features:4,volume_level:1.4});assert.equal(window.DeviceControls.reportedFacts(m,DeviceModel.describe(m)).length,0,'invalid volume is not a real 140% reading');
 const v=device('vacuum','docked',{battery_level:82});assert.equal(JSON.stringify(window.DeviceControls.reportedFacts(v,DeviceModel.describe(v))),JSON.stringify([{label:'电量',value:'82%'}]));
 v.state='unavailable';assert.equal(window.DeviceControls.reportedFacts(v,DeviceModel.describe(v))[0].value,'—');
});

test('actual selected registry device path keeps full observations for cameras, vacuums, media and sensor-only groups',async()=>{
 const {deviceGroups,groupCommonDevices}=await import('../home3d/device-groups.mjs');
 const source=fs.readFileSync('home3d/app.mjs','utf8'),start=source.indexOf('  inlineDeviceActions('),end=source.indexOf('\n  updateInlineStates()',start);
 assert.ok(start>0&&end>start);
 const method=vm.runInNewContext('({'+source.slice(start,end)+'}).inlineDeviceActions',{DeviceModel,devicePanelMarkup,laundryGroups:deviceGroups,laundryPowerMember:groupCommonDevices});
 const cases=[device('camera','idle'),device('vacuum','docked',{battery_level:81}),device('media_player','playing',{supported_features:1,media_title:'Synthetic media'}),device('sensor','22',{unit_of_measurement:'°C'})];
 for(const primary of cases){primary.deviceId='synthetic_registry_'+primary.entity_id.split('.')[0];const sibling={...device('sensor','47',{unit_of_measurement:'%'}),entity_id:'sensor.synthetic_sibling',deviceId:primary.deviceId};
  const app={edit:false,catalog:{devices:[primary,sibling]},controlBusy:new Set(),airerControls:()=>null};
  const html=method.call(app,primary,{panel:true});assert.match(html,/data-presentation="full"/,primary.entity_id);assert.match(html,/data-panel-summary/,primary.entity_id);
  if(primary.entity_id.startsWith('camera.')||primary.entity_id.startsWith('vacuum.')||primary.entity_id.startsWith('sensor.'))assert.doesNotMatch(html,/data-panel-action=|data-panel-range=/);
 }
});
