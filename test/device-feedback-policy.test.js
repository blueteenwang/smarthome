const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const policy=require('../device-feedback-policy');
const device={entity_id:'light.synthetic_policy',state:'on',attributes:{friendly_name:'演示灯具'}};
const record={id:device.entity_id,phase:'pending',startedAt:1000,at:1100,settled:false,message:'正在发送',retryKind:null};
test('brief requests stay quiet; ongoing requests become visible after their original start time',()=>{
 assert.equal(policy.notice(record,device,{now:2499}),null);
 const visible=policy.notice({...record,at:2490},device,{now:2500});assert.equal(visible.busy,true);assert.equal(visible.retryKind,null);
 assert.equal(policy.notice({...record,phase:'accepted'},device,{now:2000}),null);
});
test('terminal acceptance is immediately visible, while confirmed success never returns as an old warning',()=>{
 assert.equal(policy.notice({...record,phase:'accepted',settled:true,retryKind:'read'},device,{now:1101}).retryKind,'read');
 for(const current of [device,{...device,state:'unknown'},{...device,stateObservation:{status:'stale'}}]){
  assert.equal(policy.notice({...record,phase:'confirmed',settled:true},current,{now:10000000}),null);
 }
});
test('uncertain results permit readback only and stale devices cannot acquire a resend button',()=>{
 assert.equal(policy.notice({...record,phase:'warning',retryKind:'action'},device,{now:1101}).retryKind,null);
 assert.equal(policy.notice({...record,phase:'error',retryKind:'action'},device,{now:1101}).retryKind,'action');
 assert.equal(policy.notice({...record,phase:'error',retryKind:'action'},{...device,state:'unavailable'},{now:1101}).retryKind,'read');
 assert.equal(policy.notice(record,{...device,entity_id:'light.synthetic_other'},{now:3000}),null);
});
test('the browser and CommonJS share the same policy and the product loads it before controls',()=>{
 const context=vm.createContext({});vm.runInContext(fs.readFileSync('device-feedback-policy.js','utf8'),context);
 assert.equal(context.DeviceFeedbackPolicy.notice({...record,phase:'confirmed'},device,{now:3000}),null);
 const page=fs.readFileSync('index-world.html','utf8');assert.ok(page.indexOf('src="/device-feedback-policy.js"')<page.indexOf('src="/device-controls.js"'));
 assert.ok(require('../lib/preview-bundle').ROOT_FILES.includes('device-feedback-policy.js'));
});

test('airer movement feedback uses lift direction rather than curtain opening wording',()=>{
 const airer={entity_id:'cover.synthetic_airer',state:'opening',coverSemantics:{kind:'airer',openPosition:0,closePosition:100},attributes:{friendly_name:'示例晾衣架'}};
 const pending={...record,id:airer.entity_id,phase:'accepted',settled:true,retryKind:'read',message:'正在上升，等待设备回报结果'};
 assert.equal(policy.notice(pending,airer,{now:2000}).text,'正在上升，等待设备回报结果');
 assert.equal(policy.notice(pending,{...airer,state:'closing'},{now:2000}).text,'正在下降，等待设备回报结果');
});
