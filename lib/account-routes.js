const fs = require('node:fs');
const path = require('node:path');
const {PUBLIC_ASSET_HASHES}=require('./public-asset-policy');
const {effectiveProductAnalyticsConfig}=require('./product-analytics-config');
const {handleSetupOnboarding}=require('./routes/setup-onboarding');
const { authenticateRequest } = require('./security-boundary');
const { personalMemory } = require('./personal-memory');
const { memoryConnection } = require('./memory-connection');
async function body(req) { let size = 0; const chunks = []; for await (const chunk of req) { size += chunk.length; if (size > 4096) throw Error('too large'); chunks.push(chunk); } return JSON.parse(Buffer.concat(chunks).toString('utf8')); }
async function handleAccountRequest(req, res, { accounts, security, pathname, root, reviewPreference, requestMemory = personalMemory }) {
  const send = (code, data) => { res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(data)); return true; };
  const origin = req.headers.origin;
  if(pathname==='/api/product-analytics/bootstrap'&&req.method==='GET')return send(200,effectiveProductAnalyticsConfig(process.env,require('../package.json').version));
  if (['/analytics-test', '/analytics-test.html', '/analytics-test.mjs'].includes(pathname)) return send(404, {error:'页面不存在'});
  if (await handleSetupOnboarding(req, res, {accounts, security, pathname, root})) return true;
  if (['/setup-onboarding.mjs','/setup-onboarding.css'].includes(pathname) && req.method === 'GET') {res.writeHead(200, {'Content-Type': pathname.endsWith('.mjs') ? 'application/javascript; charset=utf-8' : 'text/css; charset=utf-8', 'Cache-Control':'no-cache'});res.end(fs.readFileSync(path.join(root,pathname.slice(1))));return true;}
  if(['/home3d/layout-transfer.mjs','/home3d/layout-transfer-dialog.mjs'].includes(pathname)&&req.method==='GET'){res.writeHead(200,{'Content-Type':'application/javascript; charset=utf-8','Cache-Control':'no-cache'});res.end(fs.readFileSync(path.join(root,pathname.slice(1))));return true;}
  if(['/product-analytics.mjs','/product-analytics-schema.mjs','/product-analytics-flow.mjs','/product-analytics-receipts.mjs'].includes(pathname)&&req.method==='GET'){res.writeHead(200,{'Content-Type':'application/javascript; charset=utf-8','Cache-Control':'no-cache'});res.end(fs.readFileSync(path.join(root,pathname.slice(1))));return true;}
  if (Object.hasOwn(PUBLIC_ASSET_HASHES,pathname.slice(1)) && req.method === 'GET') { res.writeHead(200, { 'Content-Type': 'model/gltf-binary', 'Cache-Control': 'public, max-age=86400' }); res.end(fs.readFileSync(path.join(root, pathname.slice(1)))); return true; }
  if (["/home3d/ceiling-presence-sensor.mjs", "/home3d/sleeping-mat.mjs", "/home3d/bed-surface-support.mjs", "/home3d/window-opening-metrics.mjs", "/home3d/panel-base-dining-table.mjs", "/home3d/hydroponic-plant.mjs", "/home3d/display-track-socket.mjs", "/home3d/light-circuit-editor.mjs", "/home3d/light-circuit-members.mjs", "/home3d/recessed-entry-cabinet.mjs", "/home3d/fridge-binding.mjs", "/home3d/fridge-panel.mjs", "/home3d/object-translation.mjs", "/home3d/xiaoai-speaker-visual.mjs", "/home3d/drum-coffee-table.mjs", "/home3d/side-open-bookcase.mjs", "/home3d/cylinder-speaker.mjs", "/home3d/ceiling-return-grille.mjs", "/home3d/plumbed-vacuum-station.mjs", "/home3d/metal-wrapped-pier.mjs", "/home3d/interior-room-visibility.mjs", "/home3d/recessed-downlight.mjs", "/home3d/mobile-render-policy.mjs", "/home3d/performance-segments.mjs", "/home3d/layered-headboard-wall.mjs", "/home3d/furniture-fixed-parts.mjs", "/home3d/desk-light-field.mjs", "/home3d/decorative-light-preview.mjs", "/home3d/binding-candidates.mjs", "/home3d/binding-picker.mjs", "/home3d/cross-leg-desk.mjs", "/home3d/desk-lamp-visual.mjs", "/home3d/computer-furniture.mjs", "/home3d/camera-c6wi.mjs", "/home3d/recessed-light-row.mjs", "/home3d/smart-plug-visual.mjs", "/home3d/furniture-light-presets.mjs", "/home3d/actor-figure.mjs", "/home3d/opening-casing.mjs", "/home3d/decorative-light-editor.mjs", "/home3d/decorative-light-fixtures.mjs", "/home3d/opening-through-wall.mjs", "/home3d/light-circuit.mjs", "/home3d/architectural-details.mjs", "/home3d/bay-window.mjs", "/lib/camera-pose-map.js", "/home3d/room-partition-model.mjs", "/home3d/room-partition-editor.mjs", "/home3d/room-partition-camera.mjs", "/home3d/bathroom-accessories.mjs", "/home3d/shared-wall-model.mjs", "/home3d/shared-wall-render.mjs", "/home3d/wall-topology-editor.mjs", "/home3d/bathroom-furnishings.mjs", "/home3d/bathroom-vanity.mjs", "/home3d/quiet-bedroom-details.mjs", "/home3d/navigation-point-editor.mjs", "/home3d/spatial-waypoints.mjs", "/home3d/spatial-navigation-map.mjs", "/home3d/laundry-split.mjs", "/home3d/laundry-split-dialog.mjs", "/home3d/device-groups.mjs","/home3d/laundry-groups.mjs","/home3d/laundry-panel.mjs","/home-appearance-model.js","/home-device-identity.js","/home3d/device-visual-motion.mjs","/home3d/furniture-library.mjs","/home3d/device-panel-controls.mjs","/home3d/television-player.mjs","/television-media.js","/home3d/television-screen.mjs","/home3d/default-furnishing.mjs","/home3d/room-drawing-tools.mjs","/home3d/layout-reload-fence.mjs","/home3d/layout-schemes.mjs","/home3d/chaise-sofa.mjs","/home3d/angled-sofa.mjs","/home3d/room-environment.mjs","/home3d/media-wall.mjs","/home3d/decorative-lights.mjs","/home3d/soft-furnishings.mjs","/home3d/central-air.mjs","/home3d/bedroom-furnishings.mjs","/home3d/utility-cabinet.mjs","/home3d/display-cabinet.mjs","/home3d/laundry-furnishings.mjs","/home3d/drying-rack.mjs","/home3d/airer-link.mjs","/home3d/airer-controls.mjs","/home3d/label-visibility.mjs","/home3d/concealed-wall-finish.mjs","/home3d/fluted-wood-finish.mjs","/home3d/opening-model.mjs","/home3d/device-change-feedback.mjs","/home3d/furniture-size.mjs","/home3d/furniture-size-editor.mjs","/home3d/furniture-editor.mjs","/home3d/furniture-assist.mjs","/home3d/device-action-feedback.mjs","/home3d/modeling-snap.mjs","/home3d/model-placement.mjs","/home3d/capture-view.mjs","/vendor/owlnest/index.mjs","/vendor/owlnest/core/build.mjs","/vendor/owlnest/core/footprint.mjs","/vendor/owlnest/core/geometry.mjs","/vendor/owlnest/core/graph.mjs","/vendor/owlnest/core/low-walls.mjs","/vendor/owlnest/core/procedural.mjs","/vendor/owlnest/core/textures.mjs","/vendor/owlnest/core/types.mjs","/home3d/owlnest-adapter.mjs","/home3d/owlnest-furniture.mjs","/home3d/owlnest-scene.mjs","/home3d/render-hit.mjs",'/home3d/soft-furniture.mjs','/home3d/detail-scene.mjs','/home3d/surface-materials.mjs','/home3d/reference-models.mjs','/home3d/furniture-placement-preview.mjs','/home3d/plan-calibration.mjs','/home3d/plan-calibration-dialog.mjs','/home3d/device-presentation.mjs','/home3d/household-context.mjs','/home3d/household-assistant.mjs','/home3d/household-memory.mjs','/home3d/room-connections.mjs','/home3d/spatial-presence.mjs','/home3d/room-scan.mjs','/home3d/scan-scene.mjs','/vendor/three/GLTFLoader.js','/vendor/three/BufferGeometryUtils.js','/space-management.js','/home3d/room-overlay-editor.mjs','/home3d/state-observation.mjs','/automation-learning.mjs','/automation-workspace.js','/automation-workspace.css','/household-care.js','/home3d/room-live.mjs','/home3d/space-navigation.mjs','/home3d/room-experience.mjs','/home3d/room-photos.mjs','/camera-preview.js','/usage-charts.js','/home-layout-model.js','/home3d/workspace.css','/home3d/object-dialog.mjs','/home3d/layout-id.mjs','/home3d/room-outline-model.mjs','/home3d/room-outline-editor.mjs','/home3d/plan-detection-task.mjs','/home3d/display-policy.mjs','/home3d/entry.mjs','/home3d/semantic-review.mjs','/home3d/plan-recognition.mjs','/home3d/plan-closed-regions.mjs','/home3d/plan-window-evidence.mjs','/home3d/plan-open-region-evidence.mjs','/home3d/plan-exterior-gap-evidence.mjs','/home3d/plan-closure-recovery.mjs','/home3d/plan-multiresolution.mjs','/home3d/plan-protected-expansion.mjs','/home3d/local-plan-review.mjs','/home3d/plan-review-canvas.mjs','/home3d/photo-furnishings.mjs','/home3d/opening-interaction.mjs','/home3d/opening-manipulator.mjs','/home3d/opening-editor.mjs','/home3d/vacuum-position.mjs','/home3d/vacuum-map-editor.mjs','/home3d/vacuum-visual.mjs','/lib/camera-floor-map.js','/home3d/camera-spatial.mjs','/home3d/camera-observations.mjs','/home3d/camera-calibration.mjs','/home3d/camera-pose-editor.mjs','/home3d/app.mjs','/home3d/scene.mjs','/home3d/lighting.mjs','/home3d/light-editor.mjs','/home3d/device-rotation.mjs','/home3d/workspace-panels.mjs','/home3d/spatial-device-navigation.mjs','/home3d/appliance-model-state.mjs','/home3d/appliance-model-display.mjs','/home3d/appliance-model-scene.mjs','/home3d/label-plan-cache.mjs', '/home3d/overview-label-policy.mjs', '/home3d/editor-toolbar.mjs','/home3d/device-anchor.mjs','/home3d/objects.mjs','/home3d/flat-scene.mjs','/vendor/three/three.module.min.js','/vendor/three/three.core.min.js','/vendor/three/OrbitControls.js','/device-model.js','/device-controls.js','/device-feedback-policy.js','/family-navigation.js','/home-onboarding.js','/home-overview-state.js','/home-live-facts.js','/home3d/cover-state.mjs','/device-controls.css','/workspace.css','/design-system.css','/appearance.js','/feature-theme.css','/interaction.css','/interaction.js'].includes(pathname) && req.method === 'GET') { res.writeHead(200, { 'Content-Type': /\.m?js$/.test(pathname) ? 'application/javascript; charset=utf-8' : 'text/css; charset=utf-8', 'Cache-Control': 'no-cache' }); res.end(fs.readFileSync(path.join(root, pathname.slice(1)))); return true; }
  if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method) && origin && !['http://' + req.headers.host, 'https://' + req.headers.host].includes(origin)) return send(403, { error: '请求来源不允许' });
  if (!accounts.enabled) {
    if (!security.localOnly || !['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress)) return send(403, { error: '请在本机初始化管理员' });
    if (pathname === '/api/auth/setup' && req.method === 'POST') {
      if (accounts.initializing) return send(409, { error: '正在初始化' });
      accounts.initializing = true;
      try { const input = await body(req); await accounts.add({ username: input.username, password: input.password, role: 'admin' }); return send(201, { ok: true }); }
      catch { return send(400, { error: '账号需3–40位字母数字，密码需8–256位' }); }
      finally { accounts.initializing = false; }
    }
    if (pathname === '/setup' && req.method === 'GET') { res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' }); res.end(fs.readFileSync(path.join(root, 'login.html'), 'utf8').replace('<body>', '<body>').replace('登录 HomeSense', '首次使用 · 创建管理员').replace("fetch('/api/auth/login'", "fetch('/api/auth/setup'").replace("location.href='/'", "location.href='/login'").replace('<button>登录</button>', '<button>创建管理员</button>')); return true; }
    if (['/', '/login'].includes(pathname) && req.method === 'GET') { res.writeHead(302, { Location: '/setup' }); res.end(); return true; }
    return send(401, { error: '请先创建管理员' });
  }
  if (pathname === '/login' && req.method === 'GET') { res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); res.end(fs.readFileSync(path.join(root, 'login.html'))); return true; }
  if (pathname === '/api/auth/login' && req.method === 'POST') {
    try { const input = await body(req), token = await accounts.login(input.username, input.password, req.socket.remoteAddress); res.setHeader('Set-Cookie', 'homesense_session=' + token + '; HttpOnly; SameSite=Strict; Path=/; Max-Age=28800' + (req.socket.encrypted ? '; Secure' : '')); return send(200, { ok: true }); }
    catch { return send(401, { error: '登录失败，请检查账号密码或稍后重试' }); }
  }
  const legacy = security.accessToken && authenticateRequest(req, { ...security, localOnly: false });
  const user = accounts.session(req) || (legacy ? { id: 'legacy-admin', role: 'admin' } : null);
  req.account = user;
  if (!user) { if (pathname === '/' && req.method === 'GET') { res.writeHead(302, { Location: '/login' }); res.end(); return true; } return send(401, { error: '请先登录' }); }
  if(pathname==='/api/product-analytics/config'&&req.method==='GET'){return send(200,{measurementId:effectiveProductAnalyticsConfig(process.env,require('../package.json').version).measurementId});}
  if(['/api/product-analytics/context','/api/product-analytics/receipts/claim','/api/product-analytics/receipts/ack','/api/product-analytics/reset'].includes(pathname))return false;
  if (pathname === '/api/auth/me' && req.method === 'GET') return send(200, { id: user.id, memberId: user.memberId, username: user.username, role: user.role });
  if (pathname.startsWith('/api/care/') && user.role === 'member' && ['/api/care/profile','/api/care/sessions','/api/care/enroll','/api/care/identity/disable','/api/care/confirm','/api/care/identity/clear','/api/care/identity/self','/api/care/feedback','/api/care/candidate'].includes(pathname)) return false;
  if (pathname === '/api/memory/connection' && req.method === 'GET') {
    if (user.role === 'guest') return send(403, { error: '无权访问' });
    return send(200, await memoryConnection({ baseUrl: process.env.HOMESENSE_MEMORY_URL, token: process.env.HOMESENSE_MEMORY_APP_TOKEN }));
  }
  if (pathname === '/preferences' && req.method === 'GET') { res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' }); res.end(fs.readFileSync(path.join(root, 'preferences.html'))); return true; }
  if (pathname === '/usage' && req.method === 'GET' && user.role === 'admin') { res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' }); res.end(fs.readFileSync(path.join(root, 'usage.html'))); return true; }
  if (pathname === '/lighting' && req.method === 'GET' && user.role === 'admin') { res.writeHead(302, { Location: '/#automations', 'Cache-Control': 'no-store' }); res.end(); return true; }
  if (pathname === '/cameras' && req.method === 'GET' && user.role === 'admin') { res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' }); res.end(fs.readFileSync(path.join(root, 'cameras.html'))); return true; }
  if (pathname === '/spaces' && req.method === 'GET' && user.role === 'admin') { res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' }); res.end(fs.readFileSync(path.join(root, 'spaces.html'))); return true; }
  const preferenceRoute = pathname.match(/^\/api\/personal-memory\/(list|set|propose|approve|reject|history|rollback|withdraw)$/);
  if (preferenceRoute && req.method === (preferenceRoute[1] === 'list' ? 'GET' : 'POST')) {
    try {
      const input = req.method === 'POST' ? await body(req) : {};
      const current = accounts.session(req);
      if (!current || current.memberId !== user.memberId) return send(401, { error: '账号会话已变化，请重新登录' });
      const operate = () => requestMemory({ user: current, action: preferenceRoute[1], input,
        baseUrl: process.env.HOMESENSE_MEMORY_URL, token: process.env.HOMESENSE_MEMORY_APP_TOKEN });
      const assertAuthorized = () => { const live=accounts.session(req); if (!live || live.id!==current.id || live.memberId!==current.memberId || live.role!==current.role) throw Object.assign(Error('会话已失效'),{statusCode:403}); };
      const result = preferenceRoute[1] === 'approve'
        ? reviewPreference ? await reviewPreference(current,input,operate,{assertAuthorized}) : {code:409,data:{error:'偏好核验暂不可用'}}
        : await operate();
      return send(result.code, result.data);
    }
    catch (error) { return send([403,404,409].includes(error.statusCode) ? error.statusCode : 400, { error: error.statusCode===409 ? '反馈依据已变化，请重新整理偏好建议' : '请求格式无效', ...(error.code === 'preference_evidence_conflict' ? {code:'preference_evidence_conflict'} : {}) }); }
  }
  if (pathname === '/account' && req.method === 'GET' || user.role !== 'admin' && ['/', '/index-world.html'].includes(pathname) && req.method === 'GET') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' }); res.end(fs.readFileSync(path.join(root, 'account.html'))); return true;
  }
  if (pathname === '/api/auth/password' && req.method === 'POST') {
    try { const input = await body(req); await accounts.changePassword(user.id, input.currentPassword, input.newPassword); res.setHeader('Set-Cookie', 'homesense_session=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0'); return send(200, { ok: true }); }
    catch { return send(400, { error: '修改失败，请检查当前密码与新密码（8–256位）' }); }
  }
  const userMatch = pathname.match(/^\/api\/auth\/users\/([^/]+)$/);
  if (userMatch && req.method === 'PATCH' && user.role === 'admin') {
    try { const input = await body(req); return send(200, { user: accounts.disable(decodeURIComponent(userMatch[1]), input.disabled, user.id) }); }
    catch (error) { return send(400, { error: error.message }); }
  }
  if (pathname === '/api/auth/logout' && req.method === 'POST') { accounts.sessions.delete(user.token); res.setHeader('Set-Cookie', 'homesense_session=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0'); return send(200, { ok: true }); }
  if (pathname === '/api/auth/users' && user.role === 'admin') {
    if (req.method === 'GET') return send(200, { users: accounts.users.map(u => accounts.public(u)) });
    if (req.method === 'POST') { try { return send(201, { user: await accounts.add(await body(req)) }); } catch { return send(400, { error: '创建账号失败' }); } }
  }
  if (user.role !== 'admin' && !['/', '/index-world.html'].includes(pathname) && !accounts.allowed(user, pathname, req.method)) return send(403, { error: '当前账号无权访问' });
  // Restrict static serving to shipped UI files, even for administrators.
  if (!pathname.startsWith('/api/') && !['/', '/index-world.html', '/index.html', '/login', '/ui-integration.js'].includes(pathname)) return send(404, { error: 'not_found' });
  return false;
}
module.exports = { handleAccountRequest };
