const test=require('node:test');const assert=require('node:assert/strict');const {personalMemory}=require('../lib/personal-memory');
test('personal memory identity comes from session, payload cannot impersonate member',async()=>{
  const result=await personalMemory({user:{role:'member',memberId:'actual-member'},action:'propose',input:{memberId:'other-member',spaceId:'test-space',scene:'evening-lighting',attribute:'brightness',value:40},baseUrl:'http://localhost:8091',token:'synthetic',fetchImpl:async(url,options)=>{assert.equal(options.headers['X-Memory-Member'],'actual-member');assert.equal(JSON.parse(options.body).memberId,undefined);return {ok:true,json:async()=>({ok:true})}}});assert.equal(result.code,200);
  assert.equal((await personalMemory({user:{role:'guest'},action:'list'})).code,403);
});
