const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { handleAccountRequest } = require('../lib/account-routes');

test('preference approval exposes only the controlled evidence conflict code and no private error details', async t => {
  const user = { id: 'synthetic-error-account', memberId: 'synthetic-error-member', role: 'member' };
  let errorCode = 'preference_evidence_conflict';
  const server = http.createServer((req, res) => handleAccountRequest(req, res, {
    accounts: { enabled: true, session: () => user }, security: { localOnly: true },
    pathname: '/api/personal-memory/approve', root: process.cwd(),
    reviewPreference: async () => { throw Object.assign(Error('synthetic private internal detail'), { statusCode: 409, code: errorCode }); },
  }));
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const request = () => fetch('http://127.0.0.1:' + server.address().port + '/api/personal-memory/approve', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ candidateId: 'synthetic-error-candidate' }),
  });
  let response = await request(); assert.equal(response.status, 409);
  let result = await response.json(); assert.equal(result.code, 'preference_evidence_conflict');
  assert.doesNotMatch(JSON.stringify(result), /synthetic private internal detail/);
  errorCode = 'synthetic-private-provider-detail';
  response = await request(); assert.equal(response.status, 409);
  result = await response.json(); assert.equal(Object.hasOwn(result, 'code'), false);
  assert.doesNotMatch(JSON.stringify(result), /synthetic-private-provider-detail|synthetic private internal detail/);
});
