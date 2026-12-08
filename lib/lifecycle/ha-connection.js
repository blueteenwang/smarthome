const { HaRealtimeClient } = require('../ha-realtime');
const {createHash}=require('node:crypto');
const { createHaSpaceReconciliation } = require('../services/ha-space-reconciliation');

/** HA transport and directory lifecycle; no work starts on module import. */
function createHaConnection({ config, dataDir, registry, homeState, definitions, onSpatialChange,
  Client = HaRealtimeClient, onStatus = () => {} }) {
  let client = null, sourceReady = false, generation = 0;
  let registryReadiness = 'idle';
  const registryWaiters = new Set();
  function settleRegistryWaiters(reason) {
    for (const waiter of [...registryWaiters]) waiter.finish(reason);
  }
  function registryFailed() {
    registryReadiness = 'failed';
    settleRegistryWaiters('failed');
  }
  // This is a bounded observation wait, independent of execution authority.
  // A trusted pending baseline can make sourceReady true without a new registry.
  function waitForRegistry({ timeoutMs = 800 } = {}) {
    const epoch = generation;
    const deadline = Number.isFinite(timeoutMs) ? Math.max(0, Math.min(1000, timeoutMs)) : 800;
    return new Promise(resolve => {
      let timer;
      const waiter = { finish(reason) {
        if (!registryWaiters.delete(waiter)) return;
        clearTimeout(timer);
        resolve({ ready: reason === 'ready', pending: reason === 'timeout', reason });
      } };
      const check = () => {
        if (epoch !== generation) waiter.finish('changed');
        else if (registryReadiness === 'failed') waiter.finish('failed');
        else if (!client) waiter.finish('unavailable');
        else if (registryReadiness === 'ready') waiter.finish('ready');
      };
      registryWaiters.add(waiter);
      check();
      if (!registryWaiters.has(waiter)) return;
      timer = setTimeout(() => {
        check();
        if (registryWaiters.has(waiter)) waiter.finish('timeout');
      }, deadline);
      // Check again after subscribing and installing the deadline.
      check();
    });
  }
  const source = () => config.homeAssistant || {};
  const report = status => { try { onStatus(status); } catch { /* Diagnostics cannot interrupt cleanup. */ } };
  const reconciliation = createHaSpaceReconciliation({
    registry, dataDir,
    getSourceIdentity: () => JSON.stringify([source().url || '', source().token || '']),
    invalidateGrants: ({ affectedSpaceIds, affectedSpaceNames, reason }) =>
      definitions.invalidateSpaceGrants([...new Set([...affectedSpaceIds, ...affectedSpaceNames])], reason),
    onChanged: state => {
      sourceReady = state.phase === 'accepted' || (state.phase === 'pending' && state.sourceVerified === true);
      try { onSpatialChange(); } catch (error) { sourceReady = false; throw error; }
    },
  });
  function stop() {
    generation++; sourceReady = false;
    registryReadiness = 'idle'; settleRegistryWaiters('changed');
    const previous = client; client = null;
    try { previous?.stop(); }
    catch { report({ connected: false, authenticated: false, error: 'HA 实时连接停止失败，当前来源不可用', retryCount: 0 }); }
    // This is a safety barrier, not a transport operation. Its failure must be
    // visible to the caller even when a third-party transport swallows hooks.
    reconciliation.failed();
  }
  function start() {
    stop();
    const current = source();
    if (typeof current.url !== 'string' || !current.url.trim() || typeof current.token !== 'string' || !current.token.trim()) {
      report({ connected: false, authenticated: false, error: '尚未配置 HA 连接，当前来源不可用', code: 'not_configured', retryCount: 0 });
      return null;
    }
    // Establish the source fence outside the transport exception handler. A
    // revocation or spatial-cleanup failure cannot be mistaken for no network.
    reconciliation.pending();
    homeState.setHaSource?.(createHash('sha256').update(JSON.stringify([current.url,current.token])).digest('hex'));
    const epoch = generation;
    let safetyFailure = null;
    const fenced = operation => (...args) => {
      if (epoch !== generation) return;
      try { return operation(...args); }
      catch (error) { sourceReady = false; registryFailed(); safetyFailure = error; throw error; }
    };
    try {
      client = new Client({
        url: current.url, token: current.token,
        onRegistryPending: fenced(() => { registryReadiness = 'pending'; return reconciliation.pending(); }),
        onRegistryError: fenced(() => { registryFailed(); return reconciliation.failed(); }),
        onRegistry: fenced(directory => {
          const result = reconciliation.accept(directory);
          if (epoch !== generation) return result;
          registryReadiness = 'ready'; settleRegistryWaiters('ready');
          return result;
        }),
        onStateChanged: fenced((entity, occurredAt, metadata) => homeState.ingestHaStates([entity], occurredAt, metadata)),
        onStatus: status => { if (epoch === generation) report(status); },
      });
      client.start();
      if (safetyFailure) throw safetyFailure;
      return client;
    } catch (error) {
      generation++; sourceReady = false;
      registryFailed();
      const failed = client; client = null;
      try { failed?.stop(); } catch { /* The explicit barrier below is still mandatory. */ }
      if (safetyFailure) throw safetyFailure;
      reconciliation.failed();
      report({ connected: false, authenticated: false, error: 'HA 实时连接不可用，请检查连接设置', code: 'connection_unavailable', retryCount: 0 });
      return null;
    }
  }
  function configurationChanged() {
    // Configuration commits already revoked affected permissions. Rebase never
    // authorizes a device; it only records the new comparison baseline.
    onSpatialChange();
    return reconciliation.rebase();
  }
  function prepareSourceChange(next) {
    if (JSON.stringify([source().url, source().token]) === JSON.stringify([next.url, next.token])) return [];
    const scopes = [...new Set(definitions.list().filter(def => def.mode === 'auto').flatMap(def => def.scope.spaceIds))];
    return definitions.invalidateSpaceGrants(scopes, 'ha-connection-changed');
  }
  return { start, prepareSourceChange, configurationChanged, reconciliation, waitForRegistry, stop, get client() { return client; }, get sourceReady() { return sourceReady; } };
}
module.exports = { createHaConnection };
