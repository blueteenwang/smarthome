const test=require('node:test'),assert=require('node:assert/strict');
const {parseHouseholdGoal}=require('../lib/household-goal-plan');
const {createHouseholdGoalPlanner}=require('../lib/services/household-goal-planner');
function fixture(){
  const at=Date.now(),action={entityId:'light.synthetic',domain:'light',service:'turn_on',params:{}};
  const rule={id:'synthetic-rule',automationId:'synthetic-def',policy:{logic:'all',durationSec:0,actionTarget:action,conditions:[{space:'synthetic-space',kind:'occupancy',operator:'eq',value:'occupied'},{space:'synthetic-space',kind:'environment',metric:'illuminance',operator:'lt',value:80}]}};
  const tasks=[];
  const store={queryEvents:()=>[{id:'synthetic-evidence',sourceScope:'synthetic-source',spaceId:'synthetic-space',type:'space.occupancy.observed',occurredAt:at,payload:{active:true}}],listTasks:()=>tasks,
    saveTask:input=>{const record={...input,revision:1};tasks.push(record);return record;}};
  const definitions={list:()=>[{id:'synthetic-def',policy:{type:'structured'},mode:'auto',actions:[action],scope:{spaceIds:['synthetic-space']},revision:1,authorization:{revision:1}}],meta:()=>({generation:1}),assertExecutable(){}};
  const planner=createHouseholdGoalPlanner({store,getHousehold:()=>({haSourceScope:'synthetic-source'}),definitions,runtime:{active:true},AutomationEngine:{rules:[rule],assertDispatchable(){},assertPolicyEvidence(){},evaluatePolicy:()=>({matched:true})},now:()=>at});
  const packet={schemaVersion:1,executable:false,mode:'observe',scope:{roomId:'synthetic-room',spaceId:'synthetic-registry'},identity:{canonicalSpaceId:'synthetic-space'},generatedAt:at,expiresAt:at+60000,contextId:'synthetic-context',system:{connection:'online'},facts:{occupancy:{value:'occupied',confidence:1,observedAt:at},environment:[{metric:'illuminance',value:20,unit:'lx',certainty:'observed',observedAt:at}],devices:[{entityId:action.entityId,domain:'light',state:'off',certainty:'observed',observedAt:at}]}};
  const input={goal:'阅读',packet,catalog:{devices:[{entity_id:action.entityId,state:'off',attributes:{friendly_name:'Synthetic lamp'}}]},user:{id:'synthetic-admin',memberId:'synthetic-member',role:'admin'}};
  return {planner,input,tasks};
}
test('explicit negative user constraints cannot silently become an opposite device goal',()=>{
  for(const input of ['我要休息，但不要关灯','阅读但不要开风扇','只开灯，不要调节其他设备','我要休息，灯保持开启','阅读时风扇保持关闭'])
    assert.throws(()=>parseHouseholdGoal(input),/明确|约束|暂不|目标|支持/);
});
test('completed historical task page cannot permanently disable a new authorized goal',()=>{
  const f=fixture();for(let i=0;i<500;i++)f.tasks.push({id:'synthetic-completed-'+i,status:'completed'});
  assert.equal(f.planner.preview(f.input).handoff.status,'eligible');
});
test('repeated preview with same request cannot create unbounded durable suggestions',()=>{
  const f=fixture(),input={...f.input,requestId:'synthetic-preview-id'};
  f.planner.preview(input);f.planner.preview(input);
  assert.equal(f.tasks.length,1);
});
