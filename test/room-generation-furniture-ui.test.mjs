import test from 'node:test';
import assert from 'node:assert/strict';
import {RoomPhotosDialog} from '../home3d/room-photos.mjs';
const review={version:1,suggested:{furniture:2,devicePositionsAdded:1,devicePositionsUpdated:0},preserved:{manualFurniture:1,manualDevicePositions:0,deviceStyles:0,roomStyle:0},hidden:{devices:0},needsReview:{devices:1,furniture:0},rejected:{devices:0,furniture:0}};
const makeJob=(id='job-a')=>({id,status:'ready',photoIds:[],preview:{review,deviceReview:[{entityId:'light.a',label:'示例灯',status:'added',reason:'suggested'},{entityId:'light.b',label:'未定位灯',status:'unresolved',reason:'missing'}],furnitureReview:[{id:'家具-1',label:'沙发建议',kind:'sofa',mode:'replace-generated',defaultSelected:true},{id:'家具-2',label:'新增边桌',kind:'table',mode:'append-preserved',defaultSelected:false}]}});
function fixture(t){
 const old={document:globalThis.document,HomeUI:globalThis.HomeUI,Option:globalThis.Option};
 const element=(tag='div')=>({tag,children:[],textContent:'',disabled:false,checked:false,hidden:false,replaceChildren(...items){this.children=items;},append(...items){this.children.push(...items);},setAttribute(name,value){this[name]=value;},querySelectorAll(){return [];},focus(){},scrollIntoView(){}});
 globalThis.document={createElement:element};globalThis.Option=class{};
 const errors=[],calls=[],accepted=[],events=[],nodes=new Map();globalThis.HomeUI={error:(_d,v)=>errors.push(v),busy(){},open(){},close(){events.push('close');}};t.after(()=>Object.assign(globalThis,old));
 const f=Object.create(RoomPhotosDialog.prototype);Object.assign(f,{roomId:'room-a',photos:[],job:makeJob(),dialog:{},mount(){},app:{dirty:false,saved:{revision:1},layout:{rooms:[{id:'room-a',name:'示例房间'}]},status(){},focusDeviceForPlacement:async(...args)=>{events.push(args);return true;},api:async(path,options)=>{calls.push({path,options});const body=JSON.parse(options.body);return {layout:{revision:2},job:{...f.job,status:'applied',selectedDeviceIds:body.deviceIds,selectedFurnitureIds:body.furnitureIds}};}},q(selector){if(!nodes.has(selector))nodes.set(selector,element());return nodes.get(selector);},accept(layout){accepted.push(layout);}});
 const all=node=>[node,...node.children.flatMap(all)];const inputs=()=>all(f.q('[data-result]')).filter(node=>node.tag==='input');
 return {f,inputs,errors,calls,accepted,events,node:selector=>f.q(selector)};
}
const text=node=>node.textContent+node.children.map(text).join('');
const furnitureInputs=inputs=>inputs().filter(node=>/家具|新增边桌/.test(node['aria-label']));
function choose(input,checked){input.checked=checked;input.onchange();}

test('generated furniture defaults on, preserved-layer additions default off with explicit duplicate warning',t=>{
 const {f,inputs,node}=fixture(t);f.render();const list=furnitureInputs(inputs);assert.deepEqual(list.map(x=>x.checked),[true,false]);
 assert.equal(list[1]['aria-label'],'添加为新家具：新增边桌');assert.match(text(node('[data-result]')),/人工原物与隐藏决定保留/);assert.match(text(node('[data-result]')),/可能与旧物重复/);
});

test('furniture and device subsets are saved together, including empty furniture that preserves original items',async t=>{
 for(const empty of [false,true]){const {f,inputs,calls}=fixture(t);f.render();const list=furnitureInputs(inputs);choose(list[0],false);if(!empty)choose(list[1],true);await f.apply();assert.deepEqual(JSON.parse(calls[0].options.body),{jobId:'job-a',deviceIds:['light.a'],furnitureIds:empty?[]:['家具-2']});}
});

