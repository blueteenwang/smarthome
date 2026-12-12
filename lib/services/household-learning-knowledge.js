const { hash, fail } = require('../automation-learning');
const { claimFromCandidate, groundClaim } = require('../household-learning-knowledge');

function createHouseholdLearningKnowledge({ db, readSamples, getScope, now = Date.now }) {
  db.exec(`CREATE TABLE IF NOT EXISTS household_learning_knowledge (
    id TEXT PRIMARY KEY, actor TEXT NOT NULL, source_key TEXT NOT NULL,
    scope_hash TEXT NOT NULL, revision INTEGER NOT NULL, status TEXT NOT NULL,
    updated_at INTEGER NOT NULL, body TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS household_learning_corrections (
    actor TEXT NOT NULL, request_id TEXT NOT NULL, payload_hash TEXT NOT NULL,
    knowledge_id TEXT NOT NULL, PRIMARY KEY(actor,request_id));
    CREATE TABLE IF NOT EXISTS household_learning_revisions (
    knowledge_id TEXT NOT NULL, revision INTEGER NOT NULL, actor TEXT NOT NULL,
    changed_at INTEGER NOT NULL, status TEXT NOT NULL, event TEXT NOT NULL, body TEXT NOT NULL,
    PRIMARY KEY(knowledge_id,revision));`);
  function context(user, requested) {
    if (user?.role !== 'admin' || !user.id || !user.memberId) throw fail('仅管理员成员可管理学习记忆', 403);
    const scope = getScope(user);
    if (!scope?.sourceKey || !Number.isSafeInteger(scope.modelRevision) || !Array.isArray(scope.spaceIds)) throw fail('家庭来源或布局尚未核对');
    const normalized = { ...scope, spaceIds: [...scope.spaceIds].sort() };
    if (requested && hash({ ...requested, spaceIds: [...requested.spaceIds].sort() }) !== hash(normalized)) throw fail('学习范围已变化');
    return { actor: hash([user.id, user.memberId]), scope: normalized, scopeHash: hash(normalized) };
  }
  function boundary(user, ctx, assertCurrent) {
    assertCurrent();
    if (hash(context(user)) !== hash(ctx)) throw fail('来源或账号已变化');
  }
  async function packages(user, ctx, assertCurrent) {
    const samples = await readSamples(ctx.scope, user);
    boundary(user, ctx, assertCurrent);
    // The injected reader cannot manufacture evidence: join to retained ledger
    // events and verify their trusted provenance and exact structured payload.
    const trusted = samples.filter(sample => {
      const row = db.prepare("SELECT body FROM household_events WHERE id=? AND type='automation.learning.sample'").get(sample.id);
      if (!row) return false;
      const event = JSON.parse(row.body), p = event.payload;
      return event.sourceScope === ctx.scope.sourceKey && event.modelRevision === ctx.scope.modelRevision &&
        event.source?.adapter === 'manual' && event.source?.sourceId === 'authenticated-device-control' &&
        event.spaceId === sample.spaceId && event.correlationId === sample.runId && p &&
        Object.keys(p).every(k => sample[k] !== undefined && hash(p[k]) === hash(sample[k]));
    });
    return trusted;
  }
  function rows(ctx) {
    return db.prepare('SELECT * FROM household_learning_knowledge WHERE actor=? AND source_key=? AND scope_hash=? ORDER BY updated_at DESC,id LIMIT 100')
      .all(ctx.actor, ctx.scope.sourceKey, ctx.scopeHash).map(r => ({ ...JSON.parse(r.body), revision: r.revision, status: r.status, updatedAt: r.updated_at }));
  }
  function audit(row, ctx, event) {
    const body = { claim: row.claim, evidence: row.evidence, expiresAt: row.expiresAt };
    db.prepare('INSERT OR IGNORE INTO household_learning_revisions VALUES(?,?,?,?,?,?,?)')
      .run(row.id, row.revision, ctx.actor, row.updatedAt, row.status, event, JSON.stringify(body));
  }
  function history(id, ctx) {
    return db.prepare('SELECT revision,changed_at AS changedAt,status,event,body FROM household_learning_revisions WHERE knowledge_id=? AND actor=? ORDER BY revision DESC LIMIT 8')
      .all(id, ctx.actor).map(r => ({ revision: r.revision, changedAt: r.changedAt, status: r.status, event: r.event, ...JSON.parse(r.body) }));
  }
  function view(row, available, ctx) {
    const valid = row.expiresAt > now() && Boolean(groundClaim(row.claim, row.evidence, available, ctx.scope, now(), 'id'));
    return { ...row, status: row.status === 'retracted' ? 'retracted' : valid ? row.status : 'stale',
      kind: row.status === 'confirmed' && valid ? 'household_constraint' : 'model_hypothesis', executable: false };
  }
  async function getKnowledge({ user, scope, since = 0, includeHistory = true, activeOnly = false, assertCurrent = () => {} }) {
    const ctx = context(user, scope), available = await packages(user, ctx, assertCurrent);
    boundary(user, ctx, assertCurrent);
    return rows(ctx).filter(r => r.updatedAt >= (Number(since) || 0)).map(r => view(r, available, ctx))
      .filter(r => activeOnly ? r.status === 'confirmed' : includeHistory || r.status === 'confirmed')
      .map(r => includeHistory ? { ...r, history: history(r.id, ctx) } : r);
  }
  async function ingest({ user, scope, suggestions, candidates = suggestions || [], assertCurrent = () => {} }) {
    const ctx = context(user, scope), available = await packages(user, ctx, assertCurrent);
    boundary(user, ctx, assertCurrent);
    for (const candidate of candidates.slice(0, 40)) {
      const claim = claimFromCandidate(candidate);
      const pack = groundClaim(claim, candidate.evidence, available, ctx.scope, now());
      if (!pack) continue;
      const claimKey = hash(claim);
      const id = hash([ctx.actor, ctx.scopeHash, claimKey]).slice(0, 32);
      const body = { id, claimKey, claim, evidence: pack.evidence, count: pack.count,
        firstAt: pack.firstAt, lastAt: pack.lastAt, sourceKey: ctx.scope.sourceKey, modelRevision: ctx.scope.modelRevision,
        expiresAt: Math.min(now() + 86400000, pack.firstAt + 30 * 86400000), executable: false };
      const previous = rows(ctx).find(r => r.id === id);
      if (previous?.status === 'retracted' || (previous && view(previous, available, ctx).status !== 'stale')) continue;
      db.exec('SAVEPOINT learning_reanalysis');
      try {
        if (!previous) {
          db.prepare("INSERT INTO household_learning_knowledge VALUES(?,?,?,?,1,'hypothesis',?,?)")
            .run(id, ctx.actor, ctx.scope.sourceKey, ctx.scopeHash, now(), JSON.stringify(body));
          audit({ ...body, revision: 1, status: 'hypothesis', updatedAt: now() }, ctx, 'proposed');
        } else {
          // Expired confirmation remains in the audit, but a fresh analysis
          // must be confirmed again. Retractions are never renewed here.
          audit(previous, ctx, 'previous');
          const changed = db.prepare("UPDATE household_learning_knowledge SET body=?,status='hypothesis',revision=revision+1,updated_at=? WHERE id=? AND actor=? AND revision=? AND status<>'retracted'")
            .run(JSON.stringify(body), now(), id, ctx.actor, previous.revision);
          if (changed.changes !== 1) throw fail('学习结论已变化');
          audit({ ...body, revision: previous.revision + 1, status: 'hypothesis', updatedAt: now() }, ctx, 'reanalyzed');
        }
        db.exec('RELEASE learning_reanalysis');
      } catch (error) { db.exec('ROLLBACK TO learning_reanalysis'); db.exec('RELEASE learning_reanalysis'); throw error; }
    }
    return getKnowledge({ user, scope, assertCurrent });
  }
  async function correct({ user, scope, id, expectedRevision, verdict, requestId, reason, assertCurrent = () => {} }) {
    if (!['confirmed', 'retracted'].includes(verdict) || typeof requestId !== 'string' || !requestId || requestId.length > 160 ||
      !Number.isSafeInteger(expectedRevision) || (reason !== undefined && (typeof reason !== 'string' || reason.length > 500))) throw fail('请核对结论与修订请求', 400);
    const ctx = context(user, scope), available = await packages(user, ctx, assertCurrent);
    boundary(user, ctx, assertCurrent);
    const payloadHash = hash([id, expectedRevision, verdict, reason || '']);
    const replay = db.prepare('SELECT * FROM household_learning_corrections WHERE actor=? AND request_id=?').get(ctx.actor, requestId);
    const row = rows(ctx).find(r => r.id === id);
    if (!row) throw fail('学习结论不存在');
    if (replay) {
      if (replay.payload_hash !== payloadHash) throw fail('重试内容必须与原修订一致');
      return { knowledge: view(row, available, ctx), deviceAction: false };
    }
    if (row.revision !== expectedRevision) throw fail('学习结论已变化，请重新核对');
    if (verdict === 'confirmed' && (row.expiresAt <= now() || !groundClaim(row.claim, row.evidence, available, ctx.scope, now(), 'id'))) throw fail('学习依据已变化或过期');
    db.exec('SAVEPOINT learning_correction');
    try {
      audit(row, ctx, 'previous');
      const changed = db.prepare('UPDATE household_learning_knowledge SET status=?,revision=revision+1,updated_at=? WHERE id=? AND actor=? AND revision=?')
        .run(verdict, now(), id, ctx.actor, expectedRevision);
      if (changed.changes !== 1) throw fail('学习结论已变化');
      db.prepare('INSERT INTO household_learning_corrections VALUES(?,?,?,?)').run(ctx.actor, requestId, payloadHash, id);
      audit({ ...row, revision: row.revision + 1, status: verdict, updatedAt: now() }, ctx, 'corrected');
      db.exec('RELEASE learning_correction');
    } catch (error) { db.exec('ROLLBACK TO learning_correction'); db.exec('RELEASE learning_correction'); throw error; }
    return { knowledge: view(rows(ctx).find(r => r.id === id), available, ctx), deviceAction: false };
  }
  async function readKnowledge(input) {
    return (await getKnowledge({ ...input, includeHistory: true })).filter(row => ['confirmed', 'retracted'].includes(row.status))
      .map(({ id, revision, status, claim, expiresAt }) => ({ id, revision, status, claim, expiresAt }));
  }
  return { getKnowledge, ingest, correct, readKnowledge, recordConclusions: ingest };
}
module.exports = { createHouseholdLearningKnowledge };
