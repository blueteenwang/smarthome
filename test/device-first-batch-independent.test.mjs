import test from 'node:test';
import assert from 'node:assert/strict';
import Model from '../device-model.js';
import {devicePanelMarkup,bindDevicePanelControls,syncDevicePanelControls} from '../home3d/device-panel-controls.mjs';

const device=(domain,state,attributes={})=>({entity_id:domain+'.synthetic_first_batch_review',state,attributes:{friendly_name:'Synthetic first batch',...attributes}});
const lamp=()=>device('light','on',{supported_color_modes:['color_temp'],brightness:128,color_temp_kelvin:3000,min_color_temp_kelvin:2000,max_color_temp_kelvin:6500});
const climate=()=>device('climate','cool',{supported_features:1+8+32,current_temperature:27,temperature:24,min_temp:16,max_temp:30,target_temp_step:.5,hvac_modes:['off','cool','heat'],fan_modes:['low','high'],fan_mode:'low',swing_modes:['off','vertical'],swing_mode:'off'});

test('selected light colour temperature stays capability-owned and cannot escape through scene quick controls',()=>{
 const light=lamp();
 assert.equal(Model.panelActionAllowed(light,'kelvin',3500),true);
 assert.deepEqual(Model.command(light,'kelvin',3500).body,{entity_id:light.entity_id,color_temp_kelvin:3500});
 assert.equal(Model.quickActionAllowed(light,'kelvin',3500),false);
 for(const value of [1999,6501,3025,'3500',null,NaN,Infinity,{entity_id:'light.synthetic_other'}])assert.equal(Model.panelActionAllowed(light,'kelvin',value),false,String(value));
 const binary=device('light','on',{supported_color_modes:['onoff']});
 assert.equal(Model.panelActionAllowed(binary,'kelvin',3500),false);
 const mapped=device('switch','on',{friendly_name:'Synthetic ceiling light',supported_color_modes:['color_temp'],min_color_temp_kelvin:2000,max_color_temp_kelvin:6500});
 assert.equal(Model.panelActionAllowed(mapped,'kelvin',3500),false,'light appearance/name cannot turn a binary circuit into a dimmable light');
});

test('selected climate fan and swing use exact reported options and never widen camera/photo quick permissions',()=>{
 const ac=climate();
 for(const [key,value,param,service] of [['fan','high','fan_mode','set_fan_mode'],['swing','vertical','swing_mode','set_swing_mode']]){
  assert.equal(Model.panelActionAllowed(ac,key,value),true);
  assert.equal(Model.quickActionAllowed(ac,key,value),false);
  const command=Model.command(ac,key,value);
  assert.equal(command.domain,'climate');assert.equal(command.service,service);
  assert.deepEqual(command.body,{entity_id:ac.entity_id,[param]:value});
  for(const invalid of ['not-reported','HIGH',null,{},['high']])assert.equal(Model.panelActionAllowed(ac,key,invalid),false);
  const unsupported={...ac,attributes:{...ac.attributes,supported_features:1}};
  assert.equal(Model.panelActionAllowed(unsupported,key,value),false,'stray options do not override explicit feature bits');
 }
 const onlyRange=device('climate','heat_cool',{supported_features:2,target_temp_low:20,target_temp_high:26,min_temp:16,max_temp:30,hvac_modes:['heat_cool','off']});
 assert.doesNotMatch(devicePanelMarkup(onlyRange,{model:Model,presentation:'full'}),/data-panel-step=/,'dual-target devices must not receive invented single-target temperature buttons');
});

test('advanced panel capabilities are revoked for stale, unavailable or unknown device state',()=>{
 for(const [source,key,value] of [[lamp(),'kelvin',3500],[climate(),'fan','high'],[climate(),'swing','vertical']]){
  for(const state of ['unknown','unavailable'])assert.equal(Model.panelActionAllowed({...source,state},key,value),false);
  assert.equal(Model.panelActionAllowed({...source,available:false},key,value),false);
  assert.equal(Model.panelActionAllowed({...source,stateObservation:{status:'stale'}},key,value),false);
 }
});