test('same-job polling preserves both drafts; new job resets defaults and persisted empty furniture stays empty',async t=>{
 const {f,inputs}=fixture(t);f.render();choose(furnitureInputs(inputs)[0],false);choose(furnitureInputs(inputs)[1],true);let job=makeJob();
 f.app.api=async path=>path.endsWith('/photos')?{photos:[]}:{job:structuredClone(job)};await f.refresh();assert.deepEqual(furnitureInputs(inputs).map(x=>x.checked),[false,true]);
 job=makeJob('job-b');await f.refresh();assert.deepEqual(furnitureInputs(inputs).map(x=>x.checked),[true,false]);
 job=makeJob('job-c');job.selectedFurnitureIds=[];await f.refresh();assert.deepEqual(furnitureInputs(inputs).map(x=>x.checked),[false,false]);
});

for(const echo of [undefined,null,'家具-2',['家具-2','家具-2'],['家具-1']])test(`bad furniture echo ${JSON.stringify(echo)} locks original groups and cannot navigate`,async t=>{
 const {f,inputs,accepted,events}=fixture(t);f.render();choose(furnitureInputs(inputs)[0],false);choose(furnitureInputs(inputs)[1],true);
 f.app.api=async()=>({layout:{revision:2},job:{...makeJob(),status:'applied',selectedDeviceIds:['light.a'],selectedFurnitureIds:echo}});
 await f.focusPlacement('light.b');assert.equal(accepted.length,0);assert.deepEqual(events,[]);assert.deepEqual(f.pendingApply.body.furnitureIds,['家具-2']);assert.ok(inputs().every(x=>x.disabled));
});

test('unknown application locks both groups across close/reopen, then exact dual receipt recovers without another POST',async t=>{
 const {f,inputs,calls,accepted}=fixture(t);f.render();choose(furnitureInputs(inputs)[0],false);choose(furnitureInputs(inputs)[1],true);
 let state={...makeJob(),status:'applied',selectedDeviceIds:['light.a'],selectedFurnitureIds:['家具-2']};
 f.app.api=async(path,options)=>{calls.push({path,options});if(options)throw Error('lost response');return path==='/api/home3d/layout'?{revision:2}:path.endsWith('/photos')?{photos:[]}:{job:state};};
 await f.apply();const pending=f.pendingApply;HomeUI.close();await f.open('other-room');assert.equal(f.pendingApply,pending);assert.equal(f.roomId,'room-a');assert.ok(inputs().every(x=>x.disabled));
 const changed=furnitureInputs(inputs)[0];choose(changed,true);assert.equal(changed.checked,false);await f.recoverApply();assert.equal(f.pendingApply,null);assert.equal(accepted.length,1);assert.equal(calls.filter(x=>x.options).length,1);
});

test('recovery missing or changed furniture receipt preserves pending and cannot read layout or invoke bridge',async t=>{
 for(const echo of [undefined,['家具-2']]){const {f,calls,accepted,events}=fixture(t);f.render();f.app.api=async(path,options)=>{calls.push({path,options});if(options)throw Error('lost response');return {job:{...makeJob(),status:'applied',selectedDeviceIds:['light.a'],selectedFurnitureIds:echo}};};await f.focusPlacement('light.b');await f.recoverApply();assert.ok(f.pendingApply);assert.equal(f.pendingApply.conflict,true);assert.equal(accepted.length,0);assert.deepEqual(events,[]);assert.equal(calls.some(x=>x.path==='/api/home3d/layout'),false);}
});

test('save-selected-and-place saves both groups before local navigation; no additional model request',async t=>{
 const {f,inputs,calls,events}=fixture(t);f.render();choose(furnitureInputs(inputs)[0],false);choose(furnitureInputs(inputs)[1],true);await f.focusPlacement('light.b');
 assert.equal(calls.length,1);assert.match(calls[0].path,/generation\/apply$/);assert.deepEqual(JSON.parse(calls[0].options.body).furnitureIds,['家具-2']);assert.deepEqual(events,['close',['light.b','room-a']]);
});

