const test = require('node:test');
const assert = require('node:assert/strict');
const { readSharedMemory } = require('../lib/memory-client');
test('memory adapter filters non-home memories and never returns credentials', async () => {
  const result = await readSharedMemory({ baseUrl: 'http://localhost:8091', token: 'synthetic', fetchImpl: async url => {
    assert.equal(url.searchParams.get('namespace'), 'home');
    return { ok: true, json: async () => ({ memories: [{ id: 'one', namespace: 'home', status: 'active', content: '测试偏好' }, { id: 'two', namespace: 'project', status: 'active' }] }) };
  } });
  assert.equal(result.memories.length, 1);
  assert.equal(JSON.stringify(result).includes('synthetic'), false);
});
test('memory failures and missing configuration are explicit', async () => {
  assert.equal((await readSharedMemory({})).status, 'not_configured');
  assert.equal((await readSharedMemory({ baseUrl: 'http://localhost', token: 'synthetic', fetchImpl: async () => { throw Error('private detail'); } })).status, 'unavailable');
});
