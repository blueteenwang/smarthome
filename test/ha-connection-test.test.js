const test = require('node:test'), assert = require('node:assert/strict');
const {Readable} = require('node:stream');
const {testHaConnection, classifyHaError} = require('../lib/ha-connection-test');
const {createSettingsRoutes} = require('../lib/routes/settings');
const saved = {url: 'http://synthetic.invalid/prefix/', token: 'synthetic-private-token'};
const good = () => ({ok: true, status: 200, json: async () => [{entity_id: 'light.synthetic', state: 'off'}]});
for (const [native, code] of Object.entries({ENOTFOUND:'HA_DNS_FAILED',ECONNREFUSED:'HA_CONNECTION_REFUSED',EHOSTUNREACH:'HA_NETWORK_UNREACHABLE',ENETUNREACH:'HA_NETWORK_UNREACHABLE',EACCES:'HA_NETWORK_ACCESS_DENIED',ETIMEDOUT:'HA_TIMEOUT',CERT_HAS_EXPIRED:'HA_TLS_ERROR'})) {
  test('recursive safe classification: ' + native, async () => {
    let attempts = 0;
    const error = Object.assign(Error('fetch failed'), {cause: {cause: {code: native, message: 'synthetic-private-token http://synthetic.invalid/private-body'}}});
    const result = await testHaConnection({}, saved, {fetchImpl: async () => { attempts++; throw error; }});
    assert.equal(result.code, code); assert.equal(attempts, ['HA_TLS_ERROR','HA_NETWORK_ACCESS_DENIED'].includes(code) ? 1 : 2);
    assert.doesNotMatch(JSON.stringify(result), /synthetic-private-token|synthetic\.invalid|private-body/);
  });
}
test('one immediate GET retry recovers and matches adapter HTTP port and prefix', async () => {
  const calls = [];
  const result = await testHaConnection({}, saved, {fetchImpl: async (url, options) => {
    calls.push({url, options}); if (calls.length === 1) throw Object.assign(Error('fetch failed'), {cause: {code:'ECONNRESET'}}); return good();
  }});
  assert.equal(result.ok, true); assert.equal(result.attempts, 2); assert.equal(result.entityCount, 1);
  for (const call of calls) { assert.equal(call.url, 'http://synthetic.invalid:8123/prefix/api/states'); assert.equal(call.options.method, 'GET'); assert.equal(call.options.redirect, 'error'); }
});
test('HTTP authentication and errors never retry or expose the upstream body', async () => {
  for (const status of [401,403,404,500]) {
    let calls = 0;
    const result = await testHaConnection({}, saved, {fetchImpl: async () => { calls++; return {ok:false,status,json(){throw Error('must not read upstream body')}}; }});
    assert.equal(calls,1); assert.equal(result.status,status); assert.equal(result.code,[401,403].includes(status)?'HA_AUTH_FAILED':'HA_HTTP_ERROR');
  }
});
test('redirect responses and fetch redirect errors are rejected without retry', async () => {
  for (const response of [{ok:false,status:302},{ok:true,status:200,redirected:true}]) {
    const result=await testHaConnection({},saved,{fetchImpl:async()=>response});assert.equal(result.code,'HA_REDIRECT_REJECTED');assert.equal(result.attempts,1);
  }
  const error=Object.assign(Error('fetch failed'),{cause:Error('unexpected redirect')});
  assert.equal((await testHaConnection({},saved,{fetchImpl:async()=>{throw error}})).code,'HA_REDIRECT_REJECTED');
});
test('invalid JSON, non-arrays and invalid state rows never count as successful HA', async () => {
  for (const payload of [{},null,[{}],[{entity_id:'light.synthetic',state:2}]]) {
    const r=await testHaConnection({},saved,{fetchImpl:async()=>({ok:true,status:200,json:async()=>payload})});assert.equal(r.code,'HA_INVALID_RESPONSE');assert.equal(r.attempts,1);
  }
  const r=await testHaConnection({},saved,{fetchImpl:async()=>({ok:true,status:200,json:async()=>{throw Error('synthetic body')}})});assert.equal(r.code,'HA_INVALID_RESPONSE');
});
test('network cause during response body decoding retains its classification and retry budget',async()=>{
  let calls=0;const result=await testHaConnection({},saved,{fetchImpl:async()=>{calls++;if(calls===2)return good();return {ok:true,status:200,json:async()=>{throw Object.assign(Error('terminated'),{cause:{code:'EHOSTUNREACH'}})}}}});
  assert.equal(result.ok,true);assert.equal(result.attempts,2);
});
test('complete input validation cannot initiate fetch', async () => {
  for(const [input,config,code] of [[null,saved,'HA_INVALID_INPUT'],[{url:4},saved,'HA_INVALID_URL'],[{url:'file:///synthetic'},saved,'HA_INVALID_URL'],[{url:'http://USER:PASSWORD@synthetic.invalid'},saved,'HA_INVALID_URL'],[{url:'http://synthetic.invalid?secret=1'},saved,'HA_INVALID_URL'],[{}, {},'HA_MISSING_URL'],[{url:saved.url},{},'HA_MISSING_TOKEN'],[{token:4},saved,'HA_INVALID_TOKEN'],[{token:'bad\r\nheader'},saved,'HA_INVALID_TOKEN']]) {
    const result=await testHaConnection(input,config,{fetchImpl(){assert.fail('validation must precede fetch')}});assert.equal(result.code,code);assert.equal(result.attempts,0);
  }
});
test('headers and body stalls share one bounded 7500 ms total deadline', async () => {
  for (const bodyStall of [false,true]) {
    let clock=0,id=0;const timers=new Map(),delays=[],signals=[];
    const promise=testHaConnection({},saved,{now:()=>clock,setTimer(fn,ms){const key=++id;timers.set(key,fn);delays.push(ms);return key},clearTimer:key=>timers.delete(key),fetchImpl:async(_url,opts)=>{signals.push(opts.signal);if(!bodyStall)return new Promise(()=>{});return {ok:true,status:200,json:()=>new Promise(()=>{})}}});
    clock=3500;const first=[...timers.entries()][0];timers.delete(first[0]);first[1]();await new Promise(resolve=>setImmediate(resolve));
    clock=7500;const second=[...timers.entries()][0];timers.delete(second[0]);second[1]();
    const result=await promise;assert.equal(result.code,'HA_TIMEOUT');assert.equal(result.elapsed,7500);assert.deepEqual(delays,[3500,4000]);assert.equal(result.attempts,2);assert.ok(signals.every(signal=>signal.aborted));assert.equal(timers.size,0);
  }
});
test('aggregate and cyclic native causes are bounded and classified safely',()=>{
  const error={errors:[{code:'ENOTFOUND'}]};error.cause=error;
  assert.equal(classifyHaError(error),'HA_DNS_FAILED');assert.equal(classifyHaError({cause:null}),'HA_NETWORK_ERROR');
});
test('route preserves local authorization, validates body, and leaves connection configuration unchanged',async()=>{
  const actor={id:'synthetic-admin',role:'admin'},config={homeAssistant:{...saved}};let calls=0,current=actor;
  const routes=createSettingsRoutes({config,accounts:{session:()=>current},testHa:async()=>{calls++;return {ok:false,code:'HA_AUTH_FAILED',status:401,error:'safe'}}});
  const route=routes.find(r=>r.name==='POST /api/settings/test/ha');
  async function invoke(raw,account=actor){let status,body;const req=Readable.from([Buffer.from(raw)]);req.account=account;await route.handle(req,{writeHead(value){status=value},end(value){body=JSON.parse(value)}},{});return {status,body}}
  const result=await invoke('{}');assert.equal(result.status,200);assert.equal(result.body.status,401);assert.equal(calls,1);
  assert.equal((await invoke('bad-json')).status,400);assert.equal((await invoke('{}',{id:'synthetic-member',role:'member'})).status,403);
  current=null;assert.equal((await invoke('{}')).status,401);assert.equal(calls,1);assert.deepEqual(config.homeAssistant,saved);
});
test('test route supports valid legacy Bearer and rejects expired, rotated, empty credentials and members',async()=>{
  const actor={id:'legacy-admin',role:'admin'},security={localOnly:true,accessToken:'synthetic-control-token-12345678'};let calls=0;
  const route=createSettingsRoutes({config:{homeAssistant:{...saved}},SECURITY:security,accounts:{session:()=>null},testHa:async()=>{calls++;return {ok:true,entityCount:0}}}).find(r=>r.name==='POST /api/settings/test/ha');
  async function invoke({token=security.accessToken,account=actor,mutate}={}){let status,body;const req=Readable.from((async function*(){yield Buffer.from('{}');mutate?.()})());req.account=account;req.headers={authorization:'Bearer '+token};await route.handle(req,{writeHead(v){status=v},end(v){body=JSON.parse(v)}},{});return {status,body}}
  assert.equal((await invoke()).status,200);assert.equal(calls,1);
  assert.equal((await invoke({token:'synthetic-invalid-token'})).status,401);
  assert.equal((await invoke({account:{id:'synthetic-member',role:'member'}})).status,403);
  assert.equal((await invoke({mutate:()=>{security.accessToken='synthetic-rotated-control-token'}})).status,401);assert.equal(calls,1);
  security.accessToken='';assert.equal((await invoke({token:''})).status,401);assert.equal(calls,1);
});
test('test route retains the original admin across upload and asynchronous probe',async()=>{
  const actor={id:'synthetic-admin',role:'admin'};let current=actor,calls=0;
  const route=createSettingsRoutes({config:{homeAssistant:{...saved}},accounts:{session:()=>current},testHa:async()=>{calls++;current={id:'synthetic-other-admin',role:'admin'};return {ok:true,entityCount:0}}}).find(r=>r.name==='POST /api/settings/test/ha');
  const req=Readable.from([Buffer.from('{}')]);req.account=actor;let status;await route.handle(req,{writeHead(v){status=v},end(){}},{});assert.equal(status,401);assert.equal(calls,1);
});
