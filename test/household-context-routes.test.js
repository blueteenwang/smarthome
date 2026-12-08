const test=require('node:test'),assert=require('node:assert/strict');
const {createHome3dRoutes}=require('../lib/routes/home3d');
const {HomeStateEngine}=require('../lib/home-state');
function fixture(t){
  const state=new HomeStateEngine({persist:false,spaceResolver:()=>({id:'synthetic-area',name:'Synthetic room'})});
  const client={status:{authenticated:true,connected:true},snapshot(){return {...this.status};}};
  const layout={version:1,revision:0,rooms:[{id:'synthetic-room',spaceId:'synthetic-area',name:'Synthetic room',points:[{x:0,z:0},{x:4,z:0},{x:4,z:4},{x:0,z:4}],x:0,z:0}],devices:[]};
  const entity={entity_id:'light.synthetic',state:'off',attributes:{friendly_name:'Synthetic lamp'}};
  let reads=0,authorized=true,current=client,reader=async()=>[entity];
  const route=createHome3dRoutes({store:{get:()=>layout},SpatialRegistry:{allRooms:()=>[{id:'synthetic-area',name:'Synthetic room'}],resolve:()=>({id:'synthetic-area',name:'Synthetic room'})},HomeState:state,haRequest:async()=>{reads++;return reader();},getHaRealtime:()=>current,sourceReady:()=>true,authorizeAdmin:()=>authorized,canStream:()=>authorized})[0];
  const closes=[];t.after(()=>closes.forEach(close=>close()));
  async function request(path){const response={chunks:[],writeHead(code){this.status=code;},write(value){this.chunks.push(value);return true;},end(value){this.body=value;},on(event,close){if(event==='close')closes.push(close);},flushHeaders(){}};await route.handle({method:'GET',account:{id:'synthetic-admin',role:'admin'}},response,{pathname:path});return response;}
  return {state,entity,request,reads:()=>reads,revoke:()=>{authorized=false;},setReader:fn=>{reader=fn;},changeSource:()=>{current={...client};}};
}
test('event context refresh reuses the directory and projects new facts without a full HA read for each event',async t=>{
  const f=fixture(t);let response=await f.request('/api/home3d/context');assert.equal(response.status,200);assert.equal(f.reads(),1);
  await f.request('/api/home3d/events');
  f.state.emit({type:'device.state.changed',spaceId:'synthetic-area',source:{adapter:'ha',sourceId:f.entity.entity_id},payload:{...f.entity,state:'on'},changes:{state:{before:'off',after:'on'}}});
  for(let i=0;i<12;i++){response=await f.request('/api/home3d/context');assert.equal(JSON.parse(response.body).devices[0].state,'on');}
  assert.equal(f.reads(),1,'the event drives state; it does not cause repeated full device polling');
});
test('revoked asynchronous catalog reads cannot ingest facts before returning forbidden',async t=>{
  const f=fixture(t);let finish,entered;const started=new Promise(resolve=>entered=resolve);f.setReader(()=>new Promise(resolve=>{finish=resolve;entered();}));const pending=f.request('/api/home3d/context');await started;f.revoke();finish([f.entity]);const response=await pending;
  assert.equal(response.status,403);assert.equal(Object.keys(f.state.snapshot().devices).length,0);
});
test('a superseded HA connection cannot write its late snapshot into the new source',async t=>{
  const f=fixture(t);let finish,entered;const started=new Promise(resolve=>entered=resolve);f.setReader(()=>new Promise(resolve=>{finish=resolve;entered();}));const pending=f.request('/api/home3d/catalog');await started;f.changeSource();finish([f.entity]);const response=await pending;
  assert.equal(response.status,503);assert.equal(Object.keys(f.state.snapshot().devices).length,0);
});
