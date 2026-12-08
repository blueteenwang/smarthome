const fs = require('fs');
const path = require('path');
const { randomUUID } = require('crypto');
const { DatabaseSync } = require('node:sqlite');

const KINDS = new Set(['fact', 'preference', 'episode', 'instruction', 'goal', 'summary', 'observation', 'feedback']);
const SCOPES = new Set(['global', 'home', 'member', 'room', 'device', 'agent', 'session']);
const SENSITIVITIES = new Set(['public', 'internal', 'private', 'restricted']);

function json(value, fallback = {}) {
  if (value == null || value === '') return fallback;
  if (typeof value === 'string') {
    try { return JSON.parse(value); } catch { return fallback; }
  }
  return value;
}

function text(value, max = 4000) {
  return String(value == null ? '' : value).trim().slice(0, max);
}

function bounded(value, fallback, min, max) {
  const number = Number(value);
  return Number.isFinite(number) ? Math.max(min, Math.min(max, number)) : fallback;
}

/**
 * Portable, provider-neutral memory for humans, agents and home automations.
 * Memory is context only: this store deliberately has no device-control API.
 */
class MemoryStore {
  constructor(filePath, options = {}) {
    this.filePath = filePath;
    this.defaultHomeId = text(options.homeId || 'home', 120) || 'home';
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    this.db = new DatabaseSync(filePath);
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = NORMAL;
      PRAGMA foreign_keys = ON;
      CREATE TABLE IF NOT EXISTS memories (
        id TEXT PRIMARY KEY,
        home_id TEXT NOT NULL,
        namespace TEXT NOT NULL,
        scope TEXT NOT NULL,
        scope_id TEXT,
        kind TEXT NOT NULL,
        subject TEXT,
        predicate TEXT,
        value_json TEXT NOT NULL,
        content TEXT NOT NULL,
        source_type TEXT NOT NULL,
        source_id TEXT,
        confidence REAL NOT NULL,
        sensitivity TEXT NOT NULL,
        status TEXT NOT NULL,
        observed_at INTEGER,
        valid_from INTEGER,
        valid_until INTEGER,
        expires_at INTEGER,
        supersedes_id TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        metadata_json TEXT NOT NULL,
        FOREIGN KEY(supersedes_id) REFERENCES memories(id)
      );
      CREATE INDEX IF NOT EXISTS idx_memories_home_status_time ON memories(home_id, status, updated_at DESC);
      CREATE INDEX IF NOT EXISTS idx_memories_scope ON memories(home_id, namespace, scope, scope_id, kind);
      CREATE INDEX IF NOT EXISTS idx_memories_subject ON memories(home_id, subject, predicate);
      CREATE INDEX IF NOT EXISTS idx_memories_expiry ON memories(expires_at);
      CREATE TABLE IF NOT EXISTS preference_requests (
        home_id TEXT NOT NULL, member_id TEXT NOT NULL, request_id TEXT NOT NULL,
        payload_hash TEXT NOT NULL, memory_id TEXT NOT NULL,
        PRIMARY KEY(home_id, member_id, request_id),
        FOREIGN KEY(memory_id) REFERENCES memories(id)
      );
      CREATE TABLE IF NOT EXISTS memory_events (
        id TEXT PRIMARY KEY,
        memory_id TEXT NOT NULL,
        event_type TEXT NOT NULL,
        actor_type TEXT NOT NULL,
        actor_id TEXT,
        occurred_at INTEGER NOT NULL,
        body_json TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_memory_events_memory ON memory_events(memory_id, occurred_at DESC);
    `);
  }

  normalize(input = {}) {
    const now = Date.now();
    const kind = KINDS.has(input.kind) ? input.kind : 'fact';
    const scope = SCOPES.has(input.scope) ? input.scope : 'home';
    const sensitivity = SENSITIVITIES.has(input.sensitivity) ? input.sensitivity : 'private';
    const value = input.value === undefined ? null : input.value;
    const content = text(input.content || (typeof value === 'string' ? value : ''), 8000);
    if (!content && value == null) throw new Error('memory content or value is required');
    return {
      id: text(input.id || randomUUID(), 160),
      homeId: text(input.homeId || this.defaultHomeId, 120),
      namespace: text(input.namespace || 'shared', 120) || 'shared',
      scope,
      scopeId: text(input.scopeId, 240) || null,
      kind,
      subject: text(input.subject, 500) || null,
      predicate: text(input.predicate, 240) || null,
      value,
      content,
      sourceType: text(input.sourceType || 'user', 40) || 'user',
      sourceId: text(input.sourceId, 240) || null,
      confidence: bounded(input.confidence, 1, 0, 1),
      sensitivity,
      observedAt: Number(input.observedAt) || now,
      validFrom: Number(input.validFrom) || null,
      validUntil: Number(input.validUntil) || null,
      expiresAt: Number(input.expiresAt) || null,
      supersedesId: text(input.supersedesId, 160) || null,
      createdAt: Number(input.createdAt) || now,
      updatedAt: now,
      metadata: json(input.metadata, {})
    };
  }

  transaction(operation) {
    if (this.transactionDepth) return operation();
    this.db.exec('BEGIN IMMEDIATE');
    this.transactionDepth = 1;
    try {
      const result = operation();
      this.db.exec('COMMIT');
      return result;
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    } finally { this.transactionDepth = 0; }
  }

  remember(input, actor = {}) {
    return this.transaction(() => {
      const item = this.normalize(input);
      this.db.prepare(`INSERT INTO memories (id, home_id, namespace, scope, scope_id, kind, subject, predicate,
        value_json, content, source_type, source_id, confidence, sensitivity, status, observed_at, valid_from,
        valid_until, expires_at, supersedes_id, created_at, updated_at, metadata_json)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(item.id, item.homeId, item.namespace, item.scope, item.scopeId, item.kind, item.subject, item.predicate,
          JSON.stringify(item.value), item.content, item.sourceType, item.sourceId, item.confidence, item.sensitivity,
          item.observedAt, item.validFrom, item.validUntil, item.expiresAt, item.supersedesId, item.createdAt,
          item.updatedAt, JSON.stringify(item.metadata));
      if (item.supersedesId) this.db.prepare("UPDATE memories SET status='superseded', updated_at=? WHERE id=? AND status='active'").run(item.updatedAt, item.supersedesId);
      this.recordEvent(item.id, item.supersedesId ? 'corrected' : 'created', actor, item);
      return this.get(item.id, { includeInactive: true });
    });
  }

  recordEvent(memoryId, eventType, actor = {}, body = {}) {
    this.db.prepare('INSERT INTO memory_events (id, memory_id, event_type, actor_type, actor_id, occurred_at, body_json) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(randomUUID(), memoryId, eventType, text(actor.type || 'system', 40), text(actor.id, 240) || null, Date.now(), JSON.stringify(body));
  }

  row(row) {
    if (!row) return null;
    const metadata = json(row.metadata_json, {});
    if (row.predicate === 'preference.candidate') {
      metadata.legacy = !Object.hasOwn(metadata, 'baseMemoryId');
      metadata.versionProtected = !metadata.legacy;
    }
    return {
      id: row.id, homeId: row.home_id, namespace: row.namespace, scope: row.scope, scopeId: row.scope_id,
      kind: row.kind, subject: row.subject, predicate: row.predicate, value: json(row.value_json, null),
      content: row.content, sourceType: row.source_type, sourceId: row.source_id, confidence: row.confidence,
      sensitivity: row.sensitivity, status: row.status, observedAt: row.observed_at, validFrom: row.valid_from,
      validUntil: row.valid_until, expiresAt: row.expires_at, supersedesId: row.supersedes_id,
      createdAt: row.created_at, updatedAt: row.updated_at, metadata
    };
  }

  get(id, { includeInactive = false } = {}) {
    const row = includeInactive
      ? this.db.prepare('SELECT * FROM memories WHERE id=?').get(id)
      : this.db.prepare("SELECT * FROM memories WHERE id=? AND status='active' AND (expires_at IS NULL OR expires_at>?)").get(id, Date.now());
    return this.row(row);
  }

  recall(filters = {}) {
    const clauses = [filters.includeInactive ? '1=1' : "status='active'", '(expires_at IS NULL OR expires_at>?)'];
    const params = [Number(filters.now) || Date.now()];
    const homeId = filters.homeId || this.defaultHomeId;
    clauses.push('home_id=?');
    params.push(text(homeId, 120));
    for (const [field, column] of [['namespace', 'namespace'], ['scope', 'scope'], ['scopeId', 'scope_id'], ['kind', 'kind'], ['subject', 'subject'], ['sourceType', 'source_type']]) {
      if (filters[field]) { clauses.push(`${column}=?`); params.push(text(filters[field], 500)); }
    }
    if (filters.query) {
      clauses.push('(content LIKE ? ESCAPE \'\\\' OR subject LIKE ? ESCAPE \'\\\' OR predicate LIKE ? ESCAPE \'\\\')');
      const pattern = `%${text(filters.query, 500).replace(/[\\%_]/g, '\\$&')}%`;
      params.push(pattern, pattern, pattern);
    }
    const limit = Math.round(bounded(filters.limit, 50, 1, 200));
    params.push(limit);
    return this.db.prepare(`SELECT * FROM memories WHERE ${clauses.join(' AND ')} ORDER BY updated_at DESC LIMIT ?`).all(...params).map(row => this.row(row));
  }

  correct(id, changes, actor = {}) {
    return this.transaction(() => {
      const old = this.get(id);
      if (!old) throw new Error('active memory not found');
      const { id: ignoredId, status: ignoredStatus, createdAt: ignoredCreatedAt, updatedAt: ignoredUpdatedAt, ...base } = old;
      return this.remember({ ...base, ...changes, id: undefined, supersedesId: id }, actor);
    });
  }

  forget(id, actor = {}) {
    const now = Date.now();
    return this.transaction(() => {
      const result = this.db.prepare("UPDATE memories SET status='forgotten', updated_at=? WHERE id=? AND status='active'").run(now, id);
      if (Number(result.changes)) this.recordEvent(id, 'forgotten', actor, { id, forgottenAt: now });
      return Number(result.changes) > 0;
    });
  }

  prune(now = Date.now()) {
    return this.transaction(() => {
      const rows = this.db.prepare("SELECT id FROM memories WHERE status='active' AND expires_at IS NOT NULL AND expires_at<=?").all(now);
      for (const row of rows) this.forget(row.id, { type: 'system', id: 'retention' });
      return rows.length;
    });
  }

  export({ homeId = this.defaultHomeId, includeInactive = true } = {}) {
    const rows = this.db.prepare(`SELECT * FROM memories WHERE home_id=? ${includeInactive ? '' : "AND status='active'"} ORDER BY created_at ASC`).all(homeId);
    return { format: 'homesense-memory', version: 1, exportedAt: Date.now(), memories: rows.map(row => this.row(row)) };
  }

  import(snapshot, actor = {}) {
    if (snapshot?.format !== 'homesense-memory' || snapshot?.version !== 1 || !Array.isArray(snapshot.memories)) throw new Error('unsupported memory export');
    return this.transaction(() => {
      let imported = 0, skipped = 0;
      for (const item of snapshot.memories) {
        if (this.get(item.id, { includeInactive: true })) { skipped++; continue; }
        const saved = this.remember(item, actor);
        if (item.status === 'forgotten') this.forget(saved.id, actor);
        if (item.status === 'superseded') this.db.prepare("UPDATE memories SET status='superseded' WHERE id=?").run(saved.id);
        imported++;
      }
      return { imported, skipped };
    });
  }

  history(id) {
    return this.db.prepare('SELECT event_type AS eventType, actor_type AS actorType, actor_id AS actorId, occurred_at AS occurredAt, body_json AS body FROM memory_events WHERE memory_id=? ORDER BY occurred_at ASC')
      .all(id).map(item => ({ ...item, body: json(item.body, {}) }));
  }

  close() { this.db.close(); }
}

module.exports = { MemoryStore };
