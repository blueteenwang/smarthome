const HomeOverviewState=require('../home-overview-state');
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const HomeOnboarding = require('../home-onboarding');
const source = fs.readFileSync('index-world.html', 'utf8');
function fixture() {
  const nodes = new Map();
  const node = id => {if (!nodes.has(id)) nodes.set(id, {textContent: '', innerHTML: ''}); return nodes.get(id);};
  const context = vm.createContext({HomeOverviewState,state: {homeState: {}, devices: [], rooms: []},
    HomeOnboarding, homeConnection: {haConfig:null,restAt:null,live:false,cameraKind:'unknown',sourceEpoch:0}, $: id => id === '#homeOnboarding' ? null : node(id), esc: value => String(value), renderHomeBriefing() {},
    deviceRoom: () => '', isPrimaryAccessory: () => false, deviceOn: () => false,
    document: {hidden:false,documentElement:{dataset:{view:'home'}},querySelectorAll: () => []}});
  vm.runInContext(source.slice(source.indexOf('function renderHomeOnboarding(){'), source.indexOf('function toast(t)')), context);
  vm.runInContext(source.slice(source.indexOf('function homeOccupancyPresentation('), source.indexOf('const hvacZh=')), context);
  vm.runInContext(source.slice(source.indexOf('function homeMetricLabel('), source.indexOf('function diagnosticSection(')), context);
  return {context, node};
}
const occupied = (phase = 'presence') => ({value: 'occupied', phase, confidence: 0.9, updatedAt: Date.now(), expiresAt: Date.now() + 30000});
function spaces() {
  return {confirmed: {id: 'confirmed', name: '示例确认空间', occupancy: occupied()},
    held: {id: 'held', name: '示例保持空间', occupancy: occupied('motion-held')},
    pending: {id: 'pending', name: '示例离开空间', occupancy: {...occupied('absence-pending'), value: 'unknown'}},
    stale: {id: 'stale', name: '示例过期空间', occupancy: {...occupied(), updatedAt: Date.now() - 61000}}};
}

test('overview cards and summary distinguish confirmed, held motion, pending absence and stale facts', () => {
  const app = fixture(); const data = spaces();
  app.context.state.homeState = {spaces: data, observedAt: new Date().toISOString()};
  app.context.state.rooms = Object.values(data).map(({id, name}) => ({id, name}));
  app.context.renderRooms();
  const html = app.node('#roomGrid').innerHTML;
  assert.match(html, /可能仍有人/); assert.match(html, /等待离开确认/); assert.match(html, /空间证据不足或已过期/);
  assert.match(app.node('#deviceCount').textContent, /^1 个展示空间确认有人 · 1 个可能仍有人 · 1 个等待离开确认/);
  app.context.renderHomeState();
  assert.equal(app.node('#occupiedSpaceCount').textContent, 1);
  assert.equal(app.node('#perceptionHeadline').textContent, '示例确认空间确认有人');
  assert.match(app.node('#homeJudgements').innerHTML, /示例保持空间可能仍有人/);
  assert.match(app.node('#homeJudgements').innerHTML, /短暂无信号不等于无人/);
});

test('held or absence-pending alone never produces firm occupied or vacant summary', () => {
  for (const [phase, expected] of [['motion-held', /可能仍有人/], ['absence-pending', /等待离开确认/]]) {
    const app = fixture(); const occupancy = occupied(phase);
    if (phase === 'absence-pending') occupancy.value = 'unknown';
    app.context.state.homeState = {spaces: {room: {id: 'room', name: '示例空间', occupancy}}, observedAt: new Date().toISOString()};
    app.context.renderHomeState();
    assert.equal(app.node('#occupiedSpaceCount').textContent, 0);
    assert.match(app.node('#perceptionHeadline').textContent, expected);
    assert.doesNotMatch(app.node('#perceptionHeadline').textContent, /确认有人|当前无人|当前安静/);
  }
});

test('expired, future, weak and conflicting presence cannot be counted as confirmed', () => {
  const app = fixture();
  for (const occupancy of [{...occupied(), expiresAt: Date.now() - 1}, {...occupied(), updatedAt: Date.now() + 1000},
    {...occupied(), confidence: 0.5}, {...occupied(), decision: {status: 'conflict'}}, {value: 'occupied'}]) {
    const result = app.context.homeOccupancyPresentation(occupancy);
    assert.equal(result.confirmed, false); assert.equal(result.held, false);
  }
});

test('raw OFF diagnostic events describe a signal, never infer vacancy', () => {
  const app = fixture();
  for (const signalKind of ['motion', 'presence']) {
    const copy = app.context.homeEventCopy({type: 'space.occupancy.observed', payload: {active: false, signalKind}});
    assert.doesNotMatch(copy.detail, /^当前无人$|^空间无人$/);
    assert.match(copy.detail, signalKind === 'motion' ? /不能据此确认无人/ : /等待离开确认/);
  }
});

test('environment summary retains canonical room counts without treating held as confirmed', async () => {
  const app = fixture(),data=spaces();delete data.stale;
  data.held2={id:'held2',name:'示例保持空间2',occupancy:occupied('motion-held')};
  app.context.state.homeState={spaces:data};app.context.state.rooms=Object.values(data).map(({id,name})=>({id,name}));app.context.renderRooms();
  const expected='1 个空间确认有人 · 2 个可能仍有人 · 1 个等待离开确认';assert.equal(app.node('#presenceText').textContent,expected);
  app.context.api = async () => ({snapshot: {occupancy: {active: 99, held: 0, pending: 0}, climate: {runningCount: 0}}});
  vm.runInContext(source.slice(source.indexOf('async function loadEnv('), source.indexOf('function deviceSyncFingerprint(')), app.context);
  await app.context.loadEnv();
  assert.equal(app.node('#presenceText').textContent,expected,'independently refreshed environment aggregates cannot replace canonical room facts');
});
