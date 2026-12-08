const { LightingObserver } = require('../lighting-observer');
const { personalMemory } = require('../personal-memory');

// Compose the existing observer with one read-only preference provider. Creating
// this instance performs no memory request and never starts an observation.
function createLightingObservation({
  automationRuntime,
  resolveSpace,
  readConnection,
  requestMemory = personalMemory,
  now,
}) {
  return new LightingObserver({
    automationRuntime,
    resolveSpace,
    ...(now ? { now } : {}),
    readMemories: async (user) => {
      const connection = readConnection();
      const result = await requestMemory({
        user,
        action: 'list',
        baseUrl: connection.baseUrl,
        token: connection.token,
      });
      if (result.code !== 200) throw Error('memory_unavailable');
      return result.data.memories || [];
    },
  });
}
module.exports = { createLightingObservation };
