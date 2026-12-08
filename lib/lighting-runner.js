const crypto = require('node:crypto');
const { initialLightingSession, lightingTransition } = require('./lighting-session');
/** Serialized execution boundary. Executor must correlate and verify its result.
 * A timeout stops waiting, not necessarily the physical action; never retry it.
 */
class LightingRunner {
  constructor({ policy, execute, now = Date.now, onTransition = () => {} }) {
    this.policy = policy; this.execute = execute; this.now = now; this.onTransition = onTransition;
    this.state = initialLightingSession(); this.tail = Promise.resolve(); this.controller = null;
  }
  dispatch(event) {
    const result = lightingTransition(this.state, event, this.policy);
    this.state = result.state; this.onTransition(result, event); return result;
  }
  handle(event) {
    // Manual evidence must not wait for an in-flight network request.
    if (['device-change', 'external-change'].includes(event.type)) {
      try { return Promise.resolve(this.dispatch(event)); }
      finally { if (this.state.phase === 'manual') this.controller?.abort(); }
    }
    const next = this.tail.then(() => this.process(event));
    this.tail = next.catch(() => {}); return next;
  }
  async process(event) {
    const result = this.dispatch(event);
    for (const effect of result.effects) {
      if (this.policy.mode !== 'execute') continue;
      if (typeof this.execute !== 'function') throw Error('executor required');
      const commandId = crypto.randomUUID(), startedAt = this.now();
      const timeoutMs = this.policy.executionTimeoutMs || 5000;
      this.dispatch({ type: 'command-started', commandId, at: startedAt, deadline: startedAt + timeoutMs });
      let timer; const controller = new AbortController(); this.controller = controller;
      try {
        const outcome = await Promise.race([
          Promise.resolve().then(() => {
            if (this.state.phase !== (effect.type === 'propose-on' ? 'verifying' : 'closing')) return { verified: false };
            return this.execute({ ...effect, commandId, signal: controller.signal });
          }),
          new Promise(resolve => { timer = setTimeout(() => { controller.abort(); resolve({ timeout: true }); }, timeoutMs); })
        ]);
        this.dispatch(outcome?.timeout
          ? { type: 'tick', at: startedAt + timeoutMs }
          : { type: 'verification', commandId, at: this.now(), success: outcome?.verified === true });
      } catch {
        this.dispatch({ type: 'verification', commandId, at: this.now(), success: false });
      } finally { clearTimeout(timer); if (this.controller === controller) this.controller = null; }
    }
    return result;
  }
}
module.exports = { LightingRunner };
