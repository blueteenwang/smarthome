import test from 'node:test';
import assert from 'node:assert/strict';
import {RoomPhotosDialog} from '../home3d/room-photos.mjs';
const counts=()=>({version:1,suggested:{furniture:1,devicePositionsAdded:1,devicePositionsUpdated:1},preserved:{manualFurniture:1,manualDevicePositions:1,deviceStyles:1,roomStyle:1},hidden:{devices:1},needsReview:{devices:1,furniture:0},rejected:{devices:0,furniture:0}});
const rows=()=>[
 {entityId:'light.synthetic_added',label:'示例新位置灯',status:'added',reason:'suggested'},
 {entityId:'light.synthetic_updated',label:'示例推断灯',status:'updated',reason:'suggested'},
 {entityId:'light.synthetic_manual',label:'示例人工灯',status:'manual',reason:'manual-preserved'},
 {entityId:'light.synthetic_hidden',label:'示例隐藏灯',status:'hidden',reason:'hidden-preserved'},
 {entityId:'light.synthetic_unknown',label:'示例待定位灯',status:'unresolved',reason:'missing'},
];
const job=(id='job-a')=>({id,status:'ready',photoIds:[],preview:{review:counts(),deviceReview:rows(),summary:'not duplicated'}});
function fixture(t){
 const old={document:globalThis.document,HomeUI:globalThis.HomeUI,Option:globalThis.Option};
 const nodes=new Map(),errors=[],calls=[],accepted=[],events=[],statuses=[];
 const element=(tag='div')=>({tag,children:[],hidden:false,disabled:false,checked:false,textContent:'',value:'',
  replaceChildren(...items){this.children=items;},append(...items){this.children.push(...items);},setAttribute(name,value){this[name]=value;},querySelectorAll(){return [];},focus(){},scrollIntoView(){}});
 globalThis.document={createElement:element};globalThis.Option=class{constructor(label,value){this.textContent=label;this.value=value;}};
 globalThis.HomeUI={error:(_dialog,value)=>errors.push(value),busy(){},open(){events.push('open');},close(){events.push('close');}};
 t.after(()=>Object.assign(globalThis,old));
 const f=Object.create(RoomPhotosDialog.prototype);
 Object.assign(f,{roomId:'room-a',photos:[],job:job(),dialog:{},mount(){},app:{dirty:false,layout:{rooms:[{id:'room-a',name:'示例客厅'},{id:'room-b',name:'示例书房'}]},saved:{revision:1},status:(...args)=>statuses.push(args),focusDeviceForPlacement:async(...args)=>{events.push(['placement',...args]);return true;},api:async(path,options)=>{calls.push({path,options});return {layout:{revision:2},job:{...f.job,status:'applied',selectedDeviceIds:JSON.parse(options.body).deviceIds}};}},q(selector){if(!nodes.has(selector))nodes.set(selector,element());return nodes.get(selector);},accept:(layout,message)=>accepted.push({layout,message})});
 const all=node=>[node,...node.children.flatMap(all)];
 const inputs=()=>all(f.q('[data-result]')).filter(node=>node.tag==='input');
 return {f,node:selector=>f.q(selector),inputs,errors,calls,accepted,events,statuses};
}
const text=node=>node.textContent+node.children.map(text).join('');

test('only added/updated positions are checked by default; manual and hidden remain read-only, unresolved has a local placement entry',t=>{
 const {f,inputs,node}=fixture(t);f.render();
 assert.equal(inputs().length,2);assert.ok(inputs().every(input=>input.checked&&!input.disabled));
 const summary=text(node('[data-result]'));for(const value of ['示例人工灯 · 人工位置保留','示例隐藏灯 · 保持隐藏','示例待定位灯 · 未定位','没有可靠的户型位置'])assert.ok(summary.includes(value));
 const buttons=node('[data-result]').children.filter(child=>child.tag==='button');assert.equal(buttons.length,1);assert.equal(buttons[0].textContent,'保存所选并定位 示例待定位灯');
});

