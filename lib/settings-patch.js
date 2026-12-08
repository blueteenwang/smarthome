const fail = message => Object.assign(Error(message), { status: 400 });
function applySettingsPatch(config, patch) {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch) || Object.keys(patch).some(key => !['llm', 'homeAssistant', 'camera'].includes(key))) throw fail('设置参数无效');
  const next = structuredClone(config);
  for (const key of Object.keys(patch)) if (!patch[key] || typeof patch[key] !== 'object' || Array.isArray(patch[key])) throw fail('设置内容无效');
  const llm = patch.llm;
  if (llm) {
    next.ai ||= {};
    if (['auto', 'local', 'remote'].includes(llm.deployment)) next.ai.deployment = llm.deployment;
    for (const [input, output] of [['baseUrl', 'baseUrl'], ['visionModel', 'model'], ['commandModel', 'commandModel']])
      if (typeof llm[input] === 'string') next.ai[output] = llm[input].trim();
    if (typeof llm.apiKey === 'string' && !llm.apiKey.includes('*')) next.ai.apiKey = llm.apiKey.trim();
    if (Number.isFinite(llm.analysisIntervalSec) && llm.analysisIntervalSec >= 10) next.ai.analysisIntervalSec = llm.analysisIntervalSec;
    if (typeof llm.qaModel === 'string') { next.voice ||= {}; next.voice.qa ||= {}; next.voice.qa.model = llm.qaModel.trim(); }
    if (typeof llm.asrModel === 'string') { next.voiceControl ||= {}; next.voiceControl.asrModel = llm.asrModel.trim(); }
    if (typeof llm.audioModel === 'string') { next.audio ||= {}; next.audio.model = llm.audioModel.trim(); }
  }
  if (patch.homeAssistant) {
    next.homeAssistant ||= {};
    if (typeof patch.homeAssistant.url === 'string') {
      const value = patch.homeAssistant.url.trim().replace(/\/$/, '');
      let url; try { url = new URL(value); } catch { throw fail('HA 地址无效'); }
      if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw fail('HA 地址需使用HTTP或HTTPS，凭据请填写在令牌字段');
      next.homeAssistant.url = value;
    }
    if (typeof patch.homeAssistant.token === 'string' && !patch.homeAssistant.token.includes('*')) next.homeAssistant.token = patch.homeAssistant.token.trim();
  }
  if (patch.camera) {
    const fps = Number(patch.camera.previewFps);
    if (Number.isFinite(fps) && fps >= 2 && fps <= 22) { next.camera ||= {}; next.camera.streamFps = Math.round(fps); }
  }
  return next;
}
module.exports = { applySettingsPatch };
