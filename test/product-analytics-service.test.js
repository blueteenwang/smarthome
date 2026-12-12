const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {createProductAnalyticsService}=require('../lib/services/product-analytics');
const {productAnalyticsMetadata,effectiveProductAnalyticsConfig,DEFAULT_MEASUREMENT_ID}=require('../lib/product-analytics-config');
function fixture(t,extra={}){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'synthetic-product-metrics-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  let clock=Date.UTC(2026,11,12,8);const opts={dataDir:dir,now:()=>clock,metadata:{appVersion:'0.3.0',environment:'test',releaseChannel:'test'},...extra};
  return{dir,opts,advance:n=>clock+=n,make:()=>createProductAnalyticsService(opts)};
}
test('construction has no IO, explicit load owns a stable resettable anonymous installation',t=>{
  const f=fixture(t,{firstRunKind:'upgrade'}),service=f.make();assert.deepEqual(fs.readdirSync(f.dir),[]);assert.equal(service.context().enabled,false);assert.equal(service.load(),true);
  const original=service.context();assert.match(original.installId,/^[a-f0-9-]{36}$/);assert.equal(original.firstRunKind,'upgrade');assert.equal(fs.statSync(path.join(f.dir,'product-analytics-state.json')).mode&0o777,0o600);
  const second=f.make();assert.equal(second.load(),true);assert.equal(second.context().installId,original.installId);assert.equal(second.reset(),true);assert.notEqual(second.context().installId,original.installId);
});
test('disabled telemetry creates no identity or receipts and corrupted data never invents a new installation',t=>{
  const f=fixture(t,{enabled:()=>false}),service=f.make();assert.equal(service.load(),false);assert.equal(service.context().installId,undefined);assert.deepEqual(service.claim('synthetic-session'),[]);assert.deepEqual(fs.readdirSync(f.dir),[]);
  fs.writeFileSync(path.join(f.dir,'product-analytics-state.json'),'{invalid');const broken=createProductAnalyticsService({...f.opts,enabled:()=>true});assert.equal(broken.load(),false);assert.equal(broken.context().enabled,false);assert.equal(fs.readFileSync(path.join(f.dir,'product-analytics-state.json'),'utf8'),'{invalid');
});
test('receipt lease is exclusive, releasable on expiry and bound to the exact session',t=>{
  const f=fixture(t),service=f.make();service.load();const [first]=service.claim('synthetic-session-a');assert.equal(first.event.name,'install_seen');assert.equal(first.event.params.origin,'system');assert.deepEqual(service.claim('synthetic-session-b'),[]);
  assert.equal(service.ack({sessionKey:'synthetic-session-b',eventId:first.event.params.event_id,leaseId:first.leaseId}),false);
  f.advance(60001);const [next]=service.claim('synthetic-session-b');assert.equal(next.event.params.event_id,first.event.params.event_id);assert.notEqual(next.leaseId,first.leaseId);
  assert.equal(service.ack({sessionKey:'synthetic-session-a',eventId:first.event.params.event_id,leaseId:first.leaseId}),false);
  assert.equal(service.ack({sessionKey:'synthetic-session-b',eventId:next.event.params.event_id,leaseId:next.leaseId}),true);assert.deepEqual(service.claim('synthetic-session-a'),[]);
  const restored=f.make();restored.load();assert.deepEqual(restored.claim('synthetic-session-a'),[]);
});
test('process restart restores unacknowledged receipts with original event id and occurrence time',t=>{
  const f=fixture(t),a=f.make();a.load();const [leased]=a.claim('synthetic-a');f.advance(1200);const b=f.make();b.load();const [again]=b.claim('synthetic-b');assert.equal(again.event.params.event_id,leased.event.params.event_id);assert.equal(again.event.params.occurred_ms,leased.event.params.occurred_ms);assert.notEqual(again.leaseId,leased.leaseId);
});
test('activation requires same-source trusted connection and manual confirmed outcome; occurs once across restarts',t=>{
  const f=fixture(t),service=f.make();service.load();
  assert.equal(service.observeConfirmedManual({source:'synthetic-source',confirmed:true,origin:'user'}),false);
  service.observeHaConnection({source:'synthetic-source',ok:true});
  assert.equal(service.observeConfirmedManual({source:'synthetic-other',confirmed:true,origin:'user'}),false);
  assert.equal(service.observeConfirmedManual({source:'synthetic-source',confirmed:false,origin:'user'}),false);
  assert.equal(service.observeConfirmedManual({source:'synthetic-source',confirmed:true,origin:'system'}),false);
  assert.equal(service.observeConfirmedManual({source:'synthetic-source',confirmed:true,origin:'user'}),true);
  assert.equal(service.observeConfirmedManual({source:'synthetic-source',confirmed:true,origin:'user'}),false);
  const activation=service.claim('synthetic-session').find(x=>x.event.name==='activation');assert.equal(activation.event.params.activation_kind,'verified_device');assert.equal(activation.event.params.origin,'user');assert.doesNotMatch(JSON.stringify(activation),/synthetic-source/);
  const restored=f.make();restored.load();restored.observeHaConnection({source:'synthetic-source',ok:true});assert.equal(restored.observeConfirmedManual({source:'synthetic-source',confirmed:true,origin:'user'}),false);
  assert.doesNotMatch(fs.readFileSync(path.join(f.dir,'product-analytics-state.json'),'utf8'),/synthetic-source|synthetic-session/);
});
test('stale/failed connections cannot activate and persistence errors do not escape into business operations',t=>{
  const f=fixture(t),s=f.make();s.load();s.observeHaConnection({source:'synthetic',ok:true});f.advance(600001);assert.equal(s.observeConfirmedManual({source:'synthetic',confirmed:true,origin:'user'}),false);
  s.observeHaConnection({source:'synthetic',ok:true});s.observeHaConnection({source:'synthetic',ok:false});assert.equal(s.observeConfirmedManual({source:'synthetic',confirmed:true,origin:'user'}),false);
  const bad=f.make();bad.load();assert.doesNotThrow(()=>bad.clearPending());const fail=createProductAnalyticsService({...f.opts,write:()=>{throw Error('synthetic-private');}});assert.equal(fail.load(),true);f.advance(24*3600000);assert.deepEqual(fail.claim('synthetic'),[]);assert.equal(fail.context().enabled,false);
});
test('expired pending receipts are discarded and a new local date creates only one daily observation',t=>{
  const f=fixture(t),s=f.make();s.load();const old=s.claim('synthetic')[0];f.advance(24*3600000+1);const events=s.claim('synthetic');assert.equal(events.length,1);assert.notEqual(events[0].event.params.event_id,old.event.params.event_id);assert.deepEqual(s.claim('another'),[]);
});
test('restore strips unregistered fields and refuses symlink state paths',t=>{
  const f=fixture(t),s=f.make();s.load();const filename=path.join(f.dir,'product-analytics-state.json'),state=JSON.parse(fs.readFileSync(filename));state.rawSecret='synthetic-private';state.records.push({id:'00000000-0000-4000-8000-000000000001',name:'activation',occurredAt:Date.UTC(2026,11,12,8),status:'pending',rawSecret:'synthetic-private'});fs.writeFileSync(filename,JSON.stringify(state));const restored=f.make();restored.load();assert.doesNotMatch(JSON.stringify(restored.claim('synthetic')),/synthetic-private/);
  fs.unlinkSync(filename);fs.symlinkSync(path.join(f.dir,'missing'),filename);assert.equal(f.make().load(),false);
});
test('metadata uses closed public release values and cannot leak arbitrary environment strings',()=>{
  assert.deepEqual(productAnalyticsMetadata({},'1.2.3'),{appVersion:'1.2.3',environment:'production',releaseChannel:'stable'});
  assert.deepEqual(productAnalyticsMetadata({NODE_ENV:'test'},'private/path'),{appVersion:'0.0.0',environment:'test',releaseChannel:'test'});
  assert.equal(productAnalyticsMetadata({HOMESENSE_ANALYTICS_ENV:'synthetic-private',HOMESENSE_RELEASE_CHANNEL:'synthetic-private'}).environment,'production');
  assert.equal(effectiveProductAnalyticsConfig({}).measurementId,DEFAULT_MEASUREMENT_ID);
  assert.equal(effectiveProductAnalyticsConfig({NODE_ENV:'test',HOMESENSE_GA_MEASUREMENT_ID:DEFAULT_MEASUREMENT_ID}).measurementId,'');
  assert.equal(effectiveProductAnalyticsConfig({HOMESENSE_ANALYTICS_ENV:'demo',HOMESENSE_GA_TEST_MEASUREMENT_ID:'G-SYNTHETIC01'}).measurementId,'G-SYNTHETIC01');
});
test('disabling an active instance clears unsent receipts and never revives an old lease',t=>{
  let on=true;const f=fixture(t,{enabled:()=>on}),s=f.make();s.load();const [leased]=s.claim('synthetic');on=false;assert.equal(s.context().enabled,false);assert.equal(s.context().installId,undefined);assert.equal(s.ack({sessionKey:'synthetic',leaseId:leased.leaseId,eventId:leased.event.params.event_id}),false);on=true;assert.deepEqual(s.claim('synthetic'),[]);
});
test('receipt persistence failure cannot make a failed ACK look durable',t=>{
  let fail=false;const f=fixture(t,{write:(file,value)=>{if(fail)throw Error('synthetic');require('../lib/atomic-json').writeJsonAtomic(file,value);}}),s=f.make();s.load();const [leased]=s.claim('synthetic');fail=true;assert.equal(s.ack({sessionKey:'synthetic',leaseId:leased.leaseId,eventId:leased.event.params.event_id}),false);assert.equal(s.context().enabled,false);
  fail=false;const restarted=f.make();restarted.load();const [again]=restarted.claim('synthetic');assert.equal(again.event.params.event_id,leased.event.params.event_id);
});
