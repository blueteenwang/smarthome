// Local, read-only question interpretation. No model or device dependency.
const DAY = 86400000, OFFSET = 8 * 3600000;
const clean = (value, max=160) => typeof value === 'string' ? value.replace(/[\u0000-\u001f\u007f]/g,' ').trim().slice(0,max) : '';
const KINDS = ['current','presence','timeline','device','evidence','incident'];
const CATEGORIES = ['all','presence','devices','environment'];
function problem(message, status=400) { return Object.assign(Error(message), {status}); }
function localParts(at) { const d=new Date(at+OFFSET);return {year:d.getUTCFullYear(),month:d.getUTCMonth()+1,day:d.getUTCDate()}; }
function dayStart(year,month,day) {
  const at=Date.UTC(year,month-1,day)-OFFSET, p=localParts(at);
  return p.year===year&&p.month===month&&p.day===day?at:null;
}
function page(input) {
  if(input===undefined)return {limit:20};
  if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).some(k=>!['limit','cursor'].includes(k)))throw problem('分页参数无效');
  const limit=input.limit===undefined?20:input.limit;
  if(!Number.isInteger(limit)||limit<1||limit>80||input.cursor!==undefined&&(typeof input.cursor!=='string'||input.cursor.length>768||!input.cursor))throw problem('分页参数无效');
  return {limit,...(input.cursor?{cursor:input.cursor}:{})};
}
function finish(query, now, assumptions=[]) {
  const category=query.category===undefined?'all':query.category;
  if(!KINDS.includes(query.kind)||!CATEGORIES.includes(category))throw problem('查询类别无效');
  const pagination=page(query.page);
  if(query.kind==='current'&&pagination.cursor)throw problem('当前状态请重新读取，不能翻阅旧快照');
  const since=query.since===undefined&&query.kind==='current'?Math.max(1,now-DAY):query.since;
  const until=query.until===undefined&&query.kind==='current'?now:query.until;
  if(!Number.isSafeInteger(since)||!Number.isSafeInteger(until)||since<=0||until<since||until>now||until-since>31*DAY)throw problem('请选择不超过31天且已发生的查询范围');
  if(query.entityId!==undefined&&(typeof query.entityId!=='string'||!/^[a-z0-9_]+\.[a-z0-9_]+$/.test(query.entityId)))throw problem('设备标识无效');
  if(query.eventId!==undefined&&(typeof query.eventId!=='string'||!query.eventId||query.eventId.length>160||/[\u0000-\u001f\u007f]/.test(query.eventId)))throw problem('证据标识无效');
  if(query.kind==='device'&&!query.entityId)return {clarification:'请选择该空间中的一个设备，再查询设备历史'};
  if(query.kind==='evidence'&&!query.eventId)return {clarification:'请从查询结果选择一条证据记录'};
  return {...query,since,until,category,page:pagination,timeZone:'Asia/Shanghai',assumptions};
}
function interpretHouseholdQuestion({question,query,roomId,rooms=[],devices=[],now=Date.now()}={}) {
  const assumptions=[];
  if(query!==undefined) {
    if(!query||typeof query!=='object'||Array.isArray(query)||Object.keys(query).some(key=>!['kind','since','until','roomId','subject','category','entityId','eventId','page'].includes(key)))throw problem('历史查询参数无效');
    if(query.roomId!==undefined&&typeof query.roomId!=='string')throw problem('查询空间无效');
    if(roomId&&query.roomId&&roomId!==query.roomId)throw problem('查询空间不一致');
    return finish({...query,roomId:query.roomId||roomId||null,subject:clean(query.subject,64)},now,assumptions);
  }
  if(typeof question!=='string'||!question.trim()||question.length>500)throw problem('请输入500字以内的历史问题');
  const value=clean(question,500);
  let kind=/打破|打碎|损坏|摔碎|弄坏|花瓶|事故|异常/.test(value)?'incident':/谁|哪个人|什么人/.test(value)?'presence':/现在|当前|此刻/.test(value)?'current':'timeline';
  const named=rooms.filter(room=>clean(room.name)&&value.includes(clean(room.name)));
  const unique=[...new Set(named.map(room=>room.id))];
  if(unique.length>1)return {clarification:'请分别查询一个空间，或不指定空间查看家庭时间线'};
  if(roomId&&unique.length&&roomId!==unique[0])return {clarification:'问题中的空间与当前选择不同，请切换空间后重试'};
  const selected=unique[0]||roomId||null;
  if(rooms.length&&!unique.length&&/(书房|客厅|卧室|厨房|餐厅|卫生间|浴室|阳台|玄关|储物间|地下室)/.test(value))return {clarification:'未能唯一匹配问题中的空间，请使用已保存的空间名称'};
  if(!unique.length&&selected){const room=rooms.find(row=>row.id===selected);if(room)assumptions.push(`按当前选择的${clean(room.name,64)||'空间'}查询`);}
  const namedDevices=devices.filter(row=>row.name&&value.includes(row.name));
  const matched=[...new Set(namedDevices.map(row=>row.entityId))];
  if(matched.length>1)return {clarification:'问题匹配到多个设备，请选择其中一个设备'};
  const entityId=matched[0];if(entityId&&kind==='timeline')kind='device';
  const category=kind==='presence'?'presence':/温度|湿度|照度|环境/.test(value)?'environment':'all';
  if(kind==='current')return finish({kind,roomId:selected,category,...(entityId?{entityId}:{})},now,assumptions);
  const relative=value.match(/(?:最近|过去|近)\s*(半|\d+)\s*(分钟|小时|天)/);
  let recentMs;
  if(relative){const n=relative[1]==='半'?.5:Number(relative[1]);recentMs=n*(relative[2]==='分钟'?60000:relative[2]==='小时'?3600000:DAY);if(!Number.isFinite(recentMs)||recentMs<=0||recentMs>31*DAY)throw problem('请选择不超过31天且已发生的查询范围');}
  if(/刚才/.test(value)){recentMs=5*60000;assumptions.push('“刚才”按过去5分钟查询');}
  if(recentMs)return finish({kind,since:Math.max(1,now-recentMs),until:now,roomId:selected,category,...(entityId?{entityId}:{})},now,assumptions);
  const current=localParts(now), today=dayStart(current.year,current.month,current.day);
  let start;
  const dates=[...value.matchAll(/(?:(\d{4})[年\-/])?(\d{1,2})[月\-/](\d{1,2})(?:日|号)?/g)];
  if(dates.length>1)return {clarification:'请使用一个日期，或通过明确的起止时间查询'};
  if(dates.length) {
    const date=dates[0],month=Number(date[2]),day=Number(date[3]);let year=date[1]?Number(date[1]):current.year;
    start=dayStart(year,month,day);if(start===null)return {clarification:'日期无效，请核对年月日'};
    if(!date[1]&&start>now){year--;start=dayStart(year,month,day);}
    if(start===null)return {clarification:'请补充具体年份'};
    if(!date[1])assumptions.push(`未指定年份，按最近已发生的日期 ${year}年${month}月${day}日 查询`);
  } else if(/前天/.test(value))start=today-2*DAY;
  else if(/昨天|昨日|昨晚/.test(value))start=today-DAY;
  else if(/今天|今日/.test(value))start=today;
  else if(/最近|近期/.test(value)){start=Math.max(1,now-DAY);assumptions.push('“最近”按过去24小时查询');}
  else return {clarification:'请补充时间，例如“现在状态”“最近半小时发生了什么”或“昨天这里有谁”'};
  if(start>now)return {clarification:'该日期尚未发生，请查询已发生的时间'};
  let until=Math.min(start+DAY-1,now),since=start;
  if(/昨晚/.test(value)){since=start+18*3600000;assumptions.push('“昨晚”按昨天18:00至24:00查询');}
  const clock=value.match(/(?:[日号]\s*|今天|昨天|前天|今日|昨日)\s*(\d{1,2})[:点时](?:(\d{1,2})分?)?/);
  if(clock){const hour=Number(clock[1]),minute=Number(clock[2]||0);if(hour>23||minute>59)return {clarification:'时间无效，请使用24小时制'};since=start+hour*3600000+minute*60000;until=Math.min(since+60000-1,now);if(since>now)return {clarification:'该时间尚未发生'};assumptions.push('指定时刻按该分钟内的已记录观察查询，不将此前在场推断为持续在场');}
  // Explicit historical dates may be outside retention; report that gap rather than discard the question.
  return {kind,since,until,roomId:selected,category,page:{limit:20},...(entityId?{entityId}:{}),subject:kind==='incident'&&/花瓶/.test(value)?'花瓶':'',timeZone:'Asia/Shanghai',assumptions};
}
function confirmedIdentity(event) {
  const p=event?.payload||{};
  return event?.type==='person.identity.observed'&&p.identityStatus==='confirmed'&&p.verified===true&&p.consentGranted===true&&p.ambiguous!==true&&['manual','face'].includes(p.method)&&typeof(p.memberId||p.personId||event.personId)==='string';
}
module.exports={interpretHouseholdQuestion,confirmedIdentity,clean,DAY};
