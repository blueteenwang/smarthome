import {mountPlanReviewCanvas} from "./plan-review-canvas.mjs";
// Same-origin previews only; never uploads images, calls a model or changes a layout.
const cloneLocalReview = value => structuredClone(value);
const SVG = 'http://www.w3.org/2000/svg';
function checkedCandidates(input) {
  if (!Array.isArray(input) || input.length > 120) throw Error('本地轮廓资料无效，请重新识别');
  const ids = new Set();
  for (const row of input) {
    if (!row || typeof row.id !== 'string' || !row.id || ids.has(row.id) ||
        !Array.isArray(row.points) || (row.disabled !== true && row.points.length < 3) || row.points.some(p => !Number.isFinite(p.x) || !Number.isFinite(p.z)) ||
        !Number.isFinite(row.area) || (row.disabled !== true && row.area <= 0) || typeof row.recommended !== 'boolean' ||
        (row.disabled !== undefined && typeof row.disabled !== 'boolean') ||
        ![null, 'nested-outline', 'invalid-geometry', 'existing-overlap', 'capacity-limit', 'adopted'].includes(row.reason) || !Array.isArray(row.conflictsWith) ||
        row.conflictsWith.some(id => typeof id !== 'string') || (row.disabled !== true && (!row.room || typeof row.room.id !== 'string')))
      throw Error('本地轮廓资料无效，请重新识别');
    ids.add(row.id);
  }
  if (input.some(row => row.conflictsWith.some(id => id === row.id || !ids.has(id))))
    throw Error('轮廓冲突资料无效，请重新识别');
  return cloneLocalReview(input);
}
export class LocalPlanReview {
  constructor({root, HomeUI = globalThis.HomeUI}) {
    this.root = root;
    this.ui = HomeUI;
    this.generation = 0;
  }
  mount() {
    if (this.dialog) return;
    const dialog = document.createElement('dialog');
    dialog.className = 'hs-dialog h3-local-plan-task';
    // Choices are retained in lastTask; closing cannot discard layout changes.
    dialog.dataset.guardChanges = 'false';
    dialog.setAttribute('aria-labelledby', 'localPlanTitle');
    dialog.innerHTML = `<header class="hs-dialog-header"><div><h2 id="localPlanTitle">核对本地识别的空间</h2><p>只在本机处理 · 尚未更改布局</p></div><button type="button" class="hs-close" data-dialog-close aria-label="关闭轮廓核对">×</button></header><div class="hs-dialog-body"><p>点选图中的空间，核对后采用。轮廓可能包含图纸线框。</p><div class="h3-local-plan-grid"><figure data-preview></figure><div data-candidates></div></div><p data-selection role="status" aria-live="polite"></p><p data-dialog-error role="alert" tabindex="-1" hidden></p><p>采用后进入可编辑布局草稿，仍需核对尺寸、名称与空间关联并保存；不操作设备、不发送图片。</p></div><footer class="hs-dialog-footer"><button type="button" class="secondary" data-dialog-close>取消</button><button type="button" class="hs-primary" data-accept>采用所选空间</button></footer>`;
    this.root.append(dialog);
    this.dialog = dialog;
    this.q = selector => dialog.querySelector(selector);
    this.q('[data-accept]').onclick = () => this.accept();
    dialog.addEventListener('task-closed', () => {
      if (this.expectedClosures) { this.expectedClosures--; return; }
      const task = this.task;
      if (task) { this.task = null; this.previewCanvas?.dispose(); this.previewTask=null; task.resolve(null); }
    });
  }
  open({candidates, preview = {}, baseToken, getBaseToken, trigger, selectedIds, viewState} = {}) {
    if (typeof getBaseToken !== 'function') throw Error('缺少当前布局核对信息');
    const rows = checkedCandidates(candidates);
    const selected = selectedIds === undefined ? rows.filter(row => row.recommended && !row.disabled).map(row => row.id) : selectedIds;
    if (!Array.isArray(selected) || new Set(selected).size !== selected.length || selected.some(id => !rows.some(row => row.id === id && !row.disabled)))
      throw Error('轮廓选择资料无效，请重新识别');
    this.mount();
    if (this.task) this.task.resolve(null);
    const generation = ++this.generation;
    const task = {candidates: rows, preview: cloneLocalReview(preview), baseToken, getBaseToken, selected: new Set(selected), generation};
    const answer = new Promise(resolve => { task.resolve = resolve; });
    task.viewState=viewState?cloneLocalReview(viewState):null;
    this.task = this.lastTask = task;
    this.render();
    this.ui.open(this.dialog, trigger);
    this.ui.clean(this.dialog);
    this.ui.error(this.dialog, '');
    return answer;
  }
  reopen({trigger} = {}) {
    const old = this.lastTask;
    if (!old) throw Error('还没有可重新核对的本地识别结果');
    return this.open({candidates: old.candidates, preview: old.preview, baseToken: old.baseToken, getBaseToken: old.getBaseToken, selectedIds: [...old.selected], viewState:old.viewState, trigger});
  }
  advanceAfterAdoption(answer, {baseToken, nextBaseToken, candidates} = {}) {
    const task = this.lastTask;
    if (!task || this.task || !answer || !task.acceptedAnswer || task.acceptedAnswer !== answer ||
      JSON.stringify(answer.candidateIds) !== JSON.stringify(task.acceptedCandidateIds) || task.baseToken !== baseToken ||
      typeof nextBaseToken !== 'string' || !nextBaseToken || task.getBaseToken() !== nextBaseToken) return false;
    let rows;
    try { rows = checkedCandidates(candidates); } catch { return false; }
    const original = new Map(task.candidates.map(row => [row.id, row]));
    if (rows.length !== original.size || rows.some(row => !original.has(row.id) ||
      JSON.stringify(row.room) !== JSON.stringify(original.get(row.id).room) ||
      JSON.stringify(row.points) !== JSON.stringify(original.get(row.id).points))) return false;
    if (answer.candidateIds.some(id => !rows.some(row => row.id === id && row.disabled && row.reason === 'adopted'))) return false;
    if (this.task || task !== this.lastTask || task.getBaseToken() !== nextBaseToken) return false;
    task.candidates = rows; task.baseToken = nextBaseToken;
    task.selected = new Set([...task.selected].filter(id => rows.some(row => row.id === id && !row.disabled)));
    task.acceptedAnswer = null;
    return true;
  }
  conflicts(task, row) {
    return task.candidates.filter(other => other.id !== row.id && task.selected.has(other.id) &&
      (row.conflictsWith.includes(other.id) || other.conflictsWith.includes(row.id)));
  }
  choose(id, selected) {
    const task = this.task;
    const row = task?.candidates.find(item => item.id === id);
    if (!row || this.busy) return false;
    if (row.disabled) { this.ui.error(this.dialog, '这个轮廓目前不可采用，请核对边界或已有空间；原候选资料仍保留'); this.render(); return false; }
    const conflicts = selected ? this.conflicts(task, row) : [];
    if (conflicts.length) {
      const numbers = conflicts.map(item => task.candidates.indexOf(item) + 1).join('、');
      this.ui.error(this.dialog, '这个轮廓与已选轮廓 ' + numbers + ' 包含同一片空间。请先取消对应轮廓，再选择内部房间；不会自动替你取消。');
      this.render();
      return false;
    }
    if (selected) task.selected.add(id); else task.selected.delete(id);
    this.ui.error(this.dialog, '');
    this.render();
    this.inputs?.get(id)?.focus({preventScroll: true});
    return true;
  }
  render() {
    const task = this.task;
    if (!task) return;
    const list = this.q('[data-candidates]');
    this.inputs = new Map();
    list.replaceChildren();
    for (const [index, row] of task.candidates.entries()) {
      const label = document.createElement('label');
      const input = document.createElement('input');
      input.type = 'checkbox'; input.checked = task.selected.has(row.id); input.disabled = Boolean(this.busy || row.disabled);
      input.setAttribute('aria-label', '保留轮廓 ' + (index + 1));
      this.inputs.set(row.id, input);
      input.onchange = () => {
        if (this.task !== task) return;
        this.choose(row.id, input.checked);
      };
      const text = document.createElement('span');
      text.textContent = '轮廓 ' + (index + 1) + ' · ' + (row.area > 0 ? row.area.toFixed(1) + ' ㎡' : '面积待核对') + ' · ' +
        (row.reason === 'adopted' ? '已采用到布局草稿' : row.reason === 'capacity-limit' ? '布局空间已达上限，先移除不需要的空间' : row.reason === 'invalid-geometry' ? '边界无效，不能采用；原轮廓仍保留，可手动描绘' : row.reason === 'existing-overlap' ? '与已有空间重叠，不能采用；已有空间保持不变' : row.reason === 'nested-outline' ? '内嵌闭合轮廓，是否为独立房间待核对' : row.recommended ? '建议保留，仍需核对边界' : '待核对');
      label.append(input, text); list.append(label);
    }
    if (!task.candidates.length) { const note = document.createElement('p'); note.textContent = '未找到可用闭合轮廓。可取消后裁剪图纸重新识别，或手动描绘空间。'; list.append(note); }
    const selected = task.candidates.filter(row => task.selected.has(row.id));
    const conflict = selected.some(row => this.conflicts(task, row).length);
    this.q('[data-selection]').textContent = '已选 ' + selected.length + ' / ' + task.candidates.length + ' 个轮廓。' + (conflict ? '已选轮廓相互包含，请取消其中一个后再采用。' : '未采用的轮廓仍保留在本次核对结果中。');
    this.q('[data-accept]').disabled = Boolean(this.busy || !selected.length || conflict);
    this.renderPreview(task);
  }
  renderPreview(task) {
    const host = this.q('[data-preview]');
    if(this.previewTask===task){this.syncPreview(task);return;}
    this.previewCanvas?.dispose();host.replaceChildren();this.previewPolygons=new Map();this.previewTask=task;
    const points = task.candidates.flatMap(row => row.points);
    if (!points.length) return;
    const minX = Math.min(0, ...points.map(p => p.x)), minZ = Math.min(0, ...points.map(p => p.z));
    const width = Math.max(1, Number(task.preview.width) || 0, ...points.map(p => p.x)) - minX;
    const height = Math.max(1, Number(task.preview.height) || 0, ...points.map(p => p.z)) - minZ;
    const svg = document.createElementNS(SVG, 'svg');
    svg.setAttribute('viewBox', [minX, minZ, width, height].join(' '));
    svg.setAttribute('role', 'group'); svg.setAttribute('aria-label', '候选空间，可直接点选并缩放查看');
    // Only the application-provided same-origin image path is eligible for display.
    if (typeof task.preview.imageUrl === 'string' && task.preview.imageUrl.startsWith('/api/home3d/') && !/[?#]/.test(task.preview.imageUrl)) {
      const image = document.createElementNS(SVG, 'image'); image.setAttribute('href', task.preview.imageUrl); image.setAttribute('width', width); image.setAttribute('height', height); svg.append(image);
    }
    for (const [index, row] of task.candidates.entries()) {
      if (!row.points.length) continue;
      const polygon = document.createElementNS(SVG, 'polygon');
      polygon.setAttribute('points', row.points.map(p => p.x + ',' + p.z).join(' '));
      polygon.setAttribute('class', row.disabled ? 'is-disabled' : task.selected.has(row.id) ? 'is-selected' : row.reason === 'nested-outline' ? 'is-uncertain' : '');
      polygon.setAttribute('vector-effect', 'non-scaling-stroke');
      polygon.setAttribute('data-candidate-id',row.id);polygon.dataset.candidateId=row.id;
      polygon.setAttribute('role','checkbox');polygon.setAttribute('tabindex','0');
      polygon.setAttribute('aria-label','保留图中轮廓 '+(index+1));this.previewPolygons.set(row.id,polygon);
      const title = document.createElementNS(SVG, 'title'); title.textContent = '轮廓 ' + (index + 1); polygon.append(title); svg.append(polygon);
      const text = document.createElementNS(SVG, 'text');
      text.setAttribute('x', row.points.reduce((n, p) => n + p.x, 0) / row.points.length);
      text.setAttribute('y', row.points.reduce((n, p) => n + p.z, 0) / row.points.length);
      text.setAttribute('font-size', Math.max(width, height) / 28); text.textContent = String(index + 1); svg.append(text);
    }
    const bounds={left:Math.min(...points.map(p=>p.x)),top:Math.min(...points.map(p=>p.z)),right:Math.max(...points.map(p=>p.x)),bottom:Math.max(...points.map(p=>p.z))};
    const pad=Math.max(2,Math.max(bounds.right-bounds.left,bounds.bottom-bounds.top)*.06);
    const fitBox=[bounds.left-pad,bounds.top-pad,Math.max(1,bounds.right-bounds.left+2*pad),Math.max(1,bounds.bottom-bounds.top+2*pad)];
    svg.setAttribute('viewBox',fitBox.join(' '));
    host.append(svg);
    const tools=document.createElement('div');tools.className='h3-plan-preview-tools';tools.setAttribute('role','group');tools.setAttribute('aria-label','图纸查看');
    const button=(label,text,handler)=>{const node=document.createElement('button');node.type='button';node.className='secondary';node.textContent=text;node.setAttribute('aria-label',label);node.onclick=handler;tools.append(node);return node;};
    button('放大图纸','＋',()=>this.previewCanvas?.zoomIn());button('缩小图纸','−',()=>this.previewCanvas?.zoomOut());
    button('适合候选空间','适应',()=>this.previewCanvas?.fit());button('查看整张图纸','整图',()=>this.previewCanvas?.fit({viewBox:[minX,minZ,width,height]}));host.append(tools);
    const caption=document.createElement('figcaption');caption.textContent='点选轮廓，拖动查看；双指可缩放。';host.append(caption);
    this.previewCanvas=mountPlanReviewCanvas({svg,taskId:task.generation,isCurrent:()=>this.task===task&&!this.busy,
      choose:(id,selected)=>{const accepted=this.choose(id,selected);this.previewPolygons?.get(id)?.focus?.({preventScroll:true});return accepted;},
      isSelected:id=>task.selected.has(id),viewState:task.viewState||{viewBox:fitBox},onViewChange:state=>{task.viewState=state;}});
    this.syncPreview(task);
  }
  syncPreview(task){
    for(const row of task.candidates){const polygon=this.previewPolygons?.get(row.id);if(!polygon)continue;
      polygon.setAttribute('class',row.disabled?'is-disabled':task.selected.has(row.id)?'is-selected':row.reason==='nested-outline'?'is-uncertain':'');
      polygon.setAttribute('aria-checked',String(task.selected.has(row.id)));polygon.setAttribute('aria-disabled',String(this.busy||row.disabled));
    }
  }
  accept() {
    const task = this.task;
    if (!task || this.busy) return;
    this.busy = true; this.ui.busy(this.dialog, true);
    let accepted = null;
    try {
      if (task !== this.task || task.generation !== this.generation || task.getBaseToken() !== task.baseToken)
        throw Error('识别期间布局已变化，未采用轮廓。当前草稿与本次选择均保留；请返回布局核对后重新识别。');
      const rows = task.candidates.filter(row => task.selected.has(row.id));
      if (rows.some(row => row.disabled)) throw Error('所选轮廓目前不可采用，请重新核对');
      if (!rows.length) throw Error('请至少选择一个空间，或取消保留当前布局');
      if (rows.some(row => this.conflicts(task, row).length)) throw Error('已选轮廓相互包含，请先取消冲突轮廓');
      accepted = {candidateIds: rows.map(row => row.id), rooms: rows.map(row => cloneLocalReview(row.room))};
    } catch (error) { this.ui.error(this.dialog, error.message); }
    finally { this.ui.busy(this.dialog, false); this.busy = false; this.render(); }
    if (accepted && this.task === task) {
      task.acceptedAnswer = accepted;
      task.acceptedCandidateIds = [...accepted.candidateIds];
      this.task = null; this.previewCanvas?.dispose();this.previewTask=null;this.ui.clean(this.dialog);
      if (this.dialog.open) this.expectedClosures = (this.expectedClosures || 0) + 1;
      this.ui.close(this.dialog, {force: true}); task.resolve(accepted);
    }
  }
}
