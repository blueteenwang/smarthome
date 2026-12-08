const test = require('node:test');
const assert = require('node:assert/strict');
const {DatabaseSync} = require('node:sqlite');
const {createHouseholdStateIndex} = require('../lib/household-state-index');
const AT=1750000000000,scope={homeId:'synthetic-home',sourceKey:'synthetic-source'};
function fixture(t){const db=new DatabaseSync(':memory:');t.after(()=>db.close());return {db,index:createHouseholdStateIndex({db})};}
function snapshot(overrides={}){
  const evidence={value:'on',kind:'fact',updatedAt:AT,sources:[{eventId:'synthetic-event',adapter:'ha',sourceId:'synthetic-private-source'}]};
  return {homeId:scope.homeId,haSourceScope:scope.sourceKey,revision:1,observedAt:AT,
    devices:{'light.synthetic_study':{entityId:'light.synthetic_study',spaceId:'synthetic-study',name:'演示主灯',domain:'light',state:evidence,available:true,attributes:{token:'synthetic-private-token',url:'https://synthetic.invalid',friendly_name:'演示主灯'}}},
    spaces:{'synthetic-study':{id:'synthetic-study',name:'演示书房',occupancy:{...evidence,value:'occupied',kind:'inference',expiresAt:AT+5000,phase:'presence'},environment:{temperature:{...evidence,value:22,unit:'°C',entityId:'sensor.synthetic_temperature'}}}},
    environment:{humidity:{...evidence,value:50,unit:'%'}},activities:{'synthetic-reading':{id:'synthetic-reading',spaceId:'synthetic-study',label:{...evidence,value:'阅读',kind:'inference',expiresAt:AT+10000},personId:'synthetic-private-member'}},
    people:{'synthetic-private-member':{name:'不应进入索引的身份'}},...overrides};
}
test('current index stores typed safe state and drops attributes, identity, and media',t=>{
  const {index}=fixture(t);assert.equal(index.replace(snapshot()).count,5);
  const rows=index.read({...scope,now:AT});assert.equal(rows.length,5);
  const serialized=JSON.stringify(rows);
  assert.doesNotMatch(serialized,/synthetic-private|token|https:|personId|attributes|不应进入/);
  const lamp=rows.find(row=>row.kind==='device');assert.equal(lamp.data.state.value,'on');assert.equal(lamp.freshness,'fresh');
  assert.deepEqual(lamp.data.state.sources,[{eventId:'synthetic-event',adapter:'ha'}]);
  assert.equal(rows.find(row=>row.kind==='space').data.occupancy.certainty,'inferred');
  assert.deepEqual(index.meta(scope),{revision:1,observedAt:AT,available:true});
});
test('source switching removes old current rows and home filters remain isolated',t=>{
  const {index}=fixture(t);index.replace(snapshot());
  index.replace(snapshot({homeId:'synthetic-other-home'}));
  index.replace(snapshot({haSourceScope:'synthetic-new-source',revision:2,devices:{}}));
  assert.deepEqual(index.read({...scope,now:AT}),[]);
  assert.equal(index.read({...scope,sourceKey:'synthetic-new-source',now:AT}).some(row=>row.kind==='device'),false);
  assert.equal(index.read({...scope,homeId:'synthetic-other-home',now:AT}).length,5);
});
test('unconfigured snapshots clear stale current rows without breaking legacy startup',t=>{
  const {index,db}=fixture(t);index.replace(snapshot());
  assert.doesNotThrow(()=>index.replace({homeId:scope.homeId,revision:2}));
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM household_current_records').get().n,0);
  assert.deepEqual(index.read({...scope,now:AT}),[]);
  assert.doesNotThrow(()=>index.replace({homeId:scope.homeId,revision:0}));
  assert.doesNotThrow(()=>index.replace({}));
});
test('expiry and stale observations are evaluated on read, never renewed by reopening',t=>{
  const {index,db}=fixture(t);index.replace(snapshot());
  assert.equal(index.read({...scope,now:AT+5001}).find(row=>row.kind==='space').freshness,'stale');
  const reopened=createHouseholdStateIndex({db});
  assert.equal(reopened.read({...scope,now:AT+60001}).every(row=>row.freshness==='stale'),true);
  assert.equal(reopened.read({...scope,now:AT-1}).every(row=>row.freshness==='unknown'),true);
});
test('unchanged records are not rewritten when snapshot revision advances',t=>{
  const {index,db}=fixture(t);const initial=index.replace(snapshot());assert.equal(initial.changed,5);
  const before=db.prepare('SELECT total_changes() AS n').get().n;
  assert.equal(index.replace(snapshot()).changed,0);
  assert.equal(db.prepare('SELECT total_changes() AS n').get().n,before);
  assert.equal(index.replace(snapshot({revision:2})).changed,0);
  assert.equal(index.meta(scope).revision,2);
  assert.throws(()=>index.replace(snapshot({revision:1})),{status:409});
  const changed=snapshot({revision:3});changed.devices['light.synthetic_study'].state.value='off';
  assert.equal(index.replace(changed).changed,1);
  assert.equal(index.read({...scope,now:AT}).find(row=>row.kind==='device').data.state.value,'off');
});
test('space selection occurs before limit and missing space is not inferred from device name',t=>{
  const {index}=fixture(t),input=snapshot();delete input.devices['light.synthetic_study'].spaceId;
  index.replace(input);
  assert.equal(index.read({...scope,spaceIds:['synthetic-study'],limit:1,now:AT})[0].spaceId,'synthetic-study');
  assert.equal(index.read({...scope,now:AT}).find(row=>row.kind==='device').spaceId,null);
  assert.throws(()=>index.read({...scope,spaceIds:[],now:AT}),{status:400});
  assert.throws(()=>index.read({...scope,limit:501,now:AT}),{status:400});
});
test('state replacement participates in outer transaction rollback',t=>{
  const {index,db}=fixture(t);index.replace(snapshot());db.exec('SAVEPOINT outer_test');
  index.replace(snapshot({revision:2,devices:{}}));
  db.exec('ROLLBACK TO outer_test; RELEASE outer_test');
  assert.equal(index.meta(scope).revision,1);
  assert.equal(index.read({...scope,now:AT}).some(row=>row.kind==='device'),true);
});
test('invalid large snapshots do not alter existing read model',t=>{
  const {index}=fixture(t);index.replace(snapshot());
  const devices=Object.fromEntries(Array.from({length:10001},(_,i)=>['switch.synthetic_'+i,{entityId:'switch.synthetic_'+i,state:{value:'off',updatedAt:AT}}]));
  assert.throws(()=>index.replace(snapshot({revision:2,devices})),{status:413});
  assert.equal(index.meta(scope).revision,1);assert.equal(index.read({...scope,now:AT}).length,5);
});
