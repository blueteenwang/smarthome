const test=require('node:test'),assert=require('node:assert/strict');
const {createHome3dRoutes}=require('../lib/routes/home3d');
function fixture(waitForRegistry){
 let rooms=[],reads=0,authorized=true,client={status:{authenticated:true,eventsReady:true}};
 const route=createHome3dRoutes({store:{},SpatialRegistry:{allRooms:()=>rooms,resolve:()=>null,haBindings:new Map()},HomeState:{snapshot:()=>({})},haRequest:async()=>{reads++;return[{entity_id:'light.synthetic',state:'off',attributes:{}}]},getHaRealtime:()=>client,waitForRegistry,authorizeAdmin:()=>authorized})[0];
 return{setRooms:value=>rooms=value,swap:()=>client={status:{}},revoke:()=>authorized=false,get reads(){return reads},read:async()=>{let status,body;await route.handle({method:'GET',account:{id:'synthetic',role:'admin'}},{writeHead:s=>status=s,end:b=>body=JSON.parse(b)},new URL('http://synthetic.invalid/api/home3d/catalog'));return{status,body}}};
}
test('catalog waits for asynchronous registry acceptance before capturing spaces and caches only the accepted directory',async()=>{
 let waits=0,f;f=fixture(async({timeoutMs})=>{assert.equal(timeoutMs,800);waits++;if(waits===1)await new Promise(resolve=>setTimeout(()=>{f.setRooms([{id:'synthetic-area',name:'Synthetic room'}]);resolve()},4));return{ready:true,pending:false}});
 const first=await f.read();assert.equal(first.status,200);assert.equal(first.body.spaces.length,1);assert.equal(first.body.directoryPending,false);await f.read();assert.equal(f.reads,1);
});
test('REST-only timeout retains devices but an incomplete directory is never reused as ready cache',async()=>{
 const f=fixture(async()=>({ready:false,pending:true,reason:'timeout'}));for(let i=0;i<2;i++){const r=await f.read();assert.equal(r.status,200);assert.equal(r.body.devices.length,1);assert.equal(r.body.directoryPending,true)}assert.equal(f.reads,2);
});
test('accepted empty area registry remains a valid ready directory',async()=>{
 const f=fixture(async()=>({ready:true,pending:false}));const r=await f.read();assert.equal(r.status,200);assert.deepEqual(r.body.spaces,[]);assert.equal(r.body.directoryPending,false);await f.read();assert.equal(f.reads,1);
});
test('source replacement and session revocation during readiness cannot read or publish a directory',async()=>{
 for(const mode of ['source','auth']){let release;const f=fixture(()=>new Promise(r=>release=r));const pending=f.read();await Promise.resolve();mode==='source'?f.swap():f.revoke();release({ready:true,pending:false});const r=await pending;assert.equal(r.status,mode==='source'?503:403);assert.equal(f.reads,0);}
});
