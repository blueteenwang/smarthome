// Local read-only queries. Household content is never passed to product analytics.
const DAY = 86400000;
const text = (value, max = 1200) => typeof value === 'string' ? value.slice(0, max) : '';
const zone = {timeZone:'Asia/Shanghai',hour12:false};
const dateLabel = value => Number.isFinite(value) ? new Date(value).toLocaleString('zh-CN',zone) : '时间未记录';
export function memoryTimeRange(range, now = Date.now(), custom = {}) {
  if (!Number.isSafeInteger(now) || now <= 0) throw Error('当前时间不可用，请检查设备时间。');
  const d = new Date(now + 8 * 3600000);
  const today = Date.UTC(d.getUTCFullYear(),d.getUTCMonth(),d.getUTCDate()) - 8 * 3600000;
  let since, until = now;
  if (range === '30m') since = now - 30 * 60000;
  else if (range === 'today') since = today;
  else if (range === 'yesterday') { since = today - DAY; until = today - 1; }
  else if (range === 'custom') {
    // datetime-local fields intentionally represent household time (Asia/Shanghai).
    const parse = value => {
      if(!/^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(value || ''))return NaN;
      const at=Date.parse(value+':00+08:00');
      return Number.isFinite(at)&&new Date(at+8*3600000).toISOString().slice(0,16)===value?at:NaN;
    };
    since = parse(custom.since); until = parse(custom.until);
  } else throw Error('请选择时间范围。');
  if (!Number.isSafeInteger(since) || !Number.isSafeInteger(until) || since <= 0 || until < since || until > now || until - since > 31 * DAY)
    throw Error('请选择已发生且不超过31天的起止时间。');
  return {since,until};
}
export function memoryDevices(owner) {
  const scope = owner.basisScope?.();
  const room = owner.state?.rooms?.find(row => row.id === scope?.roomId);
  const seen = new Set();
  return (room?.devices || []).flatMap(row => {
    const id = row?.entityId;
    if (typeof id !== 'string' || !id || id.length > 160 || seen.has(id)) return [];
    seen.add(id); return [{id,name:text(row.name,100) || '未命名设备'}];
  });
}
export function memoryObservationText(row, now = Date.now()) {
  const source = typeof row?.source === 'string' ? row.source : row?.source?.adapter;
  const labels = {ha:'设备回报',camera:'摄像头',manual:'人工确认',system:'系统记录','camera-local':'本地摄像头','local-identity':'经同意的本地身份观察',presence:'存在传感器',motion:'移动传感器'};
  const freshness = row?.freshness?.status || row?.freshness;
  const expiry = Number.isFinite(row?.evidenceExpiresAt) ? row.evidenceExpiresAt : row?.expiresAt;
  const expired = freshness === 'expired' || freshness === 'stale' || Number.isFinite(expiry) && expiry <= now;
  return [dateLabel(row?.occurredAt),labels[source] || '来源未记录',expired ? '已过当前有效期，作为历史记录' : freshness==='unavailable'?'当前不可用':freshness==='unknown'?'当前有效性待确认':'',
    Number.isFinite(row?.receivedAt) && row.receivedAt !== row.occurredAt ? '接收于 ' + dateLabel(row.receivedAt) : ''].filter(Boolean).join(' · ');
}
function accepted(value) {
  return value?.schemaVersion === 1 && value.executable === false && Array.isArray(value.observations) && Array.isArray(value.inferences) && Array.isArray(value.gaps);
}
function mergeRows(old, next, key) {
  const seen = new Set();
  return [...old,...next].filter(row => {const id=key(row);if (seen.has(id)) return false;seen.add(id);return true;});
}
export class HouseholdMemoryQuery {
  constructor({api,key,allowed,onChange=()=>{}}) {
    this.api=api;this.key=key;this.allowed=allowed;this.onChange=onChange;this.sequence=0;this.message='';this.result=null;
  }
  reset(message='') {
    this.sequence++;this.controller?.abort();this.controller=null;this.loading=false;this.result=null;this.query=null;this.back=null;this.lastRequest=null;this.readKey=null;this.message=message;this.onChange();
  }
  sync(signature) {
    if (this.readKey && (this.readKey !== this.key() || !this.allowed())) this.reset('空间、账号或可用状态已变化，请重新查询。');
    else if (this.query?.kind === 'current' && this.signature && signature && this.signature !== signature) this.reset('当前状态已变化，请重新读取。');
    this.signature=signature;
  }
  async run(query, {append=false,evidence=false,retry=false}={}) {
    if (this.loading || !this.allowed()) return false;
    const next=JSON.parse(JSON.stringify(query));
    if (evidence && !this.back) this.back={query:this.query,result:this.result,key:this.key(),message:this.message,signature:this.signature};
    if (!append && !evidence && !retry) this.back=null;
    const previous=this.result,sequence=++this.sequence,key=this.key(),signature=this.signature;
    this.controller?.abort();this.controller=new AbortController();this.loading=true;this.readKey=key;
    this.query=next;this.lastRequest={query:next,append,evidence};this.message=append?'正在读取更多记录…':'正在本地查询…';
    if (!append) this.result=null;
    this.onChange();
    try {
      const value=await this.api(next,this.controller.signal);
      if(sequence!==this.sequence || key!==this.key() || !this.allowed() || next.kind==='current' && signature!==this.signature) return false;
      if(!accepted(value)) throw Error('查询结果不可用，请重新读取。');
      this.result=append && previous ? {...value,
        observations:mergeRows(previous.observations,value.observations,row=>row.id || JSON.stringify([row.type,row.occurredAt,row.summary])),
        inferences:mergeRows(previous.inferences,value.inferences,row=>JSON.stringify([row.id,row.revision,row.occurredAt])),
        gaps:mergeRows(previous.gaps,value.gaps,row=>JSON.stringify([row.code,row.label]))} : value;
      if (this.result.observations.length>200) {
        this.result={...this.result,observations:this.result.observations.slice(0,200),page:{...this.result.page,hasMore:false,nextCursor:null},gaps:[...this.result.gaps,{code:'display-limit',label:'本次展示已达200条，请缩小查询范围查看其余记录。'}]};
      }
      this.message=value.status==='needs-clarification'?'请补充查询范围。':next.kind==='current'?'已读取当前有效状态；未知项保留待确认。':next.kind==='evidence'?'已核对所选记录的依据。':'已读取本地历史；没有记录不代表未发生。';
      return true;
    } catch (error) {
      if(sequence!==this.sequence || key!==this.key()) return false;
      if(error.name!=='AbortError') this.message=text(error.message) || '查询失败，请重试。';
      return false;
    } finally {
      if(sequence===this.sequence){this.loading=false;this.controller=null;this.onChange();}
    }
  }
  retry(){if(this.lastRequest)return this.run(this.lastRequest.query,{...this.lastRequest,retry:true});}
  more(){if(this.result?.page?.hasMore && this.result.page.nextCursor && this.query?.kind!=='current')return this.run({...this.query,page:{limit:20,cursor:this.result.page.nextCursor}},{append:true});}
  restore(){const back=this.back;if(!back||back.key!==this.key()||!this.allowed()){this.reset('空间或账号已变化，请重新查询。');return;}
    if(back.query?.kind==='current'&&back.signature!==this.signature){this.reset('当前状态已变化，请重新读取。');return;}
    this.sequence++;this.controller?.abort();this.controller=null;this.loading=false;this.query=back.query;this.result=back.result;this.message=back.message;this.back=null;this.lastRequest=null;this.onChange();}
}
export class HouseholdMemoryView {
  constructor(assistant) {
    this.assistant=assistant;this.owner=assistant.owner;
    const doc=assistant.host.ownerDocument;
    this.host=doc.createElement('section');this.host.className='hc-memory';
    this.host.innerHTML='<h5>空间记忆</h5><div class="hc-memory-quick"><button type="button" data-hm-current>当前状态</button><button type="button" data-hm-recent>最近变化</button></div><div class="hc-memory-filters"><label>时间范围<select data-hm-range><option value="30m">最近30分钟</option><option value="today">今天</option><option value="yesterday">昨天</option><option value="custom">自定义时间</option></select></label><label>内容<select data-hm-category><option value="all">全部</option><option value="presence">人员与存在</option><option value="devices">设备</option><option value="environment">环境</option></select></label><label data-hm-device-label hidden>设备<select data-hm-device><option value="">全部设备</option></select></label></div><div class="hc-memory-custom" data-hm-custom hidden><label>开始时间<input type="datetime-local" data-hm-since></label><label>结束时间<input type="datetime-local" data-hm-until></label><p class="muted">按家庭时间（北京时间），最多31天。</p></div><p data-hm-status role="status" aria-live="polite"></p><div class="hc-memory-actions"><button type="button" data-hm-cancel hidden>取消查询</button><button type="button" data-hm-retry hidden>重试查询</button><button type="button" data-hm-back hidden>返回记录</button></div><div data-hm-result role="region" aria-label="空间记忆查询结果" tabindex="-1" aria-busy="false"></div><button type="button" data-hm-more hidden>加载更多记录</button>';
    assistant.host.insertBefore(this.host,assistant.q('[data-ha-form]'));
    this.q=selector=>this.host.querySelector(selector);
    this.model=new HouseholdMemoryQuery({key:()=>assistant.key(),allowed:()=>assistant.allowed(),onChange:()=>this.render(),api:(query,signal)=>{
      const scope=this.owner.basisScope();
      if(!scope)throw Error('请选择已保存并关联的空间。');
      return this.owner.app.api('/api/home3d/history-query',{method:'POST',signal,body:JSON.stringify({roomId:scope.roomId,query})});
    }});
    this.q('[data-hm-current]').onclick=()=>this.submit('current');
    this.q('[data-hm-recent]').onclick=()=>this.submit('timeline');
    this.q('[data-hm-cancel]').onclick=()=>this.model.reset('已取消查询，筛选条件保留。');
    this.q('[data-hm-retry]').onclick=()=>this.model.retry();
    this.q('[data-hm-back]').onclick=()=>this.model.restore();
    this.q('[data-hm-more]').onclick=()=>this.model.more();
    for(const field of ['range','category','device','since','until'])this.q('[data-hm-'+field+']').onchange=()=>{this.model.reset('筛选已变化，请重新查询。');this.render();};
    this.render();
  }
  sync(signature){
    const key=this.assistant.key();
    if(this.scopeKey!==key){this.scopeKey=key;this.q('[data-hm-device]').value='';this.deviceSignature=null;}
    this.model.sync(signature);this.render();
  }
  reset(){this.model.reset();}
  devices() {
    const rows=memoryDevices(this.owner),signature=JSON.stringify(rows);
    if(signature!==this.deviceSignature){
      this.deviceSignature=signature;const select=this.q('[data-hm-device]'),selected=select.value;
      select.replaceChildren();
      for(const row of [{id:'',name:'全部设备'},...rows]){const option=this.host.ownerDocument.createElement('option');option.value=row.id;option.textContent=row.name;select.append(option);}
      select.value=rows.some(row=>row.id===selected)?selected:'';
      if(selected && !select.value)this.model.reset('所选设备归属已变化，请重新查询。');
    }
    return rows;
  }
  submit(kind) {
    if(!this.assistant.allowed() || this.model.loading)return;
    try {
      const category=this.q('[data-hm-category]').value,query={kind,category,page:{limit:20}};
      if(kind!=='current')Object.assign(query,memoryTimeRange(this.q('[data-hm-range]').value,Date.now(),{since:this.q('[data-hm-since]').value,until:this.q('[data-hm-until]').value}));
      const entityId=this.q('[data-hm-device]').value;
      if(category==='devices' && entityId){if(!this.devices().some(row=>row.id===entityId))throw Error('设备归属已变化，请重新选择。');query.entityId=entityId;if(kind!=='current')query.kind='device';}
      return this.model.run(query);
    }catch(error){this.model.message=text(error.message);this.render();}
  }
  evidence(row) {
    const eventId=(row.evidenceRefs||[]).find(id=>typeof id==='string'&&id&&id.length<=160);
    if(!eventId)return;
    const current=this.model.query||{},at=Date.now(),eventAt=Number.isSafeInteger(row.occurredAt)?Math.min(at,row.occurredAt):at;
    const query={kind:'evidence',eventId,since:Number.isSafeInteger(current.since)?current.since:Math.max(1,eventAt-1),until:Number.isSafeInteger(current.until)?current.until:eventAt,page:{limit:20}};
    this.model.run(query,{evidence:true});
  }
  renderRows(container,heading,rows,kind) {
    if(!rows.length)return;
    const doc=this.host.ownerDocument,title=doc.createElement('h6'),list=doc.createElement('ol');title.textContent=heading;container.append(title,list);
    for(const row of rows){
      const item=doc.createElement('li'),body=doc.createElement('p'),metadata=doc.createElement('p');
      body.textContent=text(row.summary)||'记录内容待确认';metadata.className='hc-memory-metadata';metadata.textContent=memoryObservationText(row);
      const entityId=row.entityId||row.details?.entityId,device=memoryDevices(this.owner).find(item=>item.id===entityId);
      if(device&&row.type!=='device.current')metadata.textContent+=' · 关联设备（当前名称）：'+device.name;
      item.append(body,metadata);item.dataset.memoryKind=kind;
      if((row.evidenceRefs||[]).some(id=>typeof id==='string'&&id&&id.length<=160)){
        const button=doc.createElement('button');button.type='button';button.textContent='查看依据';button.disabled=this.model.loading;button.onclick=()=>this.evidence(row);item.append(button);
      }
      list.append(item);
    }
  }
  render() {
    if(!this.model)return;
    const available=this.assistant.allowed(),loading=this.model.loading;this.devices();
    const category=this.q('[data-hm-category]').value;
    this.q('[data-hm-custom]').hidden=this.q('[data-hm-range]').value!=='custom';
    this.q('[data-hm-device-label]').hidden=category!=='devices';
    for(const field of ['current','recent','range','category','device','since','until'])this.q('[data-hm-'+field+']').disabled=loading||!available;
    this.q('[data-hm-cancel]').hidden=!loading;
    this.q('[data-hm-retry]').hidden=loading||!this.model.lastRequest||Boolean(this.model.result);this.q('[data-hm-retry]').disabled=!available;
    this.q('[data-hm-back]').hidden=!this.model.back;this.q('[data-hm-back]').disabled=!available;
    this.q('[data-hm-status]').textContent=this.model.message||(!available?'请选择已保存且已关联的空间，再读取记忆。':'按需查询本机记录，不操作设备。');
    const value=this.model.result;
    this.q('[data-hm-more]').hidden=!value?.page?.hasMore||!value.page.nextCursor||this.model.query?.kind==='current';this.q('[data-hm-more]').disabled=loading||!available;
    if(this.renderedResult===value&&this.renderedLoading===loading)return;
    this.renderedResult=value;this.renderedLoading=loading;
    const result=this.q('[data-hm-result]');result.setAttribute('aria-busy',loading?'true':'false');result.replaceChildren();result.tabIndex=value?0:-1;
    if(value){
      const doc=this.host.ownerDocument,answer=doc.createElement('p');answer.textContent=text(value.answer)||'已读取记录。';result.append(answer);
      if(this.model.query?.kind!=='current' && Number.isFinite(value.interpretation?.since) && Number.isFinite(value.interpretation?.until)){
        const range=doc.createElement('p');range.className='hc-memory-metadata';range.textContent=dateLabel(value.interpretation.since)+' — '+dateLabel(value.interpretation.until);result.append(range);
      }
      this.renderRows(result,'观察与回报',value.observations.filter(row=>row.kind!=='inferred'),'observed');
      this.renderRows(result,'推断（需要结合依据）',[...value.observations.filter(row=>row.kind==='inferred'),...value.inferences],'inferred');
      if(value.gaps.length){const list=doc.createElement('ul');list.className='hc-memory-gaps';for(const gap of value.gaps){const item=doc.createElement('li');item.textContent=text(gap.label)||'部分依据不可用。';list.append(item);}result.append(list);}
    }
    this.q('[data-hm-more]').hidden=!value?.page?.hasMore||!value.page.nextCursor||this.model.query?.kind==='current';this.q('[data-hm-more]').disabled=loading||!available;
  }
}
