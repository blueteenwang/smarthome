import test from 'node:test';
import assert from 'node:assert/strict';
import {HouseholdMemoryQuery,HouseholdMemoryView,memoryTimeRange,memoryDevices,memoryObservationText} from '../home3d/household-memory.mjs';
const answer=(extra={})=>({schemaVersion:1,executable:false,answer:'Synthetic answer',observations:[],inferences:[],gaps:[],...extra});
const deferred=()=>{let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b;});return{promise,resolve,reject};};
function modelFixture(api) {
 let key='synthetic-room-a',allowed=true;
 const model=new HouseholdMemoryQuery({api,key:()=>key,allowed:()=>allowed});
 return{model,key:value=>key=value,allowed:value=>allowed=value};
}
test('household date ranges use China local days and reject future, invalid or oversized custom intervals',()=>{
 const now=Date.parse('2026-12-10T10:00:00+08:00');
 assert.deepEqual(memoryTimeRange('30m',now),{since:now-1800000,until:now});
 assert.equal(memoryTimeRange('today',now).since,Date.parse('2026-12-10T00:00:00+08:00'));
 assert.deepEqual(memoryTimeRange('yesterday',now),{since:Date.parse('2026-12-09T00:00:00+08:00'),until:Date.parse('2026-12-09T23:59:59.999+08:00')});
 for(const custom of [{since:'2026-02-30T10:00',until:'2026-03-01T10:00'},{since:'2026-12-09T10:00',until:'2026-12-11T10:00'},{since:'2026-10-01T10:00',until:'2026-12-01T10:00'},{since:'invalid',until:''}])assert.throws(()=>memoryTimeRange('custom',now,custom));
});
test('query cancel discards a successful late answer and preserves no stale evidence',async()=>{
 const pending=deferred(),f=modelFixture(()=>pending.promise),running=f.model.run({kind:'current'}),signal=f.model.controller.signal;
 f.model.reset('已取消查询，筛选条件保留。');assert.equal(signal.aborted,true);
 pending.resolve(answer({answer:'Sensitive synthetic old result'}));await running;
 assert.equal(f.model.result,null);assert.equal(f.model.loading,false);assert.equal(f.model.lastRequest,null);assert.match(f.model.message,/取消/);
});
test('source/account/layout scope changes discard even successful pending results',async()=>{
 const pending=deferred(),f=modelFixture(()=>pending.promise),running=f.model.run({kind:'timeline',since:1,until:2});
 f.key('synthetic-new-account-layout');f.model.sync('new');pending.resolve(answer());await running;
 assert.equal(f.model.result,null);assert.equal(f.model.loading,false);assert.match(f.model.message,/变化/);
});
test('closing the room workspace aborts pending reading without issuing a command',async()=>{
 const pending=deferred(),calls=[],f=modelFixture((query,signal)=>{calls.push(query);return pending.promise;});
 const running=f.model.run({kind:'timeline'});f.allowed(false);f.model.sync();pending.resolve(answer());await running;
 assert.equal(f.model.result,null);assert.equal(calls.length,1);assert.equal(calls[0].action,undefined);
});
test('semantic updates invalidate current state but preserve fixed historical results',async()=>{
 const f=modelFixture(async()=>answer());f.model.sync('v1');await f.model.run({kind:'current'});f.model.sync('v2');assert.equal(f.model.result,null);
 await f.model.run({kind:'timeline',since:1,until:2});f.model.sync('v3');assert.equal(f.model.result.answer,'Synthetic answer');
});
test('failure keeps exact query for explicit retry and does not duplicate in-flight requests',async()=>{
 let calls=0;const pending=deferred(),f=modelFixture(()=>++calls===1?pending.promise:Promise.resolve(answer()));
 const query={kind:'device',entityId:'light.synthetic',since:1,until:2,page:{limit:20}};
 const running=f.model.run(query);await f.model.run(query);assert.equal(calls,1);pending.reject(Error('Synthetic network error'));await running;
 assert.match(f.model.message,/Synthetic network error/);assert.deepEqual(f.model.lastRequest.query,query);
 await f.model.retry();assert.equal(calls,2);assert.equal(f.model.result.answer,'Synthetic answer');
});
test('invalid or executable payload is refused without false success',async()=>{
 const f=modelFixture(async()=>answer({executable:true}));await f.model.run({kind:'current'});
 assert.equal(f.model.result,null);assert.match(f.model.message,/不可用/);
});
test('load more preserves observations and inference separation, deduplicating repeated records',async()=>{
 const requests=[],f=modelFixture(async query=>{requests.push(query);return requests.length===1?answer({observations:[{id:'synthetic-a',summary:'one'}],inferences:[{id:'synthetic-i',revision:1}],page:{hasMore:true,nextCursor:'synthetic-cursor'}}):answer({observations:[{id:'synthetic-a',summary:'one'},{id:'synthetic-b',summary:'two'}],inferences:[{id:'synthetic-i',revision:1}],page:{hasMore:false,nextCursor:null}});});
 await f.model.run({kind:'timeline',since:1,until:2,category:'devices',page:{limit:20}});await f.model.more();
 assert.equal(requests[1].page.cursor,'synthetic-cursor');assert.equal(requests[1].category,'devices');assert.equal(f.model.result.observations.length,2);assert.equal(f.model.result.inferences.length,1);
});
test('evidence detail can return to its original filtered page without expanding scope',async()=>{
 const f=modelFixture(async query=>answer({answer:query.kind==='evidence'?'Evidence':'Timeline'}));
 await f.model.run({kind:'timeline',since:1,until:2,category:'devices'});
 await f.model.run({kind:'evidence',eventId:'synthetic-event',since:1,until:2},{evidence:true});assert.equal(f.model.result.answer,'Evidence');
 f.model.restore();assert.equal(f.model.result.answer,'Timeline');assert.equal(f.model.query.category,'devices');
});
test('device options are restricted to the selected room and source metadata does not imply freshness',()=>{
 const owner={basisScope:()=>({roomId:'synthetic-room-a'}),state:{rooms:[{id:'synthetic-room-a',devices:[{entityId:'light.synthetic_a',name:'Synthetic A'},{entityId:'light.synthetic_a',name:'duplicate'}]},{id:'synthetic-room-b',devices:[{entityId:'light.synthetic_b',name:'Synthetic B'}]}]}};
 assert.deepEqual(memoryDevices(owner),[{id:'light.synthetic_a',name:'Synthetic A'}]);
 assert.match(memoryObservationText({source:'camera',occurredAt:1000,expiresAt:2000},3000),/摄像头.*历史记录/);
 assert.match(memoryObservationText({source:'camera-local',occurredAt:1000,evidenceExpiresAt:2000},3000),/摄像头.*历史记录/);
 assert.match(memoryObservationText({source:'presence',occurredAt:null,freshness:'unknown'},3000),/时间未记录.*存在传感器.*待确认/);
});
class Node {
 constructor(doc,tag='div'){this.ownerDocument=doc;this.tagName=tag;this.children=[];this.dataset={};this.hidden=false;this.disabled=false;this.value='';this.attrs={};this.nodes=new Map();}
 set innerHTML(value){this.html=value;for(const match of value.matchAll(/<([a-z]+)\b([^>]*\bdata-hm-[^>]*)>/g)){const attrs=match[2],attr=attrs.match(/\b(data-hm-[a-z-]+)/)?.[1];if(!attr)continue;const child=new Node(this.ownerDocument,match[1]);this.nodes.set('['+attr+']',child);if(match[1]==='select'){const rest=value.slice(match.index+match[0].length);child.value=rest.match(/<option value="([^"]*)"/)?.[1]||'';}}}
 get innerHTML(){return this.html||'';}
 querySelector(s){return this.nodes.get(s)||null;}
 append(...nodes){this.children.push(...nodes);}
 insertBefore(node){this.children.unshift(node);}
 replaceChildren(...nodes){this.children=[...nodes];}
 setAttribute(name,value){this.attrs[name]=value;}
}
function viewFixture(api) {
 const doc={createElement:tag=>new Node(doc,tag)},host=new Node(doc),owner={app:{api},state:{rooms:[{id:'synthetic-room-a',devices:[{entityId:'light.synthetic',name:'Synthetic lamp'}]}]},basisScope:()=>({roomId:'synthetic-room-a'})};
 const assistant={owner,host,key:()=> 'synthetic-scope',allowed:()=>true,q:()=>new Node(doc)};
 return new HouseholdMemoryView(assistant);
}
test('daily controls send only read-only scoped queries, including device filtering and evidence',async()=>{
 const calls=[],view=viewFixture(async(path,options)=>{calls.push({path,input:JSON.parse(options.body)});return answer({observations:[{id:'synthetic-event',occurredAt:Date.now()-1000,summary:'<img src=x>',evidenceRefs:['synthetic-event']}],page:{hasMore:false}});});
 await view.q('[data-hm-current]').onclick();assert.equal(calls[0].path,'/api/home3d/history-query');assert.equal(calls[0].input.query.kind,'current');assert.equal(calls[0].input.roomId,'synthetic-room-a');
 view.q('[data-hm-category]').value='devices';view.q('[data-hm-device]').value='light.synthetic';
 await view.q('[data-hm-recent]').onclick();assert.equal(calls[1].input.query.kind,'device');assert.equal(calls[1].input.query.entityId,'light.synthetic');
 const list=view.q('[data-hm-result]').children.find(x=>x.tagName==='ol');const item=list.children[0];assert.equal(item.children[0].textContent,'<img src=x>');assert.equal(item.children[0].children.length,0);
 await item.children.find(x=>x.tagName==='button').onclick();await new Promise(setImmediate);
 assert.equal(calls[2].input.query.kind,'evidence');assert.equal(calls[2].input.query.eventId,'synthetic-event');assert.ok(calls.every(x=>x.path==='/api/home3d/history-query'&&!x.input.action&&!x.input.goal));
});
test('filters survive cancellation and invalid custom dates never reach the backend',async()=>{
 let calls=0;const view=viewFixture(async()=>{calls++;return answer();});
 view.q('[data-hm-range]').value='custom';view.q('[data-hm-since]').value='2026-02-30T10:00';view.q('[data-hm-until]').value='2026-03-02T10:00';
 await view.submit('timeline');assert.equal(calls,0);assert.match(view.q('[data-hm-status]').textContent,/31天/);
 view.q('[data-hm-cancel]').onclick();assert.equal(view.q('[data-hm-range]').value,'custom');assert.equal(view.q('[data-hm-since]').value,'2026-02-30T10:00');
});

test('unchanged room refresh preserves the rendered evidence controls for keyboard focus',async()=>{
 const view=viewFixture(async()=>answer({observations:[{id:'synthetic-event',occurredAt:1000,summary:'Synthetic event',evidenceRefs:['synthetic-event']}]}));
 await view.submit('timeline');
 const region=view.q('[data-hm-result]'),list=region.children.find(x=>x.tagName==='ol'),button=list.children[0].children.find(x=>x.tagName==='button');
 view.sync('synthetic-unchanged');view.sync('synthetic-unchanged');
 assert.equal(region.children.find(x=>x.tagName==='ol').children[0].children.find(x=>x.tagName==='button'),button);
});

test('returning from evidence cannot restore an outdated current-state snapshot',async()=>{
 const f=modelFixture(async()=>answer());f.model.sync('current-v1');await f.model.run({kind:'current'});
 await f.model.run({kind:'evidence',eventId:'synthetic-event',since:1,until:2},{evidence:true});
 f.model.sync('current-v2');f.model.restore();assert.equal(f.model.result,null);assert.match(f.model.message,/当前状态已变化/);
});