test('deselected subset and furniture-only empty selection are explicitly submitted without device service calls',async t=>{
 for(const none of [false,true]){
  const {f,inputs,calls}=fixture(t);f.render();inputs()[1].checked=false;inputs()[1].onchange();
  if(none){inputs()[0].checked=false;inputs()[0].onchange();}
  await f.apply();assert.deepEqual(JSON.parse(calls[0].options.body),{jobId:'job-a',deviceIds:none?[]:['light.synthetic_added']});
  assert.equal(calls.length,1);assert.ok(calls[0].path.endsWith('/generation/apply'));
 }
});

test('same-job polling and closing/reopening retain selection while a new job starts with its own defaults',async t=>{
 const {f,inputs}=fixture(t);let serverJob=f.job;
 f.app.api=async path=>path.endsWith('/photos')?{photos:[]}:{job:structuredClone(serverJob),contextToken:'synthetic-context',sendPhotoCount:0};
 f.render();inputs()[1].checked=false;inputs()[1].onchange();await f.refresh();assert.deepEqual(inputs().map(input=>input.checked),[true,false]);
 HomeUI.close();await f.open('room-a');assert.deepEqual(inputs().map(input=>input.checked),[true,false]);
 serverJob=job('job-b');await f.refresh();assert.deepEqual(inputs().map(input=>input.checked),[true,true]);
});

test('an explicitly persisted empty adopted set never becomes all-selected on reload',t=>{
 const {f,inputs}=fixture(t);f.job.selectedDeviceIds=[];f.render();assert.deepEqual(inputs().map(input=>input.checked),[false,false]);
});

test('unknown apply freezes choices and blind resubmission; reread allows only an explicit retry of the original subset',async t=>{
 const {f,inputs,calls,accepted,node}=fixture(t);let fail=true;
 f.app.api=async(path,options)=>{
  calls.push({path,options});if(!options)return {job:{...job(),selectedDeviceIds:['light.synthetic_added'],recoveryPending:true},contextToken:'context'};
  if(fail)throw Error('synthetic lost response');return {layout:{revision:2},job:{...job(),status:'applied',selectedDeviceIds:['light.synthetic_added']}};
 };
 f.render();inputs()[1].checked=false;inputs()[1].onchange();await f.apply();assert.ok(inputs().every(input=>input.disabled));
 inputs()[1].checked=true;inputs()[1].onchange();assert.equal(inputs()[1].checked,false);
 await f.apply();assert.equal(calls.filter(call=>call.options).length,1);
 assert.equal(node('[data-generate]').disabled,true);await f.recoverApply();assert.equal(node('[data-retry]').hidden,false);
 fail=false;await f.retryApply();const writes=calls.filter(call=>call.options);assert.equal(writes.length,2);assert.deepEqual(JSON.parse(writes[0].options.body),JSON.parse(writes[1].options.body));assert.equal(accepted.length,1);
});

test('unknown already-committed result is read with canonical layout and never sent as another apply',async t=>{
 const {f,calls,accepted,node}=fixture(t);let posted=false;
 f.app.api=async(path,options)=>{calls.push({path,options});if(options){posted=true;throw Error('synthetic truncated 200');}return path==='/api/home3d/layout'?{revision:2}:{job:{...job(),status:'applied',selectedDeviceIds:['light.synthetic_added','light.synthetic_updated']}};};
 f.render();await f.apply();assert.equal(posted,true);await f.recoverApply();assert.equal(f.pendingApply,null);assert.equal(accepted.length,1);
 assert.equal(calls.filter(call=>call.options).length,1);assert.ok(calls.some(call=>call.path==='/api/home3d/layout'));assert.equal(node('[data-recover]').hidden,true);
});

test('another persisted selection cannot be overwritten by retrying this task and remains accurately described',async t=>{
 const {f,inputs,calls,errors,node}=fixture(t);
 f.app.api=async(path,options)=>{calls.push({path,options});if(options)throw Error('synthetic connection lost');return {job:{...job(),selectedDeviceIds:['light.synthetic_updated'],recoveryPending:true}};};
 f.render();inputs()[1].checked=false;inputs()[1].onchange();await f.apply();await f.recoverApply();assert.match(errors.at(-1),/其他采用选项/);assert.equal(node('[data-retry]').hidden,true);
 await f.retryApply();assert.equal(calls.filter(call=>call.options).length,1);
});

