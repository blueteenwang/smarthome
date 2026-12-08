const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const HomeOverviewState = require('../home-overview-state');
const html = fs.readFileSync(require.resolve('../index-world.html'), 'utf8');

function fixture(occupancy, { cameraOnly = false } = {}) {
  let now = 100000;
  class Clock extends Date { static now() { return now; } }
  const nodes = new Map(), node = id => {
    if (!nodes.has(id)) nodes.set(id, { textContent: '', innerHTML: '' }); return nodes.get(id);
  };
  const state = { rooms: cameraOnly ? [] : [{ id: 'synthetic-room', name: '示例书房' }], devices: [], homeState: null,
    overviewFacts: { epoch: 0, kind: 'catalog', spaces: [{ id: 'synthetic-room', name: '示例书房', occupancy }] } };
  const context = vm.createContext({ state, homeConnection: { sourceEpoch: 0 }, Date: Clock, HomeOverviewState,
    $: node, renderHomeOnboarding() {}, renderHomeBriefing() {}, renderSuggestions() {}, esc: String,
    deviceRoom: () => '', isPrimaryAccessory: () => false, deviceOn: () => false, homeMetricValue: () => '',
    familyNavigation: null, document: { hidden:false,documentElement:{dataset:{view:'home'}},querySelectorAll: () => [] },
    api() { assert.fail('Rendering must not fetch data or call a model'); } });
  const start = html.indexOf('function homeOccupancyPresentation('), end = html.indexOf('\nconst hvacZh=', start);
  vm.runInContext(html.slice(start, end), context);
  const visionStart = html.indexOf('function renderCameraScopeStatus('), visionEnd = html.indexOf('\nasync function loadAnalysis', visionStart);
  assert.ok(visionStart >= 0 && visionEnd > visionStart, 'exercise the actual camera-scope presentation boundary');
  vm.runInContext(html.slice(visionStart, visionEnd), context);
  return { state, context, node, render: () => context.renderRooms(), advance: ms => { now += ms; },
    displayed: () => ({ headline: node('#homeState').textContent, summary: node('#presenceText').textContent,
      cards: node('#roomGrid').innerHTML }) };
}

const fact = (patch = {}) => ({ value: 'occupied', updatedAt: 100000, expiresAt: 190000, confidence: 0.9, phase: 'presence', ...patch });
test('fresh, stale, paused, blocked and failed vision updates cannot replace structured room facts in any display slot', () => {
  for (const occupancy of [fact(), fact({ value: 'vacant', phase: 'vacant' }), null,
    fact({ phase: 'motion-held' }), fact({ value: 'unknown', phase: 'absence-pending' }),
    fact({ decision: { status: 'conflict' } }), fact({ updatedAt: 39999 })]) {
    const f = fixture(occupancy); f.render(); const before = f.displayed();
    assert.ok(before.headline); assert.ok(before.summary);
    const original = JSON.stringify(occupancy);
    for (const analysis of [
      { timestamp: 100000, parsed: { occupied: occupancy?.value !== 'occupied', scene: 'synthetic-opposite-frame', status: ['synthetic-frame-details'] } },
      { timestamp: 100000, stale: true, parsed: { occupied: true } },
      { perceptionEnabled: false },
      { status: { state: 'blocked', message: 'synthetic-camera-blocked' } },
      { status: { state: 'retrying', message: 'synthetic-camera-retrying', retryable: true } },
      {},
    ]) {
      f.context.renderAnalysisData(analysis);
      assert.deepEqual(f.displayed(), before);
    }
    f.context.renderVisionFailure({ message: 'synthetic-camera-failed' });
    assert.deepEqual(f.displayed(), before);
    assert.match(f.node('#visionText').textContent, /synthetic-camera-failed/);
    assert.equal(JSON.stringify(occupancy), original);
  }
});

test('a fresh opposite camera frame cannot upgrade room facts that expired since the previous room render', () => {
  const f = fixture(fact()); f.render(); assert.match(f.displayed().cards, /room-presence occupied/);
  f.advance(61000); f.render(); const expired = f.displayed();
  assert.match(expired.cards, /待确认/); assert.doesNotMatch(expired.cards, /room-presence occupied/);
  f.context.renderAnalysisData({ timestamp: 161000, parsed: { occupied: true, scene: 'synthetic-fresh-camera' } });
  assert.deepEqual(f.displayed(), expired);
});

test('camera-only households retain frame-scoped fallback when room rendering runs afterward', () => {
  const f = fixture(null, { cameraOnly: true });
  for (const occupied of [true, false]) {
    f.context.renderAnalysisData({ timestamp: 100000, parsed: { occupied, scene: 'synthetic-camera-only', status: ['synthetic-frame-only-status'] } });
    const headline = f.node('#homeState').textContent, summary = f.node('#presenceText').textContent;
    assert.match(headline, /画面/); assert.doesNotMatch(headline, /家中无人|全家无人/);
    f.render(); assert.equal(f.node('#homeState').textContent, headline); assert.equal(f.node('#presenceText').textContent, summary);
  }
  f.context.renderAnalysisData({ perceptionEnabled: false });
  assert.match(f.node('#visionText').textContent, /暂停/);
  assert.doesNotMatch(f.node('#homeState').textContent, /确认有人|家中无人|全家无人/);
  f.context.renderVisionFailure({ message: 'synthetic-camera-only-error' });
  assert.match(f.node('#presenceText').textContent, /无法确认.*画面.*人员/);
  assert.doesNotMatch(f.node('#presenceText').textContent, /家中无人|全家无人|确认有人/);
});

test('removing the final structured room clears its occupancy claim and permits a later camera fallback without resurrecting it', () => {
  const f = fixture(fact()); f.render();
  const occupied = f.displayed(); assert.match(occupied.summary, /^1 个空间确认有人/);
  f.state.rooms = []; f.state.overviewFacts.spaces = []; f.render();
  const empty = f.displayed();
  assert.notEqual(empty.headline, occupied.headline); assert.notEqual(empty.summary, occupied.summary);
  assert.doesNotMatch(empty.headline + empty.summary, /确认有人|已监测空间无人/);
  assert.match(empty.cards, /还没有空间信息/);
  f.context.renderAnalysisData({ timestamp: 100000, parsed: { occupied: false, status: ['synthetic-new-camera-only'] } });
  const cameraHeadline = f.node('#homeState').textContent, cameraSummary = f.node('#presenceText').textContent;
  assert.match(cameraHeadline, /画面/); f.render();
  assert.equal(f.node('#homeState').textContent, cameraHeadline); assert.equal(f.node('#presenceText').textContent, cameraSummary);
  // A subsequent structural batch takes ownership again; removing it must
  // clear that batch rather than restore a previous camera or room claim.
  f.state.rooms = [{ id: 'synthetic-room', name: '示例书房' }];
  f.state.overviewFacts.spaces = [{ id: 'synthetic-room', name: '示例书房', occupancy: fact() }]; f.render();
  assert.match(f.displayed().summary, /^1 个空间确认有人/);
  f.state.rooms = []; f.state.overviewFacts.spaces = []; f.render();
  assert.doesNotMatch(f.node('#homeState').textContent + f.node('#presenceText').textContent, /确认有人|已监测空间无人|synthetic-new-camera-only/);
});
