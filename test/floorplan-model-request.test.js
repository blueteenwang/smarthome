const test = require('node:test'), assert = require('node:assert/strict');
const http = require('node:http'), { EventEmitter } = require('node:events');
const { createFloorplanModelRequest } = require('../lib/adapters/floorplan-model-request');
async function fixture(t, handler) {
  const sockets = new Set(), server = http.createServer(handler);
  server.on('connection', socket => { sockets.add(socket); socket.on('close', () => sockets.delete(socket)); });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => { for (const socket of sockets) socket.destroy(); server.close(); });
  return 'http://127.0.0.1:' + server.address().port;
}
test('native model transport streams one exact POST with original headers and never follows redirects',async t=>{
  const received=[];const base=await fixture(t,(req,res)=>{let body='';req.on('data',chunk=>body+=chunk);req.on('end',()=>{received.push({method:req.method,url:req.url,body,auth:req.headers.authorization});res.writeHead(302,{Location:'/another-endpoint','Content-Type':'application/json'});res.write('{"first":');res.end('true}');});});
  const request=createFloorplanModelRequest(),response=await request(base+'/configured',{method:'POST',headers:{Authorization:'Bearer synthetic-only','Content-Type':'application/json'},body:'{"image":"synthetic"}'});
  assert.equal(response.status,302);assert.deepEqual(await response.json(),{first:true});assert.deepEqual(received,[{method:'POST',url:'/configured',body:'{"image":"synthetic"}',auth:'Bearer synthetic-only'}]);
});
test('response overflow and compressed payloads fail without retrying',async t=>{
  let calls=0;const base=await fixture(t,(_req,res)=>{calls++;res.end('x'.repeat(100));});const request=createFloorplanModelRequest({maxResponseBytes:32});const response=await request(base,{body:'{}'});await assert.rejects(response.text(),{code:'MODEL_RESPONSE_TOO_LARGE'});assert.equal(calls,1);
  const compressed=await fixture(t,(_req,res)=>{calls++;res.setHeader('Content-Encoding','gzip');res.end('not-json');});await assert.rejects(request(compressed,{body:'{}'}),{code:'MODEL_ENCODING_UNSUPPORTED'});assert.equal(calls,2);
});
test('abort before dispatch and during DNS lookup does not send or leak pending sockets',async()=>{
  const early=new AbortController();early.abort();let lookups=0,connects=0,resolveDNS;
  const request=createFloorplanModelRequest({lookup(_host,_options,cb){lookups++;resolveDNS=cb;},connectTCP(){connects++;throw Error('must not connect');}});
  await assert.rejects(request('http://synthetic.invalid',{signal:early.signal}),{name:'AbortError'});assert.equal(lookups,0);
  const controller=new AbortController(),pending=request('http://synthetic.invalid',{signal:controller.signal,body:'{}'});await new Promise(resolve=>setImmediate(resolve));controller.abort();await assert.rejects(pending,{name:'AbortError'});resolveDNS(null,[{address:'127.0.0.1',family:4}]);assert.equal(connects,0);
});
function raceFixture({rows,firstFails=false}={}) {
  const sockets=[],starts=[],callbacks=[],requests=[];
  const timers=new Map();let nextTimer=0;
  const later=(fn,ms)=>{const id=++nextTimer;timers.set(id,{fn,ms});return id;},clear=id=>timers.delete(id);
  const makeSocket=options=>{const socket=new EventEmitter();socket.options=options;socket.destroyed=false;socket.destroy=()=>{socket.destroyed=true;};sockets.push(socket);starts.push(options);return socket;};
  const transport=createFloorplanModelRequest({lookup(_host,_opts,cb){cb(null,rows);},connectTLS:makeSocket,later,clear,
    httpsRequest(_url,options,onResponse){const req=new EventEmitter();req.destroy=error=>{if(error)queueMicrotask(()=>req.emit('error',error));};req.end=body=>{requests.push({body,socket:null});options.agent.createConnection({},(error,socket)=>{callbacks.push({error,socket});if(error){req.emit('error',error);return;}requests.at(-1).socket=socket;const res={statusCode:200,headers:{},destroy(){},async *[Symbol.asyncIterator](){yield Buffer.from('{}');}};onResponse(res);});};return req;}});
  return {transport,sockets,starts,callbacks,requests,runDelay(){const entry=[...timers].find(([,t])=>t.ms===250);assert.ok(entry);timers.delete(entry[0]);entry[1].fn();},timers};
}
test('TUN fake IPv4 selects available IPv6 first and verifies original TLS hostname before a single POST',async()=>{
  const f=raceFixture({rows:[{address:'198.18.0.25',family:4},{address:'2001:db8::25',family:6}]});const pending=f.transport('https://synthetic-model.invalid/chat',{body:'{"private":"synthetic"}'});
  assert.equal(f.starts.length,1);assert.equal(f.starts[0].family,6);assert.equal(f.starts[0].servername,'synthetic-model.invalid');assert.equal(f.starts[0].rejectUnauthorized,true);assert.equal(f.requests[0].socket,null);f.sockets[0].emit('secureConnect');assert.deepEqual(await (await pending).json(),{});assert.equal(f.callbacks.length,1);assert.equal(f.requests.length,1);
});
test('a stalled TLS family races another verified connection, but loser never receives a second request',async()=>{
  const f=raceFixture({rows:[{address:'203.0.113.12',family:4},{address:'2001:db8::12',family:6}]});const pending=f.transport('https://synthetic-model.invalid/chat',{body:'{"image":"synthetic"}'});
  assert.equal(f.starts[0].family,4);f.runDelay();assert.equal(f.starts[1].family,6);f.sockets[1].emit('secureConnect');assert.deepEqual(await (await pending).json(),{});assert.equal(f.sockets[0].destroyed,true);f.sockets[0].emit('secureConnect');assert.equal(f.callbacks.length,1);assert.equal(f.requests.length,1);
});
test('connection failure falls back before dispatch; IPv6 literals and DNS bounds are retained',async()=>{
  const f=raceFixture({rows:[{address:'203.0.113.10',family:4},{address:'2001:db8::10',family:6}]});const pending=f.transport('https://synthetic-model.invalid',{body:'{}'});f.sockets[0].emit('error',Error('synthetic'));assert.equal(f.starts.length,2);f.sockets[1].emit('secureConnect');await (await pending).text();assert.equal(f.requests.length,1);
  const literal=raceFixture({rows:[]});const result=literal.transport('https://[2001:db8::20]/',{body:'{}'});assert.equal(literal.starts[0].family,6);assert.equal(literal.starts[0].servername,undefined);literal.sockets[0].emit('secureConnect');await(await result).text();
});
test('connection deadline destroys all competing sockets and never starts a second POST',async()=>{
  const f=raceFixture({rows:[{address:'203.0.113.1',family:4},{address:'2001:db8::1',family:6}]});const pending=f.transport('https://synthetic.invalid',{body:'{}'});f.runDelay();const timer=[...f.timers].find(([,t])=>t.ms===15000);assert.ok(timer);timer[1].fn();await assert.rejects(pending,{code:'MODEL_CONNECT_TIMEOUT'});assert.ok(f.sockets.every(s=>s.destroyed));assert.equal(f.requests.length,1);
});
test('abort after response headers terminates a stalled body without retrying',async t=>{
  let calls=0;const base=await fixture(t,(_req,res)=>{calls++;res.writeHead(200,{'Content-Type':'application/json'});res.write('{"waiting":');});
  const controller=new AbortController(),request=createFloorplanModelRequest(),response=await request(base,{body:'{}',signal:controller.signal});const read=response.text();controller.abort();await assert.rejects(read);assert.equal(calls,1);
});
