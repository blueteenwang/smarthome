const test=require('node:test'),assert=require('node:assert/strict');
const {lightingOptions}=require('../lib/lighting-options');
const {assessLightingContext}=require('../lib/lighting-context');

test('lighting setup filters helper entities and prefers usable dimmable lights',()=>{
 const light=(id,name,spaceId,available=true,modes=['brightness'],extra={})=>({entityId:'light.'+id,domain:'light',name,spaceId,available,attributes:{supported_color_modes:modes,...extra}});
 const snapshot={spaces:{helpers:{id:'helpers'},other:{id:'other'},ready:{id:'ready'}},devices:Object.fromEntries([
  light('indicator','演示指示灯','helpers'),light('config','演示配置','helpers',true,['brightness'],{entity_category:'config'}),
  light('plain','演示开关灯','other',true,['onoff']),light('offline','演示离线灯','ready',false),light('ready','演示主灯','ready'),
 ].map(d=>[d.entityId,d]))};
 const result=lightingOptions(snapshot,d=>d.spaceId);
 assert.deepEqual(result.map(s=>s.id),['ready','other']);
 assert.equal(result[0].lights[0].id,'light.ready');
 assert.equal(result[0].lights[1].available,false);
 const assessment=assessLightingContext({snapshot,spaceId:'helpers',entityId:'light.indicator',memberId:'fixture-member'});
 assert.equal(assessment.checks.find(c=>c.key==='light').status,'missing');
 assert.equal(assessment.complete,false);assert.equal(assessment.executionEnabled,false);
});
