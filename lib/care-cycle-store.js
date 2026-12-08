const {randomUUID,createHash} = require('node:crypto');

const STATES = new Set(['proposed','waiting','blocked','submitted','verifying','verified','uncertain','replan-required','cancelled','expired']);
const ACTIVE = ['proposed','waiting','blocked','submitted','verifying','uncertain'];
const GRAPH = {
  proposed:['waiting','blocked','submitted','replan-required','cancelled','expired'],
  waiting:['blocked','replan-required','cancelled','expired'],
  blocked:['replan-required','cancelled','expired'],
  submitted:['verifying','verified','uncertain','blocked'],
  verifying:['verified','uncertain'],
  uncertain:['verifying','verified'],
  verified:[], 'replan-required':[], cancelled:[], expired:[],
};
const fail = (message,status=400) => Object.assign(Error(message),{status});
const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const plain = value => value && typeof value === 'object' && !Array.isArray(value) && Object.getPrototypeOf(value) === Object.prototype;
function exact(value,fields,name) {
  if (!plain(value) || Object.keys(value).some(key=>!fields.includes(key))) throw fail(`${name}包含无效字段`);
}
function text(value,name,max=160) {
  if (typeof value!=='string' || !value.trim() || value.length>max || /[\u0000-\u001f\u007f]|https?:\/\/|rtsp:\/\/|Bearer\s|-----BEGIN/i.test(value)) throw fail(`${name}无效`);
  return value;
}
function id(value,name) {
  if (typeof value!=='string' || !/^[A-Za-z0-9_.:-]{1,160}$/.test(value)) throw fail(`${name}无效`);
  return value;
}
function integer(value,name,min=0) {
  if (!Number.isSafeInteger(value)||value<min) throw fail(`${name}无效`);
  return value;
}
function actor(value) {
  exact(value,['id','memberId'],'操作者');
  return {id:id(value.id,'账号'),memberId:id(value.memberId,'成员')};
}
function lines(value,name,max=8) {
  if (!Array.isArray(value)||value.length>max) throw fail(`${name}无效`);
  return value.map(item=>text(item,name,300));
}
function description(input,roomId,spaceId,at) {
  exact(input,['judgment','goal','steps','expiresAt','executable'],'计划描述');
  if (input.executable!==false) throw fail('照顾描述不能授予执行权');
  const j=input.judgment,g=input.goal;
  exact(j,['status','decision','summary','evidenceRefs','evidence','missing'],'判断');
  if (!['supported','uncertain','conflict','unavailable'].includes(j.status)) throw fail('判断状态无效');
  exact(g,['kind','summary','scope','successCriteria','stopConditions'],'目标');
  exact(g.scope,['roomId','spaceId'],'目标空间');
  if (!['lighting-comfort','observe-context'].includes(g.kind)||g.scope.roomId!==roomId||g.scope.spaceId!==spaceId) throw fail('照顾目标空间无效');
  if (!Array.isArray(input.steps)||input.steps.length>8) throw fail('照顾步骤超限');
  const seen=new Set();
  const steps=input.steps.map(step=>{
    exact(step,['id','kind','title','expectedResult'],'照顾步骤');
    const key=id(step.id,'步骤编号');if(seen.has(key))throw fail('步骤编号重复');seen.add(key);
    if (!['observe','assess','delegate-authorized','verify'].includes(step.kind)) throw fail('照顾步骤能力无效');
    return {id:key,kind:step.kind,title:text(step.title,'步骤标题',120),expectedResult:text(step.expectedResult,'步骤预期',300)};
  });
  if (j.status!=='supported' && steps.some(step=>step.kind==='delegate-authorized')) throw fail('依据不足不能形成行动委托');
  const decision=j.decision===undefined?(j.status==='supported'&&steps.some(s=>s.kind==='delegate-authorized')?'act':j.status==='unavailable'?'blocked':'gather-evidence'):j.decision;
  if(!['act','hold','gather-evidence','blocked'].includes(decision))throw fail('照顾决策无效');
  if(decision!=='act'&&steps.some(s=>s.kind==='delegate-authorized'))throw fail('非行动决策不能委托执行');
  if(j.evidence!==undefined&&(!Array.isArray(j.evidence)||j.evidence.length>8))throw fail('判断证据快照无效');
  const evidence=(j.evidence||[]).map(item=>{
    exact(item,['ref','label','value','unit','observedAt','expiresAt','sourceEventIds'],'判断证据快照');
    if(!(typeof item.value==='number'&&Number.isFinite(item.value))&&typeof item.value!=='boolean'&&typeof item.value!=='string')throw fail('判断证据数值无效');
    const observedAt=integer(item.observedAt,'观察时间',1),expiresAt=integer(item.expiresAt,'证据有效期',1);
    if(observedAt>at||expiresAt<=observedAt||j.status==='supported'&&expiresAt<=at||item.ref!=='memory:approved-brightness'&&j.status==='supported'&&at-observedAt>60000)throw fail('判断证据时间不一致或已过期',409);
    return {ref:id(item.ref,'证据编号'),label:text(item.label,'证据标签',120),value:typeof item.value==='string'?text(item.value,'证据值',80):item.value,
      unit:item.unit==null?null:text(item.unit,'证据单位',24),observedAt,expiresAt,sourceEventIds:lines(item.sourceEventIds,'来源事件',8)};
  });
  const value={judgment:{status:j.status,decision,summary:text(j.summary,'判断摘要',300),evidenceRefs:lines(j.evidenceRefs,'证据引用'),evidence,missing:lines(j.missing,'缺少依据')},
    goal:{kind:g.kind,summary:text(g.summary,'目标摘要',300),scope:{roomId,spaceId},successCriteria:lines(g.successCriteria,'目标验证'),stopConditions:lines(g.stopConditions,'停止条件')},
    steps,expiresAt:integer(input.expiresAt,'描述有效期',1),executable:false};
  if (Buffer.byteLength(JSON.stringify(value))>8192) throw fail('照顾描述超限',413);
  return value;
}
function binding(input) {
  if (input===undefined) return undefined;
  exact(input,['definitionId','targetEntityId','generation','definitionRevision','authorizationRevision','brightness','canonicalSpaceId'],'运行绑定');
  const value={definitionId:id(input.definitionId,'自动化编号'),targetEntityId:id(input.targetEntityId,'设备编号'),
    generation:integer(input.generation,'运行代次'),definitionRevision:integer(input.definitionRevision,'定义版本'),authorizationRevision:integer(input.authorizationRevision,'授权版本')};
  if (input.brightness!==undefined) {
    if (typeof input.brightness!=='number'||!Number.isFinite(input.brightness)||input.brightness<1||input.brightness>100) throw fail('亮度绑定无效');
    value.brightness=input.brightness;
  }
  if (input.canonicalSpaceId!==undefined) value.canonicalSpaceId=text(input.canonicalSpaceId,'运行空间',160);
  return value;
}
function result(input) {
  if (input===undefined) return undefined;
  exact(input,['status','reason','verified','deviceAction','sessionId'],'运行结果');
  const out={};
  if (input.status!==undefined) {
    if (!['waiting','blocked','running','verified','uncertain','already-handled'].includes(input.status)) throw fail('运行结果状态无效');
    out.status=input.status;
  }
  for (const key of ['verified','deviceAction']) if (input[key]!==undefined) {
    if(typeof input[key]!=='boolean')throw fail('运行结果标记无效');out[key]=input[key];
  }
  if (input.reason!==undefined) out.reason=text(input.reason,'结果说明',300);
  if (input.sessionId!==undefined) out.sessionId=id(input.sessionId,'会话编号');
  return out;
}