test('a known rejected apply can unlock only after rereading an unchanged ready job without a durable target',async t=>{
 const {f,inputs,calls}=fixture(t);
 f.app.api=async(path,options)=>{calls.push({path,options});if(options)throw Object.assign(Error('synthetic stale layout'),{status:409});return {job:job()};};
 f.render();inputs()[1].checked=false;inputs()[1].onchange();await f.apply();assert.ok(inputs().every(input=>input.disabled));await f.recoverApply();
 assert.equal(f.pendingApply,null);assert.deepEqual(inputs().map(input=>input.checked),[true,false]);assert.ok(inputs().every(input=>!input.disabled));
});

test('manual placement closes first, uses only the unresolved local entity and preserves selection on bridge failure',async t=>{
 const {f,inputs,events,statuses,calls}=fixture(t);f.render();inputs()[1].checked=false;inputs()[1].onchange();
 f.job.status='applied';
 f.app.focusDeviceForPlacement=async(...args)=>{events.push(['placement',...args]);throw Error('synthetic stale catalog');};
 await f.focusPlacement('light.synthetic_hidden');assert.equal(events.length,0);
 await f.focusPlacement('light.synthetic_unknown');assert.deepEqual(events,['close',['placement','light.synthetic_unknown','room-a']]);assert.match(statuses.at(-1)[0],/原选择已保留/);
 f.render();assert.deepEqual(inputs().map(input=>input.checked),[true,false]);assert.equal(calls.length,0);
});

test('legacy absent device list preserves default-compatible apply without fabricating a checklist; malformed lists are blocked',async t=>{
 const {f,inputs,calls,node}=fixture(t);delete f.job.preview.deviceReview;f.render();assert.equal(inputs().length,0);assert.match(text(node('[data-result]')),/旧任务没有逐设备明细/);await f.apply();assert.deepEqual(JSON.parse(calls[0].options.body),{jobId:'job-a'});
 const bad=job('bad');bad.preview.deviceReview=[{entityId:'light.synthetic_added',status:'invented'}];f.job=bad;f.render();assert.equal(inputs().length,0);assert.equal(node('[data-apply]').disabled,true);await f.apply();assert.equal(calls.length,1);
});

test('ready save-and-place submits the frozen subset before closing and bridging to the same room',async t=>{
 const {f,inputs,calls,events,accepted}=fixture(t);f.render();inputs()[1].checked=false;inputs()[1].onchange();
 f.app.api=async(path,options)=>{events.push('apply');calls.push({path,options});return {layout:{revision:2},job:{...f.job,status:'applied',selectedDeviceIds:['light.synthetic_added']}};};
 await f.focusPlacement('light.synthetic_unknown');
 assert.deepEqual(JSON.parse(calls[0].options.body),{jobId:'job-a',deviceIds:['light.synthetic_added']});assert.equal(accepted.length,1);
 assert.deepEqual(events,['apply','close',['placement','light.synthetic_unknown','room-a']]);
});

test('failed save-and-place never bridges or closes and retains the same frozen selection',async t=>{
 for(const status of [undefined,503]){
  const {f,inputs,events,calls}=fixture(t);f.render();inputs()[1].checked=false;inputs()[1].onchange();
  f.app.api=async(path,options)=>{calls.push({path,options});throw Object.assign(Error('synthetic save result unavailable'),{status});};
  await f.focusPlacement('light.synthetic_unknown');assert.deepEqual(events,[]);assert.equal(calls.length,1);assert.ok(f.pendingApply);assert.ok(inputs().every(input=>input.disabled));
  assert.deepEqual([...f.selectionFor(f.job).selected],['light.synthetic_added']);
 }
});

test('save-and-place does not bridge to a room that changed while the original save was in flight',async t=>{
 const {f,events,statuses,calls}=fixture(t);f.render();
 f.app.api=async(path,options)=>{calls.push({path,options});const saved={...f.job,status:'applied',selectedDeviceIds:JSON.parse(options.body).deviceIds};f.roomId='room-b';return {layout:{revision:2},job:saved};};
 await f.focusPlacement('light.synthetic_unknown');assert.equal(calls.length,1);assert.deepEqual(events,['close']);assert.match(statuses.at(-1)[0],/当前任务已切换/);
});

