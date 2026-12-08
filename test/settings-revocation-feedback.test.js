const test = require('node:test');
const assert = require('node:assert/strict');
const { Readable } = require('node:stream');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { createSettingsRoutes } = require('../lib/routes/settings');
const { createHaConnection } = require('../lib/lifecycle/ha-connection');
const { createAutomationDefinitionService } = require('../lib/automation-definition-service');
const { SpaceRegistry } = require('../lib/spatial-intelligence');

const actor = { id: 'synthetic-admin', role: 'admin' };
function fixture(t, { modes = [], guard, persistFailure = false, reconnectFailure = false, previewFailure = false } = {}) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'synthetic-revocation-feedback-'));
  t.after(() => fs.rmSync(dataDir, { recursive: true, force: true }));
  const config = { homeAssistant: { url: 'http://synthetic.invalid', token: 'synthetic-secret-old' }, camera: { streamFps: 10 } };
  let disk = structuredClone(config);
  let records = modes.map((mode, id) => ({ id, mode, scope: { spaceIds: ['synthetic-room'] },
    authorization: { status: mode === 'auto' ? 'valid' : 'pending', revision: 3 }, privateEvidence: 'synthetic-private-definition' }));
  const events = [];
  const definitions = createAutomationDefinitionService({ store: {
    list: () => structuredClone(records),
    changeMany(predicate, update) {
      const changed = [];
      records = records.map(record => { if (!predicate(record)) return record; const next = update(record); changed.push(next); return next; });
      return structuredClone(changed);
    },
  } });
  const connection = createHaConnection({ config, dataDir, registry: new SpaceRegistry({ rooms: [] }),
    definitions, homeState: {}, onSpatialChange() {} });
  const routes = createSettingsRoutes({ CONFIG_PATH: path.join(dataDir, 'config.json'), config,
    accounts: { session: () => actor },
    beforeHaConnectionChanged: next => { events.push('revoke'); return guard ? guard(next) : connection.prepareSourceChange(next); },
    write(file, next) { events.push('persist'); if (persistFailure) throw Error('synthetic-private-storage'); disk = structuredClone(next); },
    onHaConnectionChanged() { events.push('reconnect'); if (reconnectFailure) throw Error('synthetic-private-reconnect'); },
    MediaHub: { restart() { events.push('preview'); if (previewFailure) throw Error('synthetic-private-preview'); } },
  });
  return { config, events, records: () => records, disk: () => disk,
    async invoke(patch = { homeAssistant: { token: 'synthetic-secret-new' } }) {
      const req = Readable.from([Buffer.from(JSON.stringify(patch))]); req.method = 'PUT'; req.account = actor;
      let status, body;
      await routes.find(route => route.matches(req, '/api/settings')).handle(req,
        { writeHead(value) { status = value; }, end(value) { body = JSON.parse(value); } }, { pathname: '/api/settings' });
      assert.doesNotMatch(JSON.stringify(body), /synthetic-secret|synthetic-private/);
      return { status, body };
    },
  };
}

for (const modes of [[], ['suggest', 'off']]) {
  test(`real source guard reports zero without false reauthorization for ${modes.join(',') || 'new empty family'}`, async t => {
    const f = fixture(t, { modes }), response = await f.invoke();
    assert.equal(response.status, 200); assert.equal(response.body.saved, true);
    assert.equal(response.body.sourceChanged, true);
    assert.equal(response.body.affectedAutomationCount, 0); assert.equal(response.body.grantsInvalidated, false);
    assert.match(response.body.message, /设置已保存.*重新核对HA设备归属/);
    assert.doesNotMatch(response.body.message, /重新授权|暂停执行|许可.*失效/);
    assert.deepEqual(f.events, ['revoke', 'persist', 'reconnect']);
    assert.deepEqual(f.records().map(record => record.mode), modes);
  });
}

test('counts only actual auto-to-suggest revocations and never returns definition records', async t => {
  const f = fixture(t, { modes: ['auto', 'suggest', 'auto', 'off'] }), response = await f.invoke();
  assert.equal(response.body.affectedAutomationCount, 2); assert.equal(response.body.grantsInvalidated, true);
  assert.match(response.body.message, /2项自动化已暂停执行，需重新授权/);
  assert.deepEqual(f.records().map(record => record.mode), ['suggest', 'suggest', 'suggest', 'off']);
  assert.deepEqual(f.records().map(record => record.authorization.revision), [4, 3, 4, 3]);
  assert.equal(f.records()[0].authorization.status, 'revoked');
  assert.deepEqual(f.events, ['revoke', 'persist', 'reconnect']);
});

