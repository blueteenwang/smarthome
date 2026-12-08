import test from 'node:test';
import assert from 'node:assert/strict';
import {RoomPhotosDialog} from '../home3d/room-photos.mjs';
function review(){return {version:1,suggested:{furniture:2,devicePositionsAdded:1,devicePositionsUpdated:3},preserved:{manualFurniture:4,manualDevicePositions:5,deviceStyles:6,roomStyle:1},hidden:{devices:7},needsReview:{devices:8,furniture:9},rejected:{devices:1,furniture:2}};}
function fixture(t){
  const previous={document:globalThis.document,HomeUI:globalThis.HomeUI};
  const nodes=new Map(),errors=[],calls=[],accepted=[],closed=[];
  function element(){return {children:[],textContent:'',hidden:false,disabled:false,focuses:0,scrolls:0,replaceChildren(...children){this.children=children;},append(...children){this.children.push(...children);},querySelectorAll(){return [];},focus(){this.focuses++;},scrollIntoView(){this.scrolls++;}};}
  globalThis.document={createElement:()=>{const node=element();Object.defineProperty(node,'innerHTML',{set(){throw Error('untrusted review must use textContent');}});return node;}};
  globalThis.HomeUI={error:(_dialog,message)=>errors.push(message),busy(){},close:()=>closed.push(true)};
  t.after(()=>Object.assign(globalThis,previous));
  const f=Object.create(RoomPhotosDialog.prototype);
  Object.assign(f,{roomId:'synthetic-room',photos:[],dialog:{},app:{dirty:false,api:async(path,options)=>{calls.push({path,options});return {layout:{synthetic:true},job:{id:JSON.parse(options.body).jobId||'job-a',status:'applied'}};}},q(selector){if(!nodes.has(selector))nodes.set(selector,element());return nodes.get(selector);},accept:(layout,message)=>accepted.push({layout,message})});
  return {f,node:selector=>f.q(selector),errors,calls,accepted,closed};
}
const text=node=>node.textContent+node.children.map(text).join('');

test('apply review separates suggested, preserved, hidden and uncertain counts without treating model text as identity evidence',t=>{
  const {f,node}=fixture(t);
  f.job={id:'job-a',status:'ready',preview:{review:review(),summary:'<img src=x onerror=alert(1)> model text'}};f.render();
  const summary=text(node('[data-result]'));
  for(const expected of ['建议位置：2 件家具','设备位置新增 1 个','更新已有推断 3 个','保留人工：4 件家具、5 个设备位置','隐藏保留：7 个设备','待核对：8 个设备、9 件家具','不是设备身份识别','不操作设备、不更改自动化许可'])assert.ok(summary.includes(expected),expected);
  assert.doesNotMatch(summary,/任务说明：|<img src=x/,'valid classification does not repeat model summary');
  assert.equal(node('[data-apply]').hidden,false);assert.equal(node('[data-result]').focuses,1);assert.equal(node('[data-result]').scrolls,1);
  f.render();assert.equal(node('[data-result]').focuses,1,'polling must not continually steal focus');
});

test('opening another generated result replaces all review context rather than leaving prior counts or model text',t=>{
  const {f,node}=fixture(t);f.renderResult({id:'job-a',status:'ready',preview:{review:review(),summary:'first synthetic context'}});
  const second=review();second.preserved.manualFurniture=12;second.needsReview.devices=0;
  f.renderResult({id:'job-b',status:'ready',preview:{review:second,summary:'second synthetic context'}});
  const summary=text(node('[data-result]'));assert.match(summary,/保留人工：12 件家具/);assert.match(summary,/待核对：0 个设备/);assert.doesNotMatch(summary,/任务说明：|second synthetic context/);
  assert.doesNotMatch(summary,/first synthetic context|保留人工：4 件家具|待核对：8 个设备/);assert.equal(node('[data-result]').focuses,2);
  f.renderResult(null);assert.equal(text(node('[data-result]')),'');
});

