/** A narrow handoff transport. Never accepts an action, target or grant payload. */
async function handleHome3dHandoff({ req, res, url, PlanHandoff, readEvidence,
  assertAuthorized, body, send }) {
  if (!PlanHandoff) return send(res, 503, { error: '行动建议运行暂不可用' });
  const query = url.searchParams || new URL(req.url, 'http://localhost').searchParams;
  if ([...query.keys()].length || Object.keys(url.query || {}).length)
    return send(res, 400, { error: '运行核对不接受查询参数' });
  const input = JSON.parse((await body(req, 1024)).toString('utf8'));
  if (!input || typeof input !== 'object' || Array.isArray(input) ||
    Object.keys(input).some(key => !['receiptId', 'requestId', 'mode'].includes(key)) ||
    !Object.hasOwn(input, 'receiptId') || !Object.hasOwn(input, 'requestId') ||
    (Object.hasOwn(input, 'mode') && !['observe', 'execute'].includes(input.mode)))
    return send(res, 400, { error: '请核对观察建议请求' });
  const user = Object.freeze({ id: req.account?.id, memberId: req.account?.memberId, role: req.account?.role });
  const controller = new AbortController();
  const abort = () => controller.abort();
  const closed = () => { if (!res.writableEnded) abort(); };
  const check = () => {
    assertAuthorized();
    if (req.account?.id !== user.id || req.account?.memberId !== user.memberId || req.account?.role !== user.role)
      throw Object.assign(Error('当前管理员会话已变化'), { status: 403 });
    if (controller.signal.aborted) throw Object.assign(Error('请求已断开，运行结果需另行核对'), { status: 409 });
  };
  req.on?.('aborted', abort); res.on?.('close', closed);
  try {
    check();
    const result = await PlanHandoff.handoff({ ...input, mode: input.mode || 'observe', user,
      assertAuthorized: check, readEvidence: roomId => readEvidence({ roomId, user, assertAuthorized: check, heartbeat: true }) });
    check();
    return send(res, 200, result);
  } finally { req.off?.('aborted', abort); res.off?.('close', closed); }
}
module.exports = { handleHome3dHandoff };
