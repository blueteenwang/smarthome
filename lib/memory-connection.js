async function memoryConnection({ baseUrl, token, fetchImpl = fetch }) {
  if (!baseUrl && !token) {
    try { require('./embedded-memory').embeddedMemory().store.recall({ limit: 1 }); return { status: 'connected', mode: 'embedded', message: '本地记忆已就绪 · 无需配置' }; }
    catch { return { status: 'unavailable', mode: 'embedded', message: '本地记忆不可用，请检查数据目录权限' }; }
  }
  if (!baseUrl || !token) return { status: 'not_configured', message: '可选独立记忆配置不完整' };
  try {
    const url = new URL('/v1/status', baseUrl);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return { status: 'invalid_configuration', message: '记忆服务地址无效' };
    const response = await fetchImpl(url, { headers: { Authorization: 'Bearer ' + token }, signal: AbortSignal.timeout(3000), redirect: 'error' });
    if (response.status === 401 || response.status === 403) return { status: 'unauthorized', message: '应用凭据认证失败' };
    if (response.status === 404) return { status: 'incompatible', message: '记忆服务版本不兼容，请更新服务' };
    if (!response.ok) return { status: 'unavailable', message: '记忆服务暂时不可用' };
    const data = await response.json();
    if (data.credential !== 'application' || !data.capabilities?.includes('member-preferences')) return { status: 'wrong_scope', message: '请使用受限应用凭据，不要使用所有者令牌' };
    return { status: 'connected', message: '已连接 · 使用受限应用凭据', capabilities: ['member-preferences'] };
  } catch { return { status: 'unreachable', message: '无法连接记忆服务，请检查服务与网络' }; }
}
module.exports = { memoryConnection };
