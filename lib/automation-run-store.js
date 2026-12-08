const { randomUUID } = require('node:crypto');

/** Private durable authority. Construct only during explicit store/runtime setup. */
function createAutomationRunStore({ db, assertHealthy = () => {}, now = Date.now }) {
  let faulted = false;
  db.exec(`
    CREATE TABLE IF NOT EXISTS automation_control (
      id INTEGER PRIMARY KEY CHECK(id=1), paused INTEGER NOT NULL, revision INTEGER NOT NULL);
    INSERT OR IGNORE INTO automation_control VALUES(1,0,1);
    CREATE TABLE IF NOT EXISTS automation_runs (
      id TEXT PRIMARY KEY, episode TEXT UNIQUE NOT NULL, started INTEGER NOT NULL,
      kind TEXT NOT NULL, member TEXT, status TEXT NOT NULL, body TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS automation_runs_time ON automation_runs(started DESC,id DESC);
    CREATE INDEX IF NOT EXISTS automation_runs_definition ON automation_runs(json_extract(body,'$.definitionId'),kind,started DESC,id DESC);
    CREATE INDEX IF NOT EXISTS automation_runs_definition_history ON automation_runs(json_extract(body,'$.definitionId'),started DESC,id DESC);
    CREATE TABLE IF NOT EXISTS automation_feedback (
      id TEXT PRIMARY KEY, run_id TEXT NOT NULL, member_id TEXT NOT NULL,
      verdict TEXT NOT NULL, value REAL, basis TEXT NOT NULL, at INTEGER NOT NULL,
      FOREIGN KEY(run_id) REFERENCES automation_runs(id));
    CREATE INDEX IF NOT EXISTS automation_feedback_member_run ON automation_feedback(member_id,run_id);
    CREATE TRIGGER IF NOT EXISTS automation_feedback_no_update BEFORE UPDATE ON automation_feedback
      BEGIN SELECT RAISE(ABORT, 'feedback is immutable'); END;
    CREATE TRIGGER IF NOT EXISTS automation_feedback_no_delete BEFORE DELETE ON automation_feedback
      BEGIN SELECT RAISE(ABORT, 'feedback is immutable'); END;
    CREATE TABLE IF NOT EXISTS automation_target_history (entity TEXT PRIMARY KEY, completed INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS automation_targets (
      entity TEXT PRIMARY KEY, run_id TEXT NOT NULL, uncertain INTEGER NOT NULL DEFAULT 0);
  `);
  function check() {
    if (faulted) throw Error('自动化运行记录不可用，已阻止执行');
    assertHealthy();
  }
  function transaction(fn) {
    check();
    let begun = false, rolledBack = false;
    try { db.exec('BEGIN IMMEDIATE'); begun = true; const value = fn(); db.exec('COMMIT'); return value; }
    catch (error) {
      if (begun) { try { db.exec('ROLLBACK'); rolledBack = true; } catch {} }
      if (error.feedbackValidation && rolledBack) throw error;
      faulted = true;
      throw Error('自动化运行记录写入失败，已阻止执行');
    }
  }
  function read(id) {
    check();
    const row = db.prepare('SELECT body FROM automation_runs WHERE id=?').get(id);
    return row ? bodyOnly(JSON.parse(row.body)) : null;
  }
  function bodyOnly(run) {
    const { feedback, feedbackId, ...body } = run;
    return body;
  }
  function write(input) {
    const run = bodyOnly(input);
    db.prepare('UPDATE automation_runs SET status=?,body=? WHERE id=?')
      .run(run.status, JSON.stringify(run), run.id);
    return run;
  }
  function feedbackRow(row) {
    return row ? { id: row.id, runId: row.run_id, memberId: row.member_id, verdict: row.verdict,
      basis: row.basis, at: row.at, ...(row.verdict === 'adjust' ? { value: row.value } : {}) } : null;
  }
  function latestFeedback(runId, memberId) {
    check();
    if (typeof runId !== 'string' || !runId || typeof memberId !== 'string' || !memberId) return null;
    return feedbackRow(db.prepare('SELECT * FROM automation_feedback WHERE run_id=? AND member_id=? ORDER BY rowid DESC LIMIT 1').get(runId, memberId));
  }
  function feedbackHistory(runId, memberId) {
    check();
    if (typeof runId !== 'string' || !runId || typeof memberId !== 'string' || !memberId) return [];
    return db.prepare('SELECT * FROM automation_feedback WHERE run_id=? AND member_id=? ORDER BY rowid ASC').all(runId, memberId).map(feedbackRow);
  }
  function feedbackError(code) {
    throw Object.assign(new Error('需本人完整、已结束的建议或已验证照顾运行，反馈参数必须有效'), { code, feedbackValidation: true });
  }
  function feedbackBasis(run, memberId) {
    const context = run?.context, at = now();
    if (typeof memberId !== 'string' || !memberId || !run || run.kind !== 'lighting' || run.memberId !== memberId ||
        typeof run.definitionId !== 'string' || !run.definitionId.trim() ||
        !context || !['spaceId', 'entityId', 'memoryId'].every(key => typeof context[key] === 'string' && context[key].trim()) ||
        !Number.isFinite(context.occupancySince) || !Number.isSafeInteger(context.planVersion) || context.planVersion < 1 ||
        !Number.isFinite(run.startedAt) || !Number.isFinite(run.completedAt) || context.occupancySince > run.startedAt ||
        run.completedAt < run.startedAt || run.completedAt > at || at - run.completedAt > 30 * 86400000 ||
        !Array.isArray(run.actions)) feedbackError('feedback_run_ineligible');
    if (run.mode === 'suggest' && run.status === 'suggested' && run.result?.observedProposal === true && run.actions.length === 0) return 'observation';
    if (run.mode === 'auto' && run.status === 'succeeded' && run.result?.verified === true && run.actions.length > 0 &&
        run.actions.every(action => action.verified === true && action.status === 'completed' && action.entityId === context.entityId)) return 'verified-execution';
    feedbackError('feedback_run_ineligible');
  }
  function recordFeedback(runId, memberId, input = {}) {
    return transaction(() => {
      if (typeof runId !== 'string' || !runId || !input || typeof input !== 'object' || Array.isArray(input)) feedbackError('invalid_feedback');
      const basis = feedbackBasis(read(runId), memberId);
      if (!['suitable', 'temporary', 'adjust'].includes(input.verdict) || input.basis !== basis ||
          (input.verdict === 'adjust' && (!Number.isFinite(input.value) || input.value < 1 || input.value > 100))) feedbackError('invalid_feedback');
      const value = input.verdict === 'adjust' ? input.value : null;
      const latest = latestFeedback(runId, memberId);
      if (latest && latest.verdict === input.verdict && latest.basis === basis && (latest.value ?? null) === value) return latest;
      const id = randomUUID();
      db.prepare('INSERT INTO automation_feedback(id,run_id,member_id,verdict,value,basis,at) VALUES(?,?,?,?,?,?,?)')
        .run(id, runId, memberId, input.verdict, value, basis, now());
      return latestFeedback(runId, memberId);
    });
  }
  function control() {
    check();
    const row = db.prepare('SELECT paused,revision FROM automation_control WHERE id=1').get();
    return { paused: Boolean(row.paused), revision: row.revision };
  }
  function interrupt(reason) {
    return transaction(() => {
      for (const row of db.prepare("SELECT body FROM automation_runs WHERE status='running'").all()) {
        const run = JSON.parse(row.body);
        const held = db.prepare('SELECT 1 FROM automation_targets WHERE run_id=?').get(run.id);
        write({ ...run, status: held ? 'uncertain' : 'interrupted', reason, completedAt: now() });
      }
      db.prepare('UPDATE automation_targets SET uncertain=1').run();
    });
  }
  // A process restart never claims an unfinished operation succeeded or retries it.
  interrupt('process-restart');
  return {
    control, interrupt, recordFeedback, latestFeedback, feedbackHistory,
    latestForDefinition(id, { kind } = {}) {
      check();
      if (typeof id !== 'string' || !id) return null;
      const rows = kind
        ? db.prepare("SELECT body FROM automation_runs WHERE json_extract(body,'$.definitionId')=? AND kind=? ORDER BY started DESC,id DESC LIMIT 1").get(id, kind)
        : db.prepare("SELECT body FROM automation_runs WHERE json_extract(body,'$.definitionId')=? ORDER BY started DESC,id DESC LIMIT 1").get(id);
      return rows ? bodyOnly(JSON.parse(rows.body)) : null;
    },
    get(id) {
      const run = read(id);
      if (!run) return null;
      const feedback = latestFeedback(id, run.memberId);
      return feedback ? { ...run, feedback } : run;
    },
    setPaused(paused, expectedRevision) {
      const old = control();
      if (typeof paused !== 'boolean' || expectedRevision !== old.revision)
        throw Error('自动化暂停状态已变化，请刷新后重试');
      return transaction(() => {
        db.prepare('UPDATE automation_control SET paused=?,revision=revision+1 WHERE id=1').run(paused ? 1 : 0);
        return control();
      });
    },
    begin(input) {
      return transaction(() => {
        const existing = db.prepare('SELECT body FROM automation_runs WHERE episode=?').get(input.episode);
        if (existing) return { created: false, run: JSON.parse(existing.body) };
        const run = { id: input.id || randomUUID(), episode: input.episode,
          kind: input.kind, definitionId: input.definitionId, memberId: input.memberId || null,
          mode: input.mode, ...(input.context ? { context: structuredClone(input.context) } : {}),
          startedAt: now(), status: 'running', actions: [] };
        db.prepare('INSERT INTO automation_runs VALUES(?,?,?,?,?,?,?)')
          .run(run.id, run.episode, run.startedAt, run.kind, run.memberId, run.status, JSON.stringify(run));
        return { created: true, run };
      });
    },
    acquire(id, entity) {
      return transaction(() => {
        if (control().paused || read(id)?.status !== 'running') return false;
        if (db.prepare('SELECT 1 FROM automation_targets WHERE entity=?').get(entity)) return false;
        const last = db.prepare('SELECT completed FROM automation_target_history WHERE entity=?').get(entity);
        if (last && now() - last.completed < 5000) return false;
        db.prepare('INSERT INTO automation_targets(entity,run_id) VALUES(?,?)').run(entity, id);
        return true;
      });
    },
    owns(id, entity) {
      check();
      return !control().paused && read(id)?.status === 'running' &&
        Boolean(db.prepare('SELECT 1 FROM automation_targets WHERE entity=? AND run_id=? AND uncertain=0').get(entity, id));
    },
    action(id, entity, { status, domain, service, verified = false }) {
      return transaction(() => {
        const run = read(id);
        const record = { entityId: entity, status, domain, service, verified, at: now() };
        const actions = [...run.actions, record];
        // A late completion cannot rewrite an interrupted/uncertain result as success.
        write({ ...run, actions });
        if (status === 'uncertain')
          db.prepare('UPDATE automation_targets SET uncertain=1 WHERE entity=? AND run_id=?').run(entity, id);
        else {
          db.prepare('DELETE FROM automation_targets WHERE entity=? AND run_id=?').run(entity, id);
          if (status === 'completed') db.prepare('INSERT OR REPLACE INTO automation_target_history VALUES(?,?)').run(entity, now());
        }
      });
    },
    finish(id, status, details = {}) {
      return transaction(() => {
        const run = read(id);
        if (!run || run.status !== 'running') return run;
        const held = db.prepare('SELECT 1 FROM automation_targets WHERE run_id=?').get(id);
        return write({ ...run, ...details, id: run.id, status: held ? 'uncertain' : status, completedAt: now() });
      });
    },
    list({ memberId, limit = 50, before } = {}) {
      check();
      const clauses = [], args = [];
      if (memberId) { clauses.push('member=?'); args.push(memberId); }
      if (before) {
        const cursor = read(before);
        if (!cursor) throw Error('运行记录分页位置无效');
        clauses.push('(started < ? OR (started = ? AND id < ?))');
        args.push(cursor.startedAt, cursor.startedAt, cursor.id);
      }
      args.push(Math.max(1, Math.min(Number(limit) || 50, 100)));
      const rows = db.prepare(`SELECT body FROM automation_runs ${clauses.length ? 'WHERE ' + clauses.join(' AND ') : ''}
        ORDER BY started DESC,id DESC LIMIT ?`).all(...args);
      return rows.map(row => JSON.parse(row.body));
    },
    historyWatermark() {
      check();
      return Number(db.prepare('SELECT COALESCE(MAX(rowid),0) AS value FROM automation_runs').get().value);
    },
    historyHas(id, watermark) {
      check();
      return Boolean(db.prepare('SELECT 1 FROM automation_runs WHERE id=? AND rowid<=?').get(id, watermark));
    },
    historyPage({ watermark, before, limit, definitionId }) {
      check();
      const args = [watermark];
      const scope = definitionId === undefined ? '' : " AND json_extract(body,'$.definitionId')=?";
      if (definitionId !== undefined) {
        if (typeof definitionId !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(definitionId)) throw Error('Invalid automation history scope');
        args.push(definitionId);
      }
      const boundary = before ? ' AND (started<? OR (started=? AND id<?))' : '';
      if (before) args.push(before.ts, before.ts, before.id);
      args.push(limit);
      return db.prepare(`SELECT body FROM automation_runs WHERE rowid<=?${scope}${boundary}
        ORDER BY started DESC,id DESC LIMIT ?`).all(...args).map(row => JSON.parse(row.body));
    },
    manualTakeover(entity, correlationId) {
      return transaction(() => {
        const lease = db.prepare('SELECT run_id FROM automation_targets WHERE entity=?').get(entity);
        if (!lease || lease.run_id === correlationId) return;
        db.prepare('UPDATE automation_targets SET uncertain=1 WHERE entity=?').run(entity);
        const run = read(lease.run_id);
        if (run?.status === 'running') write({ ...run, status: 'uncertain', reason: 'human-takeover', completedAt: now() });
      });
    },
    targets() {
      check();
      return db.prepare('SELECT entity AS entityId,run_id AS runId,uncertain FROM automation_targets').all();
    },
    resolve(entity, runId) {
      return transaction(() => {
        db.prepare('DELETE FROM automation_targets WHERE entity=? AND run_id=? AND uncertain=1').run(entity, runId);
        db.prepare('INSERT OR REPLACE INTO automation_target_history VALUES(?,?)').run(entity, now());
        const run = read(runId);
        if (run) write({ ...run, acknowledgedAt: now() });
      });
    },
  };
}
module.exports = { createAutomationRunStore };
