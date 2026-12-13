// Read-only projection. Registry membership and explicit observations own facts.
const missing=new Set(['','unknown','unavailable','none','null']);
const name=d=>String(d?.attributes?.friendly_name||d?.displayName||d?.name||'');
const domain=d=>String(d?.entity_id||'').split('.')[0];
const numeric=value=>['string','number'].includes(typeof value)&&String(value).trim()!==''&&Number.isFinite(Number(value))?Number(value):null;
const diagnostic=d=>['diagnostic','config'].includes(d?.entityCategory||d?.entity_category||d?.attributes?.entity_category)||/故障|诊断|累计|版本|firmware|diagnostic|total|version/i.test(name(d));
function fresh(d,{now,maxAgeMs,ready}){
 const at=d?.stateObservation?.confirmedAt??d?.observationAt;
 return ready&&d?.available!==false&&!missing.has(String(d?.state??'').trim().toLowerCase())&&(!d?.stateObservation||d.stateObservation.status==='fresh')&&Number.isFinite(at)&&at<=now&&now-at<=maxAgeMs;
}
const unique=(members,predicate)=>{const matches=members.filter(predicate);return matches.length===1?matches[0]:null;};
const temperature=d=>domain(d)==='sensor'&&!diagnostic(d)&&(/temperature/i.test(d.attributes?.device_class||'')||/温度|temperature|冷藏室$|冷冻室$/i.test(name(d)));
function temp(d,context){const value=fresh(d,context)?numeric(d.state):null,unit=d?.attributes?.unit_of_measurement||'°C';return value!==null&&['°C','°F','C','F'].includes(unit)?{value,unit}:null;}
const line=(label,value,unit='')=>({label,value:value===null||value===undefined?'--':String(value)+unit});
function membersFor(members,deviceId){return typeof deviceId==='string'&&deviceId?members.filter(d=>d?.deviceId===deviceId&&!diagnostic(d)):[];}
const PHASES=new Map([
 ...['washing','wash','洗涤','洗衣','清洗'].map(v=>[v,'wash']),...['rinsing','rinse','漂洗'].map(v=>[v,'rinse']),
 ...['spinning','spin','脱水'].map(v=>[v,'spin']),...['drying','dry','烘干','干燥'].map(v=>[v,'dry']),
 ...['paused','pause','暂停','已暂停'].map(v=>[v,'paused']),...['idle','standby','off','待机','空闲','关闭'].map(v=>[v,'idle']),
 ...['error','fault','alarm','故障'].map(v=>[v,'error']),
 ...['finished','completed','complete','done','完成','已完成','结束'].map(v=>[v,'finished'])
]);
const phaseLabel={error:'故障',wash:'洗涤',rinse:'漂洗',spin:'脱水',dry:'烘干',paused:'暂停',idle:'待机',finished:'完成'};
function remaining(d,context){
 if(!fresh(d,context))return null;const value=numeric(d.state),unit=String(d.attributes?.unit_of_measurement||'').toLowerCase();
 if(value===null||value<0)return null;
 if(['min','mins','minute','minutes','分钟','分'].includes(unit))return value;
 if(['s','sec','seconds','秒'].includes(unit))return value/60;
 if(['h','hr','hours','小时'].includes(unit))return value*60;
 return null;
}
/** Targets and optimistic operation records are deliberately not accepted. */
export function applianceModelState(kind,{entity=null,members=[],deviceId=null,ready=true,now=Date.now(),maxAgeMs=60000}={}){
 const context={ready,now,maxAgeMs},base={kind,available:false,status:'unknown',lines:[],indicator:'unknown',power:null,doorOpen:null,phase:null,remainingMinutes:null,progress:null,working:false};
 if(kind==='fridge'){
  const rows=membersFor(members,deviceId),cold=unique(rows,d=>temperature(d)&&!/冷冻|freez/i.test(name(d))&&/冷藏|refrigerat|fridge/i.test(name(d))),freeze=unique(rows,d=>temperature(d)&&/冷冻|freez/i.test(name(d)));
  const c=temp(cold,context),f=temp(freeze,context),doors=rows.filter(d=>domain(d)==='binary_sensor'&&(/门|door/i.test(name(d))||d.attributes?.device_class==='door'));
  const knownDoors=doors.filter(d=>fresh(d,context)&&['on','off'].includes(d.state));
  const doorOpen=knownDoors.some(d=>d.state==='on')?true:doors.length&&knownDoors.length===doors.length?false:null;
  const powerRow=unique(rows,d=>domain(d)==='switch'&&/电源|开关机|(?:^|[\s._-])power(?:$|[\s._-])/i.test(name(d))),power=fresh(powerRow,context)&&['on','off'].includes(powerRow.state)?powerRow.state==='on':null;
  const available=Boolean(c||f||knownDoors.length||power!==null),status=doorOpen===true?'open':available?'reported':'unknown';
  return {...base,available,status,power,doorOpen,indicator:doorOpen===true?'warning':power===true?'active':available?'idle':'unknown',lines:[line('冷藏',c?.value,c?.unit),line('冷冻',f?.value,f?.unit),line('电源',power===null?null:power?'ON':'OFF')]};
 }
 if(kind==='washer'||kind==='dryer'){
  const rows=membersFor(members,deviceId).filter(d=>['sensor','binary_sensor'].includes(domain(d))),phaseRow=unique(rows,d=>/阶段|状态|phase|stage|state|status|operation/i.test(name(d)));
  const phase=fresh(phaseRow,context)?PHASES.get(String(phaseRow.state).trim().toLowerCase())||null:null;
  const timeRow=unique(rows,d=>/剩余|remaining/i.test(name(d))),remainingMinutes=remaining(timeRow,context),progressRow=unique(rows,d=>/进度|progress/i.test(name(d))&&d.attributes?.unit_of_measurement==='%');
  const raw=fresh(progressRow,context)?numeric(progressRow.state):null,progress=raw!==null&&raw>=0&&raw<=100?raw:null;
  const working=['wash','rinse','spin','dry'].includes(phase),available=Boolean(phase!==null||remainingMinutes!==null||progress!==null);
  return {...base,available,status:phase||'unknown',phase,remainingMinutes,progress,working,indicator:phase==='error'?'warning':working?'active':phase?'idle':'unknown',lines:[line('阶段',phaseLabel[phase]),line('剩余',remainingMinutes===null?null:Math.ceil(remainingMinutes),'min'),line('进度',progress,'%')]};
 }
 if(kind==='climate'||kind==='tower_ac'){
  const a=entity?.attributes||{},mode=String(entity?.state||'').toLowerCase(),valid=fresh(entity,context)&&domain(entity)==='climate'&&['off','on','cool','heat','heat_cool','auto','dry','fan_only'].includes(mode);
  const current=valid?numeric(a.current_temperature):null,target=valid?numeric(a.temperature):null,unit=['°C','°F','C','F'].includes(a.temperature_unit)?a.temperature_unit:'°C';
  const action=valid?String(a.hvac_action||'').toLowerCase():'',working=valid&&mode!=='off'&&['cooling','heating','drying','fan'].includes(action);
  return {...base,available:valid,status:valid?mode:'unknown',working,indicator:!valid?'unknown':mode==='off'?'idle':'active',lines:[line('模式',valid?({off:'关闭',on:'开启',cool:'制冷',heat:'制热',heat_cool:'冷暖',auto:'自动',dry:'除湿',fan_only:'送风'})[mode]:null),line('设定',target,unit),line('室温',current,unit)]};
 }
 return base;
}
