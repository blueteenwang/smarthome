const ACTIONS = new Set(['list', 'set', 'propose', 'approve', 'reject', 'history', 'rollback', 'withdraw']);
function conflict(code) {
  return { code: 409, data: { error: code === 'request_conflict'
    ? '这次提交内容已变化，请重新保存'
    : code === 'legacy_candidate_review_required' ? '旧建议未绑定当前版本，请核对后重新保存'
    : '偏好已被其他操作更新，请重新打开后再保存' } };
}
function contextPayload(input) {
  return { spaceId: input.spaceId.trim(), scene: 'evening-lighting', attribute: 'brightness',
    timeWindow: 'evening', value: input.value };
}
/** Session identity and the narrow application schema are the only authority. */
async function personalMemory({ user, action, input = {}, trustedEvidence, baseUrl, token, fetchImpl = fetch }) {
  if (!user || !['admin', 'member'].includes(user.role) || !user.memberId)
    return { code: 403, data: { error: '仅本地成员账号可访问个人记忆' } };
  if (!ACTIONS.has(action)) return { code: 404, data: { error: '接口不存在' } };
  if (['set', 'propose'].includes(action) &&
      (input.scene !== 'evening-lighting' || input.attribute !== 'brightness' ||
       typeof input.spaceId !== 'string' || !input.spaceId.trim() || input.spaceId.length > 120 ||
       typeof input.value !== 'number' || !Number.isFinite(input.value) || input.value < 1 || input.value > 100))
    return { code: 400, data: { error: '请填写空间及1–100%的晚间照明亮度' } };
  if (action === 'set' &&
      (!Object.hasOwn(input, 'expectedMemoryId') ||
       (input.expectedMemoryId !== null && (typeof input.expectedMemoryId !== 'string' ||
         !input.expectedMemoryId.trim() || input.expectedMemoryId.length > 160)) ||
       typeof input.requestId !== 'string' || !/^[A-Za-z0-9._:-]{8,160}$/.test(input.requestId)))
    return { code: 400, data: { error: '请重新打开偏好编辑器后保存' } };
  const inferred = action === 'propose' && Array.isArray(trustedEvidence) && trustedEvidence.length > 0;
  const operation = inferred ? 'propose-once' : action;
  if (inferred && (typeof input.requestId !== 'string' || !/^[A-Za-z0-9._:-]{8,160}$/.test(input.requestId) ||
      !Object.hasOwn(input, 'baseMemoryId'))) return { code: 400, data: { error: '反馈依据不完整，未生成偏好建议' } };
  let payload;
  if (action === 'set') payload = { ...contextPayload(input),
    expectedMemoryId: input.expectedMemoryId, requestId: input.requestId };
  else if (action === 'propose') payload = { ...contextPayload(input),
    reason: trustedEvidence?.length && typeof input.reason === 'string' ? input.reason.slice(0, 160) : '用户明确提出的候选偏好',
    evidence: Array.isArray(trustedEvidence) ? trustedEvidence.filter(item => {
      if (typeof item === 'string') return /^[a-f0-9]{64}$/.test(item) || /^[a-f0-9-]{36}$/.test(item);
      return item && typeof item.runId === 'string' && typeof item.feedbackId === 'string';
    }).slice(0, 10).map(item => typeof item === 'string' ? item : { runId: item.runId, feedbackId: item.feedbackId }) : [] };
  else payload = action === 'withdraw' ? { memoryId: input.memoryId }
    : { candidateId: input.candidateId, memoryId: input.memoryId };
  if (inferred) payload = { ...payload, baseMemoryId: input.baseMemoryId, requestId: input.requestId };
  if (!baseUrl && !token) {
    try {
      const data = require('./embedded-memory').personalEmbedded({ user, action: operation, input: payload });
      return data ? { code: 200, data } : { code: 404, data: { error: '记忆不存在或无权访问' } };
    } catch (error) {
      if (error.statusCode === 409 || error.status === 409 ||
          ['version_conflict', 'request_conflict', 'legacy_candidate_review_required'].includes(error.code)) return conflict(error.code);
      return { code: 503, data: { error: '本地记忆暂时不可用，请检查存储目录' } };
    }
  }
  if (!baseUrl || !token)
    return { code: 503, data: { error: '可选远程记忆配置不完整，请补齐或清除以使用内嵌模式' } };
  try {
    const response = await fetchImpl(new URL('/v1/preferences/' + operation, baseUrl), {
      method: action === 'list' ? 'GET' : 'POST',
      headers: { Authorization: 'Bearer ' + token, 'X-Memory-Member': user.memberId, 'Content-Type': 'application/json' },
      body: action === 'list' ? undefined : JSON.stringify(payload),
      signal: AbortSignal.timeout(4000), redirect: 'error',
    });
    if (response.status === 409) {
      const data = await response.json().catch(() => ({}));
      return conflict(data.error);
    }
    if (!response.ok) return { code: response.status === 404 ? 404 : 502,
      data: { error: '记忆请求失败，请检查权限或连接' } };
    return { code: 200, data: await response.json() };
  } catch { return { code: 503, data: { error: '记忆服务暂时不可用' } }; }
}
module.exports = { personalMemory };
