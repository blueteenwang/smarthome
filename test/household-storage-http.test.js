const test=require('node:test'),assert=require('node:assert/strict'),path=require('node:path');
const {createHttpServer}=require('../lib/http/server');
const {createRouter}=require('../lib/http/router');
const {createHouseholdRoutes}=require('../lib/routes/household');
const {HomeStateEngine}=require('../lib/home-state');
const {SpaceRegistry}=require('../lib/spatial-intelligence');
async function server(t,routes){
  const app=createHttpServer({root:path.resolve(__dirname,'..'),version:'synthetic',accounts:{enabled:true,session:()=>({id:'synthetic-admin',role:'admin'}),allowed:()=>true},security:{localOnly:true,accessToken:''},dispatchRoutes:createRouter(routes)});
  await new Promise(resolve=>app.listen(0,'127.0.0.1',resolve));t.after(()=>new Promise(resolve=>{app.closeAllConnections();app.close(resolve);}));return 'http://127.0.0.1:'+app.address().port;
}
test('a failed household store returns a recoverable HTTP 503 rather than a partial success or empty home',async t=>{
  const state=new HomeStateEngine({persist:false});state.haIngressFault=true;
  const routes=createHouseholdRoutes({HomeState:state,haRequest:async()=>{throw Error('Unexpected synthetic HA access');},config:{rooms:[],spaceRegistry:{}},SpatialRegistry:new SpaceRegistry({rooms:[]})});
  const base=await server(t,routes),response=await fetch(base+'/api/home/state');assert.equal(response.status,503);assert.match((await response.json()).error,/家庭状态存储异常/);assert.equal((await fetch(base+'/healthz')).status,200);
});
test('an exception after stream headers closes only that response and does not crash HTTP transport',async t=>{
  const base=await server(t,[{name:'synthetic broken stream',matches:(_req,p)=>p==='/api/synthetic-stream',handle(_req,res){res.writeHead(200,{'Content-Type':'text/plain'});res.write('synthetic prefix');throw Error('synthetic stream failure');}}]);
  await assert.rejects(async()=>{const response=await fetch(base+'/api/synthetic-stream');await response.text();});assert.equal((await fetch(base+'/healthz')).status,200);
});
