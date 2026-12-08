const { createAutomationExecution } = require('../automation-execution');
const { RuleEpisodeGate } = require('../rule-episode-gate');

/** One instance owns scheduling and trigger episodes; device grants stay in adapters. */
function createAutomationRuntime({ now = Date.now, setTimer = setTimeout,
  clearTimer = clearTimeout, onError = () => {}, journal } = {}) {
  const jobs = new Map(), conditions = new Map(), cooldowns = new Map();
  const pauseListeners = new Set();
  let episodes = new RuleEpisodeGate(), timer = null, running = false, epoch = 0;
  const durable = Boolean(journal);
  function records() {
    if (!journal) {
      const { DatabaseSync } = require('node:sqlite');
      const { createAutomationRunStore } = require('../automation-run-store');
      journal = createAutomationRunStore({ db: new DatabaseSync(':memory:'), now });
    }
    return journal;
  }
  function active() {
    try { return running && !records().control().paused; }
    catch { return false; }
  }
  function fence() {
    const generation = epoch;
    return () => active() && epoch === generation;
  }
  const execution = createAutomationExecution({ records, active, fence });
  function arm() {
    if (timer !== null) clearTimer(timer);
    timer = null;
    if (!active()) return;
    const due = [...jobs.values()].filter(job => !job.busy).map(job => job.due);
    if (!due.length) return;
    timer = setTimer(pump, Math.max(0, Math.min(...due) - now()));
    timer?.unref?.();
  }
  function report(error) {
    try { onError(error); } catch { /* diagnostics must not stop other jobs */ }
  }
  function pump() {
    timer = null;
    if (!active()) return;
    for (const [key, job] of jobs) {
      if (job.busy || job.due > now()) continue;
      const generation = epoch;
      job.busy = true;
      if (!job.interval) jobs.delete(key);
      const current = () => active() && epoch === generation &&
        (!job.interval || jobs.get(key) === job);
      // Every callback checks the same lifecycle fence, including queued microtasks.
      Promise.resolve().then(() => current() && job.run(current)).catch(report).finally(() => {
        if (jobs.get(key) === job) {
          job.busy = false;
          job.due = now() + job.interval;
        }
        arm();
      });
    }
    arm();
  }
  function cancel(key) {
    jobs.delete(key);
    conditions.delete(key);
    cooldowns.delete(key);
    arm();
  }
  function cancelPrefix(prefix) {
    for (const key of new Set([...jobs.keys(), ...conditions.keys(), ...cooldowns.keys()]))
      if (key.startsWith(prefix)) cancel(key);
  }
  return {
    get active() { return active(); },
    durable, records, fence,
    onPause(listener) { pauseListeners.add(listener); return () => pauseListeners.delete(listener); },
    observe(event) {
      if (event.type === 'command.requested' && event.payload?.entityId)
        records().manualTakeover(event.payload.entityId, event.correlationId);
    },
    execute: execution.execute,
    acknowledge: execution.acknowledge,
    setPaused(paused, revision) {
      const state = records().setPaused(paused, revision);
      epoch++;
      if (paused) {
        for (const key of conditions.keys()) jobs.delete(key);
        conditions.clear();
        records().interrupt('common-pause');
        for (const listener of pauseListeners) { try { listener(); } catch (error) { report(error); } }
      }
      arm();
      return state;
    },
    start() { if (!running) { running = true; epoch++; arm(); } },
    stop() {
      running = false; epoch++;
      try { journal?.interrupt("runtime-stop"); } catch (error) { report(error); }
      if (timer !== null) clearTimer(timer);
      timer = null;
      jobs.clear(); conditions.clear(); cooldowns.clear();
      episodes = new RuleEpisodeGate();
    },
    every(key, interval, run) {
      if (!(interval > 0)) throw Error('调度间隔无效');
      jobs.set(key, { interval, due: now() + interval, run, busy: false });
      arm();
    },
    sustain(key, matched, duration, run) {
      if (!matched) { cancel(key); return; }
      if (conditions.has(key)) return;
      const condition = {};
      conditions.set(key, condition);
      jobs.set(key, { due: now() + Math.max(0, duration), busy: false,
        run: current => {
          if (current() && conditions.get(key) === condition) return run(current);
        } });
      arm();
    },
    entered(source, ids) { return active() ? episodes.update(source, ids) : []; },
    claim(key, cooldownMs) {
      if (!active()) return false;
      const last = cooldowns.get(key);
      if (last !== undefined && now() - last < cooldownMs) return false;
      cooldowns.set(key, now());
      return true;
    },
    lastClaim(key) { return cooldowns.get(key); },
    cancel, cancelPrefix,
  };
}
module.exports = { createAutomationRuntime };
