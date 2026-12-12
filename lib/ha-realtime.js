/** Home Assistant WebSocket events and atomic, generation-scoped registries. */
const REGISTRIES = ['area', 'device', 'entity'];
const KEYS = ['areas', 'devices', 'entities'];

function websocketUrl(baseUrl) {
  const target = new URL(baseUrl);
  // REST requests use HA's HTTP fallback port rather than the web default.
  if (target.protocol === 'http:' && !target.port) target.port = '8123';
  target.protocol = target.protocol === 'https:' ? 'wss:' : 'ws:';
  target.pathname = `${target.pathname.replace(/\/$/, '')}/api/websocket`;
  target.search = '';
  return target.toString();
}

class HaRealtimeClient {
  constructor(options) {
    this.url = websocketUrl(options.url);
    this.token = options.token;
    this.onStateChanged = options.onStateChanged || (() => {});
    this.onStatus = options.onStatus || (() => {});
    this.onRegistry = options.onRegistry;
    this.onRegistryPending = options.onRegistryPending || (() => {});
    this.onRegistryError = options.onRegistryError || (() => {});
    this.WebSocketImpl = options.WebSocketImpl || globalThis.WebSocket;
    this.setTimer = options.setTimer || setTimeout;
    this.clearTimer = options.clearTimer || clearTimeout;
    this.now = options.now || Date.now;
    this.debounceMs = options.registryDebounceMs ?? 100;
    this.timeoutMs = options.registryTimeoutMs ?? 10000;
    this.retryMs = options.registryRetryMs ?? 1000;
    this.maxRegistryRetries = options.maxRegistryRetries ?? 2;
    this.handshakeTimeoutMs = options.handshakeTimeoutMs ?? 10000;
    this.stateSubscriptionTimeoutMs = options.stateSubscriptionTimeoutMs ?? 10000;
    this.heartbeatIntervalMs = options.heartbeatIntervalMs ?? 20000;
    this.heartbeatTimeoutMs = options.heartbeatTimeoutMs ?? 10000;
    this.timers = new Map();
    this.socket = null;
    this.stopped = true;
    this.generation = 0;
    this.nextId = 1;
    this.roundSequence = 0;
    this.retryCount = 0;
    this.registry = {};
    this.registryPending = false;
    this.pendingFailure = false;
    this.registryRound = null;
    this.registryRetries = 0;
    this.subscriptions = new Map();
    this.subscriptionsReady = false;
    this.status = { connected: false, authenticated: false, eventsReady: false, lastEventAt: null, latencyMs: null, retryCount: 0 };
  }
  publishStatus(patch) {
    this.status = { ...this.status, ...patch };
    try { this.onStatus({ ...this.status }); } catch { /* Status consumers cannot break transport cleanup. */ }
  }
  current(socket, generation) { return !this.stopped && this.socket === socket && this.generation === generation; }
  cancelTimer(key) {
    if (this.timers.has(key)) this.clearTimer(this.timers.get(key));
    this.timers.delete(key);
  }
  cancelTimers() { for (const key of [...this.timers.keys()]) this.cancelTimer(key); }
  timer(key, delay, callback) {
    this.cancelTimer(key);
    const generation = this.generation;
    const handle = this.setTimer(() => {
      if (this.timers.get(key) !== handle) return;
      this.timers.delete(key);
      if (!this.stopped && generation === this.generation) callback();
    }, delay);
    this.timers.set(key, handle);
  }
  pending(reason, force = false) {
    if (!this.onRegistry) return true;
    this.registry = {};
    if (this.registryPending && !force) return !this.pendingFailure;
    this.registryPending = true;
    this.publishStatus({registryPending: true});
    try {
      const result = this.onRegistryPending({reason, socketGeneration: this.generation, ...(this.registryRound ? {roundId: this.registryRound.id} : {})});
      if (result?.then) { result.catch?.(() => {}); throw Error('Synchronous pending fence required'); }
    } catch {
      this.pendingFailure = true;
      this.registryError('registry_pending_failed', 'HA 目录状态更新失败，请稍后重试', false);
      return false;
    }
    return true;
  }
  registryError(code, message, retryable = false) {
    if (!this.onRegistry) return;
    this.pending('error');
    this.publishStatus({registryError: message, registryPending: true});
    try {
      this.onRegistryError({code, message, retryable, socketGeneration: this.generation, ...(this.registryRound ? {roundId: this.registryRound.id} : {})});
    } catch { /* Keep the client unavailable even if the error consumer fails. */ }
  }
  start() {
    if (!this.stopped) return;
    if (!this.WebSocketImpl) throw new Error('WebSocket client is unavailable');
    this.stopped = false;
    this.connect();
  }
  connect() {
    if (this.stopped || this.socket) return;
    this.cancelTimers();
    this.generation++;
    this.pendingFailure = false;
    this.registryRound = null;
    this.subscriptions.clear();
    this.subscriptionsFailed = false;
    this.subscriptionsReady = false;
    this.registryRetries = 0;
    this.subscriptionRetries = 0;
    this.stateSubscriptionId = null;
    this.heartbeatId = null;
    this.publishStatus({connected: false, authenticated: false, eventsReady: false, reconnectInMs: null});
    if (!this.pending('connect', true)) { this.disconnect('registry_pending_failed', 'HA目录状态更新失败，正在重新连接'); return; }
    try {
      const socket = new this.WebSocketImpl(this.url), generation = this.generation;
      this.socket = socket;
      socket.addEventListener('open', () => {if (this.current(socket, generation)) this.publishStatus({ connected: true, authenticated: false });});
      socket.addEventListener('message', message => {if (this.current(socket, generation)) this.handleMessage(message.data);});
      socket.addEventListener('close', () => {if (this.current(socket, generation)) this.disconnect('connection_closed', '连接已断开');});
      socket.addEventListener('error', () => {if (this.current(socket, generation)) this.disconnect('transport_error', 'WebSocket 连接失败');});
      this.timer('handshake', this.handshakeTimeoutMs, () => this.disconnect('handshake_timeout', 'HA 实时连接握手超时，正在重新连接'));
    } catch {
      this.disconnect('transport_error', 'WebSocket 连接失败');
    }
  }
  send(message) {
    try { this.socket.send(JSON.stringify(message)); return true; }
    catch { this.disconnect('transport_error', 'WebSocket 连接失败'); return false; }
  }
  scheduleHeartbeat() {
    this.timer('heartbeat', this.heartbeatIntervalMs, () => {
      this.heartbeatId = this.nextId++;
      if (!this.send({id: this.heartbeatId, type: 'ping'})) return;
      this.timer('heartbeat-deadline', this.heartbeatTimeoutMs, () => this.disconnect('heartbeat_timeout', 'HA 实时连接响应超时，正在重新连接'));
    });
  }
  subscribeRegistry() {
    this.subscriptionsFailed = false;
    for (const kind of REGISTRIES) {
      const id = this.nextId++;
      this.subscriptions.set(id, {event: `${kind}_registry_updated`, confirmed: false});
      if (!this.send({id, type: 'subscribe_events', event_type: `${kind}_registry_updated`})) return;
    }
    this.timer('subscriptions', this.timeoutMs, () => {
      this.subscriptionsReady = false;
      this.subscriptionsFailed = true;
      const retry = this.subscriptionRetries < this.maxRegistryRetries;
      this.registryError('registry_subscription_timeout', retry ? 'HA 目录事件订阅超时，稍后重试' : 'HA 目录事件订阅超时，请重新连接', retry);
      // End even subscriptions whose acknowledgements were lost. Never retain
      // old subscription IDs while opening a replacement set.
      const previous = [...this.subscriptions.keys()]; this.subscriptions.clear();
      for (const subscription of previous) if (!this.send({id: this.nextId++, type: 'unsubscribe_events', subscription})) return;
      if (retry) this.timer('subscriptions-retry', this.retryMs * 2 ** this.subscriptionRetries++, () => this.subscribeRegistry());
    });
  }
  refreshRegistry() {
    if (this.stopped || !this.status.authenticated || !this.subscriptionsReady || this.registryRound) return;
    this.cancelTimer('registry-refresh');
    this.cancelTimer('registry-retry');
    if (!this.pending('refresh')) { this.disconnect('registry_pending_failed', 'HA目录状态更新失败，正在重新连接'); return; }
    const round = {id: ++this.roundSequence, requests: new Map(), values: {}, dirty: false};
    this.registryRound = round;
    for (let i = 0; i < REGISTRIES.length; i++) {
      const id = this.nextId++;
      round.requests.set(id, KEYS[i]);
      if (!this.send({id, type: `config/${REGISTRIES[i]}_registry/list`})) return;
    }
    this.timer('registry-deadline', this.timeoutMs, () => this.failRound('registry_timeout', 'HA 区域与设备目录读取超时', true));
  }
  registryChanged() {
    if (!this.pending('registry-change')) { this.disconnect('registry_pending_failed', 'HA目录状态更新失败，正在重新连接'); return; }
    this.registryRetries = 0;
    if (this.registryRound) {this.registryRound.dirty = true; return;}
    if (!this.subscriptionsReady || this.timers.has('registry-refresh')) return;
    this.cancelTimer('registry-retry');
    this.timer('registry-refresh', this.debounceMs, () => this.refreshRegistry());
  }
  failRound(code, message, retryable) {
    if (!this.registryRound) return;
    const dirty = this.registryRound.dirty;
    this.registryError(code, message, retryable && this.registryRetries < this.maxRegistryRetries);
    this.registryRound = null;
    this.cancelTimer('registry-deadline');
    if (dirty && retryable) {
      this.timer('registry-refresh', this.debounceMs, () => this.refreshRegistry());
    } else if (retryable && this.registryRetries < this.maxRegistryRetries) {
      const delay = this.retryMs * 2 ** this.registryRetries++;
      this.timer('registry-retry', delay, () => this.refreshRegistry());
    }
  }
  handleMessage(raw) {
    if (this.stopped || !this.socket) return;
    let message;
    try { message = JSON.parse(String(raw)); } catch { return; }
    if (message.type === 'auth_required') {this.send({type: 'auth', access_token: this.token}); return;}
    if (message.type === 'auth_ok') {
      if (this.status.authenticated) return;
      this.cancelTimer('handshake');
      this.stateSubscriptionId = this.nextId++;
      if (!this.send({id: this.stateSubscriptionId, type: 'subscribe_events', event_type: 'state_changed'})) return;
      this.timer('state-subscription', this.stateSubscriptionTimeoutMs, () => this.disconnect('state_subscription_timeout', 'HA 设备事件订阅超时，正在重新连接'));
      this.publishStatus({authenticated: true, eventsReady: false, error: null});
      this.scheduleHeartbeat();
      if (this.onRegistry) this.subscribeRegistry();
      return;
    }
    if (message.type === 'auth_invalid') {
      this.registryError('authentication_failed', 'HA 实时连接鉴权失败', false);
      this.stop();
      this.publishStatus({error: 'HA 实时连接鉴权失败'});
      return;
    }
    if (!this.status.authenticated) return;
    if (message.type === 'pong' && this.heartbeatId != null && message.id === this.heartbeatId) {
      this.heartbeatId = null;
      this.cancelTimer('heartbeat-deadline');
      this.publishStatus({lastHeartbeatAt: this.now()});
      this.scheduleHeartbeat();
      return;
    }
    if (message.type === 'result' && message.id === this.stateSubscriptionId) {
      if (this.status.eventsReady) return;
      this.cancelTimer('state-subscription');
      if (!message.success) {
        const denied = ['unauthorized', 'not_allowed'].includes(message.error?.code);
        if (denied) {
          this.registryError('state_subscription_denied', 'HA 设备事件订阅权限不足，请检查连接权限', false);
          this.stop();
          this.publishStatus({error: 'HA 设备事件订阅权限不足，请检查连接权限'});
        } else {
          this.disconnect('state_subscription_failed', 'HA 设备事件订阅失败，正在重新连接');
        }
        return;
      }
      this.retryCount = 0;
      this.publishStatus({eventsReady: true, retryCount: 0});
      return;
    }
    if (message.type === 'result' && this.subscriptions.has(message.id)) {
      const subscription = this.subscriptions.get(message.id);
      if (subscription.confirmed) return;
      if (!message.success) {
        this.cancelTimer('subscriptions');
        this.registryError('registry_subscription_failed', '无法订阅 HA 目录变化，请检查权限后重新连接', false);
        // Never publish a snapshot if an event stream could have been missed.
        this.subscriptionsReady = false;
        this.subscriptionsFailed = true;
        return;
      }
      subscription.confirmed = true;
      if (!this.subscriptionsFailed && [...this.subscriptions.values()].every(s => s.confirmed)) {
        this.cancelTimer('subscriptions'); this.subscriptionsReady = true; this.refreshRegistry();
      }
      return;
    }
    const round = this.registryRound;
    if (message.type === 'result' && round?.requests.has(message.id)) {
      const key = round.requests.get(message.id);
      if (!message.success || !Array.isArray(message.result)) {
        const denied = ['unauthorized', 'not_allowed'].includes(message.error?.code);
        this.failRound(denied ? 'registry_permission_denied' : 'registry_fetch_failed', '无法读取 HA 区域或设备归属，请检查连接与权限', !denied);
        return;
      }
      round.requests.delete(message.id); round.values[key] = message.result;
      if (round.requests.size) return;
      this.cancelTimer('registry-deadline');
      if (round.dirty) {
        this.registryRound = null;
        this.timer('registry-refresh', this.debounceMs, () => this.refreshRegistry());
        return;
      }
      const socket = this.socket, generation = this.generation;
      try { this.onRegistry(round.values, {socketGeneration: generation, roundId: round.id}); }
      catch {this.failRound('registry_projection_failed', 'HA 目录应用失败，请稍后重试', true); return;}
      if (!this.current(socket, generation) || this.registryRound !== round) return;
      this.registry = round.values; this.registryRound = null; this.registryPending = false; this.registryRetries = 0;
      this.publishStatus({registryError: null, registryPending: false, registrySyncedAt: this.now()});
      return;
    }
    const event = message.type === 'event' ? message.event : null;
    if (event && this.onRegistry && this.subscriptions.get(message.id)?.event === event.event_type) {this.registryChanged(); return;}
    if (event?.event_type !== 'state_changed' || (message.id != null && message.id !== this.stateSubscriptionId)) return;
    const receivedAt = this.now(), occurredAt = Date.parse(event.time_fired) || receivedAt;
    this.publishStatus({connected: true, authenticated: true, lastEventAt: receivedAt, latencyMs: Math.max(0, receivedAt - occurredAt)});
    const next=event.data?.new_state,old=event.data?.old_state;
    const entityId=next?.entity_id||event.data?.entity_id||old?.entity_id;
    if(entityId&&(next||event.data?.new_state===null))this.onStateChanged(next||{entity_id:entityId,state:'unknown',attributes:old?.attributes||{},last_updated:event.time_fired},occurredAt,{
      kind:'event',oldState:old||null,context:event.context||next?.context||{},removed:next===null,receivedAt,timeFired:event.time_fired||null
    });
  }
  disconnect(code, message) {
    if (this.stopped) return;
    const socket = this.socket;
    this.socket = null;
    this.heartbeatId = null;
    this.cancelTimers(); this.registryRound = null; this.subscriptionsReady = false;
    this.registryError(code, message, true);
    try { socket?.close(); } catch {}
    this.retryCount++;
    const delay = Math.min(30000, 1000 * 2 ** Math.min(this.retryCount - 1, 5));
    this.publishStatus({connected: false, authenticated: false, eventsReady: false, error: message, retryCount: this.retryCount, reconnectInMs: delay});
    this.timer('reconnect', delay, () => this.connect());
  }
  stop() {
    this.stopped = true; this.generation++;
    this.cancelTimers();
    const socket = this.socket; this.socket = null;
    this.heartbeatId = null;
    this.registryRound = null; this.subscriptionsReady = false; this.subscriptionsFailed = false;
    this.pending('stop', true);
    try { socket?.close(); } catch {}
    this.publishStatus({connected: false, authenticated: false, eventsReady: false, reconnectInMs: null});
  }
  snapshot() { return {...this.status}; }
}
module.exports = {HaRealtimeClient, websocketUrl};
