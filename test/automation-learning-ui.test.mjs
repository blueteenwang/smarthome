import test from 'node:test';
import assert from 'node:assert/strict';
import {AutomationLearningModel,candidateLines,learningRequest} from '../automation-learning.mjs';
const candidate={id:'synthetic-candidate',revision:2,status:'proposed',draft:{name:'合成补光建议'},evidence:{count:4,days:3}};
const deferred=()=>{let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b;});return {resolve,reject,promise};};
test('loading is read-only and a failed reload retains reviewed candidates',async()=>{
 const calls=[];let fails=false;
 const model=new AutomationLearningModel({api:async input=>{calls.push(input);if(fails)throw Error('合成断线');return {candidates:[candidate]};}});
 assert.equal(await model.run(),true);assert.equal(calls[0],undefined);fails=true;
 assert.equal(await model.run(),false);assert.equal(model.rows.length,1);assert.match(model.message,/合成断线/);
});
test('cancel rejects a late response and does not erase already displayed rows',async()=>{
 const pending=deferred();const model=new AutomationLearningModel({api:()=>pending.promise});model.rows=[candidate];
 const running=model.run();model.cancel();pending.resolve({candidates:[]});await running;
 assert.equal(model.rows.length,1);assert.equal(model.loading,false);assert.match(model.message,/取消/);
});
test('analysis never authorizes, repeated clicks do not duplicate a pending operation',async()=>{
 const pending=deferred(),calls=[];const model=new AutomationLearningModel({id:()=> 'synthetic-request',api:async input=>{calls.push(input);return pending.promise;}});
 const first=model.run('analyze');assert.equal(await model.run('analyze'),false);
 assert.equal(calls.length,1);assert.equal(calls[0].action,'analyze');assert.equal(calls[0].authorization,undefined);
 pending.resolve({candidates:[candidate]});await first;assert.equal(model.rows[0].id,candidate.id);
});
test('uncertain dismissal retries its same candidate version and request without any authorization',async()=>{
 const calls=[];let fail=true;const model=new AutomationLearningModel({id:()=> 'synthetic-request',api:async input=>{calls.push(input);if(fail){fail=false;throw Object.assign(Error('合成断线'),{uncertain:true});}return {candidate:{...candidate,status:'dismissed'}};}});
 model.rows=[candidate];await model.run('dismiss',candidate);assert.equal(model.rows.length,1);
 await model.run('dismiss',candidate);assert.deepEqual(calls[0],calls[1]);assert.equal(calls[0].expectedRevision,2);assert.equal(calls[0].authorization,undefined);assert.equal(model.rows.length,0);
});
test('malformed records never replace a previously usable candidate list',async()=>{
 const model=new AutomationLearningModel({api:async()=>({candidates:null})});model.rows=[candidate];await model.run();assert.equal(model.rows.length,1);assert.match(model.message,/格式不完整/);
});
test('candidate evidence uses safe text summaries and makes gaps explicit',()=>{
 const lines=candidateLines({...candidate,summary:'合成条件',gaps:[{label:'照度资料不足',raw:'private'},'样本有缺口']});
 assert.match(lines.join(' '),/4次已验证操作，跨3天/);assert.match(lines.join(' '),/尚需核对：照度资料不足/);assert.doesNotMatch(lines.join(' '),/private|object Object/);
});

test('revoked access clears private suggestions and stale versions require a fresh read',async()=>{
 let status=409;const model=new AutomationLearningModel({api:async()=>{throw Object.assign(Error('合成边界变化'),{status});}});
 model.rows=[candidate];await model.run();assert.equal(model.stale,true);assert.equal(model.rows.length,1);
 status=403;await model.run();assert.equal(model.rows.length,0);assert.equal(model.pending.size,0);
 model.api=async()=>({candidates:[candidate]});await model.run();assert.equal(model.stale,false);
});
test('backend count and template defaults are displayed without claiming precise learned settings',()=>{
 const lines=candidateLines({count:3,evidence:['synthetic-run-1','synthetic-run-2','synthetic-run-3'],templateDefaults:{illuminanceLux:80,vacancyDurationSec:120,cooldownSec:300,learned:false},status:'creating'}).join(' ');
 assert.match(lines,/3次已验证操作/);assert.match(lines,/80 lx/);assert.match(lines,/120 秒/);assert.match(lines,/300 秒/);assert.match(lines,/不是学得的精确参数/);assert.match(lines,/不会自动重试/);assert.doesNotMatch(lines,/synthetic-run/);
});

