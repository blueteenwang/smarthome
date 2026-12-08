const {createHash} = require('node:crypto');
const DeviceModel = require('../device-model');
const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex').slice(0,24);
const fault = (message,status=400) => Object.assign(Error(message),{status});
const fresh = (at,now) => Number.isFinite(at)&&at>0&&at<=now&&now-at<=60000;
const GOALS = Object.freeze({reading:'阅读准备',rest:'休息准备',away:'离开此空间',comfort:'改善此空间舒适度'});
function parseHouseholdGoal(input) {
  const value=typeof input==='string'?input:input?.kind;
  if(typeof value!=='string'||!value.trim()||value.length>200)throw fault('请输入一个简短的生活目标');
  if(typeof input==='object'&&Object.keys(input).some(key=>key!=='kind'))throw fault('目标包含暂不支持的附加条件，请分别说明');
  if(/不|勿|别|禁止|拒绝|无需|无须|避免|除了|除外|但|只|仅|先|然后|之后|以后|再|保持|维持|亮度|风速|温度|[\d%％]|(?:开|关|调)(?:灯|风扇|空调|窗|设备)|关闭|打开|开启/.test(value))throw fault('这个目标包含附加限制、设备要求或顺序，请拆成明确目标；不会忽略这些限制执行');
  if(GOALS[value])return {kind:value,label:GOALS[value]};
  const matches=[['reading',/阅读|看书|读书|学习/],['rest',/休息|睡觉|入睡/],['away',/离开|离家|出门/],['comfort',/舒适度|舒适|舒服|太热|闷热|凉快/]].filter(([,re])=>re.test(value));
  if(matches.length!==1)throw fault('请明确一个目标：阅读、休息、离开此空间或改善舒适度');
  // A small local grammar is intentional: unknown clauses are constraints,
  // rather than disposable words around a keyword that might change its meaning.
  const remainder=value.replace(matches[0][1],'');
  if(!/^(?:请帮我|请帮忙|帮我|帮忙|我希望|我想要|我想|我要|我|希望|想|要|现在|在这里|在这儿|在此空间|在这个房间|这里|这儿|此空间|这个房间|让|把|为我|给我|准备好|准备一下|做准备|准备|一下|一点|改善|变得|适合|的|环境|更|点|[\s，。！？,.!?])*$/.test(remainder))throw fault('目标还包含未能理解的要求，请拆成一个明确目标；不会忽略附加要求');
  return {kind:matches[0][0],label:GOALS[matches[0][0]]};
}
function buildHouseholdGoalPlan({goal:input,packet,catalog,now=Date.now()}) {
  const goal=parseHouseholdGoal(input);
  if(packet?.schemaVersion!==1||packet.executable!==false||packet.mode!=='observe'||!packet.scope?.roomId||!packet.scope.spaceId||!fresh(packet.generatedAt,now)||!(packet.expiresAt>now))throw fault('空间理解依据已过期，请重新读取',409);
  const blockers=[],steps=[],facts=packet.facts||{},occupancy=facts.occupancy||{};
  const add=(code,label)=>blockers.push({code,label});
  if(packet.system?.connection!=='online')add('source-unavailable','家庭状态来源不可用');
  if(packet.budget?.omitted?.devices>0)add('devices-incomplete','设备依据不完整，请先核对空间设备');
  const required=goal.kind==='away'?'vacant':'occupied';
  if(occupancy.value!==required||!(occupancy.confidence>=0.7)||!fresh(occupancy.observedAt,now))add('occupancy-uncertain',goal.kind==='away'?'尚未确认此空间无人，不能自动关闭设备':'缺少新鲜、可靠的有人证据');
  const metric=name=>(facts.environment||[]).find(x=>x.metric===name&&x.certainty==='observed'&&fresh(x.observedAt,now));
  const lux=metric('illuminance'),temperature=metric('temperature');
  const lights=(facts.devices||[]).filter(x=>x.domain==='light'),fans=(facts.devices||[]).filter(x=>x.domain==='fan');
  const ids=(facts.devices||[]).map(x=>x.entityId);
  if(new Set(ids).size!==ids.length)add('devices-ambiguous','空间设备存在重复标识，请先核对目录');
  const directory=new Map((catalog?.devices||[]).map(x=>[x.entity_id,x]));
  const propose=(device,service,reason)=>{
    const configured=directory.get(device.entityId),model=configured&&DeviceModel.describe({...configured,state:device.state,available:device.certainty==='observed'});
    const expected={state:service==='turn_on'?'on':'off'},id='action:'+hash([device.entityId,service]);
    const valid=device.certainty==='observed'&&fresh(device.observedAt,now)&&model?.available&&model.actions.some(a=>a.service===service&&!a.disabled&&Object.keys(a.params||{}).length===0);
    const satisfied=valid&&device.state===expected.state;
    const requirements=[{kind:'occupancy',operator:'eq',value:required}];
    if(service==='turn_on'&&device.domain==='light'&&goal.kind==='reading')requirements.push({kind:'environment',metric:'illuminance',operator:'lt',value:80});
    if(service==='turn_on'&&device.domain==='fan')requirements.push({kind:'environment',metric:'temperature',operator:'gt',value:28});
    const name=String(model?.name||'设备').replace(/[\u0000-\u001f\u007f]/g,' ').slice(0,80);
    steps.push({id,kind:'action',title:(service==='turn_on'?'开启':'关闭')+name,reason,dependsOn:steps.length?[steps[steps.length-1].id]:[],evidenceRefs:['fact:occupancy','device:'+device.entityId,...requirements.filter(r=>r.metric).map(r=>'fact:'+r.metric)],requirements,status:satisfied?'satisfied':valid&&!blockers.length?'ready':'blocked',action:{entityId:device.entityId,domain:device.domain,service,params:{}},expected,executable:false});
    if(!valid)add('device-unavailable','设备状态或所需控制能力尚未确认');
  };
  if(goal.kind==='reading') {
    if(!lux||!['lx','lux'].includes(String(lux.unit).toLowerCase())||!Number.isFinite(lux.value))add('illuminance-unknown','缺少新鲜实测照度，不能决定阅读补光');
    else if(lux.value<80) {
      if(lights.length!==1)add('light-ambiguous','阅读补光需要唯一明确的灯具');
      else propose(lights[0],'turn_on','当前光线较暗，先补光，再检查环境');
    }
  }
  if(goal.kind==='away'||goal.kind==='rest') {
    if(lights.length>4)add('targets-too-many','此空间灯具较多，请先明确目标范围');
    else lights.forEach(x=>propose(x,'turn_off',goal.kind==='rest'?'用户明确要求休息；仅处理此空间灯光':'用户明确要求离开此空间，且需确认空间无人'));
    if(goal.kind==='away')fans.slice(0,2).forEach(x=>propose(x,'turn_off','离开此空间时关闭风扇'));
  }
  if(['reading','rest','comfort'].includes(goal.kind)) {
    if(!temperature||!['°c','c','℃'].includes(String(temperature.unit).toLowerCase())||!Number.isFinite(temperature.value)) {
      if(goal.kind==='comfort')add('temperature-unknown','缺少实测温度，不能决定降温动作');
    } else if(temperature.value>28) {
      if(fans.length!==1)add('fan-ambiguous','温度偏高，但缺少唯一明确的风扇');
      else propose(fans[0],'turn_on','实测温度偏高，开启风扇后再观察温度和用户感受');
    }
  }
  if(!steps.length)steps.push({id:'observe-result',kind:'observe',title:'保持当前设备状态，等待新的观察或用户反馈',dependsOn:[],evidenceRefs:['fact:occupancy'],status:blockers.length?'blocked':'satisfied',executable:false});
  if(blockers.length)for(const step of steps)if(step.status==='ready')step.status='blocked';
  if(steps.length>6)throw fault('目标涉及设备过多，请缩小空间范围');
  const semantics={goal,scope:packet.scope,actions:steps.map(s=>s.action||null),blockers};
  return {schemaVersion:1,kind:'goal-plan',goal,scope:{...packet.scope},planId:hash(semantics),contextId:packet.contextId,generatedAt:now,expiresAt:Math.min(packet.expiresAt,now+60000),steps,blockers,stopConditions:['人员在场、来源、布局或目标依据改变时停止并重新规划','手动接管、暂停、撤权或结果不确定时停止后续步骤','每一步须有设备回读，设备达标不代表舒适度已获确认'],verification:'逐步检查设备回读；最后等待用户反馈，不把设备状态等同于目标完成',executable:false,budget:{modelCalls:0}};
}
module.exports={GOALS,parseHouseholdGoal,buildHouseholdGoalPlan,hash,fault};
