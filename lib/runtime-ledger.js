/**
 * SQLite-backed append ledger for household events and decision outcomes.
 * State snapshots stay JSON for simple recovery; growing histories live here
 * so reads are indexed and no longer rewrite megabyte-sized arrays.
 */
const fs = require('fs');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');
const { createHouseholdKnowledgeStore } = require('./household-knowledge-store');
const { createHouseholdStateIndex } = require('./household-state-index');
const { createCareCycleStore } = require('./care-cycle-store');

class RuntimeLedger {
  constructor(filePath, options = {}) {
    this.filePath = filePath;
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    this.db = new DatabaseSync(filePath);
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = NORMAL;
      CREATE TABLE IF NOT EXISTS household_events (
        id TEXT PRIMARY KEY,
        occurred_at INTEGER NOT NULL,
        type TEXT NOT NULL,
        correlation_id TEXT,
        body TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_events_time ON household_events(occurred_at DESC);
      CREATE INDEX IF NOT EXISTS idx_events_type_time ON household_events(type, occurred_at DESC);
      CREATE INDEX IF NOT EXISTS idx_events_correlation ON household_events(correlation_id);
      CREATE TABLE IF NOT EXISTS decision_runs (
        correlation_id TEXT PRIMARY KEY,
        started_at INTEGER NOT NULL,
        completed_at INTEGER,
        outcome TEXT,
        dry_run INTEGER NOT NULL DEFAULT 0,
        body TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_runs_time ON decision_runs(started_at DESC);
      CREATE TABLE IF NOT EXISTS corrections (
        id TEXT PRIMARY KEY,
        corrected_at INTEGER NOT NULL,
        correlation_id TEXT,
        body TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_corrections_time ON corrections(corrected_at DESC);
    `);
    this.insertEvent = this.db.prepare('INSERT OR IGNORE INTO household_events (id, occurred_at, type, correlation_id, body) VALUES (?, ?, ?, ?, ?)');
    this.upsertRun = this.db.prepare(`INSERT INTO decision_runs (correlation_id, started_at, completed_at, outcome, dry_run, body)
      VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(correlation_id) DO UPDATE SET completed_at=excluded.completed_at, outcome=excluded.outcome, dry_run=excluded.dry_run, body=excluded.body`);
    this.upsertCorrection = this.db.prepare(`INSERT INTO corrections (id, corrected_at, correlation_id, body) VALUES (?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET corrected_at=excluded.corrected_at, correlation_id=excluded.correlation_id, body=excluded.body`);
    this.retentionDays = Math.max(7, Number(options.retentionDays) || 30);
    this.knowledge = createHouseholdKnowledgeStore({ db: this.db });
    this.stateIndex = createHouseholdStateIndex({ db: this.db });
    this.careCycles = createCareCycleStore({ db: this.db });
    this.prune();
  }

  appendEvents(events) {
    if (!Array.isArray(events) || !events.length) return;
    this.db.exec('BEGIN IMMEDIATE');
    try {
      for (const event of events) this.insertEvent.run(event.id, event.occurredAt, event.type, event.correlationId || null, JSON.stringify(event));
      this.db.exec('COMMIT');
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }

  // The structured current view and the observations it references commit
  // together. Existing JSON remains the compatible core-state owner.
  commitHouseholdState({ state, events = [] }) {
    this.db.exec('SAVEPOINT household_state_commit');
    try {
      for (const event of events) this.insertEvent.run(event.id, event.occurredAt, event.type, event.correlationId || null, JSON.stringify(event));
      this.stateIndex.replace(state);
      this.db.exec('RELEASE household_state_commit');
    } catch (error) {
      this.db.exec('ROLLBACK TO household_state_commit');
      this.db.exec('RELEASE household_state_commit');
      throw error;
    }
  }

  recentEvents({ limit = 100, type } = {}) {
    const bounded = Math.max(1, Math.min(Number(limit) || 100, 500));
    const rows = type
      ? this.db.prepare('SELECT body FROM household_events WHERE type = ? ORDER BY occurred_at DESC LIMIT ?').all(type, bounded)
      : this.db.prepare('SELECT body FROM household_events ORDER BY occurred_at DESC LIMIT ?').all(bounded);
    return rows.map(row => JSON.parse(row.body));
  }

  // Filter ownership before limiting. A busy household must not hide another
  // member's records. Iterate reports so retained history needn't fit in RAM.
  *lightingRecords({ memberId, spaceId, since = 0, until = Date.now(), limit } = {}) {
    if (!memberId) return;
    const conditions = ["e.type = 'lighting.observed'", "json_extract(e.body, '$.payload.memberId') = ?", 'e.occurred_at BETWEEN ? AND ?'];
    const parameters = [memberId, since, until];
    if (spaceId) {
      conditions.push("json_extract(e.body, '$.payload.spaceId') = ?");
      parameters.push(spaceId);
    }
    const bounded = Number.isInteger(limit) && limit > 0 ? Math.min(limit, 500) : null;
    if (bounded) parameters.push(bounded);
    const statement = this.db.prepare(`SELECT e.body,
      (SELECT f.body FROM household_events f
       WHERE f.type = 'lighting.feedback' AND f.correlation_id = e.id
       AND json_extract(f.body, '$.payload.memberId') = json_extract(e.body, '$.payload.memberId')
       ORDER BY f.occurred_at DESC, f.rowid DESC LIMIT 1) AS feedback_body
      FROM household_events e WHERE ${conditions.join(' AND ')}
      ORDER BY e.occurred_at DESC, e.rowid DESC ${bounded ? 'LIMIT ?' : ''}`);
    for (const row of statement.iterate(...parameters)) {
      yield { ...JSON.parse(row.body), feedback: row.feedback_body ? JSON.parse(row.feedback_body).payload.verdict : null };
    }
  }

  lightingRecord(memberId, id) {
    const row = this.db.prepare(`SELECT body FROM household_events WHERE id = ?
      AND type = 'lighting.observed' AND json_extract(body, '$.payload.memberId') = ?`).get(id, memberId);
    return row ? JSON.parse(row.body) : null;
  }

  latestLightingFeedback(memberId, observationId) {
    const row = this.db.prepare(`SELECT body FROM household_events WHERE correlation_id = ?
      AND type = 'lighting.feedback' AND json_extract(body, '$.payload.memberId') = ?
      ORDER BY occurred_at DESC, rowid DESC LIMIT 1`).get(observationId, memberId);
    return row ? JSON.parse(row.body) : null;
  }

  eventsBetween({ since, until, types = [], limit = 10000 } = {}) {
    const bounded = Math.max(1, Math.min(Number(limit) || 10000, 20000));
    const from = Number(since) || 0;
    const to = Number(until) || Date.now();
    if (!types.length) {
      return this.db.prepare('SELECT body FROM household_events WHERE occurred_at BETWEEN ? AND ? ORDER BY occurred_at ASC LIMIT ?')
        .all(from, to, bounded).map(row => JSON.parse(row.body));
    }
    const placeholders = types.map(() => '?').join(',');
    return this.db.prepare(`SELECT body FROM household_events WHERE occurred_at BETWEEN ? AND ? AND type IN (${placeholders}) ORDER BY occurred_at ASC LIMIT ?`)
      .all(from, to, ...types, bounded).map(row => JSON.parse(row.body));
  }

  automationWatermark() {
    return Number(this.db.prepare('SELECT COALESCE(MAX(rowid),0) AS value FROM household_events').get().value);
  }

  automationGroups({ watermark, before, limit }) {
    const args = [watermark];
    const boundary = before ? ' HAVING MIN(occurred_at)<? OR (MIN(occurred_at)=? AND correlation_id<?)' : '';
    if (before) args.push(before.ts, before.ts, before.id);
    args.push(limit);
    return this.db.prepare(`SELECT correlation_id AS id, MIN(occurred_at) AS ts FROM household_events
      WHERE rowid<=? AND correlation_id IS NOT NULL AND (type LIKE 'command.%' OR type LIKE 'rule.%')
      GROUP BY correlation_id${boundary} ORDER BY ts DESC,correlation_id DESC LIMIT ?`).all(...args);
  }

  automationEvents(id, watermark) {
    return this.db.prepare(`SELECT body FROM household_events WHERE correlation_id=? AND rowid<=?
      AND (type LIKE 'command.%' OR type LIKE 'rule.%') ORDER BY occurred_at,rowid`)
      .all(id, watermark).map(row => JSON.parse(row.body));
  }

  hasAutomationGroup(id, watermark) {
    return Boolean(this.db.prepare(`SELECT 1 FROM household_events WHERE correlation_id=? AND rowid<=?
      AND (type LIKE 'command.%' OR type LIKE 'rule.%') LIMIT 1`).get(id, watermark));
  }

  eventCount() { return Number(this.db.prepare('SELECT COUNT(*) AS count FROM household_events').get().count); }

  saveDecisionRun(run) {
    this.upsertRun.run(run.correlationId, run.startedAt || Date.now(), run.completedAt || null, run.outcome || null, run.dryRun ? 1 : 0, JSON.stringify(run));
  }

  saveCorrection(item) {
    this.upsertCorrection.run(item.id, item.correctedAt || Date.now(), item.correlationId || null, JSON.stringify(item));
  }

  loadDecisionRuns(limit = 1000) {
    return this.db.prepare('SELECT body FROM decision_runs ORDER BY started_at DESC LIMIT ?').all(limit).map(row => JSON.parse(row.body));
  }

  loadCorrections(limit = 1000) {
    return this.db.prepare('SELECT body FROM corrections ORDER BY corrected_at DESC LIMIT ?').all(limit).map(row => JSON.parse(row.body));
  }

  /** Aggregates the last N days without loading the full event history. */
  qualityWindow(days = 7, now = Date.now()) {
    const windowDays = Math.max(1, Math.min(Number(days) || 7, 30));
    const since = now - windowDays * 86400000;
    const events = this.db.prepare(`SELECT body FROM household_events
      WHERE occurred_at >= ? AND occurred_at <= ? AND type IN ('rule.matched','rule.observed','command.requested','command.dispatched','command.verified','command.accepted_unverified','command.failed','command.skipped')
      ORDER BY occurred_at ASC,id ASC`).all(since, now).map(row => JSON.parse(row.body));
    const counts = {};
    for (const event of events) counts[event.type] = (counts[event.type] || 0) + 1;
    const terminalTypes = new Set(['command.verified', 'command.accepted_unverified', 'command.failed']);
    const terminals = events.filter(event => terminalTypes.has(event.type));
    const attempts = terminals.length;
    const executionIds = new Set(terminals.map(event => event.correlationId).filter(Boolean));
    const corrections = this.db.prepare(`SELECT correlation_id FROM corrections
      WHERE corrected_at >= ? AND corrected_at <= ?`).all(since, now);
    const correctedIds = new Set(corrections.map(row => row.correlation_id).filter(id => executionIds.has(id)));
    const byId = new Map(events.map(event => [event.id, event]));
    const requests = events.filter(event => event.type === 'command.requested');
    const requestGroups = new Map(), matchTimes = new Map();
    const hasTarget = event => typeof event.payload?.entityId === 'string' && event.payload.entityId.trim().length > 0;
    const targetKey = event => JSON.stringify([event.correlationId, event.payload?.entityId]);
    for (const request of requests) { const key = targetKey(request), group = requestGroups.get(key) || []; group.push(request); requestGroups.set(key, group); }
    const stateToAction = [], verificationLatency = [], completionLatency = [];
    const duration = (start, end) => Number.isFinite(start) && Number.isFinite(end) && end >= start ? end - start : null;
    for (const event of events) {
      if (event.type === 'rule.matched' && event.correlationId) matchTimes.set(event.correlationId, event.occurredAt);
      if (event.type !== 'command.requested' || !event.correlationId || !hasTarget(event)) continue;
      const elapsed = duration(matchTimes.get(event.correlationId), event.occurredAt);
      if (elapsed !== null) stateToAction.push(elapsed);
    }
    for (const terminal of terminals) {
      // Equal missing/invalid targets are not evidence of a causal match.
      // Result counts above remain intact even when timing cannot be proved.
      if (!hasTarget(terminal)) continue;
      let ancestor = byId.get(terminal.causationId);
      const dispatched = ancestor?.type === 'command.dispatched' ? ancestor : null;
      if (dispatched) {
        if (dispatched.correlationId !== terminal.correlationId || dispatched.payload?.entityId !== terminal.payload?.entityId ||
            duration(dispatched.occurredAt, terminal.occurredAt) === null) continue;
        ancestor = byId.get(dispatched.causationId);
        if (duration(ancestor?.occurredAt, dispatched.occurredAt) === null) continue;
      }
      // Old events without a causal reference are usable only when exactly one
      // request exists in this correlation/target. Ambiguity is not a latency.
      if (!terminal.causationId) {
        const candidates = terminal.correlationId ? requestGroups.get(targetKey(terminal)) || [] : [];
        if (candidates.length === 1) ancestor = candidates[0];
      }
      if (ancestor?.type !== 'command.requested' || !ancestor.correlationId || ancestor.correlationId !== terminal.correlationId ||
          ancestor.payload?.entityId !== terminal.payload?.entityId) continue;
      const elapsed = duration(ancestor.occurredAt, terminal.occurredAt);
      if (elapsed === null) continue;
      completionLatency.push(elapsed);
      if (terminal.type === 'command.verified') verificationLatency.push(elapsed);
    }
    const percentile95 = values => {
      if (!values.length) return null;
      const sorted = values.sort((a, b) => a - b);
      return sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * 0.95) - 1)];
    };
    return {
      days: windowDays, since, metricBasis: 'command-results',
      commandAttempts: attempts,
      verified: counts['command.verified'] || 0,
      unverified: counts['command.accepted_unverified'] || 0,
      failed: counts['command.failed'] || 0,
      skipped: counts['command.skipped'] || 0,
      observationMatches: counts['rule.observed'] || 0,
      corrections: corrections.length, executionRuns: executionIds.size, correctedExecutionRuns: correctedIds.size,
      verificationRate: attempts ? Math.round((counts['command.verified'] || 0) / attempts * 100) : null,
      failureRate: attempts ? Math.round((counts['command.failed'] || 0) / attempts * 100) : null,
      correctionRate: executionIds.size ? Math.round(correctedIds.size / executionIds.size * 100) : null,
      stateToActionP95Ms: percentile95(stateToAction),
      executionP95Ms: percentile95(verificationLatency),
      completionP95Ms: percentile95(completionLatency)
    };
  }

  prune(now = Date.now()) {
    const cutoff = now - this.retentionDays * 86400000;
    this.db.prepare('DELETE FROM household_events WHERE occurred_at < ?').run(cutoff);
    this.db.prepare('DELETE FROM decision_runs WHERE started_at < ?').run(cutoff);
    this.db.prepare('DELETE FROM corrections WHERE corrected_at < ?').run(cutoff);
    this.knowledge?.prune(now, this.retentionDays);
    this.careCycles?.prune(now, this.retentionDays);
  }

  close() { this.db.close(); }
}

module.exports = { RuntimeLedger };
