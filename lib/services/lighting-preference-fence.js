const {selectLightingPreference}=require('../lighting-context');

function readEmbeddedPreference(user, memoryId) {
  if (process.env.HOMESENSE_MEMORY_URL || process.env.HOMESENSE_MEMORY_APP_TOKEN) return undefined;
  const row=require('../embedded-memory').embeddedMemory().store.get(memoryId);
  return row?.homeId==='home' && row.namespace==='preferences' && row.scopeId===user.memberId ? row : null;
}

/** Binds one task to an approved preference and the source/mutation generation it read. */
function createLightingPreferenceFence({user,spaceId,identityCurrent,readCurrentPreference,getPreferenceRevision,now}) {
  const revision=getPreferenceRevision?.(user);
  let expected;
  function current() {
    try {
      if (!identityCurrent() || revision===null || (getPreferenceRevision && getPreferenceRevision(user)!==revision)) return false;
      if (!expected || !readCurrentPreference) return true; // Explicit custom-reader compatibility; never reads a household DB.
      const row=readCurrentPreference(user,expected.id);
      if (row===undefined) return true; // Remote continuity covers this application's mutations, not external transactions.
      const selected=selectLightingPreference(row?[row]:[],user.memberId,spaceId,now());
      return Boolean(selected && selected.id===expected.id && selected.value===expected.brightness &&
        (selected.updatedAt||null)===expected.updatedAt);
    } catch { return false; }
  }
  function assertCurrent() { if (!current()) throw Error('个人偏好或来源已变化，等待重新观察'); }
  return {
    current,
    bind(memory) { expected=memory?{...memory}:null;return Boolean(expected && current()); },
    async read(operation) { assertCurrent();const result=await operation();assertCurrent();return result; },
  };
}

/** Unclaimed waiting tasks may restart against new evidence; claimed sessions are filtered by the caller. */
function reuseLightingRunner({runners,continuity,planId,identityRevision}) {
  const runner=runners.get(planId),prior=runner&&continuity.get(runner);
  if (!runner || (prior?.identity===identityRevision && prior.preference.current())) return runner;
  runner.controller?.abort();runners.delete(planId);return null;
}
module.exports={createLightingPreferenceFence,readEmbeddedPreference,reuseLightingRunner};