test('legacy ready proposals without valid classification cannot start a new apply; old applied jobs retain undo',async t=>{
  const {f,node,calls,errors}=fixture(t);
  for(const legacyReview of [undefined,{version:1,suggested:{furniture:0}}, {...review(),hidden:{devices:-1}}]){
    f.job={id:'legacy-job',status:'ready',preview:{items:9,devices:10,summary:'legacy counts',review:legacyReview}};f.render();
    assert.equal(node('[data-apply]').hidden,true);assert.match(text(node('[data-result]')),/请重新生成后再应用/);
    assert.doesNotMatch(text(node('[data-result]')),/保留人工：0|隐藏保留：0/);assert.match(text(node('[data-result]')),/任务说明：legacy counts/);await f.apply();
  }
  assert.equal(calls.length,0);assert.match(errors.at(-1),/旧任务缺少分类核对信息/);
  f.job={id:'legacy-applied',status:'applied',preview:{summary:'legacy applied'}};f.render();assert.equal(node('[data-undo]').hidden,false);assert.match(text(node('[data-result]')),/按既有条件撤销/);
});

test('existing durable apply recovery remains available even for a legacy job, with no second generation',async t=>{
  const {f,node,calls,accepted}=fixture(t);
  f.job={id:'legacy-checkpoint',status:'ready',recoveryPending:true,recoveryCommitted:true,preview:{summary:'legacy checkpoint'}};f.render();
  assert.equal(node('[data-apply]').hidden,false);assert.equal(node('[data-apply]').textContent,'继续完成上次保存');
  assert.match(text(node('[data-result]')),/完成原操作/);await f.apply();
  assert.equal(calls.length,1);assert.match(calls[0].path,/generation\/apply$/);assert.equal(JSON.parse(calls[0].options.body).jobId,'legacy-checkpoint');assert.equal(accepted.length,1);
});

test('apply failure preserves the same review and saved draft; explicit retry uses the original job without device commands',async t=>{
  const {f,node,calls,accepted,closed,errors}=fixture(t);let failed=true;
  f.job={id:'job-a',status:'ready',preview:{review:review(),summary:'keep this context'}};
  f.app.api=async(path,options)=>{calls.push({path,options});if(!options)return {job:f.job};if(failed)throw Error('synthetic storage failure');return {layout:{synthetic:true},job:{...f.job,status:'applied'}};};
  f.render();const before=text(node('[data-result]'));await f.apply();
  assert.equal(text(node('[data-result]')).replace('应用结果待核对','应用前核对布置建议'),before);assert.equal(node('[data-result]').children[0].textContent,'应用结果待核对');assert.equal(f.job.status,'ready');assert.equal(accepted.length,0);assert.equal(closed.length,0);assert.match(errors.at(-1),/storage failure/);
  failed=false;await f.recoverApply();await f.retryApply();assert.equal(accepted.length,1);assert.equal(closed.length,1);
  const writes=calls.filter(call=>call.options);assert.deepEqual(writes.map(call=>JSON.parse(call.options.body)),[{jobId:'job-a'},{jobId:'job-a'}]);assert.ok(writes.every(call=>call.path.endsWith('/generation/apply')));assert.equal(calls.filter(call=>!call.options).length,1);
});

test('explicit generation after a confirmed terminal job uses a new request ID; an unknown submission keeps its original ID',async t=>{
  const {f,calls}=fixture(t);let serverJob={id:'confirmed-job',status:'ready'},lose=false;
  f.app.saved={revision:4};f.app.layout={rooms:[{id:'synthetic-room',name:'示例空间'}]};f.app.getVisualConsent=async()=>true;f.render=()=>{};
  f.app.api=async(path,options)=>{
    if(!options)return path.endsWith('/photos')?{photos:[{id:'synthetic-photo'}]}:{job:serverJob,contextToken:'synthetic-context',sendPhotoCount:1,includesPlan:false};
    calls.push({path,options});if(lose)throw Error('synthetic network uncertainty');
    serverJob={id:JSON.parse(options.body).requestId,status:'ready'};return {job:serverJob};
  };
  f.request={key:'synthetic-room:synthetic-context:4',requestId:'confirmed-job'};
  await f.refresh();assert.equal(f.request,null);
  await f.generate();const first=JSON.parse(calls[0].options.body).requestId;assert.notEqual(first,'confirmed-job');
  await f.generate();const second=JSON.parse(calls[1].options.body).requestId;assert.notEqual(second,first);
  lose=true;await f.generate();const unknown=JSON.parse(calls[2].options.body).requestId;
  assert.equal(f.request.requestId,unknown);await f.generate();assert.equal(JSON.parse(calls[3].options.body).requestId,unknown,'failure without observing that submission must not silently change its identity');
});


