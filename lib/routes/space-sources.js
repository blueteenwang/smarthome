const { createSpaceRegistryConfig } = require('../services/space-registry-config');
const { publicSpaces } = require('../space-config');

function createSpaceSourceRoutes({ config, configPath, registry, accounts, invalidateGrants, onChanged, readDevice, refreshDevice, getSync = () => null }) {
  const service = createSpaceRegistryConfig({ config, configPath, registry, invalidateGrants, onChanged, readDevice });
  const legacy = { '/api/spatial/registry/bind': 'bindEntity', '/api/spatial/registry/environment': 'bindEnvironment', '/api/spaces': 'addSpace' };
  const send = (res, status, body) => {
    res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'private, no-store' });
    res.end(JSON.stringify(body));
  };
  const view = value => ({ ...value, sync: getSync(), spaces: publicSpaces(value.rooms).map(space => ({ ...space, sources: value.rooms.find(room => room.id === space.registryId)?.sources || [] })) });
  return [{
    name: 'space source management',
    matches: (req, path) => path === '/api/spaces/sources' || path === '/api/spaces/sources/preview' || (req.method === 'POST' && Object.hasOwn(legacy, path)),
    async handle(req, res, parsed) {
      if (req.account?.role !== 'admin') return send(res, 403, { error: '仅管理员可管理空间来源' });
      try {
        if (req.method === 'GET' && parsed.pathname === '/api/spaces/sources') return send(res, 200, view(service.view()));
        if (req.method !== 'POST') return send(res, 405, { error: '请求方式不支持' });
        let size = 0; const chunks = [];
        for await (const chunk of req) {
          size += chunk.length;
          if (size > 64 * 1024) return send(res, 413, { error: '提交内容过大' });
          chunks.push(chunk);
        }
        const actor = accounts?.session(req);
        if (actor?.role !== 'admin' || actor.id !== req.account.id) return send(res, 401, { error: '账号会话已变化，请重新登录' });
        const input = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
        const operation = legacy[parsed.pathname];
        if (operation) {
          if (operation !== 'addSpace') {
            if (typeof input.entityId !== 'string' || !/^[a-z][a-z0-9_]*\.[a-z0-9_]+$/.test(input.entityId)) return send(res, 400, { error: '设备标识无效' });
            if (typeof refreshDevice !== 'function') return send(res, 503, { error: '设备目录暂时不可用' });
            await refreshDevice(input.entityId);
            const current = accounts?.session(req);
            if (current?.role !== 'admin' || current.id !== actor.id) return send(res, 401, { error: '账号会话已变化，请重新登录' });
          }
          const result = service[operation](input);
          return send(res, operation === 'addSpace' ? 201 : 200, { ok: true, ...result, ...view({ revision: result.revision, ...result.registry }) });
        }
        if (parsed.pathname.endsWith('/preview')) return send(res, 200, service.preview(input));
        const saved = service.save(input);
        return send(res, 200, { ...saved, ...view({ revision: saved.revision, ...saved.registry }) });
      } catch (error) {
        const status = error.status || (error instanceof SyntaxError ? 400 : 503);
        return send(res, status, { error: [400, 409].includes(status) ? error.message : '空间来源暂时无法保存，请保留选择并重新核对',
          grantsInvalidated: error.grantsInvalidated === true, reauthorizationRequired: error.reauthorizationRequired === true });
      }
    },
  }];
}
module.exports = { createSpaceSourceRoutes };
