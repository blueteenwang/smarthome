import test from 'node:test';
import assert from 'node:assert/strict';
import {AutomationLearningModel,createLearningSuggestions} from '../automation-learning.mjs';
const background={revision:1,enabled:false,limits:{minIntervalMs:21600000,maxAttemptsPerDay:2,maxTokensPerDay:60000,maxCostPerDay:1},budget:{attempts:0,tokens:0,estimatedCost:null}};
const doc={createElement:tag=>({tag,children:[],classList:{add(){}},setAttribute(){},append(...items){this.children.push(...items);},replaceChildren(...items){this.children=items;}})};
const find=(element,label)=>element.textContent===label?element:element.children.map(child=>find(child,label)).find(Boolean);
test('render and declined standing consent do not send any request; consent identifies budget and continued rule review',async()=>{
 const mount=doc.createElement('section');mount.ownerDocument=doc;let calls=0,consent;
 const panel=createLearningSuggestions({mount,onReview(){},api:async()=>{calls++;return {candidates:[],background};},confirmModel:async value=>{consent=value;return false;}});
 assert.equal(calls,0);await panel.load();assert.equal(calls,1);await find(mount,'开启后台学习').onclick();assert.equal(calls,1);assert.match(consent.message,/页面关闭后仍会运行/);assert.match(consent.message,/每日.*2.*60000.*1/);assert.match(consent.message,/具体规则仍须审核授权/);
});
test('background writes bind revision and explicit consent, retain candidate rows, and pause without a confirmation',async()=>{
 const calls=[];const model=new AutomationLearningModel({api:async input=>{calls.push(input);return {background:{...background,revision:2,enabled:input.enabled}};}});model.background=background;model.rows=[{id:'synthetic',revision:1}];
 assert.equal(await model.run('background-config',null,{enabled:true}),false);assert.equal(calls.length,0);
 await model.run('background-config',null,{enabled:true,consent:true});assert.equal(calls[0].expectedRevision,1);assert.equal(calls[0].consent,true);assert.equal(model.rows.length,1);
 await model.run('background-config',null,{enabled:false});assert.equal(calls[1].expectedRevision,2);assert.equal(calls[1].consent,undefined);
});
test('revoked access removes background and model private status',async()=>{const model=new AutomationLearningModel({api:async()=>{throw Object.assign(Error('权限变化'),{status:403});}});model.background=background;model.modelStatus={label:'synthetic'};await model.run();assert.equal(model.background,null);assert.equal(model.modelStatus,null);});
