const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {HomeStateEngine}=require('../lib/home-state');
const {HaRealtimeClient}=require('../lib/ha-realtime');
const now=Date.now();
function entity(value='off',time=now,attributes={}){return {entity_id:'light.synthetic_lamp',state:value,last_updated:new Date(time).toISOString(),attributes:{friendly_name:'Synthetic lamp',...attributes}};}
function meta(oldState,receivedAt=now+100){return {kind:'event',receivedAt,oldState,context:{id:'synthetic-context',parent_id:'synthetic-parent',user_id:'synthetic-user'}};}
function engine(options={}){return new HomeStateEngine({persist:false,spaceResolver:()=>({id:'synthetic-room',name:'Synthetic room',provenance:'user-binding'}),...options});}
test('snapshot facts and refreshes are distinguished from real state/attribute changes',()=>{
 const e=engine(),seen=[];e.subscribe(event=>seen.push(event));const old=entity('off',now,{brightness:10});
 const first=e.ingestHaStates([old],now);assert.equal(first[0].type,'device.state.observed');assert.equal(first[0].observationKind,'snapshot');
 const next=entity('on',now+1,{brightness:120});const changes=e.ingestHaStates([next],now+1,meta(old));
 assert.equal(changes.length,1);const event=changes[0];assert.equal(event.type,'device.state.changed');assert.equal(event.spaceId,'synthetic-room');assert.equal(event.receivedAt,now+100);
 assert.deepEqual(event.changes,{state:{before:'off',after:'on'},attributes:{brightness:{before:10,after:120}}});assert.deepEqual(event.haContext,{id:'synthetic-context',parent_id:'synthetic-parent',user_id:'synthetic-user'});assert.deepEqual(event.payload,next);
 const attributes=entity('on',now+2,{brightness:90});assert.deepEqual(e.ingestHaStates([attributes],now+2,meta(next))[0].changes,{attributes:{brightness:{before:120,after:90}}});
 const revision=e.snapshot().revision;assert.equal(e.ingestHaStates([attributes],now+1000).length,0);assert.equal(e.snapshot().revision,revision);assert.equal(e.snapshot().devices[next.entity_id].observedAt,now+1000);
 assert.equal(seen.filter(event=>event.type==='device.state.changed').length,2);
});
test('snapshots refresh sensor facts while explicitly remaining non-change observations',()=>{
 const e=engine();const sensor={entity_id:'binary_sensor.synthetic_presence',state:'on',last_updated:new Date(now).toISOString(),attributes:{device_class:'presence'}};
 const first=e.ingestHaStates([sensor],now);assert.ok(first.every(event=>event.observationKind==='snapshot'));assert.equal(e.snapshot().spaces['synthetic-room'].occupancy.value,'occupied');
 const next=e.ingestHaStates([sensor],now+10000);assert.ok(next.every(event=>event.observationKind==='snapshot'));assert.ok(next.every(event=>event.type!=='device.state.changed'));assert.equal(e.snapshot().devices[sensor.entity_id].observedAt,now+10000);
});
test('replayed and out of order events cannot refresh evidence or regress state',()=>{
 const e=engine();const old=entity(),next=entity('on',now+2);e.ingestHaStates([old],now);e.ingestHaStates([next],now+2,meta(old));const before=e.snapshot().devices[next.entity_id].observedAt;
 assert.deepEqual(e.ingestHaStates([next],now+2,meta(old,now+2000)),[]);assert.equal(e.snapshot().devices[next.entity_id].observedAt,before);
 assert.deepEqual(e.ingestHaStates([entity('off',now+1)],now+1,meta(next,now+3000)),[]);assert.equal(e.snapshot().devices[next.entity_id].state.value,'on');
 assert.deepEqual(e.ingestHaStates([old],now+5000),[]);assert.equal(e.snapshot().devices[next.entity_id].observedAt,before);
});
test('same event remains deduplicated after file-backed service reconstruction',t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'synthetic-ha-events-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));const options={persist:true,statePath:path.join(dir,'state.json'),eventsPath:path.join(dir,'events.json')};
 const e=engine(options),old=entity(),next=entity('on',now+1);e.ingestHaStates([old],now);const accepted=e.ingestHaStates([next],now+1,meta(old));const restored=engine(options);assert.deepEqual(restored.ingestHaStates([next],now+1,meta(old,now+10000)),[]);assert.equal(restored.recentEvents().filter(event=>event.id===accepted[0].id).length,1);
});
test('entity removal becomes unknown and removes occupancy evidence instead of inventing vacancy',()=>{
 const e=engine(),id='binary_sensor.synthetic_presence',old={entity_id:id,state:'on',last_updated:new Date(now).toISOString(),attributes:{device_class:'presence'}};e.ingestHaStates([old],now);const removed={entity_id:id,state:'unknown',last_updated:new Date(now+1).toISOString(),attributes:old.attributes};const events=e.ingestHaStates([removed],now+1,{...meta(old),removed:true});
 assert.equal(events[0].removed,true);assert.equal(events[0].changes.removed.after,true);assert.equal(e.snapshot().devices[id].available,false);assert.equal(e.snapshot().devices[id].removed,true);assert.equal(e.snapshot().spaces['synthetic-room'].occupancy.value,'unknown');
});
test('HA source registration and replacement invalidate device facts and old clocks without rewriting history',()=>{
 const e=engine(),old=entity('on',now+1000);e.ingestHaStates([old],now+1000);const history=e.recentEvents().length;e.setHaSource('synthetic-source-a');assert.equal(e.snapshot().devices[old.entity_id].state.value,'unknown');assert.equal(e.snapshot().devices[old.entity_id].observedAt,0);
 e.ingestHaStates([entity('off',now+1100)],now+1200);e.setHaSource('synthetic-source-b');assert.equal(e.snapshot().devices[old.entity_id].available,false);const accepted=e.ingestHaStates([entity('on',now)],now+1300);assert.equal(accepted[0].observationKind,'snapshot');assert.equal(e.snapshot().devices[old.entity_id].state.value,'on');assert.ok(e.recentEvents().length>history);
});
test('a persistence failure cannot notify actions or present a successful in-memory batch, and is durable when possible',t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'synthetic-ha-fault-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));const options={persist:true,statePath:path.join(dir,'state.json'),eventsPath:path.join(dir,'events.json')};const e=engine(options),old=entity();e.ingestHaStates([old],now);let notifications=0;e.subscribe(()=>notifications++);e.persist=()=>{throw Error('synthetic write failure');};
 assert.throws(()=>e.ingestHaStates([entity('on',now+1)],now+1,meta(old)),/write failure/);assert.equal(notifications,0);assert.equal(e.state.devices[old.entity_id].state.value,'off');assert.throws(()=>e.snapshot(),/存储异常/);assert.throws(()=>e.ingestHaStates([old]),/存储异常/);assert.equal(JSON.parse(fs.readFileSync(options.statePath)).haIngressFault,true);assert.throws(()=>engine(options).snapshot(),/存储异常/);
});
test('a corrupt persisted household state fails closed instead of yielding an empty usable home',t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'synthetic-ha-corrupt-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));const statePath=path.join(dir,'state.json');fs.writeFileSync(statePath,'{broken');assert.throws(()=>engine({persist:true,statePath}).snapshot(),/存储异常/);
});
test('websocket forwards old/new/context timing and explicit removals without inventing an actor',()=>{
 const seen=[],client=new HaRealtimeClient({url:'http://synthetic.invalid',token:'synthetic-token',now:()=>now+200,onStateChanged:(...args)=>seen.push(args)});client.stopped=false;client.socket={};client.status.authenticated=true;client.stateSubscriptionId=7;
 const old=entity(),next=entity('on',now+1),context={id:'synthetic-context',user_id:'synthetic-user'};
 client.handleMessage(JSON.stringify({type:'event',id:7,event:{event_type:'state_changed',time_fired:new Date(now+1).toISOString(),context,data:{entity_id:old.entity_id,old_state:old,new_state:next}}}));
 assert.deepEqual(seen[0],[next,now+1,{kind:'event',oldState:old,context,removed:false,receivedAt:now+200,timeFired:new Date(now+1).toISOString()}]);
 client.handleMessage(JSON.stringify({type:'event',id:7,event:{event_type:'state_changed',time_fired:new Date(now+2).toISOString(),data:{entity_id:old.entity_id,old_state:next,new_state:null}}}));assert.equal(seen[1][0].state,'unknown');assert.equal(seen[1][2].removed,true);
});

