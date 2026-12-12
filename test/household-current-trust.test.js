// Synthetic current facts only; no household services, model or device calls.
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {currentRows}=require('../lib/household-history-view');
const {createHouseholdHistory}=require('../lib/services/household-history');
const {RuntimeLedger}=require('../lib/runtime-ledger');
const at=Date.UTC(2026,11,12,12),spaceId='synthetic-current-space';
const mappings=[{roomId:'synthetic-current-room',canonicalId:spaceId,name:'演示房间'}];
function rows(value,extra={}) {return currentRows({spaces:{[spaceId]:{occupancy:value,...extra}}},mappings,at,'presence');}
test('current memory cannot turn a fresh conflicting occupancy value into certain presence or absence',()=>{
 for(const value of ['occupied','vacant'])for(const patch of [{conflicts:[{eventId:'synthetic-conflict'}]},{decision:{status:'conflict',reason:'synthetic-private-reason'}},{phase:'conflict'}]){
  const result=rows({value,updatedAt:at-100,...patch}),row=result.rows[0];
  assert.equal(row.value,'unknown');assert.equal(row.freshness,'unknown');assert.equal(row.reason,'conflict');assert.equal(row.details.value,'unknown');assert.match(row.summary,/证据冲突/);assert.ok(result.gaps.some(g=>g.code==='current-evidence-unavailable'));assert.equal(JSON.stringify(row).includes('synthetic-private-reason'),false);
 }
});
test('future observation or receipt and missing values stay unknown, never vacant',()=>{
 for(const value of [{value:'occupied',observedAt:at+1},{value:'vacant',updatedAt:at-1,receivedAt:at+1},{value:'unknown',updatedAt:at},{updatedAt:at},null]){
  const result=rows(value),row=result.rows[0];assert.equal(row.value,'unknown');assert.equal(row.freshness,'unknown');assert.ok(result.gaps.length>0);
 }
 assert.equal(rows({value:'occupied',observedAt:at+1}).rows[0].reason,'future-evidence');
});
test('normal fresh values remain available while expired and unavailable observations are accurately lowered',()=>{
 for(const value of ['occupied','vacant']){const row=rows({value,observedAt:at-100,expiresAt:at+1000}).rows[0];assert.equal(row.value,value);assert.equal(row.freshness,'fresh');assert.equal(row.reason,'observed');}
 assert.equal(rows({value:'occupied',updatedAt:at-60001}).rows[0].freshness,'stale');
 assert.equal(rows({value:'vacant',updatedAt:at,expiresAt:at}).rows[0].value,'unknown');
 const result=currentRows({spaces:{[spaceId]:{environment:{temperature:{value:0,updatedAt:at},humidity:{value:false,updatedAt:at}}}},devices:{'light.synthetic_current':{entityId:'light.synthetic_current',spaceId,state:{value:'unavailable',updatedAt:at},available:true}}},mappings,at);
 assert.equal(result.rows.find(row=>row.type==='device.current').value,'unknown');assert.equal(result.rows.find(row=>row.type==='device.current').freshness,'unavailable');
 assert.equal(result.rows.find(row=>row.details.metric==='temperature').value,0);assert.equal(result.rows.find(row=>row.details.metric==='humidity').value,false);
});
test('the real SQLite-backed current query exposes conflict as insufficient evidence without reviving a fresh historical value',async t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'synthetic-current-trust-')),ledger=new RuntimeLedger(path.join(dir,'runtime.sqlite'));t.after(()=>{ledger.close();fs.rmSync(dir,{recursive:true,force:true})});
 const source='synthetic-current-source',household={haSourceScope:source,revision:1,spaces:{[spaceId]:{occupancy:{value:'occupied',updatedAt:at,decision:{status:'conflict'}}}},devices:{}};
 ledger.appendEvents([{id:'synthetic-historical-presence',type:'space.occupancy.observed',sourceScope:source,spaceId,occurredAt:at-1,receivedAt:at-1,payload:{active:true},source:{adapter:'presence'}}]);
 const service=createHouseholdHistory({store:ledger.knowledge,getHousehold:()=>household,now:()=>at});
 const result=await service.query({roomId:mappings[0].roomId,layout:{revision:1,rooms:[{id:mappings[0].roomId,spaceId:'synthetic-current-registry',name:mappings[0].name}]},spaceRefs:[{roomId:mappings[0].roomId,registryId:'synthetic-current-registry',canonicalId:spaceId}],user:{id:'synthetic-current-admin',memberId:'synthetic-current-member',role:'admin'},query:{kind:'current',category:'presence'}});
 assert.equal(result.status,'insufficient-evidence');assert.equal(result.observations.length,1);assert.equal(result.observations[0].value,'unknown');assert.equal(result.observations[0].reason,'conflict');assert.equal(result.observations.some(row=>row.id==='synthetic-historical-presence'),false);
});
test('explicit invalid expiry is not silently treated as absent legacy expiry',()=>{
 for(const expiresAt of [-1,NaN,'invalid','1797000000000',0,undefined,Infinity]){
  const result=rows({value:'occupied',updatedAt:at-100,expiresAt}),row=result.rows[0];
  assert.equal(row.value,'unknown');assert.equal(row.freshness,'unknown');assert.equal(row.reason,'invalid-evidence-time');assert.match(row.summary,/有效期异常/);assert.ok(result.gaps.length>0);
 }
 for(const occupancy of [{value:'occupied',updatedAt:at-100},{value:'occupied',updatedAt:at-100,expiresAt:null}]){
  assert.equal(rows(occupancy).rows[0].value,'occupied');assert.equal(rows(occupancy).rows[0].freshness,'fresh');
 }
});
