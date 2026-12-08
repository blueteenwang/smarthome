const test = require('node:test');
const assert = require('node:assert/strict');
const { handleAccountRequest } = require('../lib/account-routes');
test('revoking a session during preference upload prevents any memory request', async () => {
  let active = true, code, result;
  const user = { id: 'synthetic-member', memberId: 'synthetic-member', role: 'member' };
  const accounts = { enabled: true, session: () => active ? user : null };
  const request = { method: 'POST', headers: { host: 'localhost' },
    async *[Symbol.asyncIterator]() {
      yield Buffer.from(JSON.stringify({ scene: 'evening-lighting', attribute: 'brightness',
        spaceId: 'synthetic-space', value: 40, expectedMemoryId: null, requestId: 'synthetic-request' }));
      active = false;
    } };
  await handleAccountRequest(request, { writeHead(value) { code = value; }, end(value) { result = JSON.parse(value); } },
    { accounts, security: { localOnly: true }, pathname: '/api/personal-memory/set', root: process.cwd() });
  assert.equal(code, 401); assert.match(result.error, /会话已变化/);
});
