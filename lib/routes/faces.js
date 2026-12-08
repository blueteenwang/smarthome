const { REGISTRATION_URL, LEGACY_NOTICE } = require('../services/face-identity');

/** Legacy metadata compatibility endpoints. Account dispatcher retains admin-only access. */
function createFacesRoutes({ FaceIdentity }) {
  function send(res, status, data, headers = {}) {
    res.writeHead(status, {'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers});
    return res.end(JSON.stringify(data));
  }
  return [
    {
      name: 'GET /api/faces',
      matches: (req, pathname) => pathname === '/api/faces' && req.method === 'GET',
      async handle(req, res) {
        if (FaceIdentity.loadError) return send(res, 503, {error: FaceIdentity.loadError});
        return send(res, 200, {people: FaceIdentity.people, localOnly: true, originalsRetained: false,
          legacy: true, readOnly: true, identityEligible: false, registrationUrl: REGISTRATION_URL, notice: LEGACY_NOTICE});
      },
    },
    {
      name: 'GET /api/faces/export',
      matches: (req, pathname) => pathname === '/api/faces/export' && req.method === 'GET',
      async handle(req, res) {
        try {
          return send(res, 200, FaceIdentity.export(), {'Content-Disposition': 'attachment; filename="legacy-face-metadata.json"'});
        } catch { return send(res, 503, {error: '旧名册暂时无法导出，原资料未修改'}); }
      },
    },
    ...['enroll', 'enroll-camera', 'recognize'].map(action => ({
      name: 'POST /api/faces/' + action,
      matches: (req, pathname) => pathname === '/api/faces/' + action && req.method === 'POST',
      async handle(req, res) {
        // Do not parse uploads, access snapshots or invoke the retired feature helper.
        req.resume?.();
        return send(res, 410, {ok: false, code: 'legacy_face_registration_retired', error: LEGACY_NOTICE,
          registrationUrl: REGISTRATION_URL, legacy: true, identityEligible: false});
      },
    })),
    {
      name: 'DELETE /api/faces/',
      matches: (req, pathname) => pathname.startsWith('/api/faces/') && req.method === 'DELETE',
      async handle(req, res, parsedUrl) {
        try {
          const id = decodeURIComponent(parsedUrl.pathname.slice('/api/faces/'.length));
          const ok = FaceIdentity.remove(id);
          return send(res, ok ? 200 : 404, {ok});
        } catch { return send(res, 503, {ok: false, error: '旧资料暂时无法撤回，请稍后重试'}); }
      },
    },
  ];
}
module.exports = { createFacesRoutes };