function createCareCycleStore({db,now=Date.now}={}) {
  if (!db?.prepare||!db?.exec||typeof now!=='function') throw Error('照顾记录数据库依赖无效');
  let sequence=0;
  const tx=operation=>{
    const name='care_cycle_'+(++sequence);db.exec(`SAVEPOINT ${name}`);
    try {const value=operation();db.exec(`RELEASE ${name}`);return value;}
    catch(error){db.exec(`ROLLBACK TO ${name}`);db.exec(`RELEASE ${name}`);throw error;}
  };
  tx(()=>{
    db.exec('CREATE TABLE IF NOT EXISTS household_care_cycle_meta (id INTEGER PRIMARY KEY CHECK(id=1),version INTEGER NOT NULL)');
    const v=db.prepare('SELECT version FROM household_care_cycle_meta WHERE id=1').get()?.version;
    if(v!==undefined&&v!==1)throw fail('照顾记录数据库版本不受支持',503);
    db.exec(`INSERT OR IGNORE INTO household_care_cycle_meta(id,version) VALUES(1,1);
      CREATE TABLE IF NOT EXISTS household_care_cycles (
        id TEXT PRIMARY KEY, actor_id TEXT NOT NULL, member_id TEXT NOT NULL,
        source_key TEXT NOT NULL, room_id TEXT NOT NULL, state TEXT NOT NULL,
        revision INTEGER NOT NULL, expires_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
        semantic_key TEXT NOT NULL UNIQUE, idempotency_key TEXT UNIQUE, body TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_care_cycle_scope ON household_care_cycles(actor_id,member_id,source_key,room_id,updated_at DESC,id);
      CREATE INDEX IF NOT EXISTS idx_care_cycle_pending ON household_care_cycles(state,updated_at,id);
      CREATE TABLE IF NOT EXISTS household_care_cycle_revisions (
        cycle_id TEXT NOT NULL, revision INTEGER NOT NULL, updated_at INTEGER NOT NULL, body TEXT NOT NULL,
        PRIMARY KEY(cycle_id,revision)
      );`);
  });
  const latest=cycleId=>{const row=db.prepare('SELECT body FROM household_care_cycles WHERE id=?').get(cycleId);return row?JSON.parse(row.body):null;};
  const owns=(row,a)=>row?.actor.id===a.id&&row?.actor.memberId===a.memberId;
  const decorate=row=>{
    if(!row)return null;
    const stale=row.expiresAt<=now(),inactive=['verified','uncertain','replan-required','cancelled','expired'].includes(row.state);
    return {...row,current:!stale&&!inactive,validity:stale&&!inactive?'expired':inactive?'historical':'current',executable:false};
  };
  function append(row) {
    const body=JSON.stringify(row);
    if(Buffer.byteLength(body)>16384)throw fail('照顾记录超限',413);
    db.prepare('INSERT INTO household_care_cycle_revisions(cycle_id,revision,updated_at,body) VALUES(?,?,?,?)').run(row.id,row.revision,row.updatedAt,body);
    db.prepare('UPDATE household_care_cycles SET state=?,revision=?,expires_at=?,updated_at=?,body=? WHERE id=?').run(row.state,row.revision,row.expiresAt,row.updatedAt,body,row.id);
    return decorate(row);
  }
  function create(input={}) {
    exact(input,['actor','sourceKey','layoutRevision','roomId','spaceId','planId','contextId','expiresAt','description','idempotencyKey','binding'],'照顾记录');
    const a=actor(input.actor),sourceKey=text(input.sourceKey,'来源'),roomId=id(input.roomId,'房间'),spaceId=id(input.spaceId,'空间'),
      planId=id(input.planId,'计划编号'),contextId=id(input.contextId,'上下文编号'),layoutRevision=integer(input.layoutRevision,'布局版本');
    const at=integer(now(),'当前时间',1),expiresAt=integer(input.expiresAt,'计划有效期',1);
    if(expiresAt<=at||expiresAt>at+600000)throw fail('照顾计划已过期或有效期超限',409);
    const desc=description(input.description,roomId,spaceId,at),bound=binding(input.binding);
    if(desc.expiresAt!==expiresAt)throw fail('计划描述有效期不一致');
    const semantic=digest([a,sourceKey,roomId,spaceId,planId,contextId,layoutRevision,expiresAt,bound||null]);
    const idem=input.idempotencyKey===undefined?null:digest([a,sourceKey,id(input.idempotencyKey,'幂等编号')]);
    return tx(()=>{
      if(idem){const old=db.prepare('SELECT semantic_key,body FROM household_care_cycles WHERE idempotency_key=?').get(idem);
        if(old){if(old.semantic_key!==semantic)throw fail('同一请求不能绑定另一份计划',409);return decorate(JSON.parse(old.body));}}
      const old=db.prepare('SELECT body FROM household_care_cycles WHERE semantic_key=?').get(semantic);
      if(old)return decorate(JSON.parse(old.body));
      // Expiry is a material lifecycle transition. Do not let abandoned idle
      // previews consume the bounded pending queue or hide newer work.
      for(const expired of db.prepare("SELECT body FROM household_care_cycles WHERE state IN ('proposed','waiting','blocked') AND expires_at<=?").all(at)) {
        const prior=JSON.parse(expired.body);
        append({...prior,state:'expired',reason:'旧计划依据已过期，需要重新读取当前情境',revision:prior.revision+1,updatedAt:at});
      }
      const activeCount=Number(db.prepare(`SELECT COUNT(*) AS n FROM household_care_cycles WHERE state IN (${ACTIVE.map(()=>'?').join(',')})`).get(...ACTIVE).n);
      if(activeCount>=100)throw fail('待核对照顾记录较多，请先处理已有记录',503);
      if(Number(db.prepare('SELECT COUNT(*) AS n FROM household_care_cycles').get().n)>=10000)throw fail('照顾记录达到保留上限',503);
      const state=desc.judgment.status==='unavailable'?'blocked':desc.judgment.status==='supported'&&desc.steps.some(s=>s.kind==='delegate-authorized')?'proposed':'waiting';
      const row={id:randomUUID(),actor:a,sourceKey,layoutRevision,roomId,spaceId,planId,contextId,expiresAt,description:desc,
        ...(bound?{binding:bound}:{}),createdAt:at,updatedAt:at,revision:1,state,reason:desc.judgment.summary,executable:false};
      db.prepare('INSERT INTO household_care_cycles(id,actor_id,member_id,source_key,room_id,state,revision,expires_at,updated_at,semantic_key,idempotency_key,body) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)')
        .run(row.id,a.id,a.memberId,sourceKey,roomId,state,1,expiresAt,at,semantic,idem,JSON.stringify(row));
      db.prepare('INSERT INTO household_care_cycle_revisions(cycle_id,revision,updated_at,body) VALUES(?,?,?,?)').run(row.id,1,at,JSON.stringify(row));
      return decorate(row);
    });
  }
  function transition(input={}) {
    exact(input,['id','actor','expectedRevision','state','reason','runId','result','expectedSourceKey'],'状态更新');
    const cycleId=id(input.id,'照顾记录编号'),a=actor(input.actor),revision=integer(input.expectedRevision,'记录版本',1),state=input.state;
    if(!STATES.has(state))throw fail('照顾状态无效');
    const reason=text(input.reason,'更新说明',300),runId=input.runId===undefined?undefined:id(input.runId,'运行编号'),outcome=result(input.result);
    return tx(()=>{
      const old=latest(cycleId);
      if(!owns(old,a))throw fail('照顾记录不存在',404);
      if(input.expectedSourceKey!==undefined&&text(input.expectedSourceKey,'来源')!==old.sourceKey)throw fail('照顾来源已变化',409);
      if(old.revision!==revision)throw fail('照顾记录已变化，请重新读取',409);
      if(!GRAPH[old.state]?.includes(state))throw fail('此状态不能直接转换，请重新核对计划',409);
      if(state==='submitted'&&(old.expiresAt<=now()||!old.binding))throw fail('当前计划未绑定有效的已有授权',409);
      if(old.runId&&runId&&old.runId!==runId)throw fail('不能替换已有运行编号',409);
      const currentRun=old.runId||runId;
      if(['verifying','verified'].includes(state)&&(!currentRun||!old.binding))throw fail('缺少可核对的原运行绑定',409);
      if(state==='verified'&&outcome?.verified!==true)throw fail('缺少已验证的原运行结果',409);
      if(state!=='verified'&&outcome?.verified===true)throw fail('结果与照顾状态不一致',409);
      if(old.state==='submitted'&&state==='blocked'&&outcome?.deviceAction!==false)throw fail('提交后尚不能确认设备未执行',409);
      return append({...old,state,reason,revision:old.revision+1,updatedAt:integer(now(),'更新时间',1),
        ...(currentRun?{runId:currentRun}:{}),...(outcome?{result:outcome}:{})});
    });
  }
  function get({id:cycleId,actor:inputActor,sourceKey}={}) {
    id(cycleId,'照顾记录编号');const a=actor(inputActor),row=latest(cycleId);
    if(sourceKey!==undefined)text(sourceKey,'来源');
    return owns(row,a)&&(sourceKey===undefined||sourceKey===row.sourceKey)?decorate(row):null;
  }
  function list({actor:inputActor,roomId,sourceKey,limit=10}={}) {
    const a=actor(inputActor);id(roomId,'房间');text(sourceKey,'来源');integer(limit,'查询数量',1);if(limit>20)throw fail('查询数量超限');
    return db.prepare('SELECT body FROM household_care_cycles WHERE actor_id=? AND member_id=? AND room_id=? AND source_key=? ORDER BY updated_at DESC,id LIMIT ?')
      .all(a.id,a.memberId,roomId,sourceKey,limit).map(row=>decorate(JSON.parse(row.body)));
  }
  function pending({limit=100}={}) {
    integer(limit,'查询数量',1);if(limit>100)throw fail('查询数量超限');
    return db.prepare(`SELECT body FROM household_care_cycles WHERE state IN (${ACTIVE.map(()=>'?').join(',')}) ORDER BY updated_at,id LIMIT ?`)
      .all(...ACTIVE,limit).map(row=>JSON.parse(row.body));
  }
  function recover() {
    return tx(()=>{
      let count=0;
      for(const row of pending()){
        if(row.state==='uncertain')continue;
        const inflight=['submitted','verifying'].includes(row.state);
        transition({id:row.id,actor:row.actor,expectedRevision:row.revision,state:inflight?'uncertain':row.expiresAt<=now()?'expired':'replan-required',
          reason:inflight?'服务重启，原执行结果待核对；不会自动重试':'服务重启，旧计划需依据当前情境重新生成',result:inflight?{verified:false,status:'uncertain'}:undefined});count++;
      }
      return {recovered:count};
    });
  }
  function prune(at=now(),days=30) {
    integer(at,'清理时间',1);if(!Number.isFinite(days)||days<1||days>3650)throw fail('保留期限无效');
    return tx(()=>{
      db.prepare("DELETE FROM household_care_cycles WHERE updated_at<? AND state NOT IN ('submitted','verifying','uncertain')").run(at-days*86400000);
      db.prepare('DELETE FROM household_care_cycle_revisions WHERE cycle_id NOT IN (SELECT id FROM household_care_cycles)').run();
    });
  }
  return {create,transition,get,list,pending,recover,prune};
}
module.exports={createCareCycleStore};
