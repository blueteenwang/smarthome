// Owner-mode adapter. Namespace filtering is not multi-user authorization.
async function readSharedMemory({ baseUrl, token, fetchImpl = fetch }) {
  if (!baseUrl || !token) return { status: 'not_configured', memories: [] };
  try {
    const endpoint = new URL('/v1/memories', baseUrl);
    if (!['http:', 'https:'].includes(endpoint.protocol)) throw new Error('unsupported protocol');
    endpoint.searchParams.set('namespace', 'home');
    endpoint.searchParams.set('limit', '100');
    const response = await fetchImpl(endpoint, { headers: { Authorization: 'Bearer ' + token }, signal: AbortSignal.timeout(3000), redirect: 'error' });
    if (!response.ok) return { status: response.status === 401 ? 'unauthorized' : 'unavailable', memories: [] };
    const data = await response.json();
    const memories = (Array.isArray(data.memories) ? data.memories : []).filter(item => item.namespace === 'home' && item.status === 'active').map(item => ({
      id: item.id, kind: item.kind, content: item.content, value: item.value,
      scope: item.scope, scopeId: item.scopeId, sourceType: item.sourceType,
      updatedAt: item.updatedAt, candidate: item.predicate === 'preference.candidate'
    }));
    return { status: 'connected', memories };
  } catch { return { status: 'unavailable', memories: [] }; }
}
module.exports = { readSharedMemory };
