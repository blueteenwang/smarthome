const fs = require('node:fs');
const crypto = require('node:crypto');
const { promisify } = require('node:util');
const scrypt = promisify(crypto.scrypt);
const { writeJsonAtomic } = require('./atomic-json');
const { SessionStore } = require('./session-store');
class Accounts {
  constructor(file) { this.file = file; this.users = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file)).users : []; this.sessions = new SessionStore(file + '.sessions.json'); this.attempts = new Map(); }
  get enabled() { return this.users.length > 0; }
  public(user) { return { id: user.id, memberId: user.memberId || user.id, username: user.username, role: user.role, disabled: Boolean(user.disabled) }; }
  revoke(id) { this.sessions.revokeUser(id); }
  disable(id, disabled, actorId) {
    const user = this.users.find(item => item.id === id);
    if (!user || typeof disabled !== 'boolean') throw Error('账号或状态无效');
    if (disabled && id === actorId) throw Error('不能禁用当前账号');
    if (disabled && user.role === 'admin' && this.users.filter(item => item.role === 'admin' && !item.disabled).length <= 1) throw Error('不能禁用最后一个管理员');
    const before = user.disabled; user.disabled = disabled;
    try { writeJsonAtomic(this.file, { users: this.users }); } catch (error) { user.disabled = before; throw error; }
    this.revoke(id); return this.public(user);
  }
  async changePassword(id, currentPassword, newPassword) {
    const user = this.users.find(item => item.id === id && !item.disabled);
    if (!user || typeof currentPassword !== 'string' || currentPassword.length > 256 || typeof newPassword !== 'string' || newPassword.length < 8 || newPassword.length > 256) throw Error('密码不符合要求');
    const oldHash = user.hash;
    if (!crypto.timingSafeEqual(await scrypt(currentPassword, user.salt, 64), Buffer.from(oldHash, 'hex'))) throw Error('当前密码错误');
    const salt = crypto.randomBytes(16).toString('hex'), hash = (await scrypt(newPassword, salt, 64)).toString('hex');
    if (user.disabled || user.hash !== oldHash) throw Error('账号已变化，请重新登录');
    const oldSalt = user.salt; user.salt = salt; user.hash = hash;
    try { writeJsonAtomic(this.file, { users: this.users }); } catch (error) { user.salt = oldSalt; user.hash = oldHash; throw error; }
    this.revoke(id);
  }
  async add({ username, password, role = 'member' }) {
    if (!/^[a-zA-Z0-9_-]{3,40}$/.test(username || '') || typeof password !== 'string' || password.length < 8 || password.length > 256) throw Error('账号需3–40位字母数字，密码需8–256位');
    if (!['admin', 'member', 'guest'].includes(role) || this.users.some(u => u.username === username)) throw Error('角色或账号无效');
    const salt = crypto.randomBytes(16).toString('hex');
    const hash = (await scrypt(password, salt, 64)).toString('hex');
    if (this.users.some(u => u.username === username)) throw Error('账号已存在');
    const user = { id: crypto.randomUUID(), username, role, salt, hash };
    this.users.push(user); try { writeJsonAtomic(this.file, { users: this.users }); } catch (error) { this.users.pop(); throw error; } return this.public(user);
  }
  async login(username, password, address) {
    const now = Date.now(), key = address || 'local';
    for (const [k, v] of this.attempts) if (v.until < now) this.attempts.delete(k);
    const rate = this.attempts.get(key) || { count: 0, until: now + 600000 };
    if (++rate.count > 10) throw Error('请稍后重试'); this.attempts.set(key, rate);
    if (typeof password !== 'string' || password.length > 256) throw Error('账号或密码错误');
    const user = this.users.find(u => u.username === username);
    const hash = await scrypt(password, user?.salt || 'dummy-salt', 64);
    if (!user || user.disabled || !crypto.timingSafeEqual(hash, Buffer.from(user.hash, 'hex'))) throw Error('账号或密码错误');
    this.attempts.delete(key);
    const token = crypto.randomBytes(32).toString('hex');
    this.sessions.set(token, { userId: user.id, expires: now + 8 * 3600000 }); return token;
  }
  session(req) {
    const token = /(?:^|;\s*)homesense_session=([a-f0-9]{64})(?:;|$)/.exec(req.headers.cookie || '')?.[1];
    const session = this.sessions.get(token);
    if (!session || session.expires < Date.now()) { this.sessions.delete(token); return null; }
    const user = this.users.find(u => u.id === session.userId && !u.disabled); return user ? { ...this.public(user), token } : null;
  }
  allowed(user, pathname, method) {
    if (user.role === 'admin') return true;
    // Default deny. Personal memory and per-device grants are added separately.
    return method === 'GET' && ['/api/auth/me', '/api/home/state', '/api/spaces'].includes(pathname);
  }
}
module.exports = { Accounts };
