// Read-only HA connection probe. Never return transport messages or upstream bodies.
const {fetchHaProbe}=require('./adapters/ha-connection-probe');
const MESSAGES = Object.freeze({
  HA_MISSING_URL: '请填写 Home Assistant 地址',
  HA_MISSING_TOKEN: '请填写 Home Assistant 访问令牌',
  HA_INVALID_INPUT: '连接测试参数无效，请检查后重试',
  HA_INVALID_TOKEN: '访问令牌格式无效，请重新填写',
  HA_INVALID_URL: 'HA 地址无效，请使用不含凭据的 HTTP 或 HTTPS 地址',
  HA_DNS_FAILED: '服务器无法解析 HA 地址，请检查地址和 DNS',
  HA_CONNECTION_REFUSED: 'HA 拒绝连接，请检查服务和端口',
  HA_NETWORK_UNREACHABLE: '服务器目前无法访问 HA，请检查服务器网络',
  HA_NETWORK_ACCESS_DENIED: '服务器访问 HA 的网络权限被拒绝',
  HA_TIMEOUT: '连接 HA 超时，请稍后重试',
  HA_TLS_ERROR: 'HA 安全连接验证失败，请检查证书',
  HA_AUTH_FAILED: 'HA 令牌验证未通过，请检查访问令牌',
  HA_HTTP_ERROR: 'HA 返回异常响应，请检查服务',
  HA_INVALID_RESPONSE: 'HA 返回的数据无效，尚未确认连接成功',
  HA_NETWORK_ERROR: '服务器连接 HA 失败，请稍后重试',
  HA_REDIRECT_REJECTED: 'HA 地址发生跳转，请直接填写最终服务地址',
});
const TRANSIENT = new Set(['HA_DNS_FAILED', 'HA_CONNECTION_REFUSED', 'HA_NETWORK_UNREACHABLE', 'HA_TIMEOUT', 'HA_NETWORK_ERROR']);
function classifyHaError(error) {
  const queue = [error], seen = new Set(), messages = [], codes = new Set();
  while (queue.length && seen.size < 24) {
    const item = queue.shift();
    if (!item || typeof item !== 'object' || seen.has(item)) continue;
    seen.add(item);
    const code = String(item.code || ''), name = String(item.name || '');
    if (['EACCES', 'EPERM'].includes(code)) codes.add('HA_NETWORK_ACCESS_DENIED');
    if (['ENOTFOUND', 'EAI_AGAIN', 'EAI_NONAME'].includes(code)) codes.add('HA_DNS_FAILED');
    if (code === 'ECONNREFUSED') codes.add('HA_CONNECTION_REFUSED');
    if (['EHOSTUNREACH', 'ENETUNREACH', 'EADDRNOTAVAIL'].includes(code)) codes.add('HA_NETWORK_UNREACHABLE');
    if (/TLS|SSL|CERT|SELF_SIGNED|UNABLE_TO_VERIFY|DEPTH_ZERO/.test(code)) codes.add('HA_TLS_ERROR');
    if (/TIMEOUT|TIMEDOUT/.test(code) || ['TimeoutError', 'AbortError'].includes(name)) codes.add('HA_TIMEOUT');
    if (typeof item.message === 'string') messages.push(item.message.slice(0, 500));
    queue.push(item.cause);
    if (Array.isArray(item.errors)) queue.push(...item.errors.slice(0, 24));
  }
  for(const code of ['HA_NETWORK_ACCESS_DENIED','HA_TLS_ERROR','HA_DNS_FAILED','HA_CONNECTION_REFUSED','HA_TIMEOUT','HA_NETWORK_UNREACHABLE'])if(codes.has(code))return code;
  return messages.some(message => /unexpected redirect|redirect count|redirect mode/i.test(message)) ? 'HA_REDIRECT_REJECTED' : 'HA_NETWORK_ERROR';
}
function validate(input, saved) {
  if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).some(key => !['url', 'token'].includes(key))) return {code: 'HA_INVALID_INPUT'};
  const value = input.url ?? saved.url;
  if (value == null || value === '') return {code: 'HA_MISSING_URL'};
  if (typeof value !== 'string' || value.length > 4096) return {code: 'HA_INVALID_URL'};
  if (!value.trim()) return {code: 'HA_MISSING_URL'};
  let target;
  try { target = new URL(value.trim()); } catch { return {code: 'HA_INVALID_URL'}; }
  if (!['http:', 'https:'].includes(target.protocol) || !target.hostname || target.username || target.password || target.search || target.hash || /[\r\n\0]/.test(value)) return {code: 'HA_INVALID_URL'};
  if (input.token !== undefined && typeof input.token !== 'string') return {code: 'HA_INVALID_TOKEN'};
  const supplied = input.token?.trim();
  const token = supplied && !supplied.includes('*') ? supplied : saved.token;
  if (!token) return {code: 'HA_MISSING_TOKEN'};
  if (typeof token !== 'string' || token.length > 8192 || /[^\x21-\x7e]/.test(token)) return {code: 'HA_INVALID_TOKEN'};
  // Match the existing HA adapter's HTTP fallback port, including prefixed URLs.
  if (!target.port && target.protocol === 'http:') target.port = '8123';
  target.pathname = target.pathname.replace(/\/$/, '') + '/api/states';
  return {target: target.href, token};
}
function cancelBody(response) {
  try { response?.body?.cancel?.()?.catch?.(() => {}); } catch { /* Diagnostic cleanup only. */ }
}
async function testHaConnection(input, saved = {}, {
  fetchImpl = fetchHaProbe, budgetMs = 7500, now = () => performance.now(), platform = process.platform,
  setTimer = setTimeout, clearTimer = clearTimeout,
} = {}) {
  const start = now(), validated = validate(input, saved), budget = Math.max(1, Math.min(7500, Number(budgetMs) || 7500));
  let attempts = 0;
  const failure = (code, extra = {}) => ({ok: false, code, error: MESSAGES[code], elapsed: Math.max(0, Math.round(now() - start)), retryable: TRANSIENT.has(code), attempts, ...(code==='HA_NETWORK_UNREACHABLE'?{platform}:{}), ...extra});
  if (validated.code) return failure(validated.code);
  while (attempts < 2) {
    const remaining = budget - (now() - start);
    if (remaining <= 0) return failure('HA_TIMEOUT');
    attempts++;
    const controller = new AbortController();
    let timer, timedOut = false, response;
    try {
      const operation = (async () => {
        response = await fetchImpl(validated.target, {method: 'GET', redirect: 'error',
          headers: {Authorization: `Bearer ${validated.token}`, 'Content-Type': 'application/json'}, signal: controller.signal});
        if (response.redirected || response.status >= 300 && response.status < 400) return failure('HA_REDIRECT_REJECTED');
        if (!response.ok) return failure([401, 403].includes(response.status) ? 'HA_AUTH_FAILED' : 'HA_HTTP_ERROR', {status: response.status});
        let rows;
        try { rows = await response.json(); } catch (error) {
          if (controller.signal.aborted || error?.cause || error?.code) throw error;
          return failure('HA_INVALID_RESPONSE');
        }
        if (!Array.isArray(rows) || rows.some(row => !row || typeof row !== 'object' || Array.isArray(row) || typeof row.entity_id !== 'string' || !/^[a-z0-9_]+\.[a-z0-9_]+$/.test(row.entity_id) || typeof row.state !== 'string')) return failure('HA_INVALID_RESPONSE');
        const domains = new Set(rows.map(row => row.entity_id.split('.')[0]));
        return {ok: true, elapsed: Math.max(0, Math.round(now() - start)), entityCount: rows.length, domainCount: domains.size, sampleDomains: [...domains].slice(0, 8), attempts};
      })();
      const timeout = new Promise((_, reject) => { timer = setTimer(() => { timedOut = true; controller.abort(); reject(Object.assign(Error('HA deadline'), {name: 'TimeoutError'})); }, Math.min(remaining, attempts === 1 ? 3500 : remaining)); });
      const result = await Promise.race([operation, timeout]);
      return result;
    } catch (error) {
      const code = timedOut ? 'HA_TIMEOUT' : classifyHaError(error);
      if (attempts === 2 || !TRANSIENT.has(code) || now() - start >= budget) return failure(code);
      // One immediate GET retry; never retry authentication, redirects or payload errors.
    } finally { clearTimer(timer); controller.abort(); cancelBody(response); }
  }
  return failure('HA_NETWORK_ERROR');
}
module.exports = {testHaConnection, classifyHaError, MESSAGES};