test('a legacy intent that never committed cannot expose or call apply merely because recovery is pending',async t=>{
  const {f,node,calls,errors}=fixture(t);f.job={id:'legacy-uncommitted',status:'ready',recoveryPending:true,recoveryCommitted:false,preview:{summary:'old unresolved proposal'}};f.render();
  assert.equal(node('[data-apply]').hidden,true);assert.match(text(node('[data-result]')),/尚未落入当前布局.*暂不允许应用/);await f.apply();assert.equal(calls.length,0);assert.match(errors.at(-1),/旧任务缺少分类核对信息/);
});

test('explicit legacy discard retains local layout and asks for fresh visual consent; cancelling consent sends no generation request',async t=>{
  const {f,node,calls}=fixture(t);const legacy={id:'legacy-uncommitted',status:'ready',recoveryPending:true,recoveryCommitted:false,contextToken:'synthetic-job-token',preview:{summary:'old proposal'}};
  f.job=legacy;f.app.saved={revision:4};f.app.layout={rooms:[{id:'synthetic-room',name:'示例空间'}]};let serverJob=legacy,consents=0;
  f.app.getVisualConsent=async()=>{consents++;return false;};
  f.app.api=async(path,options)=>{
    if(!options)return path.endsWith('/photos')?{photos:[]}:{job:serverJob,contextToken:'synthetic-new-materials',sendPhotoCount:1,includesPlan:false};
    calls.push({path,options});serverJob={...legacy,status:'cancelled',recoveryPending:false,discardedUncommitted:true};return {job:serverJob};
  };
  f.render();assert.equal(node('[data-discard]').hidden,false);assert.equal(node('[data-generate]').hidden,true);await f.discardAndGenerate();
  assert.equal(calls.length,1);assert.ok(calls[0].path.endsWith('/generation/cancel'));assert.deepEqual(JSON.parse(calls[0].options.body),{discardUncommitted:true,jobId:legacy.id,contextToken:legacy.contextToken});
  assert.equal(consents,1);assert.equal(node('[data-generate]').hidden,false);assert.match(node('[data-progress]').textContent,/照片与当前布局保留/);
});

test('failed or unknown legacy discard keeps its original job and never opens a model submission',async t=>{
  const {f,calls,errors}=fixture(t);const legacy={id:'legacy-uncommitted',status:'ready',recoveryPending:true,recoveryCommitted:false,preview:{summary:'old proposal'}};f.job=legacy;let consents=0;
  f.app.getVisualConsent=async()=>{consents++;return true;};f.app.api=async(path,options)=>{calls.push({path,options});throw Error('synthetic discard result unknown');};
  await f.discardAndGenerate();assert.equal(f.job,legacy);assert.equal(consents,0);assert.equal(calls.length,1);assert.match(errors.at(-1),/result unknown/);
});

test('first photo task refresh with no job or request loads normally and does not read a null status',async t=>{
  const {f,node,errors,calls}=fixture(t);
  f.app.api=async path=>{calls.push({path});return path.endsWith('/photos')?{photos:[]}:{job:null,contextToken:'first-open-materials',sendPhotoCount:0,includesPlan:false,model:'synthetic-model'};};
  assert.equal(f.request,undefined);await f.refresh();
  assert.equal(f.job,null);assert.equal(f.contextToken,'first-open-materials');assert.equal(f.request,undefined);
  assert.deepEqual(errors.filter(Boolean),[]);assert.equal(node('[data-apply]').hidden,true);assert.equal(node('[data-undo]').hidden,true);
  assert.equal(calls.length,2);
});


test('undone and cancelled results are labeled as history rather than an actionable pre-apply review',t=>{
  const {f,node}=fixture(t);
  for(const [status,title] of [['undone','已撤销的布置建议'],['cancelled','已取消的布置建议'],['failed','未完成的布置建议']]){
    f.job={id:'history-'+status,status,preview:{review:review(),summary:'synthetic history'}};f.render();
    assert.equal(node('[data-result]').children[0].textContent,title);assert.doesNotMatch(text(node('[data-result]')),/应用前核对布置建议/);
    assert.equal(node('[data-apply]').hidden,true);assert.equal(node('[data-undo]').hidden,true);
  }
});
