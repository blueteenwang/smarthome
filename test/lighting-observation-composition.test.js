const test = require('node:test');
const assert = require('node:assert/strict');
const { createLightingObservation } = require('../lib/services/lighting-observation');

test('observer composition is lazy, preserves member scope and reads the current memory connection', async () => {
  const requests = [];
  let connection = { baseUrl: 'http://synthetic-memory.invalid', token: 'synthetic-old' };
  const observer = createLightingObservation({
    resolveSpace: (device) => device.spaceId,
    readConnection: () => connection,
    requestMemory: async (request) => { requests.push(request); return { code: 200, data: { memories: [] } }; },
  });
  assert.equal(requests.length, 0);
  const user = { id: 'synthetic-user', memberId: 'synthetic-member', role: 'admin' };
  await observer.readMemories(user);
  connection = { baseUrl: 'http://synthetic-other-memory.invalid', token: 'synthetic-new' };
  await observer.readMemories(user);
  assert.equal(requests[0].user, user);
  assert.equal(requests[1].user, user);
  assert.equal(requests[1].action, 'list');
  assert.equal(requests[1].baseUrl, connection.baseUrl);
  assert.equal(requests[1].token, connection.token);
});

test('memory rejection remains an unavailable dependency, not a successful empty preference set', async () => {
  const observer = createLightingObservation({
    readConnection: () => ({}),
    requestMemory: async () => ({ code: 403, data: {} }),
  });
  await assert.rejects(observer.readMemories({ memberId: 'synthetic-member' }), /memory_unavailable/);
});