test('curtain stop remains reachable while a pending move prevents another open/close command',()=>{
 const curtain=device('cover','opening',{supported_features:15,current_position:37});
 const html=devicePanelMarkup(curtain,{model:Model,busy:true,presentation:'full'});
 const stop=html.match(/<button[^>]*data-panel-action="stop"[^>]*>/)?.[0];
 assert.ok(stop,'stop is visible whenever the original entity reports stop capability');
 assert.doesNotMatch(stop,/\sdisabled(?:\s|>)/);
 for(const action of ['open','close'])assert.match(html.match(new RegExp('<button[^>]*data-panel-action="'+action+'"[^>]*>'))?.[0]||'',/\sdisabled(?:\s|>)/);
 const unsupported=device('cover','opening',{supported_features:7,current_position:37});
 assert.doesNotMatch(devicePanelMarkup(unsupported,{model:Model,presentation:'full'}),/data-panel-action="stop"/,'the UI must not fabricate a stop service');
});

function curtainPanelFixture(){
 let selected=device('cover','open',{supported_features:15,current_position:50}),busy=false;
 const sent=[],presets=[25,50,75].map(value=>({dataset:{panelPreset:'position',panelValue:String(value)},attributes:{},setAttribute(key,value){this.attributes[key]=value;}}));
 const input={dataset:{panelRange:'position'},value:'50',style:{setProperty(){}},setAttribute(){},matches:()=>false},output={textContent:''};
 const root={dataset:{deviceId:selected.entity_id},isConnected:true,setAttribute(){},querySelector:selector=>selector.startsWith('[data-panel-output')?output:null,querySelectorAll:selector=>selector==='[data-panel-preset]'?presets:selector==='[data-panel-range]'?[input]:[]};
 bindDevicePanelControls(root,{getDevice:()=>selected,execute:(key,value)=>sent.push({key,value}),isBusy:()=>busy,model:Model});
 return {root,presets,input,output,sent,get selected(){return selected;},set selected(value){selected=value;},get busy(){return busy;},set busy(value){busy=value;},sync(){syncDevicePanelControls(root,{device:selected,busy,model:Model});}};
}

test('curtain preset dispatch is rejected after leaving, changing selection, loss of capability, stale state or pending operation',()=>{
 const f=curtainPanelFixture();
 assert.equal(f.presets[1].attributes['aria-pressed'],'true','only reported opening marks a preset selected');
 f.presets[0].onclick();assert.deepEqual(f.sent,[{key:'position',value:25}]);
 assert.equal(f.selected.attributes.current_position,50,'a click does not optimistically overwrite device readback');
 f.busy=true;f.sync();assert.ok(f.presets.every(button=>button.disabled));f.presets[2].onclick();assert.equal(f.sent.length,1);
 f.busy=false;f.selected.stateObservation={status:'stale'};f.sync();f.presets[0].onclick();assert.equal(f.sent.length,1);assert.ok(f.presets.every(button=>button.attributes['aria-pressed']==='false'));
 delete f.selected.stateObservation;f.selected.attributes.supported_features=11;f.sync();f.presets[0].onclick();assert.equal(f.sent.length,1,'removing set-position support revokes old buttons');
 f.selected.attributes.supported_features=15;f.root.isConnected=false;f.presets[0].onclick();assert.equal(f.sent.length,1);
 f.root.isConnected=true;f.selected={...f.selected,entity_id:'cover.synthetic_other'};f.presets[0].onclick();assert.equal(f.sent.length,1,'late handler cannot operate a newly selected entity');
});

test('curtain slider previews locally and sends exactly one bounded command on release; malformed presets cannot send',()=>{
 const f=curtainPanelFixture();
 for(const value of ['61','65','70']){f.input.value=value;f.input.oninput();}
 assert.equal(f.sent.length,0);assert.match(f.output.textContent,/拟设 70%.*设备报告 50%/);
 f.input.onchange();assert.deepEqual(f.sent,[{key:'position',value:70}]);
 for(const value of ['not-a-number','101','-1','25.5']){f.presets[0].dataset.panelValue=value;f.presets[0].onclick();}
 assert.equal(f.sent.length,1,'existing capability and integer bounds protect preset dispatch');
 f.selected.attributes.current_position=70;f.sync();assert.equal(f.input.value,'70');assert.equal(f.output.textContent,'设备报告 70%');
});
