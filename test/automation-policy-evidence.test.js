const test = require('node:test'), assert = require('node:assert/strict');
const { evaluateAutomationPolicy } = require('../lib/automation-policy-evidence');
const { createDeviceActions } = require('../lib/services/device-actions');
const policy = { logic: 'all', confidenceThreshold: 0.6, conditions: [
  { kind: 'occupancy', space: 'room', operator: 'eq', value: 'occupied' },
  { kind: 'environment', space: 'room', metric: 'illuminance', operator: 'lt', value: 80 },
] };
function state(at) { return { spaces: { room: { id: 'room', occupancy: { value: 'occupied', confidence: 1, updatedAt: at }, environment: { illuminance: { value: 20, confidence: 1, updatedAt: at } } } } }; }
test('canonical conditions require current timestamps, not just a matching cached value', () => {
  const now = 1000000;
  assert.equal(evaluateAutomationPolicy(policy, state(now - 1000), { now }).matched, true);
  for (const at of [undefined, NaN, now + 1, now - 60001])
    assert.equal(evaluateAutomationPolicy(policy, state(at), { now }).matched, false);
  const expired = state(now); expired.spaces.room.occupancy.expiresAt = now;
  assert.equal(evaluateAutomationPolicy(policy, expired, { now }).matched, false);
});
test('any-condition logic only counts branches with fresh supporting evidence', () => {
  const now = 1000000, input = state(now); input.spaces.room.occupancy.updatedAt = now - 70000;
  assert.equal(evaluateAutomationPolicy({ ...policy, logic: 'any' }, input, { now }).matched, true);
  input.spaces.room.environment.illuminance.updatedAt = now - 70000;
  assert.equal(evaluateAutomationPolicy({ ...policy, logic: 'any' }, input, { now }).matched, false);
});
test('the physical POST boundary rechecks evidence even after the execution guard passes', async () => {
  let posts = 0, checked = 0;
  const actions = createDeviceActions({ HomeState: { emit: e => e }, TokenUsage: {}, config: {},
    haRequest: async method => { if (method === 'POST') posts++; return {}; } });
  const result = await actions.executeServiceSafe({ domain: 'light', service: 'turn_on', params: { brightness_pct: 50 },
    automationGuard: () => { checked++; }, evidenceGuard: () => { throw Error('synthetic stale evidence'); } },
    { entity_id: 'light.synthetic', state: 'off', attributes: {} });
  assert.equal(posts, 0); assert.equal(checked, 1); assert.equal(result.some(r => r.ok === true), false);
});
