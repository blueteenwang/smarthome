const { createAdminRecheck } = require('../admin-recheck');
const { resolveSecurity } = require('../security-boundary');

// A select command names exactly one current HA option. Other HA service domains
// retain their existing route and do not acquire a new authorization path here.
function createHaSelectRoute({ config, accounts, haRequest, getHaRealtime }) {
  const authorize = createAdminRecheck({ accounts, security: resolveSecurity(config) });
  return {
    name: 'POST /api/ha/services/select/select_option',
    matches: (req, pathname) => req.method === 'POST' && /^\/api\/ha\/services\/select(?:\/|$)/.test(pathname),
    async handle(req, res, url) {
      const principal = req.account ? { ...req.account } : null;
      const source = getHaRealtime?.(), connection = config?.homeAssistant;
      const sourceUrl = connection?.url, sourceToken = connection?.token;
      const assertCurrent = () => {
        if (authorize(req, principal) !== true) throw Object.assign(Error('设备操作权限已失效'), { status: 403 });
        if (req.aborted || source !== getHaRealtime?.() ||
            config?.homeAssistant?.url !== sourceUrl || config?.homeAssistant?.token !== sourceToken) {
          throw Object.assign(Error('家庭连接已变化，请重新同步'), { status: 409 });
        }
      };
      const reply = (status, value) => {
        res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(JSON.stringify(value));
      };
      try {
        assertCurrent();
        if (url.pathname !== '/api/ha/services/select/select_option') return reply(400, { error: '不支持的选择操作' });
        const chunks = []; let size = 0;
        for await (const chunk of req) {
          size += Buffer.byteLength(chunk);
          if (size > 4096) return reply(413, { error: '设备操作参数过大' });
          chunks.push(Buffer.from(chunk));
        }
        assertCurrent();
        let input;
        try { input = JSON.parse(Buffer.concat(chunks).toString('utf8')); }
        catch { return reply(400, { error: '设备操作参数无效' }); }
        if (!input || typeof input !== 'object' || Array.isArray(input) ||
            Object.keys(input).some(key => !['entity_id', 'option'].includes(key)) ||
            typeof input.entity_id !== 'string' || !/^select\.[a-z0-9_]{1,153}$/.test(input.entity_id) ||
            typeof input.option !== 'string' || !input.option.length || input.option.length > 256 || /[\u0000-\u001f\u007f]/.test(input.option)) {
          return reply(400, { error: '请选择一个设备及有效选项' });
        }
        const state = await haRequest('GET', '/api/states/' + encodeURIComponent(input.entity_id));
        assertCurrent();
        if (state?.entity_id !== input.entity_id || ['unknown', 'unavailable', '', null, undefined].includes(state.state) ||
            !Array.isArray(state.attributes?.options) || state.attributes.options.length > 128 ||
            !state.attributes.options.includes(input.option)) return reply(409, { error: '设备选项已变化或暂不可用，请刷新后重试' });
        const result = await haRequest('POST', '/api/services/select/select_option', { entity_id: input.entity_id, option: input.option });
        assertCurrent();
        reply(200, result);
      } catch (error) {
        reply([403, 409].includes(error.status) ? error.status : 502,
          { error: [403, 409].includes(error.status) ? error.message : '暂时无法执行设备选择，请读取当前状态后重试' });
      }
    },
  };
}
module.exports = { createHaSelectRoute };
