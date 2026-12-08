const path = require('node:path');
const { MemoryStore } = require('../vendor/memory-core/lib/memory-store');
const { Preferences } = require('../vendor/memory-core/lib/preferences');
let instance;
function embeddedMemory() {
  if (!instance) {
    const directory = process.env.HOMESENSE_DATA_DIR || process.env.HAVENMIND_DATA_DIR || process.env.NOVA_DATA_DIR || path.resolve(__dirname, '..');
    const store = new MemoryStore(path.join(directory, 'personal-memory.sqlite'));
    instance = { store, preferences: new Preferences(store) };
  }
  return instance;
}
function personalEmbedded({ user, action, input }) {
  const { store, preferences } = embeddedMemory(), homeId = 'home', memberId = user.memberId;
  if (action === 'list') return { memories: store.recall({ homeId, namespace: 'preferences', scopeId: memberId, limit: 200 }) };
  if (action === 'propose-once') return { result: preferences.proposeOnce({ ...input, homeId, memberId, actorId: memberId }) };
  if (action === 'set') return { result: preferences.set({ ...input, homeId, memberId, actorId: memberId }) };
  if (action === 'propose') return { result: preferences.propose({ ...input, homeId, memberId, actorId: memberId }) };
  const id = input.candidateId || input.memoryId, memory = store.get(id, { includeInactive: ['history', 'withdraw'].includes(action) });
  if (!memory || memory.homeId !== homeId || memory.namespace !== 'preferences' || memory.scopeId !== memberId) return null;
  if (action === 'history') return { memory, events: store.history(id) };
  if (action === 'withdraw') return { result: preferences.withdraw({ memoryId: id, homeId, memberId, actorId: memberId }) };
  if (action === 'approve') return { result: preferences.approve(id, memberId, homeId) };
  if (action === 'rollback') return { result: preferences.rollback({ memoryId: id, homeId, actorId: memberId }) };
  if (action === 'reject' && memory.predicate === 'preference.candidate') return { ok: store.forget(id, { type: 'user', id: memberId }) };
  return null;
}
module.exports = { personalEmbedded, embeddedMemory };
