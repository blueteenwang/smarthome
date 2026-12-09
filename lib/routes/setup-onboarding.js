// First-run account creation only. HA tests and persistence keep their existing
// authenticated settings routes and source-change authorization checks.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const LOOPBACK = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);
const codeConfigured = env => typeof env.HOMESENSE_SETUP_TOKEN === 'string' && /^[A-Za-z0-9_-]{32,256}$/.test(env.HOMESENSE_SETUP_TOKEN);
function sameOrigin(req, required) {
  const host = String(req.headers.host || '');
  if (!host || /[\s/@\\]/.test(host)) return false;
  try {
    const target = new URL('http://' + host);
    if (target.pathname !== '/' || target.search || target.hash || !target.hostname) return false;
    const origin = req.headers.origin;
    if (!origin) return !required;
    const source = new URL(origin);
    return ['http:', 'https:'].includes(source.protocol) && source.origin === origin && source.host === target.host && !['cross-site'].includes(req.headers['sec-fetch-site']);
  } catch { return false; }
}
function attemptAllowed(accounts, address, now) {
  const attempts = accounts.setupAttempts || (accounts.setupAttempts = new Map());
  for (const [key, row] of attempts) if (row.until <= now) attempts.delete(key);
  const global = accounts.setupWindow?.until > now ? accounts.setupWindow : { count: 0, until: now + 60000 };
  accounts.setupWindow = global;
  if (++global.count > 60) return false;
  const key = String(address || 'unknown');
  const rate = attempts.get(key) || { count: 0, until: now + 600000 };
  if (attempts.size >= 1024 && !attempts.has(key)) return false;
  attempts.set(key, rate);
  return ++rate.count <= 10;
}
async function readInput(req) {
  if (!/^application\/json(?:\s*;|$)/i.test(String(req.headers['content-type'] || ''))) throw Error('invalid');
  const chunks = []; let size = 0;
  for await (const chunk of req) { size += Buffer.byteLength(chunk); if (size > 4096) throw Error('invalid'); chunks.push(Buffer.from(chunk)); }
  const input = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).some(key => !['username', 'password', 'setupToken'].includes(key))) throw Error('invalid');
  return input;
}
function equalCode(input, expected) {
  if (typeof input !== 'string' || input.length > 256) return false;
  const a = Buffer.from(input), b = Buffer.from(expected);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
async function handleSetupOnboarding(req, res, { accounts, security, pathname, root, env = process.env, now = Date.now }) {
  const send = (status, data) => { res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' }); res.end(JSON.stringify(data)); return true; };
  const local = security.localOnly && LOOPBACK.has(req.socket?.remoteAddress);
  const remoteEnabled = codeConfigured(env);
  if (!accounts.enabled && (local || remoteEnabled) && ['/', '/login'].includes(pathname) && req.method === 'GET') {res.writeHead(302, {Location:'/setup', 'Cache-Control':'no-store'});res.end();return true;}
  if (pathname === '/api/auth/setup-status' && req.method === 'GET') return send(200, { needsSetup: !accounts.enabled, requiresSetupToken: !accounts.enabled && !local });
  if (pathname === '/setup' && req.method === 'GET') {
    const file = path.join(root, 'setup.html');
    if (!fs.existsSync(file)) return false; // Existing installations retain their local-only fallback page.
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff' });
    res.end(fs.readFileSync(file)); return true;
  }
  if (pathname !== '/api/auth/setup' || req.method !== 'POST') return false;
  if (accounts.enabled) return send(409, { error: '管理员已创建，请直接登录' });
  if (!local && !remoteEnabled) return send(403, { error: '请在本机初始化管理员，或使用启动包提供的初始化码' });
  if (!sameOrigin(req, !local)) return send(403, { error: '请求来源不允许，请从 HomeSense 页面重试' });
  if (!attemptAllowed(accounts, req.socket?.remoteAddress, now())) return send(429, { error: '初始化尝试过多，请稍后重试' });
  if (accounts.initializing) return send(409, { error: '正在初始化，请稍候' });
  let input;
  try { input = await readInput(req); } catch { return send(400, { error: '初始化参数无效，请检查后重试' }); }
  if (!local && !equalCode(input.setupToken, env.HOMESENSE_SETUP_TOKEN)) return send(403, { error: '初始化码不正确，请核对启动包显示的初始化码' });
  // Body reads and password hashing are asynchronous. Recheck the one-time
  // boundary immediately before acquiring the shared account-instance lock.
  if (accounts.enabled || accounts.initializing) return send(409, { error: '管理员已创建或正在初始化，请稍候登录' });
  accounts.initializing = true;
  try {
    await accounts.add({ username: input.username, password: input.password, role: 'admin' });
    const token = await accounts.login(input.username, input.password, req.socket?.remoteAddress);
    res.setHeader('Set-Cookie', 'homesense_session=' + token + '; HttpOnly; SameSite=Strict; Path=/; Max-Age=28800' + (req.socket.encrypted ? '; Secure' : ''));
    return send(201, { ok: true });
  } catch { return send(400, { error: accounts.enabled ? '管理员已创建，请使用刚设置的账号登录' : '账号需3–40位字母数字、下划线或连字符，密码需8–256位' }); }
  finally { accounts.initializing = false; }
}
module.exports = { handleSetupOnboarding, sameOrigin };
