/* One authoring surface for canonical automation definitions. */
(() => {
  const trackProduct=(name,params)=>{try{globalThis.HomeSenseAnalytics?.track?.(name,params);}catch{}};
  const labels = {off: '停用', suggest: '仅建议', auto: '自动执行'};
  const clone = value => JSON.parse(JSON.stringify(value));
  const node = (tag, text, className) => {
    const element = document.createElement(tag);
    if (text !== undefined) element.textContent = text;
    if (className) element.className = className;
    return element;
  };
  function uuid() {
    if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
    const bytes = crypto.getRandomValues(new Uint8Array(16));
    bytes[6] = (bytes[6] & 15) | 64; bytes[8] = (bytes[8] & 63) | 128;
    const value = [...bytes].map(b => b.toString(16).padStart(2, '0')).join('');
    return value.slice(0,8)+'-'+value.slice(8,12)+'-'+value.slice(12,16)+'-'+value.slice(16,20)+'-'+value.slice(20);
  }
  async function request(path, {method = 'GET', body} = {}) {
    const tracked=['POST','PUT','DELETE'].includes(method)&&path!=='/compile',started=Date.now();
    let analyticsAttempt;try{if(tracked)analyticsAttempt=globalThis.HomeSenseAnalytics?.begin?.('automation',{step:'save',wait_ms:10000});}catch{}
    if(tracked&&!analyticsAttempt)trackProduct('task_start',{task:'automation'});
    let response, data,outcome='uncertain';
    try {
    try {
      response = await fetch('/api/automations' + path, {method,
        signal: typeof AbortSignal !== 'undefined' && AbortSignal.timeout ? AbortSignal.timeout(25000) : undefined, headers: {'Content-Type': 'application/json'}, body: body ? JSON.stringify(body) : undefined});
      data = await response.json();
    } catch { throw Object.assign(Error('连接中断，提交结果尚未确认。请重试同一次提交。'), {uncertain: true}); }
    if(!response.ok)outcome=response.status>=500?'uncertain':'failure';
    if (!response.ok) throw Object.assign(Error(data.error || '请求未完成，请重试'),
      {status: response.status, uncertain: response.status >= 500});
    outcome=data?.ok===false||data?.saved===false?'failure':'success';return data;
    }finally{if(tracked){if(analyticsAttempt){try{if(outcome!=='success')globalThis.HomeSenseAnalytics?.error?.(analyticsAttempt,{error_code:'SAVE_FAILED',severity:'recoverable'});globalThis.HomeSenseAnalytics?.finish?.(analyticsAttempt,{outcome,duration_ms:Date.now()-started});}catch{}}else trackProduct('task_result',{task:'automation',outcome,duration_ms:Date.now()-started});}}
  }
  function create({mount, onHistory = () => {}, learningApi = null}) {
    let definitions = [], options = null, current = null, loading = false, learning = null;
    const drafts = new Map(), deletions = new Map(), modeRequests = new Map();
    const status = node('p', '', 'aw-muted'); status.setAttribute('role', 'status');
    const list = node('div', undefined, 'aw-list');
    const toolbar = node('div', undefined, 'aw-toolbar');
    const intro = node('p', '默认仅建议，授权后执行。');
    const migrationNote = node('p', '', 'aw-migration-note'); migrationNote.hidden = true;
    const refresh = button('刷新列表', () => load());
    const learningMount=node('section');learningMount.hidden=true;
    const learningButton=button('学习建议',showLearning);
    toolbar.append(intro, learningButton, refresh); mount.replaceChildren(toolbar, status, migrationNote, learningMount, list);
    mount.classList.add('automation-workspace');
    const find = id => HomeUI.find(id);
    function button(text, action) { const b = node('button', text, 'ghost'); b.type = 'button'; b.onclick = action; return b; }
    async function showLearning(){
      learningButton.disabled=true;
      try {
        if(!learning){const module=await import('/automation-learning.mjs');learning=module.createLearningSuggestions({mount:learningMount,onReview:openLearning});}
        learningMount.hidden=false;await learning.load();
      }catch(error){status.textContent='学习建议未能读取，请重试。'+error.message;}
      finally{learningButton.disabled=false;}
    }
    async function openLearning(candidate){
      await loadOptions();createTask();
      const key='learning:'+candidate.id+':'+candidate.revision;
      current=drafts.get(key);
      if(candidate.status==='creating'&&!current?.uncertain)current=null;
      if(!current){
        const recovery=candidate.status==='creating'?candidate.submission:null;
        if(candidate.status==='creating'&&(!recovery?.draft||!['suggest','auto'].includes(recovery.mode)||typeof recovery.requestId!=='string'||!recovery.requestId))throw Error('中断记录暂不可恢复，请重新读取并检查原自动化列表。');
        const draft=clone(recovery?.draft||candidate.draft);if(!draft?.policy||!draft.scope||!Array.isArray(draft.actions))throw Error('建议内容不完整，请重新检查');draft.mode=recovery?.mode||'suggest';
        const defaults=candidate.templateDefaults;
        current={key,draft,original:true,learningRecovery:recovery?clone(recovery):null,learningSummary:(candidate.summary||'')+'；依据 '+(candidate.evidence?.count??candidate.count??'待确认')+' 次记录。'+(defaults?.learned===false?' 照度 '+defaults.illuminanceLux+' lx、无人持续 '+defaults.vacancyDurationSec+' 秒、间隔 '+defaults.cooldownSec+' 秒为可调整模板建议，不是学得的精确参数。':''),learning:{id:candidate.id,revision:candidate.revision},request:null,conflict:false,uncertain:false};drafts.set(key,current);
      }
      fill();HomeUI.open('automationTask');
    }
    async function learningRequest(input){return learningApi?learningApi(input):(await import('/automation-learning.mjs')).learningRequest(input);}
    async function submitLearning(input){
      const fingerprint=JSON.stringify({draft:input.draft,mode:input.mode});
      if(!current.learningReview||current.learningReview.fingerprint!==fingerprint){
        const review=await learningRequest({action:'review',candidateId:current.learning.id,expectedRevision:current.learning.revision,draft:input.draft,mode:input.mode});
        if(typeof review.reviewHash!=='string'||!review.reviewHash)throw Error('未取得有效核对结果，请重新核对。');
        current.learningReview={fingerprint,reviewHash:review.reviewHash};return {reviewed:true};
      }
      return learningRequest({action:'authorize',candidateId:current.learning.id,expectedRevision:current.learning.revision,...input,reviewHash:current.learningReview.reviewHash,authorization:{confirmed:input.mode==='suggest'||input.authorization?.confirmed===true}});
    }
    function spaceName(id) {return options?.spaces?.find(s => s.id === id)?.name || '已关联空间';}
    function deviceName(id) {return options?.devices?.find(d => d.entityId === id)?.name || '已关联设备';}
    function memberName(id) {return options?.members?.find(m => m.memberId === id)?.displayName || '已授权成员';}
    function policyName(definition) {return {lighting: '晚间照明', structured: '条件自动化', 'legacy-text': '旧文本（需复核）'}[definition.policy?.type] || '已有自动化';}
    function paramsText(action) {
      const terms = [];
      for (const [key, value] of Object.entries(action.params || {})) {
        const name = {brightness_pct: '亮度%', brightness: '亮度', temperature: '温度', volume_level: '音量', position: '位置%'}[key] || key;
        terms.push(name + ' ' + (typeof value === 'object' ? '已保存的参数' : String(value)));
      }
      const range = action.parameterConstraints?.brightness;
      if (range) terms.push('亮度允许范围 ' + range.min + '–' + range.max + '%');
      return terms.join('；') || '不附加参数';
    }
    function actionText(action) {
      const service = {turn_on: '开启', turn_off: '关闭', open_cover: '打开', close_cover: '合拢', stop_cover: '停止', set_temperature: '设置温度', volume_set: '设置音量'}[action.service] || action.service;
      return deviceName(action.entityId) + '：' + service + '；' + paramsText(action);
    }
    function scopeText(draft) {
      return '空间：' + (draft.scope?.spaceIds || []).map(spaceName).join('、') +
        (draft.policy?.type==='lighting'?'。成员范围：'+((draft.scope?.memberIds || []).map(memberName).join('、') || '未选择'):'。家庭事实条件，不读取成员身份或个人偏好') +
        '。动作：' + (draft.actions || []).map(actionText).join('；');
    }
    const metricNames={illuminance:'光照（lx）',temperature:'温度（°C）',humidity:'湿度（%）'};
    const comparisonNames={eq:'等于',contains:'包含',lt:'低于',lte:'不高于',gt:'高于',gte:'不低于'};
    function stateName(value){return value==='on'?'开':value==='off'?'关':String(value)}
    function conditionText(definition) {
      if (definition.policy?.type === 'lighting') return '晚间、可靠有人且光线偏暗时，采用已确认的个人照明偏好；身份未知、条件不可靠或离开后保持设备现状，不自动关灯。';
      const config = definition.policy?.config || {};
      if (definition.policy?.type === 'legacy-text') return config.condition || config.text || '旧文本保留查看，需改为明确条件和动作后才能授权。';
      return (config.conditions || []).map(c => {
        const compare=comparisonNames[c.operator]||c.operator;
        if(c.kind==='occupancy')return spaceName(c.space)+(c.value==='occupied'?'有人':c.value==='vacant'?'无人':'占用状态为 '+stateName(c.value));
        if(c.kind==='device')return deviceName(c.entityId)+'状态'+(c.operator==='eq'?'为':compare)+stateName(c.value);
        if(c.kind==='environment')return spaceName(c.space)+'的'+(metricNames[c.metric]||'环境状态')+' '+compare+' '+c.value;
        if(c.kind==='activity')return spaceName(c.space)+'的活动'+compare+' '+c.value;
        return c.label||'已保存的其它条件';
      }).join('，并且') || '尚未填写条件';
    }
    function latestRunText(run) {
      if(run.status==='suggested')return '仅建议，未操作设备';
      if(run.status==='queued')return '已排队，尚未执行';
      if(run.status==='running')return run.mode==='suggest'?'正在判断建议，未操作设备':'正在处理，设备结果尚未确认';
      if(run.status==='succeeded')return run.mode==='suggest'?'建议处理完成，未操作设备':run.verified===true?'设备状态已验证':'本次处理已完成，设备状态未验证';
      return {failed:'本次未完成，请查看运行结果',uncertain:'结果不确定，请查看结果并核对设备',interrupted:'本次已中断，设备结果未确认',conflict:'发生冲突，本次未完成',skipped:'本次已跳过，未操作设备'}[run.status]||'已有运行记录，执行结果尚未确认';
    }
    function appendRuntimeState(card, definition) {
      const currentStatus=definition.status;
      const reason=typeof currentStatus?.reason==='string'?currentStatus.reason:definition.blockedReason;
      if(reason&&currentStatus?.code!=='off'&&!(definition.mode==='off'&&/停用|已关闭/.test(reason)))card.append(node('p','当前状态：'+reason,'aw-runtime-reason'));
      if(currentStatus?.historyUnavailable===true){card.append(node('p','最近运行记录暂时无法读取，请稍后刷新。','aw-latest-result'));return;}
      const run=currentStatus?.latestRun;
      if(!run){card.append(node('p','尚无运行结果','aw-latest-result aw-no-runs'));return;}
      const result=node('p','最近一次：'+latestRunText(run),'aw-latest-result');
      const value=run.completedAt ?? run.startedAt;
      const date=new Date(value);
      if(value!==undefined&&value!==null&&!Number.isNaN(date.getTime())){
        const timestamp=node('time',(run.completedAt!=null?'结束于 ':'开始于 ')+date.toLocaleString());
        timestamp.setAttribute('datetime',date.toISOString());result.append(node('br'),timestamp);
      }
      card.append(result);
      const expected='/account?runId='+encodeURIComponent(run.id)+'#care-experience';
      if(definition.policy?.type==='lighting'&&run.feedbackUrl===expected){const link=node('a','评价这次体验');link.href=expected;card.append(link);}
    }
    function render() {
      list.replaceChildren();
      const legacyCount=definitions.filter(d=>d.policy?.type==='legacy-text').length;
      migrationNote.hidden=legacyCount===0;
      migrationNote.textContent=legacyCount+' 项旧规则待复核，暂不自动执行。请在详情中核对并重新创建。';
      if (!definitions.length) {list.append(node('p', '还没有自动化。选择“创建自动化”，设置什么时候做什么，默认先给建议。', 'aw-empty')); return;}
      for (const definition of definitions) {
        const card = node('article', undefined, 'aw-entry');
        const heading=node('div',undefined,'aw-card-heading');
        const badge=node('span',labels[definition.mode]||'状态待确认','aw-state');badge.setAttribute('data-mode',definition.mode);
        heading.append(node('h3',definition.name),badge);card.append(heading);
        const condition=conditionText(definition),normalize=value=>String(value||'').replace(/[\s，。；：、]/g,'');
        if(normalize(condition)!==normalize(definition.name)){const trigger=node('p','触发：'+condition,'aw-condition');trigger.setAttribute('title',condition);card.append(trigger);}
        const action=(definition.actions||[]).map(a=>actionText(a).replace(/；不附加参数$/,'')).join('；');
        if(action)card.append(node('p','动作：'+action,'aw-action-summary'));
        appendRuntimeState(card,definition);
        if(definition.policy?.type==='lighting'&&definition.scope?.spaceIds?.length===1){const spaceId=definition.scope.spaceIds[0];if(typeof spaceId==='string'&&spaceId){const help=node('div',undefined,'aw-actions');const preference=node('a','设置我的长期偏好');preference.href='/preferences?spaceId='+encodeURIComponent(spaceId);const presence=node('a','临时确认我在这个空间');presence.href='/account?spaceId='+encodeURIComponent(spaceId)+'#member-presence';help.append(preference,presence);card.append(help,node('small','只设置本人偏好；临时确认需本人明确点击，最多10分钟。'));}}
        const actions = node('div', undefined, 'aw-actions');
        actions.append(button('查看与编辑', () => open(definition)), button('查看运行结果', () => onHistory(definition.id)));
        if(definition.mode!=='off'){const stop=button('停用',()=>stopDefinition(definition,stop));actions.append(stop);}
        card.append(actions); list.append(card);
      }
    }
    async function stopDefinition(definition, trigger) {
      const key=definition.id+':'+definition.revision;
      if(!modeRequests.has(key))modeRequests.set(key,{mode:'off',expectedRevision:definition.revision,requestId:uuid()});
      trigger.disabled=true;
      try {
        const result=await request('/'+encodeURIComponent(definition.id),{method:'PUT',body:modeRequests.get(key)});
        if(result.definition?.mode!=='off')throw Object.assign(Error('未收到停用确认，请重试同一次停用'),{uncertain:true});
        status.textContent='“'+definition.name+'”已停用，不再判断或执行。已发送的指令不会撤销。';
        if(!await load())status.textContent='自动化已停用，但列表未刷新。请刷新列表。';
      }catch(error){
        status.textContent=error.status===409?'定义已有变化，未自动修改新版本。请刷新后核对再停用。':'停用未确认，已有列表保留。'+error.message;
        if(error.status===409)status.append(button('刷新列表',()=>load()));
        else status.append(button('重试停用这一版本',()=>stopDefinition(definition,trigger)));
      }finally{trigger.disabled=false;}
    }
    async function load() {
      if (loading) return false;
      loading = true; refresh.disabled = true;
      try {
        const result = await request('');
        if (!Array.isArray(result.definitions)) throw Error('自动化列表格式不完整，请刷新重试');
        definitions = result.definitions;
        render();
        if (!options) await loadOptions().catch(error => {status.textContent='列表已读取，但设备名称暂时不可用。'+error.message;});
        return true;
      } catch (error) {status.textContent = '自动化暂时无法读取，已有内容保留。' + error.message; return false;}
      finally {loading = false; refresh.disabled = false;}
    }
    async function loadOptions() {
      const result = await request('/options');
      if (!Array.isArray(result.spaces) || !Array.isArray(result.devices) || !Array.isArray(result.members)) throw Error('空间、设备或成员目录未完整读取，请重试');
      options = result; render(); return result;
    }
    function createTask() {
      if (find('automationTask')) return;
      const dialog = node('dialog'); dialog.id = 'automationTask'; dialog.className = 'hs-dialog aw-task';
      dialog.setAttribute('aria-labelledby', 'automationTaskTitle');
      dialog.dataset.guardChanges = 'false';
      dialog.innerHTML = `<header class="hs-dialog-header"><h2 id="automationTaskTitle">创建自动化</h2><button type="button" class="hs-close" data-dialog-close aria-label="关闭自动化编辑">×</button></header><div class="hs-dialog-body" data-dialog-body><p>保存只更新自动化定义，不会立即操作设备。取消后草稿保留在本页，刷新页面后清除。</p><form id="automationTaskForm"><div id="awCompose"><label>描述什么时候做什么<textarea id="awIntent" rows="2" placeholder="例如：书房有人且光线暗时打开书房灯"></textarea></label><button type="button" class="ghost" id="awCompile">理解并填入下方</button><small>只填充草稿，不保存、不操作设备；请核对条件与具体目标。</small></div><label>名称<input id="awName" maxlength="80" required></label><div class="aw-grid"><label>策略<select id="awPolicy"><option value="structured">按条件执行</option><option value="lighting">晚间照明</option><option value="legacy-text" disabled>旧文本（只读）</option></select></label><label>运行方式<select id="awMode"><option value="off">停用</option><option value="suggest" selected>仅建议</option><option value="auto">自动执行</option></select></label></div><div id="awLegacyNotice" hidden></div><label>适用空间<select id="awSpace" required></select></label><fieldset id="awMembersField"><legend>采用哪些成员的偏好</legend><div id="awMembers"></div><small id="awMemberHint"></small></fieldset><p id="awCompileWarnings" hidden></p><div id="awConditions"></div><fieldset><legend>拟执行的动作</legend><div id="awActions"></div><button type="button" class="ghost" id="awAddAction">添加动作</button></fieldset><details><summary>运行参数</summary><label>执行间隔（秒）<input id="awCooldown" type="number" min="1" max="86400" value="300" required></label></details><p id="awCapability" role="status"></p><div id="awGrant" hidden><p class="aw-scope" id="awGrantScope"></p><label class="aw-check"><input id="awConsent" type="checkbox">我允许在上述条件下，针对所列设备、动作、适用范围和参数自动执行；可随时停用。</label></div></form><p id="awTaskNote" role="status"></p><button type="button" class="ghost" id="awReloadConflict" hidden>读取最新版本，保留草稿</button><p data-dialog-error role="alert" tabindex="-1" hidden></p></div><footer class="hs-dialog-footer"><button type="button" class="hs-danger-secondary" id="awDelete" hidden>删除自动化</button><button type="button" class="hs-secondary" data-dialog-close>取消</button><button type="submit" class="hs-primary" form="automationTaskForm" id="awSave">保存自动化</button></footer>`;
      document.body.append(dialog);
      find('automationTaskForm').onsubmit = save;
      find('awPolicy').onchange = () => {capture(); current.draft.policy = {type: find('awPolicy').value, config: {}}; if (current.draft.policy.type === 'lighting') {current.draft.actions = []; current.draft.preferenceUse = {scene: 'evening-lighting', attribute: 'brightness'}; current.draft.scope.memberIds=options.members.map(m=>m.memberId);} else {delete current.draft.preferenceUse;current.draft.scope.memberIds=[];current.draft.actions=[];} current.compiled=false; current.draft.mode = 'suggest'; fill();};
      find('awSpace').onchange = () => {const previous=current.draft.scope.spaceIds[0];capture();const next=find('awSpace').value;current.draft.scope.spaceIds=[next];for(const condition of current.draft.policy.config.conditions||[])if(condition.space===previous||(condition.space&&!options.spaces.some(s=>s.id===condition.space))){condition.space=next;delete condition.label;}renderConditions();renderActions();find('awConsent').checked=false;updateGrant();};
      find('awMode').onchange = () => {capture(); if(current.learning)current.learningReview=null; find('awConsent').checked = false; updateGrant();if(current.learning)sync();};
      find('awAddAction').onclick = () => {capture(); current.draft.actions.push({entityId: '', domain: '', service: 'turn_on', params: {}}); renderActions(); updateGrant();};
      find('awCompile').onclick = compile;
      find('awReloadConflict').onclick = reloadConflict;
      find('awDelete').onclick = remove;
      dialog.addEventListener('input', event => {if (event.target?.id === 'awConsent') return; if (!current?.uncertain) {if(current?.learning)current.learningReview=null;capture(); find('awConsent').checked = false; updateGrant();if(current.learning)sync();}});
      dialog.addEventListener('task-closed', capture);
    }
    function selectOptions(select, items, value, label, getValue) {
      select.replaceChildren();
      for (const item of items) {const o = node('option', label(item)); o.value = getValue(item); select.append(o);}
      if (value && !items.some(item => getValue(item) === value)) {const o = node('option', '原对象（当前目录未列出）'); o.value = value; select.append(o);}
      select.value = value || items[0] && getValue(items[0]) || '';
    }
    function renderMembers() {
      const container = find('awMembers'); container.replaceChildren();
      const ids = new Set(current.draft.scope.memberIds || []);
      for (const member of options.members) {
        const label = node('label', undefined, 'aw-check'), input = node('input'); input.type = 'checkbox'; input.value = member.memberId; input.checked = ids.has(member.memberId); input.dataset.awMember = '';
        label.append(input, node('span', member.displayName)); container.append(label);
      }
      if (!options.members.length) container.append(node('p', '未读取到可用成员，请先检查账号与成员。'));
    }
    function renderConditions() {
      const box = find('awConditions'); box.replaceChildren();
      if (current.draft.policy.type !== 'structured') {box.append(node('p', conditionText(current.draft), 'aw-scope')); return;}
      if (current.original || current.compiled) {
        const field = node('fieldset'); field.append(node('legend','已有触发条件'));
        (current.draft.policy.config.conditions || []).forEach((condition,index) => {
          const compare=comparisonNames[condition.operator]||condition.operator;
          field.append(node('p','条件 '+(index+1)+'：'+(condition.space?spaceName(condition.space):condition.entityId?deviceName(condition.entityId):'未绑定空间')+' · '+({occupancy:'占用',environment:'环境',activity:'活动',device:'设备状态'}[condition.kind]||condition.kind)+' · '+(metricNames[condition.metric]||condition.metric||'')+' '+compare));
          const knownDeviceState=condition.kind==='device'&&['on','off'].includes(condition.value);
          const label = node('label', condition.kind==='environment'?(metricNames[condition.metric]||'环境阈值'):condition.kind==='device'?'需要的设备状态':'满足条件的值');
          const input = node(condition.kind === 'occupancy'||knownDeviceState ? 'select' : 'input'); input.dataset.awConditionIndex = String(index);
          if (condition.kind === 'occupancy') selectOptions(input,[{id:'occupied',name:'有人'},{id:'vacant',name:'无人'}],condition.value,c=>c.name,c=>c.id);
          else if(knownDeviceState)selectOptions(input,[{id:'on',name:'开'},{id:'off',name:'关'}],condition.value,c=>c.name,c=>c.id);
          else {input.type=typeof condition.value==='number'?'number':'text';input.value=String(condition.value);}
          label.append(input);field.append(label);
        });
        const seconds = node('label','条件持续时间（秒）'), input = node('input');input.id='awDuration';input.type='number';input.min='0';input.max='86400';input.value=current.draft.policy.config.durationSec ?? 0;seconds.append(input);field.append(seconds);
        field.append(node('small','保留原来的条件来源、比较方式和其它安全条件，仅修改这里明确显示的值。'));box.append(field);return;
      }
      const field = node('fieldset'); field.append(node('legend', '触发条件'));
      const label = node('label', '当这个空间'), select = node('select'); select.id = 'awCondition';
      for (const [value, title] of [['occupied', '可靠有人'], ['vacant', '可靠无人']]) {const o = node('option', title); o.value = value; select.append(o);}
      select.value = current.draft.policy.config.conditions?.[0]?.value || 'occupied'; label.append(select);
      const luxLabel = node('label', '并且光照低于（lx，可留空）'), lux = node('input'); lux.id = 'awLux'; lux.type = 'number'; lux.min = '0'; lux.max = '100000'; lux.value = current.draft.policy.config.conditions?.find(c => c.kind === 'environment')?.value ?? ''; luxLabel.append(lux);
      field.append(label, luxLabel, node('small', '只在条件可靠成立时形成建议；未知或冲突证据不会当作满足条件。')); box.append(field);
    }
    function renderActions() {
      const box = find('awActions'); box.replaceChildren();
      const lighting = current.draft.policy.type === 'lighting';
      if (current.draft.policy.type === 'legacy-text') {box.append(node('p', current.draft.actions.map(actionText).join('；') || '旧文本没有可安全执行的明确动作，仅保留查看。')); find('awAddAction').hidden = true; return;}
      const primary = lighting ? current.draft.actions.filter(a => a.service === 'turn_on').slice(0,1) : current.draft.actions;
      const source = primary.length ? primary : [{entityId: '', domain: '', service: 'turn_on', params: {}}];
      current.draft.actions = source;
      source.forEach((action, index) => {
        const field = node('fieldset'); field.append(node('legend', '动作 ' + (index + 1)));
        const label = node('label', '设备'), select = node('select'); select.dataset.awTarget = String(index); select.required = true;
        const devices = options.devices.filter(d => d.available !== false && (!current.draft.scope.spaceIds.length || current.draft.scope.spaceIds.includes(d.spaceId)) && (lighting ? d.domain === 'light' : ['light','switch','fan','climate','cover','media_player'].includes(d.domain)));
        selectOptions(select, [{entityId: '', name: '请选择设备'}, ...devices], action.entityId, d => d.name, d => d.entityId);
        label.append(select); field.append(label);
        const serviceLabel = node('label', '动作'), service = node('select'); service.dataset.awService = String(index);
        const domain = devices.find(d => d.entityId === select.value)?.domain || action.domain;
        const services = lighting ? [['turn_on','开启并采用已确认偏好']] : domain === 'cover' ? [['open_cover','打开'],['close_cover','合拢'],['stop_cover','停止']] : [['turn_on','开启'],['turn_off','关闭']];
        selectOptions(service, services.map(([id,name]) => ({id,name})), action.service, d => d.name, d => d.id); serviceLabel.append(service); field.append(serviceLabel);
        if (lighting) {
          field.append(node('p','设备动作仅包含开灯与采用偏好亮度。离开后保持现状，不自动关灯；人工接管后停止自动干预。'));
          const grid = node('div', undefined, 'aw-grid');
          for (const [key, title, fallback] of [['min','最低允许亮度 %',1],['max','最高允许亮度 %',100]]) {
            const label = node('label', title), input = node('input'); input.type = 'number'; input.min = '1'; input.max = '100'; input.required = true; input.dataset.awRange = key; input.value = action.parameterConstraints?.brightness?.[key] ?? fallback; label.append(input); grid.append(label);
          }
          field.append(grid, node('small', '只有已确认个人偏好落在范围内、身份明确且满足晚间照明条件时才采用；这不是直接调光。'));
        } else if (Object.keys(action.params || {}).length || action.parameterConstraints) field.append(node('p', paramsText(action), 'aw-muted'));
        select.onchange = () => {capture(); const selected = options.devices.find(d => d.entityId === select.value); current.draft.actions[index] = {entityId: select.value, domain: selected?.domain || '', service: 'turn_on', params: {}, ...(lighting ? {parameterConstraints:{brightness:{min:1,max:100}}} : {})}; find('awConsent').checked = false; renderActions(); updateGrant();};
        service.onchange = () => {capture(); find('awConsent').checked = false; updateGrant();};
        if (source.length > 1 && !lighting) field.append(button('移除此动作', () => {capture(); current.draft.actions.splice(index,1); renderActions(); updateGrant();}));
        box.append(field);
      });
      find('awAddAction').hidden = lighting || current.draft.policy.type === 'legacy-text';
    }
    function capture() {
      if (!current || current.uncertain) return;
      const d = current.draft;
      d.name = find('awName').value;
      d.mode = find('awMode').value;
      d.scope.memberIds = d.policy.type==='lighting'?[...find('awMembers').querySelectorAll('[data-aw-member]')].filter(i => i.checked).map(i => i.value):[];
      d.constraints = {...d.constraints, cooldownSec: Number(find('awCooldown').value)};
      const targets = [...find('awActions').querySelectorAll('[data-aw-target]')];
      if (targets.length) d.actions = targets.map((input, index) => {
        const prior = d.actions[index] || {}, device = options.devices.find(item => item.entityId === input.value);
        const service = find('awActions').querySelector('[data-aw-service="'+index+'"]');
        const action = {...prior, entityId: input.value, domain: device?.domain || prior.domain, service: service.value, params: prior.params || {}};
        if (d.policy.type === 'lighting') action.parameterConstraints = {brightness: {min: Number(find('awActions').querySelector('[data-aw-range="min"]').value), max: Number(find('awActions').querySelector('[data-aw-range="max"]').value)}};
        return action;
      });
      if (d.policy.type === 'structured' && (current.original || current.compiled)) {
        for (const input of find('awConditions').querySelectorAll('[data-aw-condition-index]')) {const condition=d.policy.config.conditions[Number(input.dataset.awConditionIndex)];condition.value=typeof condition.value==='number'?Number(input.value):input.value; if(condition.label)delete condition.label;}
        if(find('awDuration'))d.policy.config.durationSec=Number(find('awDuration').value);
      }
      if (d.policy.type === 'lighting' && d.actions.length) d.actions = [d.actions[0]];
      if (d.policy.type === 'structured' && !current.original && !current.compiled && find('awCondition')) {
        const space = find('awSpace').value, value = find('awCondition').value;
        const conditions = [{kind:'occupancy',space,operator:'eq',value,label:spaceName(space)+(value === 'occupied'?'有人':'无人')}];
        if (find('awLux').value !== '') conditions.push({kind:'environment',space,metric:'illuminance',operator:'lt',value:Number(find('awLux').value),label:'光照低于 '+find('awLux').value+' lx'});
        d.policy.config = {schemaVersion:1,logic:'all',conditions,durationSec:10,confidenceThreshold:.65};
      }
    }
    function updateGrant() {
      if (!current) return;
      find('awGrant').hidden = current.draft.mode !== 'auto';
      const multi=current.draft.policy.type==='structured'&&current.draft.actions.length>1;
      const unsupported=current.draft.actions.some(a=>a.entityId&&(!['light','switch','fan'].includes(a.domain)||!['turn_on','turn_off'].includes(a.service)));
      find('awCapability').textContent=multi?'多动作当前仅支持给出建议，不支持自动执行。':unsupported?'这些设备动作当前仅支持给出建议，暂不支持自动执行。':'';
      find('awMode').querySelector('option[value="auto"]').disabled = current.draft.policy.type==='legacy-text'||multi||unsupported;
      if(multi) find('awGrantScope').textContent='多动作当前仅支持给出建议，不支持自动执行。';
      find('awConsent').required = current.draft.mode === 'auto';
      find('awMembersField').hidden=current.draft.policy.type!=='lighting';
      find('awMemberHint').textContent='只在身份可靠且属于所选成员时读取该成员已确认偏好；识别不会授予设备权限。';
      find('awGrantScope').textContent = (multi?'多动作当前仅支持给出建议，不支持自动执行。 ':'')+scopeText(current.draft);
    }
    function fill() {
      const d = current.draft;
      find('awCompose').hidden=Boolean(current.original);
      find('automationTaskTitle').textContent = current.learningRecovery ? '核对未完成保存' : current.learning ? '核对学习建议' : current.id ? '编辑自动化' : '创建自动化';
      find('awName').value = d.name; find('awPolicy').value = d.policy.type;
      find('awPolicy').disabled = Boolean(current.id);
      find('awMode').value = d.mode;
      const unresolved=current.compiled&&(d.policy.config.conditions||[]).some(c=>c.space&&!options.spaces.some(s=>s.id===c.space));
      if(unresolved)d.scope.spaceIds=[];
      const spaces=current.compiled&&!d.scope.spaceIds.length?[{id:'',name:'请选择适用空间'},...options.spaces]:options.spaces;
      selectOptions(find('awSpace'), spaces, d.scope.spaceIds[0], s => s.name, s => s.id);
      if (!current.compiled&&!d.scope.spaceIds.length && find('awSpace').value) d.scope.spaceIds = [find('awSpace').value];
      find('awSpace').disabled = d.scope.spaceIds.length > 1;
      find('awCompileWarnings').hidden=!current.compileWarnings?.length;
      find('awCompileWarnings').textContent=current.compileWarnings?.length?'理解时的提醒：'+current.compileWarnings.join('；')+'。请核对下方空间、条件与目标。':'';
      find('awCooldown').value = d.constraints?.cooldownSec ?? 300;
      renderMembers(); renderConditions(); renderActions(); updateGrant();find('awMode').querySelector('option[value="off"]').disabled=Boolean(current.learning);
      find('awConsent').checked = false;
      const legacy = d.policy.type === 'legacy-text';
      find('awLegacyNotice').hidden = !legacy;
      find('awLegacyNotice').textContent = '这份旧文本仅供复核，不能在此升级为自动执行。请创建有明确条件与设备动作的自动化。';
      find('awDelete').hidden = !current.id;
      if(current.learning){find('awCompileWarnings').hidden=false;find('awCompileWarnings').textContent='学习建议仍需你核对：'+(current.learningSummary||'重复操作不证明未来每次都适用。')+' 本轮可调整名称、条件值和等待设置；设备、动作与空间保留原学习范围。';find('awSpace').disabled=true;find('awPolicy').disabled=true;find('awAddAction').hidden=true;for(const tag of ['input','select','button'])for(const control of find('awActions').querySelectorAll(tag))control.disabled=true;}
      if(current.learningRecovery){for(const id of ['awName','awMode','awCooldown'])find(id).disabled=true;for(const tag of ['input','select','button'])for(const control of find('awConditions').querySelectorAll(tag))control.disabled=true;find('awCompileWarnings').textContent='正在恢复原审核与原请求，条件、动作和运行方式保持不变；请再次核对并明确确认。不会自动提交。';}
      else for(const id of ['awName','awMode','awCooldown'])find(id).disabled=false;
      sync();
    }
    function sync() {
      find('awReloadConflict').hidden = !current.conflict || Boolean(current.learning);
      find('awSave').disabled = current.conflict || Boolean(current.deleteUncertain);
      find('awDelete').disabled = current.uncertain;
      find('awDelete').textContent = current.deleteUncertain ? '重试同一次删除' : '删除自动化';
      find('awSave').textContent = current.uncertain ? '重试同一次保存' : current.learning ? current.learningReview ? '确认授权并保存规则' : '核对规则' : '保存自动化';
      find('automationTaskForm').toggleAttribute('inert', current.uncertain || Boolean(current.deleteUncertain));
      find('awTaskNote').textContent = current.deleteUncertain ? '删除结果尚未确认，请重试同一次删除。目标与版本不会改变，确认结果前暂不允许修改。' : current.uncertain ? '上次提交结果尚未确认。保留原请求，先重试确认结果后再修改。' : current.conflict ? current.learning?'学习依据已变化。草稿保留，请关闭后重新读取学习建议并核对新版本。':'当前定义已有变化。草稿保留，先读取最新版本再核对保存。' : current.learningReview?'已核对这份条件与动作。再次确认后保存；自动执行仍需上方明确授权。':'';
    }
    async function open(definition) {
      try {
        await loadOptions(); createTask();
        const key = definition?.id || 'new';
        current = drafts.get(key);
        if (!current) {
          const draft = definition ? clone(definition) : {name:'',mode:'suggest',scope:{spaceIds:[],memberIds:[]},policy:{type:'structured',config:{}},actions:[],constraints:{cooldownSec:300}};
          current = {key,id:definition?.id,revision:definition?.revision,original:Boolean(definition),draft,request:null,conflict:false,uncertain:false}; drafts.set(key,current);
        }
        fill(); HomeUI.open('automationTask');
      } catch (error) {status.textContent = '无法打开自动化，请重试。' + error.message;}
    }
    async function compile() {
      const intent=find('awIntent').value.trim();if(!intent)return HomeUI.error('automationTask','请描述什么时候做什么');
      HomeUI.busy('automationTask',true);
      try {
        const result=await request('/compile',{method:'POST',body:{intent}});
        if(!result.draft||result.saved!==false||result.deviceAction!==false)throw Error('未能安全读取草稿，请检查连接后重试');
        current.draft={...clone(result.draft),mode:'suggest'};current.draft.scope ||= {spaceIds:[],memberIds:[]};
        current.draft.scope.memberIds=[];current.draft.actions ||= [];current.draft.constraints ||= {cooldownSec:300};
        current.compiled=true;current.compileWarnings=Array.isArray(result.warnings)?result.warnings.filter(w=>typeof w==='string'):[];fill();HomeUI.error('automationTask','');
        find('awTaskNote').textContent='已填入草稿，尚未保存。请核对条件、设备与动作，再保存为仅建议。';
      }catch(error){HomeUI.error('automationTask',error.message);}
      finally{HomeUI.busy('automationTask',false);}
    }
    function payload() {
      capture(); const draft = Object.fromEntries(['name','scope','policy','actions','preferenceUse','constraints'].filter(key => current.draft[key] !== undefined).map(key => [key,current.draft[key]]));
      return {draft, mode: current.draft.mode, ...(current.id ? {expectedRevision:current.revision} : {}),
        ...(current.draft.mode === 'auto' ? {authorization:{confirmed:find('awConsent').checked}} : {})};
    }
    async function reloadConflict() {
      HomeUI.busy('automationTask', true);
      try {
        const latest = (await request('/' + encodeURIComponent(current.id))).definition;
        if (!latest) throw Error('此自动化已不存在，请返回列表核对');
        current.revision = latest.revision; current.request = null; current.conflict = false; current.deleteUncertain = false;
        current.draft.mode = 'suggest'; find('awMode').value = 'suggest'; find('awConsent').checked = false;
        HomeUI.error('automationTask', '最新版本为“'+latest.name+' · '+labels[latest.mode]+'”。草稿已保留，运行方式回到仅建议，请核对后保存。');
        updateGrant(); sync();
      } catch (error) {HomeUI.error('automationTask', error.message);}
      finally {HomeUI.busy('automationTask', false); sync();}
    }
    async function save(event) {
      event.preventDefault(); if (!current || current.saving || current.conflict || current.deleteUncertain) return;
      const input = current.uncertain ? current.request.input : current.learningRecovery ? {draft:clone(current.learningRecovery.draft),mode:current.learningRecovery.mode,...(current.learningRecovery.mode==='auto'?{authorization:{confirmed:find('awConsent').checked}}:{})} : payload();
      if (!input.draft.name.trim()) return HomeUI.error('automationTask','请填写名称');
      if (input.mode!=='off'&&input.draft.policy.type==='lighting'&&!input.draft.scope.memberIds.length)return HomeUI.error('automationTask','请选择至少一位授权关联成员');
      if (input.mode!=='off'&&(!find('awSpace').value||!input.draft.scope.spaceIds.length || (input.draft.policy.type !== 'legacy-text' && (!input.draft.actions.length || input.draft.actions.some(a => !a.entityId))))) return HomeUI.error('automationTask','请选择适用空间和明确设备动作');
      if(input.mode==='auto'&&input.draft.policy.type==='structured'&&input.draft.actions.length!==1)return HomeUI.error('automationTask','当前自动执行只支持一个明确固定动作。多动作请保留仅建议。');
      if (input.mode === 'auto' && input.authorization?.confirmed !== true) return HomeUI.error('automationTask','请核对设备、成员、动作与参数后明确允许自动执行');
      const fingerprint = JSON.stringify(input);
      if (!current.uncertain && (!current.request || current.request.fingerprint !== fingerprint)) current.request = {fingerprint,input:{...input,requestId:current.learningRecovery?.requestId||uuid()}};
      current.saving = true; HomeUI.busy('automationTask', true);
      let saved = false;
      try {
        const result = current.learning ? await submitLearning(current.request.input) : await request(current.id ? '/'+encodeURIComponent(current.id) : '', {method:current.id?'PUT':'POST',body:current.request.input});
        if(result.reviewed){sync();return;}
        if (!result.definition) throw Object.assign(Error('未收到保存结果，请重试同一次保存'), {uncertain:true});
        saved = true; drafts.delete(current.key);if(current.learning)learning?.load();
        HomeUI.busy('automationTask', false); HomeUI.close('automationTask',{force:true});
        status.textContent = '自动化已保存为“'+(labels[result.definition.mode] || '待确认')+'”，未立即操作设备。';
        if (!await load()) status.textContent = '自动化已保存，但列表未刷新。请点击刷新列表重试。';
      } catch (error) {current.conflict = error.status === 409; current.uncertain = Boolean(error.uncertain); HomeUI.error('automationTask',error.message);}
      finally {current.saving=false; HomeUI.busy('automationTask',false); if (!saved) sync();}
    }
    async function remove() {
      if (!current?.id || current.saving || current.uncertain) return;
      if (!await HomeUI.confirm({title:'删除自动化？',message:'“'+current.draft.name+'”将停止判断与执行。已发送的指令不会撤销，运行记录保留；不会恢复其它设备权限。',action:'删除自动化',danger:true})) return;
      const key=current.id+':'+current.revision;
      if (!deletions.has(key)) deletions.set(key,{expectedRevision:current.revision,requestId:uuid()});
      HomeUI.busy('automationTask',true);
      try {
        await request('/'+encodeURIComponent(current.id),{method:'DELETE',body:deletions.get(key)});
        drafts.delete(current.key); HomeUI.busy('automationTask',false); HomeUI.close('automationTask',{force:true});
        status.textContent='自动化已删除，运行记录保留。';
        if (!await load()) status.textContent='自动化已删除，但列表未刷新。请刷新列表。';
      } catch (error) {current.deleteUncertain=Boolean(error.uncertain);if(error.status===409)current.conflict=true;sync(); HomeUI.error('automationTask',error.message+' 删除重试仍针对同一版本。');}
      finally {HomeUI.busy('automationTask',false);sync();}
    }
    return {load,open,openLearning,showLearning, get definitions(){return definitions;}};
  }
  window.HomeAutomations = {create};
})();
