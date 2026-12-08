const { createHash } = require('node:crypto');
const { personalMemory } = require('../personal-memory');

// Instance-local restrictions, not another preference store or execution grant.
// Imports/construction perform no reads. Remote out-of-process writes cannot be
// synchronously fenced; default embedded preferences are checked in their store.
function createPreferenceContinuity({
  readConnection = () => ({ baseUrl: process.env.HOMESENSE_MEMORY_URL,
    token: process.env.HOMESENSE_MEMORY_APP_TOKEN }),
  requestMemory = personalMemory,
  readEmbedded = id => require('../embedded-memory').embeddedMemory().store.get(id, { includeInactive: true }),
} = {}) {
  const revisions = new Map(), pending = new Map();
  const changes = new Set(['set', 'approve', 'rollback', 'withdraw']);
  function getPreferenceRevision(user) {
    if (!user?.memberId || pending.get(user.memberId)) return null;
    const connection = readConnection();
    const source = createHash('sha256').update(JSON.stringify([
      connection.baseUrl || null, connection.token || null,
    ])).digest('hex');
    return source + ':' + (revisions.get(user.memberId) || 0);
  }
  function readCurrentPreference(user, id) {
    if (!user?.memberId || pending.get(user.memberId)) return null;
    const connection = readConnection();
    if (connection.baseUrl || connection.token) return undefined;
    const memory = readEmbedded(id);
    return memory?.homeId === 'home' && memory.namespace === 'preferences' &&
      memory.scopeId === user.memberId ? memory : null;
  }
  async function request(input) {
    const member = input.user?.memberId, mutating = member && changes.has(input.action);
    if (mutating) {
      revisions.set(member, (revisions.get(member) || 0) + 1);
      pending.set(member, (pending.get(member) || 0) + 1);
    }
    try { return await requestMemory({ ...input, ...readConnection() }); }
    finally {
      if (mutating) {
        const remaining = pending.get(member) - 1;
        if (remaining) pending.set(member, remaining); else pending.delete(member);
        revisions.set(member, (revisions.get(member) || 0) + 1);
      }
    }
  }
  async function readMemories(user) {
    const result = await request({ user, action: 'list' });
    if (result.code !== 200) throw Error('memory_unavailable');
    return result.data.memories || [];
  }
  return { requestMemory: request, readMemories, getPreferenceRevision, readCurrentPreference };
}
module.exports = { createPreferenceContinuity };
