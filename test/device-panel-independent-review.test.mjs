import test from 'node:test';
import assert from 'node:assert/strict';
import Model from '../device-model.js';
const device=(domain,state='off',attributes={})=>({entity_id:domain+'.synthetic_panel',state,attributes,stateObservation:{status:'fresh',confirmedAt:1000}});
const media=(state='off')=>device('media_player',state,{supported_features:128+256+1+16384+4+8+2048,volume_level:.25,is_volume_muted:false,source_list:['HDMI 1','HDMI 2'],source:'HDMI 1'});
test('TV power readback accepts reported powered states without confusing playback and power',()=>{
  const input=media(),command=Model.command(input,'power');assert.equal(command.service,'turn_on');assert.deepEqual(command.expected,{powered:true});
  for(const state of ['on','idle','playing','paused','buffering'])assert.equal(Model.confirms(media(state),command),true,state);
  for(const state of ['off','standby','unknown','unavailable'])assert.equal(Model.confirms(media(state),command),false,state);
  assert.equal(Model.confirms({...media('on'),available:false},command),false);
  assert.equal(Model.command(media('playing'),'playback').service,'media_pause');assert.deepEqual(Model.command(media('playing'),'playback').expected,{state:'paused'});
  assert.equal(Model.confirms(media('playing'),Model.command(media('playing'),'playback')),false);
  assert.equal(Model.confirms(media('paused'),Model.command(media('playing'),'playback')),true);
});
test('TV off is independently confirmed by off or standby, never merely paused',()=>{
  const command=Model.command(media('playing'),'power');assert.equal(command.service,'turn_off');assert.deepEqual(command.expected,{powered:false});
  for(const state of ['off','standby'])assert.equal(Model.confirms(media(state),command),true,state);
  for(const state of ['paused','playing','on','idle','unknown'])assert.equal(Model.confirms(media(state),command),false,state);
});
test('selected-device panels add explicit controls while camera/photo quick policy stays narrow',()=>{
  const tv=media('paused'),switcher=device('switch','off'),climate=device('climate','cool',{supported_features:1,hvac_modes:['off','cool','heat'],temperature:24,min_temp:16,max_temp:30,target_temp_step:.5});
  for(const [input,key,value] of [[tv,'power'],[tv,'volume',50],[switcher,'power'],[climate,'mode','heat']]){assert.equal(Model.panelActionAllowed(input,key,value),true,key);assert.equal(Model.quickActionAllowed(input,key,value),false,key);}
  assert.equal(Model.panelActionAllowed(tv,'source','HDMI 2'),true);
  assert.equal(Model.quickActionAllowed(tv,'source','HDMI 2'),false);
  assert.equal(Model.panelActionAllowed(tv,'source','Unreported source'),false);
  assert.equal(Model.panelActionAllowed(tv,'next'),false);
  assert.equal(Model.panelActionAllowed(device('sensor','on',{supported_features:65535}),'power'),false);
});
test('panel ranges reject nonnumbers, arbitrary payloads, wrong increments and out-of-range values',()=>{
  const lamp=device('light','on',{supported_color_modes:['brightness'],brightness:128}),fan=device('fan','on',{supported_features:1,percentage:50,percentage_step:10}),climate=device('climate','cool',{supported_features:1,temperature:24,min_temp:16,max_temp:30,target_temp_step:.5});
  for(const [input,key,valid,invalid] of [[lamp,'brightness',50,[0,101,50.1]], [fan,'speed',60,[5,55,101]], [climate,'temperature',24.5,[15.5,30.5,24.3]]]){
    assert.equal(Model.panelActionAllowed(input,key,valid),true);
    for(const value of [...invalid,NaN,Infinity,null,undefined,'50',{},[],{service:'turn_on',entity_id:'switch.synthetic_other'}])assert.equal(Model.panelActionAllowed(input,key,value),false,key+' '+String(value));
  }
});
test('panel commands stay capability-owned, fixed-service and single-entity',()=>{
  const tv=media('playing');assert.deepEqual(Model.command(tv,'volume',60).body,{entity_id:tv.entity_id,volume_level:.6});
  for(const key of ['turn_on','__proto__','constructor','/api/ha/services/light/turn_on','force_on','effect','color'])assert.equal(Model.panelActionAllowed(tv,key),false,key);
  assert.equal(Model.panelActionAllowed(tv,'power',{entity_id:'switch.synthetic_other'}),false);
  assert.equal(Model.panelActionAllowed(device('media_player','playing',{supported_features:0}),'power'),false);
  assert.equal(Model.panelActionAllowed({...tv,stateObservation:{status:'stale',confirmedAt:1000}},'volume',50),false);
  assert.equal(Model.panelActionAllowed({...tv,available:false},'volume',50),false);
});