test('legacy furniture list absence omits the field; malformed candidates or stored duplicates block writes',async t=>{
 const {f,calls,node}=fixture(t);delete f.job.preview.furnitureReview;f.render();await f.apply();assert.equal(Object.hasOwn(JSON.parse(calls[0].options.body),'furnitureIds'),false);assert.match(text(node('[data-result]')),/旧任务没有逐件家具明细/);
 for(const change of [job=>job.preview.furnitureReview.push({...job.preview.furnitureReview[0]}),job=>job.selectedFurnitureIds=['家具-1','家具-1'],job=>job.preview.furnitureReview=null]){const g=fixture(t);change(g.f.job);g.f.render();assert.equal(g.node('[data-apply]').disabled,true);await g.f.apply();assert.equal(g.calls.length,0);}
});

test('late recovered dual receipt cannot overwrite a switched task or a newly dirty layout',async t=>{
 for(const window of ['job','layout']){const {f,accepted}=fixture(t);f.render();let release,entered;const ready=new Promise(resolve=>entered=resolve),wait=new Promise(resolve=>release=resolve);
 f.app.api=async(path,options)=>{if(options)throw Error('lost response');if((window==='job'&&path.endsWith('/generation'))||(window==='layout'&&path==='/api/home3d/layout')){entered();await wait;}return path==='/api/home3d/layout'?{revision:2}:{job:{...makeJob(),status:'applied',selectedDeviceIds:['light.a'],selectedFurnitureIds:['家具-1']}};};
 await f.apply();const pending=f.pendingApply,recovery=f.recoverApply();await ready;if(window==='job'){f.roomId='room-b';f.job=makeJob('job-b');}else f.app.dirty=true;release();await recovery;assert.equal(accepted.length,0);assert.equal(f.pendingApply,pending);assert.deepEqual(pending.body.furnitureIds,['家具-1']);}
});

test('overlapping alternatives retain both choices with an explicit conflict until the user resolves it',async t=>{
 const {f,inputs,errors,calls,node}=fixture(t),rows=f.job.preview.furnitureReview;
 rows[0].defaultSelected=false;rows[0].conflictsWith=[rows[1].id];rows[1].conflictsWith=[rows[0].id];f.render();
 assert.match(text(node('[data-result]')),/占位重叠，不能同时采用/);
 const list=furnitureInputs(inputs);choose(list[0],true);choose(list[1],true);
 assert.deepEqual(list.map(input=>input.checked),[true,true]);assert.equal(node('[data-apply]').disabled,true);assert.match(errors.at(-1),/不会自动替你取消选择/);
 await f.apply();assert.equal(calls.length,0);
 choose(list[1],false);assert.equal(node('[data-apply]').disabled,false);await f.apply();assert.deepEqual(JSON.parse(calls[0].options.body).furnitureIds,['家具-1']);
});

test('preserved furniture overlap is visible and cannot be checked, while unknown-size manual models require review',async t=>{
 const {f,inputs,calls,node}=fixture(t),rows=f.job.preview.furnitureReview;
 rows[0].defaultSelected=false;rows[0].blockedReason='overlap-preserved';rows[1].needsReviewReason='manual-footprint-unverified';f.render();
 const list=furnitureInputs(inputs);assert.equal(list[0].disabled,true);choose(list[0],true);assert.equal(list[0].checked,false);
 assert.match(text(node('[data-result]')),/与保留家具重叠，本次不可采用/);assert.match(text(node('[data-result]')),/人工模型尺寸未知/);
 await f.apply();assert.deepEqual(JSON.parse(calls[0].options.body).furnitureIds,[]);
});

test('malformed conflict metadata and forged selected sets cannot bypass the front-end conflict guard',async t=>{
 for(const corrupt of [true,false]){
  const {f,calls,node}=fixture(t),rows=f.job.preview.furnitureReview;rows[0].defaultSelected=false;
  rows[0].conflictsWith=[corrupt?'foreign':rows[1].id];rows[1].conflictsWith=[rows[0].id];f.render();
  if(corrupt)assert.equal(node('[data-apply]').disabled,true);
  else {const selected=f.furnitureSelectionFor(f.job).selected;selected.add(rows[0].id);selected.add(rows[1].id);}
  await f.apply();assert.equal(calls.length,0);
 }
});

