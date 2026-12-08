// Only fixed, user-facing diagnostics cross the HTTP/SSE boundary.
function visionFailure(error) {
  const status = Number(error.statusCode) || 0;
  let code = 'service_unavailable', message = '视觉服务暂不可用', retryable = true;
  if (error.code === 'stale_frame') { code = error.code; message = '画面已过期，等待摄像头更新'; }
  else if (error.code === 'source_stalled') { code = error.code; message = '摄像头画面更新过慢，已暂停空间更新与视觉自动化，正在自动恢复'; }
  else if (error.code === 'source_unavailable') { code = error.code; message = '摄像头正在重新连接，已暂停空间更新与视觉自动化'; }
  else if (error.code === 'bad_frame') { code = error.code; message = '画面质量异常，已暂停空间更新与视觉自动化，等待恢复'; }
  else if (error.code === 'snapshot_unavailable') { code = error.code; message = '尚无可用画面，请检查主摄像头'; }
  else if (status === 401 || status === 403) { code = 'authentication_required'; message = '模型凭据无效或无访问权限，请检查 AI 设置'; retryable = false; }
  else if (status === 404) { code = 'model_unavailable'; message = '视觉模型不存在、无访问权限或接口路径错误，请检查 AI 设置'; retryable = false; }
  else if (status === 400 || status === 422 || error.code === 'invalid_configuration') { code = 'invalid_configuration'; message = '模型配置或请求格式不受支持，请检查 AI 设置'; retryable = false; }
  else if (status === 429) { code = 'rate_limited'; message = '模型服务限流，稍后重试'; }
  else if (error.code === 'ETIMEDOUT') { code = 'timeout'; message = '视觉分析超时'; }
  else if (error.code === 'invalid_response') { code = error.code; message = '模型未返回有效分析内容'; }
  return { code, message, retryable };
}
function captureHealthError(health, now) {
  if (health === true) return null;
  if (!health || typeof health !== 'object') return 'bad_frame';
  if (health.lastCorruptFrameAt && now - health.lastCorruptFrameAt < 5000) return 'bad_frame';
  if (health.healthy) return null;
  if (health.running && !health.stopping && health.frameAgeMs !== null && health.frameAgeMs >= 6000) return 'source_stalled';
  return 'source_unavailable';
}
module.exports = { visionFailure, captureHealthError };
