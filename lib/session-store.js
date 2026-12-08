const fs = require('node:fs');
const crypto = require('node:crypto');
const { writeJsonAtomic } = require('./atomic-json');
const digest = token => crypto.createHash('sha256').update(token).digest('hex');

/** Eight-hour sessions survive process restarts; only token digests reach disk. */
class SessionStore {
  constructor(file) {
    this.file = file; this.entries = new Map();
    if (!fs.existsSync(file)) return;
    try {
      const now = Date.now(), rows = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (!Array.isArray(rows)) return;
      for (const [key, value] of rows) {
        if (/^[a-f0-9]{64}$/.test(key) && typeof value?.userId === 'string' && Number.isFinite(value.expires) && value.expires > now)
          this.entries.set(key, value);
      }
    } catch { this.entries.clear(); } // invalid session storage never grants access
  }
  persist(next) { writeJsonAtomic(this.file, [...next]); this.entries = next; }
  get(token) { return typeof token === 'string' ? this.entries.get(digest(token)) : undefined; }
  set(token, session) {
    const next = new Map(this.entries), now = Date.now();
    for (const [key, value] of next) if (value.expires <= now) next.delete(key);
    while (next.size >= 1000) next.delete(next.keys().next().value);
    next.set(digest(token), { userId: session.userId, expires: session.expires }); this.persist(next);
  }
  delete(token) {
    if (typeof token !== 'string') return false;
    const key = digest(token); if (!this.entries.has(key)) return false;
    const next = new Map(this.entries); next.delete(key); this.persist(next); return true;
  }
  revokeUser(id) {
    const next = new Map([...this.entries].filter(([, value]) => value.userId !== id));
    if (next.size !== this.entries.size) this.persist(next);
  }
  get size() { return this.entries.size; }
}
module.exports = { SessionStore };
