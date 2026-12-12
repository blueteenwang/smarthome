(function (root) {
  'use strict';
  class SourceTask {
    constructor(request) { this.request = request; this.view = null; this.draft = null; this.preview = null; this.uncertain = false; this.needsReload = false; this.recovered = false; this.mode = 'areas'; this.targetMissing = false; }
    async load() { const next = await this.request('/api/spaces/sources'); this.view = next; return next; }
    begin(mode, draft) {
      if (this.uncertain) throw Error('上次保存结果尚未确认，请先重读并核对原任务');
      this.mode = mode; this.draft = draft; this.preview = null; this.needsReload = false; this.recovered = false; this.targetMissing = false;
    }
    open(spaceId) {
      const space = this.view.spaces.find(s => s.registryId === spaceId);
      if (!space) throw Error('空间已不存在，请刷新列表');
      this.begin('areas', {spaceId, areaIds: (space.sources || []).map(s => typeof s === 'string' ? s : s.id), revision: this.view.revision});
      return space;
    }
    openFamilyScope() {
      this.begin('familyScope', {operation: 'familyScope', managedAreas: this.view.managedAreas === true, revision: this.view.revision});
    }
    editable() {
      if (this.targetMissing) throw Error('目标空间已不在当前列表或家庭范围，草稿已保留，请返回列表重新选择空间');
      if (this.uncertain) throw Error('上次保存结果尚未确认，请先重读并核对');
      if (this.recovered) throw Error('当前配置已核对一致，请先完成本次任务');
    }
    choose(areaIds) {
      this.editable();
      if (this.mode !== 'areas') throw Error('请在家庭范围任务中核对范围');
      const selected = [...new Set(areaIds)];
      for (const id of selected) {
        const area = this.view.sourceAreas.find(a => a.id === id);
        if (!area || (area.spaceId && area.spaceId !== this.draft.spaceId)) throw Error('来源归属已变化，请重读并核对');
      }
      this.draft = {...this.draft, areaIds: selected}; this.preview = null;
    }
    chooseScope(managedAreas) {
      this.editable();
      if (this.mode !== 'familyScope') throw Error('请从设置家庭范围入口修改全局范围');
      this.draft = {...this.draft, managedAreas: managedAreas === true}; this.preview = null;
    }
    async inspect() {
      if (this.needsReload) throw Object.assign(Error('资料已变化，请先重读并核对'), {status: 409});
      this.preview = null;
      if (this.mode === 'areas') this.choose(this.draft.areaIds); else this.chooseScope(this.draft.managedAreas);
      let preview;
      try { preview = await this.request('/api/spaces/sources/preview', this.draft); }
      catch (error) { if (error.status === 409) this.needsReload = true; throw error; }
      if (!preview.previewToken) throw Error('影响预览不完整，请重新预览');
      this.preview = preview; return preview;
    }
    async save() {
      if (!this.preview || this.uncertain || this.recovered || this.targetMissing) throw Error('请先预览并核对影响');
      try {
        const result = await this.request('/api/spaces/sources', {...this.draft, previewToken: this.preview.previewToken});
        this.view = result; this.preview = null; return result;
      } catch (error) {
        this.preview = null;
        if (!error.status) this.uncertain = true;
        if (error.status === 409 || error.grantsInvalidated) this.needsReload = true;
        throw error;
      }
    }
    async reload() {
      const saved = this.draft, unknown = this.uncertain;
      await this.load(); // Failure preserves the draft and unresolved result.
      const current = this.mode === 'areas' ? this.view.spaces.find(s => s.registryId === saved.spaceId) : null;
      const ids = values => JSON.stringify([...new Set(values)].sort());
      const matched = unknown && (this.mode === 'familyScope' ? this.view.managedAreas === saved.managedAreas : !!current && ids((current.sources || []).map(s => typeof s === 'string' ? s : s.id)) === ids(saved.areaIds));
      this.draft = {...saved, revision: this.view.revision}; this.preview = null; this.uncertain = false; this.needsReload = false; this.recovered = matched; this.targetMissing = this.mode === 'areas' && !current;
      return {matched};
    }
  }
  if (typeof module !== 'undefined' && module.exports) module.exports = {SourceTask};
  root.SpaceSourceTask = SourceTask;
  if (typeof document === 'undefined') return;
  const $ = id => HomeUI.find(id);
  async function request(url, body) {
    const tracked=Boolean(body)&&['/api/spaces','/api/spaces/sources'].includes(url),started=Date.now();
    const track=(name,params)=>{try{root.HomeSenseAnalytics?.track?.(name,params);}catch{}};
    let analyticsAttempt;try{if(tracked)analyticsAttempt=root.HomeSenseAnalytics?.begin?.('space_setup',{step:'save',wait_ms:10000});}catch{}
    if(tracked&&!analyticsAttempt)track('task_start',{task:'space_setup'});
    let outcome='uncertain';
    try {
    const response = await fetch(url, {method: body ? 'POST' : 'GET', headers: {'Content-Type': 'application/json'}, body: body ? JSON.stringify(body) : undefined});
    if(!response.ok)outcome=response.status>=500?'uncertain':'failure';
    if (response.status === 401) { location.href = '/login'; throw Error('请登录后管理空间'); }
    const data = await response.json();
    if (!response.ok) { const error = Error(response.status === 403 ? '只有管理员可以管理空间来源' : data.error || '空间资料读取失败'); error.status = response.status; error.grantsInvalidated = data.grantsInvalidated === true; throw error; }
    outcome=data?.ok===false||data?.saved===false?'failure':'success';return data;
    }finally{if(tracked){if(analyticsAttempt){try{if(outcome!=='success')root.HomeSenseAnalytics?.error?.(analyticsAttempt,{error_code:'SAVE_FAILED',severity:'recoverable'});root.HomeSenseAnalytics?.finish?.(analyticsAttempt,{outcome,duration_ms:Date.now()-started});}catch{}}else track('task_result',{task:'space_setup',outcome,duration_ms:Date.now()-started});}}
  }
  const task = new SourceTask(request);
  function text(tag, value, className) { const node = document.createElement(tag); node.textContent = value; if (className) node.className = className; return node; }
  function subject() { return task.mode === 'familyScope' ? '家庭范围' : '空间来源'; }
  function names(ids) { return (ids || []).map(id => task.view.spaces.find(s => s.registryId === id || s.id === id)?.name || '已变化的空间').join('、') || '无'; }
  function render() {
    const view = task.view;
    $('manageScope').disabled = false;
    if (view.sync) $('syncState').textContent = view.sync.error ? 'HA 空间同步失败，请检查家庭连接。' : view.sync.syncedAt ? '已同步 ' + (view.sourceAreas || []).filter(area => area.available !== false).length + ' 个 HA 房间 · 更新于 ' + new Date(view.sync.syncedAt).toLocaleTimeString([], {hour:'2-digit', minute:'2-digit'}) : view.sync.connected ? 'HA 已连接，正在等待空间同步。' : 'HA 尚未连接，可先手动创建空间。';
    $('scopeState').textContent = view.managedAreas ? '使用范围：已关联的 HA 房间' : '使用范围：全部 HA 房间';
    $('spaceList').replaceChildren();
    for (const space of view.spaces) {
      const card = text('article', ''), title = text('h3', space.name);
      const sources = space.sources || [];
      card.append(title, text('p', sources.length ? sources.map(a => (a.name || '失联区域') + (a.available === false ? '（失联）' : '')).join('、') : '尚未关联 HA 区域', 'hint'));
      const button = text('button', '关联 HA 区域', 'secondary'); button.type = 'button'; button.onclick = () => open(space.registryId, button); card.append(button); $('spaceList').append(card);
    }
    if (!view.spaces.length) $('spaceList').append(text('p', '暂无家庭空间，请先添加空间。', 'empty-state'));
  }
  function renderChoices() {
    const areasTask = task.mode === 'areas', locked = task.uncertain || task.recovered || task.targetMissing;
    $('sourceAreaFields').hidden = !areasTask; $('sourceScopeFields').hidden = areasTask;
    const current = task.view.spaces.find(s => s.registryId === task.draft.spaceId);
    $('sourceClose').setAttribute('aria-label', areasTask ? '关闭区域关联' : '关闭家庭范围设置');
    $('sourceImpact').setAttribute('aria-label', areasTask ? '关联影响预览' : '家庭范围影响预览');
    $('sourceTitle').textContent = areasTask ? '关联 HA 区域 · ' + (current?.name || '原空间') : '调整使用范围';
    $('sourceCurrent').textContent = task.targetMissing ? '目标空间已不在当前列表或家庭范围。原选择已保留，请返回列表重新选择空间。' : '当前已保存来源：' + ((current?.sources || []).map(a => a.name || '失联区域').join('、') || '无');
    $('scopeCurrent').textContent = '当前使用：' + (task.view.managedAreas ? '已关联的 HA 房间' : '全部 HA 房间');
    $('sourceAreas').replaceChildren();
    if (areasTask) for (const area of task.view.sourceAreas) {
      const other = area.spaceId && area.spaceId !== task.draft.spaceId;
      const label = document.createElement('label'), input = document.createElement('input'); input.type = 'checkbox'; input.value = area.id;
      input.checked = task.draft.areaIds.includes(area.id); input.disabled = !!other || locked;
      label.append(input, text('span', (area.name || '失联区域') + (area.available === false ? ' · 失联，保留原关联' : '') + (other ? ' · 已归属 ' + (area.spaceName || names([area.spaceId])) : '')));
      input.onchange = changed; $('sourceAreas').append(label);
    }
    const conflicts = areasTask ? task.draft.areaIds.filter(id => { const area = task.view.sourceAreas.find(a => a.id === id); return !area || (area.spaceId && area.spaceId !== task.draft.spaceId); }) : [];
    if (conflicts.length) {
      $('sourceAreas').append(text('p', '保留的选择中有 ' + conflicts.length + ' 项已被其他空间占用或不再存在。请移除这些冲突选择后重新预览。'));
      const remove = text('button', '移除本次冲突选择', 'hs-secondary'); remove.type = 'button'; remove.disabled = locked;
      remove.onclick = () => { task.choose(task.draft.areaIds.filter(id => !conflicts.includes(id))); renderChoices(); $('sourceForm').dispatchEvent(new Event('change', {bubbles: true})); };
      $('sourceAreas').append(remove);
    }
    if (areasTask && !task.view.sourceAreas.length) $('sourceAreas').append(text('p', '暂无 HA 区域；请检查家庭连接，或保留手动创建的空间。'));
    $('managedAreas').checked = task.mode === 'familyScope' && task.draft.managedAreas; $('managedAreas').disabled = locked || areasTask;
    $('sourceCancel').textContent = task.uncertain ? '稍后核对' : '取消';
    $('sourceReturn').hidden = !task.targetMissing;
    $('sourceImpact').hidden = true; $('sourceSubmit').textContent = task.recovered ? '完成' : '预览影响'; $('sourceSubmit').disabled = task.uncertain || task.needsReload || task.targetMissing;
  }
  function changed() {
    try { if (task.mode === 'familyScope') task.chooseScope($('managedAreas').checked); else task.choose([...$('sourceAreas').querySelectorAll('input:checked')].map(n => n.value)); $('sourceImpact').hidden = true; $('sourceSubmit').textContent = '预览影响'; HomeUI.error('sourceDialog', ''); }
    catch (error) { HomeUI.error('sourceDialog', error.message); }
  }
  function open(id, trigger) {
    try {
      if (!task.uncertain) { if (id == null) task.openFamilyScope(); else task.open(id); }
      renderChoices(); $('sourceReload').hidden = !task.uncertain; HomeUI.open('sourceDialog', trigger);
      if (task.uncertain) HomeUI.error('sourceDialog', '上次保存结果尚未确认，已恢复原任务。请先重读并核对，再处理其他空间或家庭范围。');
    } catch (error) { $('status').textContent = error.message; }
  }
  $('manageScope').onclick = event => open(null, event.currentTarget);
  $('sourceDialog').addEventListener('task-closed', () => {
    if (task.uncertain) $('status').textContent = '上次保存结果尚未核对，重新打开会恢复原任务。';
  });
  $('sourceReturn').onclick = () => HomeUI.close('sourceDialog', {force: true});
  $('managedAreas').onchange = changed;
  $('sourceForm').onsubmit = async event => {
    event.preventDefault();
    if (task.recovered) { HomeUI.close('sourceDialog', {force: true}); return; }
    HomeUI.busy('sourceDialog', true);
    let focusPreview = false;
    try {
      if (!task.preview) {
        const preview = await task.inspect();
        if (preview.proposal?.noChange === true && preview.proposal?.requiresReauthorization === false) {
          $('sourceImpact').replaceChildren(text('h3', task.mode === 'familyScope' ? '家庭范围未变化' : '关联未变化'), text('p', '家庭范围保持不变，无需重新授权。'));
        } else {
          $('sourceImpact').replaceChildren(
            text('h3', '请核对影响'),
            text('p', '受影响空间：' + ((preview.affectedSpaceNames || []).join('、') || names(preview.affectedSpaceIds))),
            ...(preview.proposal?.mergedSpaceNames?.length ? [text('p', '合并为空间来源：' + preview.proposal.mergedSpaceNames.join('、'))] : []),
            text('p', Array.isArray(preview.proposal?.excludedAreaNames)
              ? '不纳入家庭范围的 HA 区域：' + (preview.proposal.excludedAreaNames.join('、') || '无')
              : '将退出家庭范围的空间：' + ((preview.proposal?.removedSpaceNames || []).join('、') || '无')),
            ...(task.mode === 'areas' ? [text('p', '本空间来源：' + (task.draft.areaIds.map(id => task.view.sourceAreas.find(a => a.id === id)?.name || '失联区域').join('、') || '无'))] : []),
            ...(task.mode === 'familyScope' && preview.proposal?.includedAreaNames?.length ? [text('p', '重新纳入家庭范围的 HA 区域：' + preview.proposal.includedAreaNames.join('、'))] : []),
            text('p', '受影响的自动化将转为“仅建议”，不会自动恢复自动执行。'),
            ...(task.mode === 'familyScope' ? [text('p', task.draft.managedAreas ? '启用后，未关联的 HA 区域退出家庭范围；这些区域的设备不再作为家庭空间设备使用。' : '不再限定为已关联区域。请核对本次重新纳入的 HA 区域。')] : []),
          );
        }
        $('sourceImpact').hidden = false; $('sourceSubmit').textContent = '确认保存'; focusPreview = true;
      } else {
        const saved = await task.save(); HomeUI.busy('sourceDialog', false); HomeUI.close('sourceDialog', {force: true}); render(); $('status').textContent = saved.unchanged === true && saved.reauthorizationRequired === false ? (task.mode === 'familyScope' ? '家庭范围未变化，无需重新授权。' : '关联未变化，无需重新授权。') : saved.projectionRefreshFailed ? subject() + '已保存，但设备目录刷新失败，请刷新列表重试；受影响自动化仍为仅建议。' : (task.mode === 'familyScope' ? '家庭范围已保存；受影响自动化需重新核对后才能自动执行。' : '空间来源已保存；受影响自动化需重新核对后才能自动执行。');
      }
    } catch (error) {
      $('sourceSubmit').textContent = '预览影响'; $('sourceImpact').hidden = true; $('sourceReload').hidden = false;
      if (task.uncertain) {
        HomeUI.clean('sourceDialog'); // The write was sent; this is an unresolved result, not an unsent edit.
        renderChoices();
      }
      HomeUI.error('sourceDialog', error.grantsInvalidated ? subject() + '配置未保存；相关自动化已转为仅建议，需要重新核对授权。选择已保留，请重读并核对后重试。' : error.status === 409 ? '资料已变化，选择已保留。请重读并核对，再重新预览。' : task.uncertain ? '保存结果暂无法确认。请重读并核对当前配置，不要重复覆盖。' : error.message);
    } finally {
      HomeUI.busy('sourceDialog', false);
      if (task.uncertain || task.needsReload || task.targetMissing) $('sourceSubmit').disabled = true;
      if (focusPreview) {
        $('sourceImpact').focus({preventScroll: true});
        $('sourceImpact').scrollIntoView({block: 'start', behavior: 'auto'});
      }
    }
  };
  $('sourceReload').onclick = async () => {
    HomeUI.busy('sourceDialog', true);
    try {
      const {matched} = await task.reload(); render(); renderChoices();
      const message = task.targetMissing ? '目标空间已不在当前列表或家庭范围，草稿已保留。请返回列表重新选择空间。' : matched ? (task.mode === 'areas' ? '当前关联已与提交一致，无需再次保存。' : '当前家庭范围已与提交一致，无需再次保存。') : '已重读当前配置，草稿已保留；请核对当前值与草稿后重新预览。';
      HomeUI.error('sourceDialog', message); if (matched) { HomeUI.clean?.('sourceDialog'); $('status').textContent = message; $('sourceReload').hidden = true; }
    }
    catch (error) { HomeUI.error('sourceDialog', '重读失败，选择仍保留：' + error.message); }
    finally { HomeUI.busy('sourceDialog', false); $('sourceSubmit').disabled = task.uncertain || task.needsReload || task.targetMissing; }
  };
  async function refresh() { try { await task.load(); render(); $('status').textContent = ''; return true; } catch (error) { $('status').textContent = error.message + '，请点击刷新列表重试。'; return false; } }
  $('addSpace').onclick = () => HomeUI.open('spaceDialog');
  $('form').onsubmit = async event => {
    event.preventDefault(); HomeUI.busy('spaceDialog', true);
    try { await request('/api/spaces', Object.fromEntries(new FormData(event.target))); HomeUI.busy('spaceDialog', false); HomeUI.close('spaceDialog', {force: true}); const refreshed = await refresh(); $('status').textContent = refreshed ? '空间已添加' : '空间已添加，列表刷新失败，请点击刷新列表'; }
    catch (error) { HomeUI.error('spaceDialog', error.message); }
    finally { HomeUI.busy('spaceDialog', false); }
  };
  $('refresh').onclick = refresh; refresh();
})(typeof globalThis !== 'undefined' ? globalThis : this);
