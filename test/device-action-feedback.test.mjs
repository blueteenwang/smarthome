import test from 'node:test';
import assert from 'node:assert/strict';
import {actionFeedback,feedbackMarkup} from '../home3d/device-action-feedback.mjs';
const device={entity_id:'light.synthetic_feedback',state:'on',attributes:{friendly_name:'示例主灯'}};
const result={id:device.entity_id,phase:'confirmed',message:'状态已回读',at:1000,retryKind:null};
test('feedback separates acknowledged, confirmed and stale results without authorizing a resend',()=>{
 assert.equal(actionFeedback(result,device,{now:2000}),null);
 const accepted=actionFeedback({...result,phase:'accepted',retryKind:'read'},device,{now:2000});
 assert.equal(accepted.confirmed,false);assert.equal(accepted.retryLabel,'刷新状态');
 for(const stale of [{...device,state:'unknown'},{...device,stateObservation:{status:'stale'}}]){
  assert.equal(actionFeedback(result,stale,{now:2000}),null);
 }
 assert.equal(actionFeedback(result,device,{now:62000}),null);
 assert.equal(actionFeedback({...result,phase:'warning',retryKind:'action'},device,{now:2000}).retryKind,null);
 assert.equal(actionFeedback({...result,phase:'error',retryKind:'action'},device,{now:2000}).retryKind,'action');
 assert.equal(actionFeedback({...result,phase:'pending',retryKind:'read'},device,{now:2600}).retryKind,null);
});
test('feedback markup escapes labels and messages, rejects other devices and only declares a callback target',()=>{
 const html=feedbackMarkup({...result,phase:'warning',retryKind:'read',message:'<img onerror="x">'},{...device,attributes:{friendly_name:'<script>示例</script>'}},{now:2000});
 assert.ok(html.includes('&lt;script&gt;'));assert.ok(html.includes('&lt;img'));assert.ok(html.includes('data-device-result-retry="light.synthetic_feedback"'));
 assert.doesNotMatch(html,/<script|<img|onclick=|fetch\(/);
 assert.equal(feedbackMarkup(result,{...device,entity_id:'light.synthetic_other'}),'');
});


test('acknowledged curtain progress follows fresh state events without upgrading confirmation or resending',()=>{
 const cover={entity_id:'cover.synthetic_feedback',state:'opening',attributes:{friendly_name:'示例窗帘',current_position:24}};
 const acknowledged={id:cover.entity_id,phase:'accepted',message:'窗帘正在打开 · 24% · 尚未确认完成',retryKind:'read',at:1000};
 const first=actionFeedback(acknowledged,cover,{now:2000});assert.equal(first.text,'正在打开，等待设备回报结果');assert.doesNotMatch(first.text,/%|尚未确认完成/);assert.equal(first.confirmed,false);
 const next=actionFeedback(acknowledged,{...cover,attributes:{...cover.attributes,current_position:72}},{now:2000});assert.equal(next.text,'正在打开，等待设备回报结果');assert.equal(next.phase,'accepted');assert.equal(next.retryKind,'read');
 const uncertain=actionFeedback({...acknowledged,phase:'warning',message:'发送结果待确认'},{...cover,attributes:{...cover.attributes,current_position:72}},{now:2000});assert.equal(uncertain.text,'发送结果待确认');assert.equal(uncertain.confirmed,false);
});

test('3D operation feedback is immediate without changing shared quiet defaults',()=>{
 const pending={id:device.entity_id,phase:'pending',message:'正在执行，等待设备回读',startedAt:1000,at:1000};
 assert.equal(actionFeedback(pending,device,{now:1001}),null);
 const shown=actionFeedback(pending,device,{now:1001,operation:true});
 assert.equal(shown.busy,true);assert.equal(shown.confirmed,false);assert.equal(shown.retryKind,null);
 assert.equal(actionFeedback(result,device,{now:1001,operation:true}),null);
 assert.equal(actionFeedback(pending,{...device,entity_id:'light.other'},{now:1001,operation:true}),null);
});