test('a save-and-place whose response was lost bridges only after explicit reread proves its selected set was committed',async t=>{
 const {f,inputs,calls,events}=fixture(t);f.render();inputs()[1].checked=false;inputs()[1].onchange();
 f.app.api=async(path,options)=>{calls.push({path,options});if(options)throw Error('synthetic response lost');return path==='/api/home3d/layout'?{revision:2}:{job:{...job(),status:'applied',selectedDeviceIds:['light.synthetic_added']}};};
 await f.focusPlacement('light.synthetic_unknown');assert.deepEqual(events,[]);await f.recoverApply();
 assert.equal(calls.filter(call=>call.options).length,1);assert.deepEqual(events,['close',['placement','light.synthetic_unknown','room-a']]);
});

test('undone history enters manual placement directly without creating another application',async t=>{
 const {f,events,calls}=fixture(t);f.job.status='undone';f.render();await f.focusPlacement('light.synthetic_unknown');
 assert.equal(calls.length,0);assert.deepEqual(events,['close',['placement','light.synthetic_unknown','room-a']]);
});


test('explicit selections require complete unique matching receipts; missing, duplicate, wrong and non-array echoes remain unresolved across reopen',async t=>{
 const expected=['light.synthetic_added','light.synthetic_updated'];
 for(const echo of [undefined,{ids:expected},['light.synthetic_added','light.synthetic_updated','light.synthetic_added'],['light.synthetic_added']]){
  const {f,inputs,calls,events,accepted,node,errors}=fixture(t);
  const receipt={...job(),status:'applied',...(echo===undefined?{}:{selectedDeviceIds:echo})};
  f.app.api=async(path,options)=>{calls.push({path,options});if(options)return {layout:{revision:2},job:structuredClone(receipt)};if(path.endsWith('/photos'))return {photos:[]};if(path==='/api/home3d/layout')throw Error('must not load layout before a matching selection echo');return {job:structuredClone(receipt)};};
  f.render();await f.focusPlacement('light.synthetic_unknown');
  assert.ok(f.pendingApply);assert.equal(accepted.length,0);assert.deepEqual(events,[]);assert.deepEqual(f.pendingApply.body.deviceIds,expected);assert.ok(inputs().every(input=>input.disabled&&input.checked));
  assert.match(errors.at(-1),/采用回执/);await f.open('room-b');
  assert.equal(f.roomId,'room-a');assert.deepEqual(f.pendingApply.body.deviceIds,expected);assert.ok(inputs().every(input=>input.disabled&&input.checked));
  assert.match(node('[data-progress]').textContent,/尚未核对/);
  await f.recoverApply();assert.ok(f.pendingApply);assert.equal(f.pendingApply.reread,false);assert.equal(node('[data-retry]').hidden,true);assert.equal(accepted.length,0);
  await f.apply();await f.retryApply();assert.equal(calls.filter(call=>call.options).length,1);assert.equal(calls.some(call=>call.path==='/api/home3d/layout'),false);
 }
});

test('recovery keeps pending until the selected-set echo is valid, then can finish without another apply',async t=>{
 const {f,calls,accepted,events}=fixture(t);let echo;
 f.app.api=async(path,options)=>{calls.push({path,options});if(options)throw Error('synthetic lost response');if(path==='/api/home3d/layout')return {revision:2};return {job:{...job(),status:'applied',...(echo===undefined?{}:{selectedDeviceIds:echo})}};};
 f.render();await f.focusPlacement('light.synthetic_unknown');await f.recoverApply();assert.ok(f.pendingApply);assert.equal(accepted.length,0);assert.deepEqual(events,[]);
 echo=['light.synthetic_updated','light.synthetic_added'];await f.recoverApply();assert.equal(f.pendingApply,null);assert.equal(accepted.length,1);assert.equal(calls.filter(call=>call.options).length,1);assert.deepEqual(events,['close',['placement','light.synthetic_unknown','room-a']]);
});
