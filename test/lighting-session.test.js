const test = require('node:test');const assert = require('node:assert/strict');
const { initialLightingSession, lightingTransition } = require('../lib/lighting-session');
const policy = { maxAgeMs: 1000, enterDelayMs: 10, leaveDelayMs: 50, luxThreshold: 80, minBrightness: 1, maxBrightness: 100, authorizedOn: true, authorizedOff: true };
const observation = { type: 'observation', at: 100, observedAt: 100, occupiedSince: 50, occupancy: 'occupied', lux: 20, inTimeWindow: true, lightOn: false, memberId: 'member-test', preference: { id: 'memory-test', memberId: 'member-test', approved: true, brightness: 40 } };
test('event deduplication, command attribution and late feedback after timeout', () => {
  let state = lightingTransition(initialLightingSession(), { ...observation, id: 'event-test' }, policy).state;
  assert.equal(lightingTransition(state, { ...observation, id: 'event-test', at: 110 }, policy).reason, 'duplicate-event');
  state = lightingTransition(state, { type: 'command-started', commandId: 'command-test', at: 110, deadline: 200 }, policy).state;
  assert.equal(lightingTransition(state, { type: 'device-change', contextId: 'command-test', at: 120 }, policy).reason, 'own-command-feedback');
  assert.equal(lightingTransition(state, { type: 'verification', commandId: 'other', at: 130, success: true }, policy).state.phase, 'verifying');
  const timeout = lightingTransition(state, { type: 'tick', at: 200 }, policy);
  assert.equal(timeout.reason, 'execution-timeout');
  assert.equal(lightingTransition(timeout.state, { type: 'verification', commandId: 'command-test', at: 210, success: true }, policy).state.phase, 'failed');
  assert.equal(lightingTransition(state, { type: 'device-change', at: 120 }, policy).state.phase, 'manual');
});
test('execution runner defaults to observation; timeout never retries', async () => {
  const { LightingRunner } = require('../lib/lighting-runner'); let calls = 0;
  const observe = new LightingRunner({ policy, execute: async () => { calls++; } });
  await observe.handle(observation); assert.equal(calls, 0);
  const runner = new LightingRunner({ policy: { ...policy, mode: 'execute', executionTimeoutMs: 10 }, now: () => 110, execute: () => { calls++; return new Promise(() => {}); } });
  await runner.handle(observation); assert.equal(runner.state.phase, 'failed'); assert.equal(calls, 1);
  await runner.handle({ ...observation, at: 200 }); assert.equal(calls, 1);
});
test('off command has explicit verification, timeout and no duplicate effects', () => {
 const pending=lightingTransition(initialLightingSession(),observation,policy).state;
 const active=lightingTransition(pending,{type:'verification',at:110,success:true},policy).state;
 const vacancy={...observation,at:200,observedAt:200,occupancy:'vacant',vacantSince:140};
 const closing=lightingTransition(active,vacancy,policy);assert.equal(closing.state.phase,'closing');
 assert.equal(lightingTransition(closing.state,{...vacancy,at:210},policy).effects.length,0);
 const tracked=lightingTransition(closing.state,{type:'command-started',commandId:'off-test',at:210,deadline:250},policy).state;
 assert.equal(lightingTransition(tracked,{type:'tick',at:250},policy).reason,'execution-timeout');
 assert.equal(lightingTransition(tracked,{type:'verification',commandId:'off-test',at:230,success:true},policy).state.phase,'idle');
});
test('replay: authorize, deduplicate, verify, respect takeover and end', () => {
  let state = initialLightingSession();
  let result = lightingTransition(state, observation, policy); assert.equal(result.effects.length, 1); state = result.state;
  result = lightingTransition(state, { ...observation, at: 110 }, policy); assert.equal(result.effects.length, 0);
  state = lightingTransition(state, { type: 'verification', at: 120, success: true }, policy).state;
  state = lightingTransition(state, { type: 'external-change', at: 130 }, policy).state;
  result = lightingTransition(state, { ...observation, at: 140 }, policy); assert.equal(result.effects.length, 0);
  result = lightingTransition(state, { ...observation, at: 200, observedAt: 200, occupancy: 'vacant', vacantSince: 140 }, policy); assert.equal(result.effects.length, 0); assert.equal(result.state.phase, 'idle');
});
test('unknown, stale, unauthorized and wrong member never produce actions', () => {
  for (const event of [{ ...observation, conflict: true }, { ...observation, observedAt: -5000 }, { ...observation, memberId: 'other-test' }, { ...observation, occupancy: 'unknown' }]) assert.equal(lightingTransition(initialLightingSession(), event, policy).effects.length, 0);
  assert.equal(lightingTransition(initialLightingSession(), observation, { ...policy, authorizedOn: false }).effects.length, 0);
});
test('verified system light can propose off; restart never replays or assumes ownership', () => {
  const pending = lightingTransition(initialLightingSession(), observation, policy).state;
  const active = lightingTransition(pending, { type: 'verification', at: 110, success: true }, policy).state;
  assert.equal(lightingTransition(active, { ...observation, at: 200, observedAt: 200, occupancy: 'vacant', vacantSince: 140 }, policy).effects[0].type, 'propose-off');
  assert.equal(lightingTransition(active, { type: 'restart', at: 210 }, policy).state.systemOpened, false);
});
