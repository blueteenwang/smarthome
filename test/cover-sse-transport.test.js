const test=require('node:test'),assert=require('node:assert/strict'),http=require('node:http');
const {createHome3dRoutes}=require('../lib/routes/home3d');
const {HomeStateEngine}=require('../lib/home-state');
async function fixture(t,status){
 const engine=new HomeStateEngine({persist:false}),client={status};let reads=0;
 const route=createHome3dRoutes({store:{get:()=>({rooms:[],devices:[]})},HomeState:engine,SpatialRegistry:{resolve:()=>null,allRooms:()=>[],haBindings:new Map()},haRequest:async()=>{reads++;throw Error('SSE must not poll HA');},getHaRealtime:()=>client})[0];
 const server=http.createServer((req,res)=>{req.account={role:'admin'};Promise.resolve(route.handle(req,res,new URL(req.url,'http://localhost'))).catch(()=>{res.writeHead(500);res.end();});});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const port=server.address().port;
 const queue=[],waiting=[];let buffer='';
 const request=http.get('http://127.0.0.1:'+port+'/api/home3d/events',res=>{assert.equal(res.statusCode,200);res.setEncoding('utf8');res.on('data',chunk=>{buffer+=chunk;let split;while((split=buffer.indexOf('\n\n'))>=0){const packet=buffer.slice(0,split);buffer=buffer.slice(split+2);if(packet.startsWith('data: ')){const event=JSON.parse(packet.slice(6));const resolve=waiting.shift();if(resolve)resolve(event);else queue.push(event);}}});});
 request.on('error',()=>{});t.after(async()=>{request.destroy();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));});
 const next=()=>queue.length?Promise.resolve(queue.shift()):new Promise(resolve=>waiting.push(resolve));
 return {engine,next,reads:()=>reads};
}
test('SSE online means acknowledged HA state subscription, not authentication alone',{timeout:5000},async t=>{
 const first=await fixture(t,{authenticated:true,eventsReady:false});assert.equal((await first.next()).live,false);
 const second=await fixture(t,{authenticated:true,eventsReady:true});assert.equal((await second.next()).live,true);
});
test('same-state opening position events reach the real HTTP stream without waiting for catalog polling',{timeout:5000},async t=>{
 const f=await fixture(t,{authenticated:true,eventsReady:true});assert.equal((await f.next()).type,'connected');
 const origin=Date.now()-1000;let previous=null;
 for(const [index,position]of [0,18,43,76,100].entries()){
  const next={entity_id:'cover.synthetic_sse',state:'opening',attributes:{current_position:position,supported_features:15},last_updated:new Date(origin+index).toISOString()};
  f.engine.ingestHaStates([next],origin+index,{kind:'event',receivedAt:Date.now(),oldState:previous});previous=next;
  let event;do{event=await f.next();}while(event.type!=='device');
  assert.equal(event.device.attributes.current_position,position);assert.equal(event.device.state,'opening');
 }
 assert.equal(f.reads(),0);
});