test('unreadable successful response and interrupted write stay uncertain for immutable retry',async()=>{
 const original=globalThis.fetch;
 try{
  globalThis.fetch=async()=>({ok:true,status:200,json:async()=>{throw Error('synthetic broken body');}});
  await assert.rejects(()=>learningRequest({action:'authorize'}),error=>error.uncertain===true);
  globalThis.fetch=async()=>{throw Object.assign(Error('synthetic timeout'),{name:'AbortError'});};
  await assert.rejects(()=>learningRequest({action:'authorize'}),error=>error.uncertain===true);
 }finally{globalThis.fetch=original;}
});

test('model analysis requires explicit consent and never starts on local load/check',async()=>{
 const calls=[];const model=new AutomationLearningModel({id:()=> '12345678-1234-4234-8234-123456789012',api:async input=>{calls.push(input);return {candidates:[candidate]};}});
 assert.equal(await model.run('model'),false);assert.equal(calls.length,0);
 await model.run();await model.run('analyze');await model.run('model',null,{consent:true});
 assert.equal(calls[0],undefined);assert.equal(calls[1].provider,undefined);assert.deepEqual(calls[2],{action:'analyze',provider:'model',consent:true,requestId:'12345678-1234-4234-8234-123456789012'});
});
test('model failure retains local candidates and confirmed knowledge is separate from authorization',async()=>{
 const calls=[];const model=new AutomationLearningModel({api:async input=>{calls.push(input);return input?.action==='knowledge-feedback'?{knowledge:{id:'fixture-knowledge',revision:2,status:'confirmed'}}:{candidates:[candidate],model:{status:'failed'},knowledge:[{id:'fixture-knowledge',revision:1,status:'hypothesis'}]};}});
 await model.run('model',null,{consent:true});assert.equal(model.rows.length,1);assert.match(model.message,/本地建议仍可使用/);
 await model.run('knowledge-feedback',model.knowledge[0],{verdict:'confirmed'});assert.equal(model.knowledge[0].status,'confirmed');assert.equal(calls[1].authorization,undefined);assert.equal(model.rows[0].id,candidate.id);
});
test('model proposals expose reason separately and do not imply preferences or permission',()=>{assert.match(candidateLines({...candidate,source:'model',rationale:'需更多观察'}).join(' '),/待核对假设.*不代表家庭偏好或执行许可.*模型理由：需更多观察/);});

test('configured model button uses shared consent task; declining sends nothing',async()=>{
 const {createLearningSuggestions}=await import('../automation-learning.mjs');
 const doc={createElement:tag=>({tag,children:[],classList:{add(){}},setAttribute(){},append(...items){this.children.push(...items);},replaceChildren(...items){this.children=items;}})};
 const mount=doc.createElement('section');mount.ownerDocument=doc;let calls=0,consent;
 const panel=createLearningSuggestions({mount,onReview:()=>{},api:async()=>{calls++;return {candidates:[]};},confirmModel:async options=>{consent=options;return false;}});
 const find=(element,label)=>element.textContent===label?element:element.children.map(child=>find(child,label)).find(Boolean);
 await find(mount,'大模型分析').onclick();assert.equal(calls,0);assert.match(consent.message,/匿名.*可能产生费用/);assert.match(consent.message,/不发送图像、姓名或原始设备标识/);assert.equal(panel.model.loading,false);
});
test('model hypothesis uses readable tentative wording and actual proposed parameters',()=>{const lines=candidateLines({...candidate,source:'model',hypothesis:'occupied_rest',proposedSettings:{illuminanceLux:null,durationSec:45,cooldownSec:240},templateDefaults:{learned:false,illuminanceLux:80,vacancyDurationSec:120,cooldownSec:300}}).join(' ');assert.match(lines,/有人时可能需要关闭此灯/);assert.match(lines,/持续 45 秒；间隔 240 秒/);assert.doesNotMatch(lines,/occupied_rest|检测到休息|80 lx|120 秒|300 秒/);});
