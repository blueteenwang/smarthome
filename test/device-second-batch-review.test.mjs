import test from 'node:test';
import assert from 'node:assert/strict';
import Model from '../device-model.js';
import {devicePanelMarkup,devicePanelFacts,deviceObservationDetails,syncDevicePanelControls} from '../home3d/device-panel-controls.mjs';
const device=(domain,state,attributes={})=>({entity_id:domain+'.synthetic_second_review',state,attributes:{friendly_name:'Synthetic device',...attributes}});
const media=()=>device('media_player','playing',{supported_features:128+256+1+4+8+2048,media_title:'<Synthetic title>',volume_level:.3,source_list:['Synthetic HDMI','Synthetic Cast'],source:'Synthetic HDMI'});
const markup=d=>devicePanelMarkup(d,{model:Model,presentation:'full'});

test('second-batch media source is a reported exact option, never an arbitrary service or quick capability',()=>{
 const d=media();assert.equal(Model.panelActionAllowed(d,'source','Synthetic Cast'),true);
 assert.deepEqual(Model.command(d,'source','Synthetic Cast').body,{entity_id:d.entity_id,source:'Synthetic Cast'});
 for(const value of ['synthetic cast','HDMI','',null,{source:'Synthetic Cast'}])assert.equal(Model.panelActionAllowed(d,'source',value),false);
 assert.equal(Model.quickActionAllowed(d,'source','Synthetic Cast'),false);
 d.attributes.supported_features-=2048;assert.equal(Model.panelActionAllowed(d,'source','Synthetic Cast'),false);
});

test('playing media foregrounds playback and off media foregrounds power without discarding advanced controls',()=>{
 const d=media(),html=markup(d),primary=html.match(/<div class="device-inline-actions h3-panel-primary">(.*?)<\/div>/s)?.[1];
 assert.match(primary||'',/data-panel-action="playback"/);assert.doesNotMatch(primary||'',/data-panel-action="power"|data-panel-action="mute"/);
 assert.match(html,/&lt;Synthetic title&gt;/);assert.doesNotMatch(html,/<Synthetic title>/);assert.match(html,/更多影音设置/);
 d.state='off';const off=markup(d).match(/<div class="device-inline-actions h3-panel-primary">(.*?)<\/div>/s)?.[1];assert.match(off||'',/data-panel-action="power"/);assert.doesNotMatch(off||'',/data-panel-action="playback"/);
});

test('observation timestamps use receipt evidence and reject malformed, impossible or future values',()=>{
 const now=1800000000000,d=device('sensor','22',{unit_of_measurement:'°C'});d.last_updated=new Date(now-100).toISOString();
 assert.equal(deviceObservationDetails(d,{now}).confirmedAt,null,'state-change time cannot prove recent receipt');
 d.stateObservation={confirmedAt:now-500};assert.equal(deviceObservationDetails(d,{now}).confirmedAt,now-500);
 for(const value of [0,-1,NaN,Infinity,now+1,String(now-500),'invalid']){d.stateObservation.confirmedAt=value;assert.equal(deviceObservationDetails(d,{now}).confirmedAt,null,String(value));}
 delete d.stateObservation;d.observationAt=now-200;assert.equal(deviceObservationDetails(d,{now}).confirmedAt,now-200);
});

test('occupancy and motion observations explain coverage without asserting identity or precise person counts',()=>{
 const occupancy=device('binary_sensor','on',{device_class:'occupancy'}),motion=device('binary_sensor','off',{device_class:'motion'});
 assert.equal(devicePanelFacts(occupancy,{model:Model}).status,'检测到在场');assert.equal(devicePanelFacts(motion,{model:Model}).status,'未检测到活动');
 assert.match(deviceObservationDetails(occupancy).note,/不能据此确定具体人员或人数/);
 for(const state of ['unknown','unavailable','garbled']){occupancy.state=state;assert.equal(devicePanelFacts(occupancy,{model:Model}).status,'状态未报告',state);}
 const camera=device('camera','idle');assert.match(deviceObservationDetails(camera).note,/在线不代表已检测到人员/);assert.doesNotMatch(markup(camera),/data-panel-action=|data-panel-range=|data-panel-select=/);
});

test('stale second-batch observations stay historical and stale media cannot actuate',()=>{
 const d=media();d.stateObservation={status:'stale'};assert.equal(Model.panelActionAllowed(d,'source','Synthetic HDMI'),false);assert.equal(Model.panelActionAllowed(d,'playback'),false);
 const sensor=device('binary_sensor','on',{device_class:'presence'});sensor.stateObservation={status:'stale'};const p=devicePanelFacts(sensor,{model:Model});assert.equal(p.available,false);assert.match(p.caption,/上次报告/);
});

test('media readback promotes playback after power-on and preserves original action nodes',()=>{
 const d=media();d.attributes.supported_features+=16384;d.state='off';
 const buttons=['power','playback','mute'].map(key=>({dataset:{panelAction:key},setAttribute(){},focus(options){this.focused=options;}}));
 const container=()=>({children:[],appendChild(button){if(button.parentElement)button.parentElement.children=button.parentElement.children.filter(b=>b!==button);this.children.push(button);button.parentElement=this;},querySelector(){return this.children.find(b=>!b.disabled)||null;}}),primary=container(),secondary=container();
 primary.appendChild(buttons[0]);for(const button of buttons.slice(1))secondary.appendChild(button);
 const root={dataset:{deviceId:d.entity_id,presentation:'full'},ownerDocument:{activeElement:buttons[0]},setAttribute(){},querySelector(selector){return selector==='.h3-panel-primary'?primary:selector==='.h3-panel-secondary .device-inline-actions'?secondary:null;},querySelectorAll(selector){return selector==='[data-panel-action]'?buttons:[];}};
 d.state='playing';syncDevicePanelControls(root,{device:d,model:Model});
 assert.deepEqual(primary.children.map(b=>b.dataset.panelAction),['playback']);assert.ok(secondary.children.includes(buttons[0]));assert.ok(primary.children[0]===buttons[1]);assert.deepEqual(buttons[1].focused,{preventScroll:true});
 d.state='off';syncDevicePanelControls(root,{device:d,model:Model});assert.deepEqual(primary.children.map(b=>b.dataset.panelAction),['power']);
});
