const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const HomeOverviewState = require('../home-overview-state');
const html = fs.readFileSync(require.resolve('../index-world.html'), 'utf8');

const batch = (sourceRevision, revision, startedAt, epoch = 0) => ({ kind: 'catalog', sourceRevision,
  revision, startedAt, requestSequence: startedAt, batchAt: startedAt + 1, epoch, spaces: [] });

test('a late result from a retired source cannot replace its successor, even with a larger household revision', () => {
  const a = HomeOverviewState.select(null, batch('synthetic-source-a', 80, 10));
  const b = HomeOverviewState.select(a, batch('synthetic-source-b', 1, 20));
  assert.equal(b.sourceRevision, 'synthetic-source-b');
  const late = HomeOverviewState.select(b, batch('synthetic-source-a', 999, 15));
  assert.equal(late, b);
});

test('a lower client source epoch cannot restore cleared facts', () => {
  const current = HomeOverviewState.select(null, batch('synthetic-source-b', 1, 20, 2));
  assert.equal(HomeOverviewState.select(current, batch('synthetic-source-a', 100, 30, 1)), current);
  const next = HomeOverviewState.select(current, batch('synthetic-source-c', 0, 40, 3));
  assert.equal(next.sourceRevision, 'synthetic-source-c');
});

function renderFixture(occupancy, clock = () => 100000) {
  const nodes = new Map();
  const node = id => { if (!nodes.has(id)) nodes.set(id, { textContent: '', innerHTML: '' }); return nodes.get(id); };
  class Clock extends Date { static now() { return clock(); } }
  const state = { rooms: [{ id: 'synthetic-room', name: '示例书房' }], devices: [],
    overviewFacts: { epoch: 0, kind: 'catalog', spaces: [{ id: 'synthetic-room', name: '示例书房', occupancy }] },
    homeState: { spaces: { 示例书房: { id: '示例书房', name: '示例书房', occupancy: { value: 'occupied', updatedAt: 100000, confidence: 1 } } } } };
  const context = vm.createContext({ state, homeConnection: { sourceEpoch: 0 }, HomeOverviewState, Date: Clock,
    $: node, renderHomeOnboarding() {}, renderHomeBriefing() {}, esc: String, deviceRoom: () => '',
    isPrimaryAccessory: () => false, deviceOn: () => false, homeMetricValue: () => '',
    document: { hidden:false,documentElement:{dataset:{view:'home'}},querySelectorAll: () => [] }, familyNavigation: null });
  const start = html.indexOf('function homeOccupancyPresentation('), end = html.indexOf('\nconst hvacZh=', start);
  vm.runInContext(html.slice(start, end), context);
  return { state, render: () => context.renderRooms(), summary: () => node('#presenceText').textContent,
    card: () => node('#roomGrid').innerHTML.match(/room-presence[^>]*>([^<]+)/)?.[1] };
}

test('one render uses one assessment time when evidence expires between summary and card construction', () => {
  let at = 100000;
  const f = renderFixture({ value: 'occupied', updatedAt: 40000, confidence: 0.9 }, () => at++);
  f.render();
  const count = Number(f.summary().match(/^(\d+) 个空间确认有人/)[1]);
  assert.equal(count, f.card() === '有人' ? 1 : 0);
});

test('explicit null, stale, future and conflicting catalog evidence cannot fall back to a newer occupied pulse', () => {
  for (const [occupancy, label] of [[null, '待确认'],
    [{ value: 'occupied', updatedAt: 39999, confidence: 1 }, '待确认'],
    [{ value: 'occupied', updatedAt: 100001, confidence: 1 }, '待确认'],
    [{ value: 'occupied', updatedAt: 100000, confidence: 1, decision: { status: 'conflict' } }, '证据冲突']]) {
    const before = JSON.stringify(occupancy), f = renderFixture(occupancy);
    f.render(); assert.equal(f.card(), label); assert.match(f.summary(), /^0 个空间确认有人/);
    assert.equal(JSON.stringify(occupancy), before);
  }
});

test('legacy pulse fallback retains original evidence clocks when no catalog evidence batch exists', () => {
  const f = renderFixture(null);
  f.state.overviewFacts = null;
  f.state.homeState.spaces.示例书房.occupancy.updatedAt = 39999;
  f.render(); assert.equal(f.card(), '待确认'); assert.match(f.summary(), /^0 个空间确认有人/);
  assert.equal(f.state.homeState.spaces.示例书房.occupancy.updatedAt, 39999);
});