test('unlocated sofa remains visible with a reason and a manual addition entry without calling a model',t=>{
 const {f,node,events,calls}=fixture(t);f.job.preview.furnitureDiagnosticsVersion=1;f.job.preview.furnitureDiagnostics=[{id:'furniture-1',kind:'sofa',label:'示例遗漏沙发',status:'unlocated',reason:'outside-room'}];
 const opened=[];f.app.openAddObject=(...args)=>opened.push(args);f.render();
 assert.match(text(node('[data-result]')),/示例遗漏沙发 · 物品超出房间边界/);
 const walk=n=>[n,...n.children.flatMap(walk)],button=walk(node('[data-result]')).find(n=>n.tag==='button'&&n.textContent==='手动补充 示例遗漏沙发');button.onclick();
 assert.deepEqual(opened,[['room-a',{model:'sofa',name:'示例遗漏沙发'}]]);assert.ok(events.includes('close'));assert.equal(calls.length,0);
});
test('new unconfirmed photo furniture stays unchecked until the user explicitly reviews its position',async t=>{
 const {f,inputs,calls,node}=fixture(t);f.job.preview.furnitureReview=f.job.preview.furnitureReview.map(r=>({...r,placementStatus:'unconfirmed',defaultSelected:false}));f.render();
 assert.ok(furnitureInputs(inputs).every(n=>!n.checked));assert.match(text(node('[data-result]')),/位置待确认/);await f.apply();assert.deepEqual(JSON.parse(calls[0].options.body).furnitureIds,[]);
});
test('applied TV-wall correction opens the exact saved furniture item and never moves the HA device',async t=>{
 const {f,calls,events}=fixture(t),id='furniture-8',row={id,label:'示例电视墙',kind:'tvwall',mode:'replace-generated',defaultSelected:false};
 f.job={id:'job-applied',status:'applied',appliedRevision:2,selectedFurnitureIds:[id],preview:{furnitureReview:[row]}};
 f.app.saved={revision:2};f.app.layout={rooms:[{id:'room-a',decor:{reconstruction:{items:[{name:row.label,kind:row.kind}]}}}],devices:[{entityId:'media_player.synthetic',x:1,z:2}]};
 const before=structuredClone(f.app.layout);f.app.setEdit=async value=>{events.push(['edit',value]);return true;};f.app.select=selection=>events.push(selection);f.app.scene={focusRoom(){f.app.select({type:'room',id:'room-a'});}};
 await f.focusFurniturePlacement(id);assert.ok(events.some(e=>e?.id==='room-a::observed_0'));assert.equal(events.filter(e=>e?.type).at(-1).type,'furniture');assert.deepEqual(f.app.layout,before);assert.equal(calls.length,0);
 f.app.saved.revision=3;events.length=0;await f.focusFurniturePlacement(id);assert.ok(!events.some(e=>e?.type==='furniture'));
});
test('legacy diagnostics are explicitly unknown rather than fabricated into a sofa exclusion reason',t=>{
 const {f,node}=fixture(t);f.render();assert.match(text(node('[data-result]')),/旧任务没有逐件过滤记录/);assert.doesNotMatch(text(node('[data-result]')),/沙发.*已被.*过滤/);
});

test('a uniquely retained photo item stays editable after a later save, while duplicate fingerprints refuse selection',async t=>{
 const {f,events}=fixture(t),geometry={x:1,z:-1,y:0,width:1.5,depth:.3,height:1.8,rotation:0},row={id:'furniture-2',label:'示例电视墙',kind:'tvwall',mode:'replace-generated',defaultSelected:false,geometry};
 f.job={id:'saved-job',status:'applied',appliedRevision:2,selectedFurnitureIds:[row.id],preview:{furnitureReview:[row]}};f.app.saved={revision:4};f.app.layout={rooms:[{id:'room-a',decor:{reconstruction:{items:[{kind:row.kind,name:row.label,...geometry}]},items:[{id:'observed_0',z:-1.65}]}}]};
 f.app.setEdit=async()=>true;f.app.select=v=>events.push(v);f.app.scene={focusRoom(){}};
 await f.focusFurniturePlacement(row.id);assert.equal(events.at(-1).id,'room-a::observed_0');
 events.length=0;f.app.layout.rooms[0].decor.reconstruction.items.push({...f.app.layout.rooms[0].decor.reconstruction.items[0]});await f.focusFurniturePlacement(row.id);assert.equal(events.some(e=>e?.type==='furniture'),false);
});
