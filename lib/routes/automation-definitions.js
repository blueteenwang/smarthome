const { compileAutomationDraft } = require('../automation-draft');
/** One authoring API. Legacy endpoints no longer own a second definition writer. */
function createAutomationDefinitionRoutes({ service, view, accounts, getOptions, snapshot, refresh }) {
  const send = (res, code, data) => {
    res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'private, no-store' });
    res.end(JSON.stringify(data));
  };
  return [{
    name: 'unified automation definitions',
    matches: (req, path) => path === '/api/automations' || path.startsWith('/api/automations/'),
    async handle(req, res, parsed) {
      if (req.account?.role !== 'admin' || !req.account.memberId)
        return send(res, 403, { error: '仅管理员可管理家庭自动化' });
      const path = parsed.pathname;
      try {
        if (req.method === 'GET') {
          if (path === '/api/automations/options') return send(res, 200, getOptions());
          if (path === '/api/automations') return send(res, 200, { definitions: view ? view.list(req.account) : service.list() });
          const id = decodeURIComponent(path.slice('/api/automations/'.length));
          const definition = view ? view.get(req.account, id) : service.get(id);
          return send(res, definition ? 200 : 404, definition ? { definition } : { error: '自动化不存在' });
        }
        if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method))
          return send(res, 405, { error: '请求方式不支持' });
        let size = 0; const chunks = [];
        for await (const chunk of req) {
          size += chunk.length;
          if (size > 64 * 1024) return send(res, 413, { error: '提交内容过大' });
          chunks.push(chunk);
        }
        const input = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
        // Recheck after asynchronous upload; an old page cannot retain a revoked role.
        const actor = accounts.session(req);
        if (actor?.role !== 'admin' || actor.memberId !== req.account.memberId)
          return send(res, 401, { error: '账号会话已变化，请重新登录' });
        if (path === '/api/automations/compile' && req.method === 'POST')
          return send(res, 200, compileAutomationDraft(input.intent, snapshot()));
        let definition;
        if (path === '/api/automations' && req.method === 'POST') {
          definition = service.create(actor, { requestId: input.requestId, draft: input.draft,
            mode: input.mode, authorization: input.authorization });
        } else if (path !== '/api/automations' && /^\/api\/automations\/[^/]+$/.test(path)) {
          const id = decodeURIComponent(path.slice('/api/automations/'.length));
          if (req.method === 'DELETE') definition = service.archive(actor, id, input);
          else if (['PUT', 'PATCH'].includes(req.method)) definition = service.update(actor, id, {
            requestId: input.requestId, expectedRevision: input.expectedRevision, patch: input.draft || input.patch,
            mode: input.mode, authorization: input.authorization,
          });
        }
        if (!definition) return send(res, 405, { error: '请求方式不支持' });
        refresh();
        return send(res, 200, { definition, deviceAction: false });
      } catch (error) {
        const status = error.statusCode || (error instanceof SyntaxError ? 400 : 503);
        return send(res, status, { error: error.code === 'AUTOMATION_SOURCE_UNVERIFIED' ? 'HA设备归属尚未核对，请等待家庭连接恢复后再授权；当前输入已保留' : status === 409 ? '自动化或授权已变化，请重新读取后核对；当前输入仍可保留' :
          status === 403 ? '当前账号已无权管理家庭自动化' : status === 404 ? '自动化不存在' :
          status === 400 ? '请核对条件、成员、空间、设备动作与明确授权范围' : '自动化暂时无法保存，请保留输入并重试', code: error.code || 'AUTOMATION_REQUEST_FAILED' });
      }
    },
  }];
}
module.exports = { createAutomationDefinitionRoutes };
