const test = require('node:test');
const assert = require('node:assert/strict');
const { createLightingRoutes } = require('../lib/routes/lighting');

test('review route validates filters and derives scope from authenticated member', async () => {
  const calls=[];
  const route=createLightingRoutes({LightingRecords:{review:(...args)=>{calls.push(args);return {sampleSize:0}}}}).find(r=>r.name==='GET /api/lighting/review');
  async function request(account,query={}) {
    let code,body,headers;
    await route.handle({account},{writeHead:(c,h)=>{code=c;headers=h},end:value=>{body=JSON.parse(value)}},{query});
    return {code,body,headers};
  }
  for(const account of [undefined,{role:'guest',memberId:'fixture-a'},{role:'member',memberId:'fixture-a'},{role:'admin'}])assert.equal((await request(account)).code,403);
  const admin={role:'admin',memberId:'fixture-a'};
  for(const query of [{days:'2'},{days:['1','7']},{days:['1']},{spaceId:[]},{spaceId:'x'.repeat(201)}])assert.equal((await request(admin,query)).code,400);
  const response=await request(admin,{days:'30',spaceId:'fixture-room',memberId:'fixture-b'});
  assert.equal(response.code,200);assert.equal(response.headers['Cache-Control'],'no-store');
  assert.deepEqual(calls,[['fixture-a',{days:30,spaceId:'fixture-room'}]]);
});
