const test=require('node:test'),assert=require('node:assert/strict');
const policy=require('../home-overview-state');
const now=1800000000000;
const fact=(value,unit,extra={})=>({value,unit,updatedAt:now,kind:'fact',...extra});
const room=(temperature,humidity,illuminance)=>({environment:{temperature,humidity,illuminance}});
test('overview summarizes selected room measurements once and keeps units explicit',()=>{
 const spaces=[room(fact(20,'°C'),fact(40,'%'),fact(10,'lx')),room(fact(24,'℃'),fact(60,'%'),fact(30,'lux'))];
 const original=JSON.stringify(spaces);
 assert.deepEqual(policy.environmentSummary(spaces,now),{temperature:'22°C',humidity:'50%',illuminance:'30lx'});
 assert.equal(JSON.stringify(spaces),original);
 assert.equal(policy.metricValue(fact(0,'lx'),now),'0lx');
});
test('expired, conflicting, missing and future measurements never become current summary values',()=>{
 for(const extra of [{updatedAt:now-60001},{expiresAt:now},{updatedAt:now+1},{conflicts:['sensor-disagreement']},{decision:{status:'conflict'}},{updatedAt:null}]){
  const item=fact(900,'lx',extra);
  assert.equal(policy.metricValue(item,now),null);
  assert.equal(policy.environmentSummary([room(null,null,item)],now).illuminance,null);
 }
 assert.equal(policy.metricValue(fact(20,'lx',{updatedAt:now-60000}),now),'20lx');
 assert.equal(policy.metricValue(fact(20,'lx',{updatedAt:now-60001,observedAt:new Date(now).toISOString()}),now),'20lx');
 assert.equal(policy.metricValue(fact(20,'lx',{receivedAt:now-60001,observedAt:now}),now),null);
});
test('mixed temperature units and unsupported or missing units cannot be averaged silently',()=>{
 const c=room(fact(22,'°C')),f=room(fact(72,'°F'));
 assert.equal(policy.environmentSummary([c,f],now).temperature,null);
 assert.equal(policy.environmentSummary([room(fact(22,'')),c],now).temperature,null);
 assert.equal(policy.environmentSummary([room(fact(22,'constructor'))],now).temperature,null);
 assert.equal(policy.environmentSummary([room(fact(72,'F')),room(fact(68,'℉'))],now).temperature,'70°F');
 assert.equal(policy.metricValue(fact(22,'℃'),now),'22℃','individual room keeps its observed unit');
});
test('invalid values and backup candidates never supply missing canonical facts',()=>{
 for(const value of [null,undefined,'22',true,NaN,Infinity])assert.equal(policy.metricValue(fact(value,'lx'),now),null);
 const space={environment:{},environmentEvidence:{illuminance:{backup:fact(900,'lx')}}};
 assert.deepEqual(policy.environmentSummary([space],now),{temperature:null,humidity:null,illuminance:null});
 assert.deepEqual(policy.environmentSummary(null,now),{temperature:null,humidity:null,illuminance:null});
});
