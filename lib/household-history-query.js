// Local, read-only question interpretation. No model or device dependency.
const DAY = 86400000, OFFSET = 8 * 3600000;
const clean = (value, max=160) => typeof value === 'string' ? value.replace(/[\u0000-\u001f\u007f]/g,' ').trim().slice(0,max) : '';
function problem(message, status=400) { return Object.assign(Error(message), {status}); }
function localParts(at) { const d=new Date(at+OFFSET);return {year:d.getUTCFullYear(),month:d.getUTCMonth()+1,day:d.getUTCDate()}; }
function dayStart(year,month,day) {
  const at=Date.UTC(year,month-1,day)-OFFSET, p=localParts(at);
  return p.year===year&&p.month===month&&p.day===day?at:null;
}
function interpretHouseholdQuestion({question,query,roomId,rooms=[],now=Date.now()}={}) {
  const assumptions=[];
  if (query!==undefined) {
    if(!query||typeof query!=='object'||Array.isArray(query)||Object.keys(query).some(key=>!['kind','since','until','roomId','subject'].includes(key)))throw problem('历史查询参数无效');
    if(!['presence','timeline','incident'].includes(query.kind)||!Number.isSafeInteger(query.since)||!Number.isSafeInteger(query.until)||query.since<=0||query.until<query.since||query.until>now||query.until-query.since>31*DAY)throw problem('请选择不超过31天且已发生的查询范围');
    if(query.roomId!==undefined&&typeof query.roomId!=='string')throw problem('查询空间无效');
    if(roomId&&query.roomId&&roomId!==query.roomId)throw problem('查询空间不一致');
    return {kind:query.kind,since:query.since,until:query.until,roomId:query.roomId||roomId||null,subject:clean(query.subject,64),timeZone:'Asia/Shanghai',assumptions};
  }
  if(typeof question!=='string'||!question.trim()||question.length>500)throw problem('请输入500字以内的历史问题');
  const value=clean(question,500), kind=/打破|打碎|损坏|摔碎|弄坏|花瓶|事故|异常/.test(value)?'incident':/谁|哪个人|什么人/.test(value)?'presence':'timeline';
  const named=rooms.filter(room=>clean(room.name)&&value.includes(clean(room.name)));
  const unique=[...new Set(named.map(room=>room.id))];
  if(unique.length>1)return {clarification:'请分别查询一个空间，或不指定空间查看家庭时间线'};
  if(roomId&&unique.length&&roomId!==unique[0])return {clarification:'问题中的空间与当前选择不同，请切换空间后重试'};
  const selected=unique[0]||roomId||null;
  if(rooms.length&&!unique.length&&/(书房|客厅|卧室|厨房|餐厅|卫生间|浴室|阳台|玄关|储物间|地下室)/.test(value))return {clarification:'未能唯一匹配问题中的空间，请使用已保存的空间名称'};
  if(!unique.length&&selected){const currentRoom=rooms.find(room=>room.id===selected);if(currentRoom)assumptions.push(`按当前选择的${clean(currentRoom.name,64)||'空间'}查询`);}
  const current=localParts(now), today=dayStart(current.year,current.month,current.day);
  let start;
  const dates=[...value.matchAll(/(?:(\d{4})[年\-/])?(\d{1,2})[月\-/](\d{1,2})(?:日|号)?/g)];
  if(dates.length>1)return {clarification:'请使用一个日期，或通过明确的起止时间查询'};
  if(dates.length) {
    const date=dates[0],month=Number(date[2]),day=Number(date[3]);let year=date[1]?Number(date[1]):current.year;
    start=dayStart(year,month,day);
    if(start===null)return {clarification:'日期无效，请核对年月日'};
    if(!date[1]&&start>now){year--;start=dayStart(year,month,day);}
    if(start===null)return {clarification:'请补充具体年份'};
    if(!date[1])assumptions.push(`未指定年份，按最近已发生的日期 ${year}年${month}月${day}日 查询`);
  } else if(/前天/.test(value))start=today-2*DAY;
  else if(/昨天|昨日/.test(value))start=today-DAY;
  else if(/今天|今日/.test(value))start=today;
  else if(/最近|近期/.test(value)){start=Math.max(1,now-DAY);assumptions.push('“最近”按过去24小时查询');}
  else return {clarification:'请补充日期，例如“今天书房里有谁”或“2026年3月2日书房发生了什么”'};
  if(start>now)return {clarification:'该日期尚未发生，请查询已发生的时间'};
  let until=Math.min(start+DAY-1,now), since=start;
  const clock=value.match(/(?:[日号]\s*|今天|昨天|前天|今日|昨日)\s*(\d{1,2})[:点时](?:(\d{1,2})分?)?/);
  if(clock){const hour=Number(clock[1]),minute=Number(clock[2]||0);if(hour>23||minute>59)return {clarification:'时间无效，请使用24小时制'};since=start+hour*3600000+minute*60000;until=Math.min(since+60000-1,now);if(since>now)return {clarification:'该时间尚未发生'};assumptions.push('指定时刻按该分钟内的已记录观察查询，不将此前在场推断为持续在场');}
  return {kind,since,until,roomId:selected,subject:kind==='incident'&&/花瓶/.test(value)?'花瓶':'',timeZone:'Asia/Shanghai',assumptions};
}
function confirmedIdentity(event) {
  const p=event?.payload||{};
  return event?.type==='person.identity.observed'&&p.identityStatus==='confirmed'&&p.verified===true&&p.consentGranted===true&&p.ambiguous!==true&&['manual','face'].includes(p.method)&&typeof(p.memberId||p.personId||event.personId)==='string';
}
module.exports={interpretHouseholdQuestion,confirmedIdentity,clean,DAY};
