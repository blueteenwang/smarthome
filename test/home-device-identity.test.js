'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {identity}=require('../home-device-identity.js');
const DeviceModel=require('../device-model.js');
const entity=(name,domain='switch',extra={})=>({entity_id:domain+'.synthetic',state:'off',attributes:{friendly_name:name},...extra});
test('unique whitespace-delimited functional lamp names replace only panel/button scaffolding',()=>{
 for(const [original,name,visualModel] of [['客厅左三键 客厅主灯 中键','客厅主灯','ceiling_light'],['客厅中两键 餐厅灯 左键','餐厅灯','light'],['客厅左三键 阳台筒灯 左键','阳台筒灯','downlight'],['客厅三键 窗边灯带 右键','窗边灯带','strip_light']])assert.deepEqual(identity(entity(original)),{name,visualModel,source:'friendly_name.light',originalName:original});
});
test('multiple lamps, diagnosis, backlights and ambiguous compound names preserve the original',()=>{
 for(const name of ['客厅灯 餐厅灯 左键','客厅面板 指示灯 左键','客厅面板 背光灯 右键','客厅灯 诊断','客厅主灯开关','三键智能开关','Sony 电视','品牌 灯光控制器','左键 客厅灯/餐厅灯']){const result=identity(entity(name));assert.equal(result.name,name);assert.equal(result.originalName,name);assert.equal(result.visualModel,undefined);}
});
test('explicit structured names and user display names have priority without invented stripping',()=>{
 const source=entity('客厅左三键 客厅主灯 中键','switch',{display_name:'餐厅灯',displayName:'忽略名称',name:'另一个名字'});
 assert.deepEqual(identity(source),{name:'餐厅灯',visualModel:'light',source:'display_name',originalName:'客厅左三键 客厅主灯 中键'});
 assert.equal(identity(source,{customName:'我的灯'}).name,'我的灯');assert.equal(identity(source,{customName:'我的灯'}).source,'custom');
 const named=entity('原始 面板','switch',{attributes:{friendly_name:'原始 面板',entity_name:'书房灯带'}});assert.equal(identity(named).name,'书房灯带');assert.equal(identity(named).visualModel,'strip_light');assert.equal(identity(named).source,'attributes.entity_name');
 const plain=entity('无明确用途','switch');assert.equal(identity(plain,{customName:'客厅主灯'}).visualModel,undefined);
});
test('appearance suggestions never change actual domains, HA attributes or device-control capability',()=>{
 for(const domain of ['switch','light','sensor','binary_sensor','media_player','fan','climate']){const input=entity('面板 客厅主灯 左键',domain),before=JSON.stringify(input),controls=DeviceModel.panelControls(input);const result=identity(input);assert.equal(JSON.stringify(input),before);assert.deepEqual(DeviceModel.panelControls(input),controls);assert.equal(input.entity_id,domain+'.synthetic');assert.equal(Boolean(result.visualModel),['switch','light'].includes(domain));}
 assert.equal(identity(entity('普通名称','light')).visualModel,'light');assert.equal(identity(entity('Sony 电视','media_player')).name,'Sony 电视');
});
test('malformed inputs, inherited fields and accessors are safe and do not execute user code',()=>{
 for(const input of [null,undefined,4,'name',[],{}])assert.deepEqual(identity(input),{name:'设备',source:'fallback',originalName:'设备'});
 let reads=0;const input={};Object.defineProperty(input,'attributes',{get(){reads++;throw Error('must not execute')}});assert.equal(identity(input).name,'设备');assert.equal(reads,0);assert.equal(identity(Object.create({display_name:'inherited'})).name,'设备');
 assert.equal(identity({entity_id:'sensor.synthetic'}).name,'sensor.synthetic');assert.equal(identity(entity('完整名字'),null).name,'完整名字');
});

test('non-light device names are not shortened by lamp-like tokens',()=>{
 const {identity}=require('../home-device-identity');
 const d={entity_id:'media_player.synthetic',attributes:{friendly_name:'演示电视 显示灯'}};
 assert.equal(identity(d).name,'演示电视 显示灯');assert.equal(identity(d).visualModel,undefined);
});
