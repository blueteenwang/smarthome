const { hash } = require('./automation-learning');
const DEFAULT_POLICY = Object.freeze({ intervalMs: 6 * 3600000, maxCallsPerDay: 2, maxTokensPerDay: 60000, maxEstimatedRmbPerDay: 1 });
// UTF-8 bytes bound token count conservatively, plus protocol overhead and output.
const RESERVATION = Object.freeze({ inputTokens: 24000 + 2048, outputTokens: 1800, tokens: 27848 });
const dayKey = at => String(Math.floor((at + 28800000) / 86400000));
function createLearningBudget({ db }) {
  db.exec(`CREATE TABLE IF NOT EXISTS automation_learning_background_state (id INTEGER PRIMARY KEY CHECK(id=1), body TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS automation_learning_background_attempts (id TEXT PRIMARY KEY, day TEXT NOT NULL, at INTEGER NOT NULL, tokens INTEGER NOT NULL, estimated_cost REAL NOT NULL, body TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS automation_learning_background_consumed (id TEXT PRIMARY KEY);`);
  function transaction(fn) {
    db.exec('SAVEPOINT learning_background');
    try { const result = fn(); db.exec('RELEASE learning_background'); return result; }
    catch (error) { db.exec('ROLLBACK TO learning_background'); db.exec('RELEASE learning_background'); throw error; }
  }
  function read() {
    const row = db.prepare('SELECT body FROM automation_learning_background_state WHERE id=1').get();
    return row ? JSON.parse(row.body) : { revision: 0, enabled: false, policy: { ...DEFAULT_POLICY } };
  }
  function write(state) {
    db.prepare('INSERT INTO automation_learning_background_state VALUES(1,?) ON CONFLICT(id) DO UPDATE SET body=excluded.body').run(JSON.stringify(state));
  }
  function usage(at) {
    const row = db.prepare('SELECT COUNT(*) AS attempts,COALESCE(SUM(tokens),0) AS tokens,COALESCE(SUM(estimated_cost),0) AS estimatedCost FROM automation_learning_background_attempts WHERE day=?').get(dayKey(at));
    return { ...row, day: dayKey(at), estimated: true };
  }
  const consumed = id => !!db.prepare('SELECT id FROM automation_learning_background_consumed WHERE id=?').get(id);
  function reserve({ state, at, cost, evidence }) {
    return transaction(() => {
      const current = read(), budget = usage(at), p = current.policy;
      if (!current.enabled || current.revision !== state.revision || current.binding !== state.binding) return null;
      if (at < Math.max(current.nextEligibleAt || 0, current.lastAttemptAt == null ? 0 : current.lastAttemptAt + p.intervalMs) || budget.attempts >= p.maxCallsPerDay || budget.tokens + RESERVATION.tokens > p.maxTokensPerDay || budget.estimatedCost + cost > p.maxEstimatedRmbPerDay) return null;
      if (evidence.some(consumed)) return null;
      const id = hash([at, current.revision, evidence]);
      db.prepare('INSERT INTO automation_learning_background_attempts VALUES(?,?,?,?,?,?)').run(id, dayKey(at), at, RESERVATION.tokens, cost, JSON.stringify({ status: 'reserved', evidence: hash(evidence) }));
      for (const key of evidence) db.prepare('INSERT OR IGNORE INTO automation_learning_background_consumed VALUES(?)').run(key);
      write({ ...current, lastAttemptAt: at, nextEligibleAt: at + p.intervalMs });
      return id;
    });
  }
  function finish(id, succeeded, at) {
    transaction(() => {
      const row = db.prepare('SELECT body FROM automation_learning_background_attempts WHERE id=?').get(id);
      if (!row) return;
      db.prepare('UPDATE automation_learning_background_attempts SET body=? WHERE id=?').run(JSON.stringify({ ...JSON.parse(row.body), status: succeeded ? 'completed' : 'failed' }), id);
      const state = read(), failures = succeeded ? 0 : (state.failures || 0) + 1;
      write({ ...state, failures, nextEligibleAt: Math.max(state.nextEligibleAt || 0, at + (succeeded ? 0 : Math.min(7 * 86400000, state.policy.intervalMs * 2 ** Math.min(failures - 1, 5)))) });
    });
  }
  return { read, write, usage, consumed, reserve, finish, transaction };
}
module.exports = { createLearningBudget, DEFAULT_POLICY, RESERVATION, dayKey };