test('an unavailable presence report invalidates old positive evidence without claiming a departure',()=>{
 const e=engine(),id='binary_sensor.synthetic_presence',old={entity_id:id,state:'on',last_updated:new Date(now).toISOString(),attributes:{device_class:'presence'}};e.ingestHaStates([old],now);const next={...old,state:'unavailable',last_updated:new Date(now+1).toISOString()};e.ingestHaStates([next],now+1,meta(old));assert.equal(e.snapshot().spaces['synthetic-room'].occupancy.value,'unknown');assert.equal(e.snapshot().devices[id].available,false);
});

test('microsecond A then B then replay A preserves pending absence and ordering across restart', t => {
 t.mock.method(Date, 'now', () => now + 5000);
 const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'synthetic-ha-microseconds-'));
 t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
 const options = { persist: true, statePath: path.join(dir, 'state.json'), eventsPath: path.join(dir, 'events.json') };
 const e = engine(options), prefix = new Date(now).toISOString().replace(/\.\d{3}Z$/, '.123');
 const a = { entity_id: 'binary_sensor.synthetic_presence', state: 'on', last_updated: prefix + '001Z', attributes: { device_class: 'presence' } };
 const b = { ...a, state: 'off', last_updated: prefix + '900Z' };
 e.ingestHaStates([a], Date.parse(a.last_updated), meta(null, now + 1000));
 e.ingestHaStates([b], Date.parse(b.last_updated), meta(a, now + 1100));
 let calls = 0; e.subscribe(() => calls++);
 const revision = e.snapshot().revision;
 assert.equal(e.snapshot().spaces['synthetic-room'].occupancy.phase, 'absence-pending');
 assert.deepEqual(e.ingestHaStates([a], Date.parse(a.last_updated), meta(null, now + 2000)), []);
 assert.equal(calls, 0); assert.equal(e.snapshot().revision, revision);
 assert.equal(e.snapshot().spaces['synthetic-room'].occupancy.value, 'unknown');
 const restored = engine(options); restored.subscribe(() => calls++);
 assert.deepEqual(restored.ingestHaStates([a], Date.parse(a.last_updated), meta(null, now + 3000)), []);
 assert.equal(calls, 0); assert.equal(restored.snapshot().devices[a.entity_id].state.value, 'off');
 assert.equal(restored.snapshot().spaces['synthetic-room'].occupancy.phase, 'absence-pending');
 e.expire(now + 31101); restored.expire(now + 31101);
 assert.equal(e.state.spaces['synthetic-room'].occupancy.value, 'vacant');
 assert.equal(restored.state.spaces['synthetic-room'].occupancy.value, 'vacant');
});
test('conflicting equal timestamps and future source clocks cannot poison accepted facts or later snapshots',()=>{
 const e=engine(),old=entity('off',now);e.ingestHaStates([old],now);const different=entity('on',now);assert.deepEqual(e.ingestHaStates([different],now,meta(old)),[]);
 const future=entity('on',now+3600000);assert.deepEqual(e.ingestHaStates([future],now+3600000,meta(old,now+100)),[]);assert.equal(e.snapshot().devices[old.entity_id].state.value,'off');
 const legitimate=entity('on',now+1);assert.equal(e.ingestHaStates([legitimate],now+200)[0].type,'device.state.observed');assert.equal(e.snapshot().devices[old.entity_id].state.value,'on');
});
test('visual person/activity observations share the durable fact barrier and never notify on storage failure',t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'synthetic-vision-fault-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));const statePath=path.join(dir,'state.json'),eventsPath=path.join(dir,'events.json'),e=engine({persist:true,statePath,eventsPath});let calls=0;e.subscribe(()=>calls++);e.persist=()=>{throw Error('synthetic visual persistence failure');};
 assert.throws(()=>e.ingestVision({spaceId:'synthetic-room',scene:'Synthetic activity',occupied:true},{matched:true,id:'synthetic-person',name:'Synthetic person',confidence:.9},now),/persistence failure/);assert.equal(calls,0);assert.deepEqual(e.state.people,{});assert.deepEqual(e.state.activities,{});assert.throws(()=>e.snapshot(),/存储异常/);assert.throws(()=>engine({persist:true,statePath,eventsPath}).snapshot(),/存储异常/);
});
test('successful visual observations notify only after the shared persistence barrier',()=>{
 const e=engine(),order=[];e.persist=()=>order.push('persist');e.subscribe(()=>order.push('notify'));const events=e.ingestVision({spaceId:'synthetic-room',scene:'Synthetic activity',occupied:true},{matched:true,id:'synthetic-person',name:'Synthetic person',confidence:.9},now);assert.equal(events.length,3);assert.equal(events[0].spaceId,'synthetic-room');assert.deepEqual(order,['persist','notify','notify','notify']);
});
