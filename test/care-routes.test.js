const test=require('node:test'),assert=require('node:assert/strict'),{Readable}=require('node:stream');
const {createCareRoutes}=require('../lib/routes/care');
test('care routes scope enrollment to the logged-in member and reject guests and member grants',async()=>{
 const calls=[];const routes=createCareRoutes({Care:{profile:user=>({memberId:user.memberId}),enroll:(user,input)=>{calls.push({user,input});return {ok:true}},configure:()=>{throw Error('must not reach')}}});
 const route=routes[0];
 async function request(user,p,method='GET',input={}){const req=Readable.from([Buffer.from(JSON.stringify(input))]);req.account=user;req.method=method;let code,body;await route.handle(req,{writeHead:c=>code=c,end:value=>body=JSON.parse(value)},{pathname:p});return {code,body}}
 assert.equal((await request({role:'guest',memberId:'guest'},'/api/care/profile')).code,403);
 const user={role:'member',memberId:'fixture-a'};
 assert.equal((await request(user,'/api/care/plans','POST')).code,403);
 assert.equal((await request(user,'/api/care/profile')).body.memberId,'fixture-a');
 const response=await request(user,'/api/care/enroll','POST',{memberId:'fixture-b',kind:'face',consent:true,media:'data:image/png;base64,'+Buffer.alloc(1000).toString('base64')});
 assert.equal(response.code,200);assert.equal(calls[0].user.memberId,'fixture-a');assert.equal(calls[0].input.bytes.length,1000);
 assert.equal((await request(user,'/api/care/enroll','POST',{kind:'face',media:'https://example.invalid/private.jpg'})).code,400);
});

test('member care API passes authentication dispatcher only for explicit self-service paths',async()=>{
 const {handleAccountRequest}=require('../lib/account-routes');
 const user={id:'fixture-a',memberId:'fixture-a',role:'member'};
 const accounts={enabled:true,session:()=>user,allowed:()=>false};let code;
 const res={writeHead:c=>code=c,end:()=>{}};
 const req={headers:{host:'localhost'},method:'GET'};
 const options={accounts,security:{localOnly:true},root:process.cwd()};
 assert.equal(await handleAccountRequest(req,res,{...options,pathname:'/api/care/profile'}),false);
 assert.equal(await handleAccountRequest(req,res,{...options,pathname:'/api/care/sessions'}),false);
 assert.equal(await handleAccountRequest(req,res,{...options,pathname:'/api/care/members'}),true);assert.equal(code,403);
 assert.equal(await handleAccountRequest({...req,method:'POST'},res,{...options,pathname:'/api/care/plans'}),true);assert.equal(code,403);
});
