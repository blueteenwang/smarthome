import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
const source=fs.readFileSync(new URL('../home3d/app.mjs',import.meta.url),'utf8');
const method=source.slice(source.indexOf('  applyHaRoomName('),source.indexOf('  openRoomDialog('));
const apply=vm.runInNewContext('({'+method+'})').applyHaRoomName;
const owner={catalog:{spaces:[{id:'synthetic-a',name:'演示厨房'},{id:'synthetic-b',name:'演示餐厅'}]}};
test('first HA association pre-fills registered room name and subsequent automatic choices follow HA',()=>{
 const input={value:'识别候选',dataset:{}};assert.equal(apply.call(owner,input,'synthetic-a',{originalName:input.value}),true);assert.equal(input.value,'演示厨房');assert.equal(apply.call(owner,input,'synthetic-b',{originalName:'识别候选'}),true);assert.equal(input.value,'演示餐厅');
});
test('manual naming remains editable and survives later association changes',()=>{
 const input={value:'新空间',dataset:{}};apply.call(owner,input,'synthetic-a');input.value='自定义空间';assert.equal(apply.call(owner,input,'synthetic-b'),false);assert.equal(input.value,'自定义空间');
 const linked={value:'自定义空间',dataset:{}};assert.equal(apply.call(owner,linked,'synthetic-b',{originalName:'自定义空间',previousSpaceId:'synthetic-a'}),false);
});
test('existing HA-derived names follow reassociation while unlinking or unknown ids do not erase names',()=>{
 const input={value:'演示厨房',dataset:{}};assert.equal(apply.call(owner,input,'synthetic-b',{originalName:'演示厨房',previousSpaceId:'synthetic-a'}),true);assert.equal(input.value,'演示餐厅');assert.equal(apply.call(owner,input,''),false);assert.equal(input.value,'演示餐厅');assert.equal(apply.call(owner,input,'synthetic-missing'),false);
});
