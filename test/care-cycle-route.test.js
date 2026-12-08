const test = require('node:test');
const assert = require('node:assert/strict');
const {handleHome3dCareCycles} = require('../lib/routes/home3d-care-cycles');
function fixture() {
  let authorized = true, revision = 1, reads = 0;
  const req={method:'GET',url:'/api/home3d/care-cycles?roomId=synthetic-room',account:{id:'synthetic-admin',memberId:'synthetic-member',role:'admin'}};
  const input={req,res:{},url:new URL(req.url,'http://localhost'),
    store:{get:()=>({revision,rooms:[{id:'synthetic-room',spaceId:'synthetic-area'}]})},
    resolveSpace:()=>({id:'synthetic-area'}),assertAuthorized:()=>{if(!authorized)throw Object.assign(Error('revoked'),{status:403});},
    CareCycles:{history:async({user,roomId,assertAuthorized})=>{reads++;assertAuthorized();assert.equal(user.id,'synthetic-admin');assert.equal(roomId,'synthetic-room');return {cycles:[],generatedAt:Date.now()};}},
    send:(_r,status,body)=>({status,body})};
  return {input,req,get reads(){return reads;},revoke:()=>authorized=false,move:()=>revision++};
}
test('care history stays current-actor/current-room/read-only and refuses expanded client scope',async()=>{
  const f=fixture(),out=await handleHome3dCareCycles(f.input);
  assert.equal(out.status,200);assert.equal(out.body.schemaVersion,1);assert.deepEqual(out.body.scope,{roomId:'synthetic-room',spaceId:'synthetic-area'});
  for(const query of ['?roomId=synthetic-room&roomId=other','?roomId=synthetic-room&memberId=other','?roomId=synthetic-room&sourceKey=other']){
    const n=fixture();n.req.url='/api/home3d/care-cycles'+query;n.input.url=new URL(n.req.url,'http://localhost');assert.equal((await handleHome3dCareCycles(n.input)).status,400);assert.equal(n.reads,0);
  }
  const post=fixture();post.req.method='POST';assert.equal((await handleHome3dCareCycles(post.input)).status,405);assert.equal(post.reads,0);
  const member=fixture();member.req.account.role='member';await assert.rejects(handleHome3dCareCycles(member.input),e=>e.status===403);
});
test('late history is discarded after revocation or layout change',async()=>{
  for(const change of ['revoke','move']){
    const f=fixture();f.input.CareCycles.history=async()=>{f[change]();return {cycles:[{id:'synthetic-private'}],generatedAt:Date.now()};};
    await assert.rejects(handleHome3dCareCycles(f.input),e=>e.status===(change==='revoke'?403:409));
  }
});
