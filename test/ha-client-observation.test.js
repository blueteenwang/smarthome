const test=require('node:test'),assert=require('node:assert/strict'),http=require('node:http');
const {createHaClient}=require('../lib/adapters/ha-client');
const pause=()=>new Promise(resolve=>setImmediate(resolve));
async function until(fn){for(let i=0;i<100;i++){if(fn())return;await pause()}throw Error('Synthetic proxy deadline')}
const jpeg=value=>Buffer.from([255,216,value,value,255,217]);
test('HA proxy observes the existing multipart connection and exposes only safe frame metadata',async t=>{
 const upstreams=[];let requests=0;
 const ha=http.createServer((req,res)=>{requests++;upstreams.push(res);res.writeHead(200,{'Content-Type':'multipart/x-mixed-replace; boundary=synthetic'});res.write(jpeg(requests))});await new Promise(resolve=>ha.listen(0,'127.0.0.1',resolve));
 const config={homeAssistant:{url:'http://127.0.0.1:'+ha.address().port,token:'synthetic-private-token'}};
 const client=createHaClient({config,cameraUpstreams:new Set()});const proxy=http.createServer((req,res)=>client.proxyHaCameraStream(req,res,'camera.synthetic'));await new Promise(resolve=>proxy.listen(0,'127.0.0.1',resolve));const consumers=[];
 t.after(()=>{for(const req of consumers)req.destroy();client.resetHaCameraFrames();proxy.closeAllConnections();proxy.close();ha.closeAllConnections();ha.close()});
 assert.equal(client.readHaCameraFrame('camera.synthetic'),null);assert.equal(client.haCameraStreamStatus('camera.synthetic').reason,'not_observed');assert.equal(requests,0,'GET observation methods must never fetch a stream');
 for(let i=0;i<2;i++){consumers.push(http.get('http://127.0.0.1:'+proxy.address().port,res=>res.resume()));await until(()=>client.haCameraStreamStatus('camera.synthetic').activeStreams===i+1)}
 await until(()=>client.haCameraStreamStatus('camera.synthetic').completeFrames===2);assert.equal(requests,2,'only the two requested proxy connections exist');assert.deepEqual(client.readHaCameraFrame('camera.synthetic').jpeg,jpeg(2));
 upstreams[1].end();await until(()=>client.haCameraStreamStatus('camera.synthetic').activeStreams===1);assert.deepEqual(client.readHaCameraFrame('camera.synthetic').jpeg,jpeg(2));
 const metadata=JSON.stringify(client.haCameraStreamStatus('camera.synthetic'));assert.equal(metadata.includes(config.homeAssistant.url),false);assert.equal(metadata.includes('synthetic-private-token'),false);
 config.homeAssistant.token='synthetic-replacement-token';assert.equal(client.readHaCameraFrame('camera.synthetic'),null);upstreams[0].write(jpeg(9));await pause();assert.equal(client.haCameraStreamStatus('camera.synthetic').completeFrames,0,'old connection cannot publish after a config generation change');
});
