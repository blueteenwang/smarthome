/** Administrative control never grants devices; all results are private, paginated views. */
function createAutomationControlRoutes({ AutomationRuntime: runtime, getEntity, authorizeAdmin=(req,p)=>req.account?.role==='admin'&&p?.role==='admin'&&req.account?.id===p.id }) {
  const paths = new Set(['/api/automation/control', '/api/automation/runs', '/api/automation/targets/acknowledge']);
  return [{
    name: 'automation common control',
    matches: (req, pathname) => paths.has(pathname),
    async handle(req, res, parsed) {
      const principal=req.account?Object.freeze({id:req.account.id,role:req.account.role}):null;
      const assertAuthorized=()=>{if(!authorizeAdmin(req,principal))throw Object.assign(Error("权限已失效"),{status:403});};
      const send = (code, data) => {
        res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'private, no-store' });
        res.end(JSON.stringify(data));
      };
      try {
        assertAuthorized();
        if (req.method === 'GET' && parsed.pathname === '/api/automation/control')
          return send(200, { ...runtime.records().control(), targets: runtime.records().targets() });
        if (req.method === 'GET' && parsed.pathname === '/api/automation/runs') {
          const { limit, before } = parsed.query || {};
          if (limit !== undefined && (!/^\d+$/.test(String(limit)) || Number(limit) < 1 || Number(limit) > 100))
            return send(400, { error: '每页需为 1–100 条记录' });
          const runs = runtime.records().list({ limit: Number(limit) || 50, before });
          return send(200, { runs, nextCursor: runs.length ? runs.at(-1).id : null });
        }
        if (req.method !== 'POST') return send(405, { error: '请求方式不支持' });
        let body = '';
        for await (const chunk of req) {
          body += chunk;
          if (Buffer.byteLength(body) > 4096) return send(413, { error: '提交内容过大' });
        }
        assertAuthorized();
        const input = JSON.parse(body || '{}');
        if (parsed.pathname === '/api/automation/control') {
          if (typeof input.paused !== 'boolean' || !Number.isSafeInteger(input.revision))
            return send(400, { error: '请提供暂停状态与当前版本' });
          return send(200, { ...runtime.setPaused(input.paused, input.revision), deviceAction: false });
        }
        if (parsed.pathname === '/api/automation/targets/acknowledge') {
          if (input.acknowledge !== true || typeof input.entityId !== 'string' || typeof input.runId !== 'string')
            return send(400, { error: '请确认设备实际状态后解除不确定结果的锁定' });
          return send(200, await runtime.acknowledge(input.entityId, input.runId, getEntity, {assertAuthorized}));
        }
        return send(405, { error: '请求方式不支持' });
      } catch(error) {
        if(error.status===403)return send(403,{error:"操作权限已失效，未更改自动化控制"});
        return send(409, { error: '自动化状态已变化或记录不可用，请刷新；未恢复设备执行' });
      }
    },
  }];
}
module.exports = { createAutomationControlRoutes };
