const fs = require('node:fs');
const path = require('node:path');
const { randomUUID, createHash } = require('node:crypto');
const { writeJsonAtomic } = require('../atomic-json');
const Model = require('../../home-layout-model');

const LIMIT = 30, MAX_BYTES = 32 * 1024 * 1024;
const failure = (message, status = 400) => Object.assign(Error(message), { status });
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const validId = id => typeof id === 'string' && /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(id);
function name(value) {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > 60 || /[\u0000-\u001f\u007f]/.test(value))
    throw failure('请填写 1–60 字的方案名称');
  return value.trim();
}
function summary(scheme) {
  return { id: scheme.id, name: scheme.name, createdAt: scheme.createdAt, updatedAt: scheme.updatedAt,
    rooms: scheme.layout.rooms.length, devices: scheme.layout.devices.length,
    planImageId: scheme.layout.plan?.imageId || null };
}

// layout.json remains the compatibility head. A bounded redo journal makes a
// scheme switch recoverable across the head and the one private scheme ledger.
function createLayoutSchemes({ dir, imagePath }) {
  const head = path.join(dir, 'layout.json'), file = path.join(dir, 'schemes.json'),
    journal = path.join(dir, 'scheme-transaction.json');
  let state = null;
  function read(filePath) {
    if (!fs.existsSync(filePath)) return null;
    const bytes = fs.readFileSync(filePath);
    if (bytes.length > MAX_BYTES) throw failure('布局方案存储超出限制，请从备份恢复', 503);
    return bytes;
  }
  function validate(value) {
    if (!value || value.version !== 1 || !validId(value.activeId) || !Array.isArray(value.schemes) ||
        value.schemes.length < 1 || value.schemes.length > LIMIT) throw failure('布局方案存储无效，请从备份恢复', 503);
    const ids = new Set();
    const schemes = value.schemes.map(row => {
      if (!row || !validId(row.id) || ids.has(row.id) || !Number.isFinite(Date.parse(row.createdAt)) ||
          !Number.isFinite(Date.parse(row.updatedAt))) throw failure('布局方案记录无效，请从备份恢复', 503);
      ids.add(row.id);
      return { id: row.id, name: name(row.name), createdAt: row.createdAt, updatedAt: row.updatedAt, layout: Model.validate(row.layout) };
    });
    if (!ids.has(value.activeId)) throw failure('当前布局方案不存在，请从备份恢复', 503);
    return { version: 1, activeId: value.activeId, schemes };
  }
  const hashFile = filePath => { const bytes = read(filePath); return bytes && digest(bytes); };
  const active = value => value.schemes.find(row => row.id === value.activeId);
  function checkImages(value) {
    for (const row of value.schemes) if (row.layout.plan && !fs.existsSync(imagePath(row.layout.plan.imageId)))
      throw failure('方案的户型图文件不存在，请从完整备份恢复', 503);
  }
  function recover() {
    if (!fs.existsSync(journal)) return;
    const pending = JSON.parse(read(journal).toString('utf8'));
    if (!pending || pending.version !== 1 || !pending.before || !pending.after) throw failure('布局保存中断，请从备份恢复', 503);
    for (const value of [pending.before.head, pending.before.state]) if (value !== null && (typeof value !== 'string' || !/^[a-f0-9]{64}$/.test(value)))
      throw failure('布局保存记录损坏，请从备份恢复', 503);
    const nextState = validate(pending.after.state), nextLayout = Model.validate(pending.after.layout);
    if (!same(active(nextState).layout, nextLayout)) throw failure('布局保存记录不一致，请从备份恢复', 503);
    checkImages(nextState);
    const afterHead = digest(JSON.stringify(nextLayout, null, 2)), afterState = digest(JSON.stringify(nextState, null, 2));
    for (const [target, before, after] of [[head, pending.before.head, afterHead], [file, pending.before.state, afterState]]) {
      const current = hashFile(target);
      if (current !== before && current !== after) throw failure('布局保存记录与文件冲突，请从备份恢复', 503);
    }
    writeJsonAtomic(head, nextLayout);
    writeJsonAtomic(file, nextState);
    fs.unlinkSync(journal);
  }
  function load(layout) {
    state = null;
    if (fs.existsSync(file)) {
      state = validate(JSON.parse(read(file).toString('utf8')));
      if (!same(active(state).layout, layout)) throw failure('布局与方案记录不一致，请从备份恢复', 503);
      checkImages(state);
    } else {
      const now = new Date().toISOString();
      state = { version: 1, activeId: randomUUID(), schemes: [] };
      state.schemes.push({ id: state.activeId, name: '原有布局', createdAt: now, updatedAt: now, layout: structuredClone(layout) });
    }
  }
  function requireState() { if (!state) throw failure('布局方案存储不可用，请从备份恢复', 503); }
  function get(id) {
    requireState();
    if (!validId(id)) throw failure('布局方案标识无效');
    const row = state.schemes.find(item => item.id === id);
    if (!row) throw failure('布局方案不存在', 404);
    return structuredClone(row);
  }
  function list(layout) {
    requireState();
    return { activeId: state.activeId, revision: layout.revision, schemes: state.schemes.map(summary) };
  }
  function commit(nextLayout, nextState) {
    requireState();
    nextState = validate(nextState);
    checkImages(nextState);
    if (!same(active(nextState).layout, nextLayout)) throw failure('布局方案保存不一致', 503);
    const pending = { version: 1, before: { head: hashFile(head), state: hashFile(file) }, after: { layout: nextLayout, state: nextState } };
    if (Buffer.byteLength(JSON.stringify(pending, null, 2)) > MAX_BYTES) throw failure('方案内容过多，请先导出备份后精简布局', 413);
    // The first write preserves the exact legacy bytes, including fields that
    // canonical readers migrate. Reads and previews never create this backup.
    const original = path.join(dir, 'layout-before-schemes.json');
    if (fs.existsSync(head) && !fs.existsSync(file) && !fs.existsSync(original)) {
      fs.copyFileSync(head, original, fs.constants.COPYFILE_EXCL); fs.chmodSync(original, 0o600);
    }
    try {
      writeJsonAtomic(journal, pending);
      writeJsonAtomic(head, nextLayout);
      writeJsonAtomic(file, nextState);
      fs.unlinkSync(journal);
      state = nextState;
    } catch (error) {
      state = null;
      throw Object.assign(failure('布局保存未完成，请重新启动服务恢复；当前方案不会被自动舍弃', 503), { requiresReload: true });
    }
  }
  function updated(layout) {
    requireState();
    const next = structuredClone(state), row = active(next);
    row.layout = structuredClone(layout); row.updatedAt = new Date().toISOString();
    return next;
  }
  function create(layout, title, activate = true, id = randomUUID()) {
    requireState();
    if (!validId(id) || state.schemes.some(row => row.id === id)) throw failure('布局方案标识无效或已存在', 409);
    if (state.schemes.length >= LIMIT) throw failure('最多保留 30 个布局方案；请在布局方案中导出并删除不再需要的旧方案，当前布局未修改', 409);
    const next = structuredClone(state), now = new Date().toISOString(), row = { id, name: name(title), createdAt: now, updatedAt: now, layout: structuredClone(layout) };
    next.schemes.push(row);
    if (activate) next.activeId = row.id;
    return { state: next, scheme: summary(row) };
  }
  function select(id, layout) {
    get(id);
    const next = structuredClone(state); next.activeId = id;
    const row = active(next); row.layout = structuredClone(layout); row.updatedAt = new Date().toISOString();
    return next;
  }
  function rename(id, title, layout) {
    get(id);
    const next = updated(layout), row = next.schemes.find(item => item.id === id);
    row.name = name(title); row.updatedAt = new Date().toISOString(); return next;
  }
  function remove(id, layout) {
    get(id);
    if (id === state.activeId) throw failure('当前使用的方案不能删除，请先切换到其他方案', 409);
    const next = updated(layout); next.schemes = next.schemes.filter(row => row.id !== id); return next;
  }
  return { recover, load, list, get, updated, create, select, rename, remove, commit, summary, activeId: () => state?.activeId };
}
module.exports = { createLayoutSchemes };