test('unchanged or masked HA and model-only updates never invoke the revocation guard', async t => {
  const f = fixture(t, { modes: ['auto'] });
  for (const patch of [{ homeAssistant: { url: 'http://synthetic.invalid/', token: 'masked***token' } }, { llm: { analysisIntervalSec: 42 } }]) {
    const response = await f.invoke(patch);
    assert.equal(response.body.sourceChanged, false);
    assert.equal(response.body.affectedAutomationCount, 0); assert.equal(response.body.grantsInvalidated, false);
    assert.doesNotMatch(response.body.message, /重新授权/);
  }
  assert.deepEqual(f.events, ['persist', 'persist']); assert.equal(f.records()[0].mode, 'auto');
});

for (const modes of [[], ['auto', 'auto']]) {
  test(`failed persistence truthfully retains ${modes.length} completed revocations and the old source`, async t => {
    const f = fixture(t, { modes, persistFailure: true }), before = structuredClone(f.config), response = await f.invoke();
    assert.equal(response.status, 503); assert.equal(response.body.saved, false);
    assert.equal(Object.hasOwn(response.body, 'sourceChanged'), false);
    assert.equal(response.body.affectedAutomationCount, modes.length); assert.equal(response.body.grantsInvalidated, modes.length > 0);
    assert.match(response.body.error, /设置未保存/);
    if (modes.length) assert.match(response.body.error, /2项自动化已暂停执行，需重新授权/);
    else assert.doesNotMatch(response.body.error, /重新授权|暂停执行|失效/);
    assert.deepEqual(f.config, before); assert.deepEqual(f.disk(), before);
    assert.deepEqual(f.events, ['revoke', 'persist']);
    assert.ok(f.records().every(record => record.mode === 'suggest'));
  });
}

test('reconnect and preview failures retain the saved fact and exact nonzero authorization warning', async t => {
  const f = fixture(t, { modes: ['auto'], reconnectFailure: true, previewFailure: true });
  const response = await f.invoke({ homeAssistant: { token: 'synthetic-secret-new' }, camera: { previewFps: 12 } });
  assert.equal(response.status, 200); assert.equal(response.body.saved, true);
  assert.equal(response.body.connectionRefreshFailed, true); assert.equal(response.body.previewRefreshFailed, true);
  assert.equal(response.body.affectedAutomationCount, 1); assert.equal(response.body.grantsInvalidated, true);
  assert.match(response.body.message, /HA实时连接尚未恢复/); assert.match(response.body.message, /摄像头预览尚未恢复/);
  assert.match(response.body.message, /1项自动化已暂停执行，需重新授权/);
  assert.equal(f.disk().homeAssistant.token, 'synthetic-secret-new');
});

test('legacy non-array results stay unknown and conservative on success and persistence failure', async t => {
  for (const result of [undefined, null, true, 0, 2, {}]) for (const persistFailure of [false, true]) {
    const f = fixture(t, { guard: () => result, persistFailure }), response = await f.invoke();
    assert.equal(response.body.affectedAutomationCount, null); assert.equal(response.body.grantsInvalidated, true);
    assert.match(response.body.message || response.body.error, /许可可能已失效.*重新授权/);
    assert.doesNotMatch(response.body.message || response.body.error, /0项/);
    assert.equal(response.body.saved, !persistFailure);
  }
});

test('throw, false and thenable guards fail closed with unknown impact rather than claiming zero', async t => {
  for (const guard of [() => { throw Error('synthetic-private-guard'); }, () => false, () => Promise.resolve([]), () => Promise.reject(Error('synthetic-private-async'))]) {
    const f = fixture(t, { guard }), before = structuredClone(f.config), response = await f.invoke();
    assert.equal(response.status, 503); assert.equal(response.body.saved, false);
    assert.equal(response.body.affectedAutomationCount, null); assert.equal(response.body.grantsInvalidated, true);
    assert.match(response.body.error, /设置未保存.*可能已失效/);
    assert.deepEqual(f.events, ['revoke']); assert.deepEqual(f.config, before); assert.deepEqual(f.disk(), before);
  }
});
