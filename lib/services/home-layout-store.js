const fs = require("node:fs"),
  path = require("node:path"),
  { randomUUID } = require("node:crypto");
const Model = require("../../home-layout-model");
const { writeJsonAtomic } = require("../atomic-json");
const { createLayoutSchemes } = require('./home-layout-schemes');
function createHomeLayoutStore({ dataDir }) {
  const dir = path.join(dataDir, "home3d-data"),
    file = path.join(dir, "layout.json");
  let layout = null;
  const schemes = createLayoutSchemes({ dir, imagePath });
  function load() {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    try {
      schemes.recover();
      layout = fs.existsSync(file)
        ? Model.validate(JSON.parse(fs.readFileSync(file, "utf8")))
        : Model.empty();
      schemes.load(layout);
    } catch {
      layout = null;
    }
  }
  function get() {
    if (!layout) throw Object.assign(Error("布局存储不可用，请从本机备份恢复"), { status: 503 });
    return structuredClone(layout);
  }
  function save(input, revision) {
    checkRevision(revision);
    let next = validateInput(input);
    // Older clients omit new room fields. Preserve same-room navigation unless
    // the client explicitly supplies an empty navigation object to clear it.
    const previous=new Map(layout.rooms.map(room=>[room.id,room]));let preserved=false;
    for(const room of next.rooms){const prior=previous.get(room.id);if(!Object.hasOwn(room,'navigation')&&prior?.navigation){room.navigation=structuredClone(prior.navigation);preserved=true;}}
    if(preserved)next=validateInput(next);
    next.revision = layout.revision + 1;
    return commit(next, schemes.updated(next));
  }
  function checkRevision(revision) {
    get();
    if (revision !== layout.revision)
      throw Object.assign(Error("布局已在其他页面更新，请先重新载入"), {
        status: 409,
      });
    if (!Number.isSafeInteger(layout.revision + 1)) throw Object.assign(Error('布局版本已达上限，请导出后联系管理员'), { status: 409 });
  }
  function validateInput(input) {
    const next = Model.validate(input);
    if (next.plan && !fs.existsSync(imagePath(next.plan.imageId)))
      throw Error("户型图文件不存在，请重新导入");
    return next;
  }
  function commit(next, state) {
    // Reading migrates in memory only. Keep the original legacy layout before
    // the first canonical write, so rolling back never relies on a lossy reader.
    if(fs.existsSync(file)){
      const original=JSON.parse(fs.readFileSync(file,'utf8'));
      const legacy=(original.rooms||[]).some(room=>(room.decor?.items||[]).some(item=>Object.hasOwn(item,'model')))||
        (original.devices||[]).some(device=>device.appearance&&Object.hasOwn(device.appearance,'model'));
      const rollbackFile=path.join(dir,'appearance-legacy-layout.json');
      if(legacy&&!fs.existsSync(rollbackFile))writeJsonAtomic(rollbackFile,original);
    }
    if (fs.existsSync(file))
      writeJsonAtomic(path.join(dir, "previous-layout.json"), layout);
    try { schemes.commit(next, state); } catch (error) { if (error.requiresReload) layout = null; throw error; }
    layout = next;
    return get();
  }
  function listSchemes() { return schemes.list(get()); }
  function getScheme(id) { get(); const row = schemes.get(id); return { scheme: schemes.summary(row), layout: row.layout }; }
  function createScheme({ name, layout: input, revision, activate = true } = {}, { id } = {}) {
    checkRevision(revision);
    if (typeof activate !== 'boolean') throw Object.assign(Error('方案启用参数无效'), { status: 400 });
    const next = validateInput(input); next.revision = layout.revision + 1;
    const result = schemes.create(next, name, activate, id);
    let activeLayout = next;
    if (!activate) {
      activeLayout = get(); activeLayout.revision = next.revision;
      result.state.schemes.find(row => row.id === result.state.activeId).layout = activeLayout;
    }
    const saved = commit(activeLayout, result.state);
    return { scheme: result.scheme, activeId: schemes.activeId(), layout: saved };
  }
  function activateScheme(id, revision) {
    checkRevision(revision);
    const row = schemes.get(id);
    if (id === schemes.activeId()) return { scheme: schemes.summary(row), activeId: id, layout: get() };
    const next = validateInput(row.layout); next.revision = layout.revision + 1;
    const saved = commit(next, schemes.select(id, next));
    return { scheme: schemes.summary(schemes.get(id)), activeId: id, layout: saved };
  }
  function renameScheme(id, name, revision) {
    checkRevision(revision);
    const next = get(); next.revision = layout.revision + 1;
    const saved = commit(next, schemes.rename(id, name, next));
    return { scheme: schemes.summary(schemes.get(id)), activeId: schemes.activeId(), layout: saved };
  }
  function deleteScheme(id, revision) {
    checkRevision(revision);
    const next = get(); next.revision = layout.revision + 1;
    const saved = commit(next, schemes.remove(id, next));
    return { deletedId: id, activeId: schemes.activeId(), layout: saved };
  }
  function imagePath(id) {
    if (typeof id !== "string" || !/^[a-f0-9-]{36}$/.test(id))
      throw Error("户型图标识无效");
    return path.join(dir, "plan-" + id + ".png");
  }
  function upload(bytes) {
    if (
      bytes.length < 33 ||
      bytes.length > 8 * 1024 * 1024 ||
      !bytes
        .subarray(0, 8)
        .equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) ||
      bytes.toString("ascii", 12, 16) !== "IHDR"
    )
      throw Error("仅支持有效 PNG 户型图");
    const width = bytes.readUInt32BE(16),
      height = bytes.readUInt32BE(20);
    if (
      width < 1 ||
      height < 1 ||
      width > 4096 ||
      height > 4096 ||
      width * height > 12000000
    )
      throw Error("户型图尺寸超出限制");
    const id = randomUUID();
    fs.writeFileSync(imagePath(id), bytes, { mode: 0o600, flag: "wx" });
    return { id, width, height };
  }
  function image(id) {
    return fs.readFileSync(imagePath(id));
  }
  return { load, get, save, upload, image, listSchemes, getScheme, createScheme, activateScheme, renameScheme, deleteScheme };
}
module.exports = { createHomeLayoutStore };
