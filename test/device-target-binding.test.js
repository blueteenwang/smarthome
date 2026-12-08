const test = require('node:test');
const assert = require('node:assert/strict');
const { createDeviceActions } = require('../lib/services/device-actions');

test('a fixed device action cannot redirect through Home Assistant routing parameters', async () => {
  let requests = 0;
  const actions = createDeviceActions({ HomeState: { emit: e => e }, config: {}, TokenUsage: {},
    haRequest: async () => { requests++; return {}; } });
  for (const key of ['entity_id', 'entityId', 'device_id', 'deviceId', 'area_id', 'areaId', 'floor_id', 'target']) {
    await assert.rejects(actions.executeServiceSafe({ domain: 'light', service: 'turn_on',
      params: { [key]: key === 'target' ? { entity_id: 'light.synthetic_other' } : 'light.synthetic_other' } },
      { entity_id: 'light.synthetic_bound', state: 'off', attributes: {} }), { code: 'ACTION_TARGET_OVERRIDE' });
  }
  assert.equal(requests, 0);
});
