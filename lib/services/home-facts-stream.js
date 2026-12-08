const CONTEXT_EVENT = /^(device\.state\.|space\.occupancy\.|person\.|activity\.|environment\.)/;
const DEVICE_DOMAIN = /^(light|cover|climate|fan|switch|select|media_player|sensor|binary_sensor|camera|vacuum)\./;

/** One explicitly started, read-only stream. Import and construction perform no work. */
function createHomeFactsStream({ req, res, subscribe, readSnapshot, projectSpaces,
  getSourceClient, getSourceRevision, getRegistryStamp, sourceReady, isLive,
  assertAuthorized, canStream, projectDevice, readRevision, onClose = () => {},
  now = Date.now, setTimer = setTimeout, clearTimer = clearTimeout,
  setHeartbeat = setInterval, clearHeartbeat = clearInterval }) {
  let started = false, closed = false, sourceClient, unsubscribe, timer = null, heartbeat = null;
  let publishedReady, publishedRegistryStamp, factsSequence = 0;
  function close() {
    if (closed) return;
    closed = true;
    if (timer !== null) clearTimer(timer);
    if (heartbeat !== null) clearHeartbeat(heartbeat);
    timer = heartbeat = null;
    try { unsubscribe?.(); } catch {}
    unsubscribe = null;
    req.off?.('aborted', close);
    res.off?.('close', close); res.off?.('error', close);
    try { onClose(); } catch {}
    if (!res.destroyed && !res.writableEnded) { try { res.end(); } catch {} }
  }
  function checkSource() {
    if (closed) return false;
    try {
      if (started && sourceClient !== getSourceClient()) { close(); return false; }
      return true;
    } catch { close(); return false; }
  }
  function allowed() {
    if (closed) return false;
    try {
      const authorized = assertAuthorized(), permitted = canStream(req);
      if (authorized?.then) { authorized.catch?.(() => {}); close(); return false; }
      if (permitted?.then) permitted.catch?.(() => {});
      if (authorized === false || permitted !== true || res.destroyed || res.writableEnded) { close(); return false; }
      return checkSource();
    } catch { close(); return false; }
  }
  function write(packet) {
    if (!allowed()) return false;
    try {
      const bytes = 'data: ' + JSON.stringify(packet) + '\n\n';
      if (packet.type === 'facts' && Buffer.byteLength(bytes) > 256 * 1024) { close(); return false; }
      if (!allowed()) return false;
      if (!res.write(bytes)) { close(); return false; }
      return true;
    } catch { close(); return false; }
  }
  function scheduleFacts() {
    if (closed || timer !== null) return;
    timer = setTimer(() => { timer = null; flushFacts(); }, 200);
    timer?.unref?.();
  }
  function flushFacts() {
    if (!allowed()) return;
    try {
      const stamp = getRegistryStamp(), sourceRevision = getSourceRevision();
      if (!allowed()) return;
      const snapshot = readSnapshot(), trusted = sourceReady() === true;
      const spaces = projectSpaces(snapshot, { sourceReady: trusted });
      if (!allowed()) return;
      // A synchronous projection can invalidate a registry through a callback.
      // Retry a fresh batch instead of attaching new mappings to old evidence.
      if (stamp !== getRegistryStamp()) { scheduleFacts(); return; }
      if (trusted !== (sourceReady() === true)) { scheduleFacts(); return; }
      if (!Array.isArray(spaces) || spaces.length > 512) { close(); return; }
      if (factsSequence >= Number.MAX_SAFE_INTEGER) { close(); return; }
      if (write({ type: 'facts', sourceRevision, factsSequence: ++factsSequence,
        householdRevision: Number.isFinite(snapshot.revision) ? snapshot.revision : null,
        sourceReady: trusted, spaces, live: isLive(), updatedAt: now() })) {
        publishedReady = trusted; publishedRegistryStamp = stamp;
      }
    } catch { close(); }
  }
  function onEvent(event) {
    if (!allowed()) return;
    try {
      if (CONTEXT_EVENT.test(event?.type)) {
        if (!write({ type: 'context', revision: readRevision() })) return;
        scheduleFacts();
      }
      if (['device.state.changed', 'device.state.observed'].includes(event?.type) && DEVICE_DOMAIN.test(event.payload?.entity_id || '')) {
        const device = projectDevice(event.payload);
        write({ type: 'device', device });
      }
    } catch { close(); }
  }
  function start() {
    if (started || closed) return;
    started = true;
    try {
      sourceClient = getSourceClient();
      req.on?.('aborted', close); res.on?.('close', close); res.on?.('error', close);
      if (!allowed()) return;
      const remove = subscribe(onEvent);
      if (closed) { remove?.(); return; }
      unsubscribe = remove;
      if (!write({ type: 'connected', live: isLive() })) return;
      flushFacts();
      if (!closed) {
        heartbeat = setHeartbeat(() => {
          if (!allowed()) return;
          try {
            if ((sourceReady() === true) !== publishedReady || getRegistryStamp() !== publishedRegistryStamp) scheduleFacts();
            write({ type: 'connected', live: isLive() });
          } catch { close(); }
        }, 15000);
        heartbeat?.unref?.();
      }
    } catch { close(); }
  }
  return { start, close, checkSource };
}
module.exports = { createHomeFactsStream };
