const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), net = require('node:net'), http = require('node:http');
const { spawn } = require('node:child_process');
const {sensorSpatialSignature}=require('../lib/sensor-spatial-scope');
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
async function poll(read, accept, description, limit = 18000) {
 const deadline = Date.now() + limit; let latest;
 do { latest = await read(); if (accept(latest)) return latest; await wait(300); } while (Date.now() < deadline);
 assert.fail(description + ': ' + JSON.stringify(latest));
}
function eveningTimezone() {
 let offset = 20 - new Date().getUTCHours(); while (offset > 14) offset -= 24; while (offset < -12) offset += 24;
 return offset === 0 ? 'Etc/GMT' : 'Etc/GMT' + (offset > 0 ? '-' : '+') + Math.abs(offset);
}

const automaticLearning = process.env.HOMESENSE_TEST_AUTOMATIC_LEARNING === '1';
test('isolated HTTP household journey with a synthetic verified-coverage adapter: identity, bounded execution, ended-session feedback and preference review' + (automaticLearning ? ' including three independent automatic learning episodes' : ''), { timeout: automaticLearning ? 480000 : 150000 }, async t => {
 t.diagnostic(automaticLearning ? 'Three independent HTTP feedback episodes with a controlled host clock; no explicit candidate proposal' : 'Single feedback episode with a separate explicit personal review');
 const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'synthetic-household-journey-'));
 const probe = net.createServer(); await new Promise(resolve => probe.listen(0, '127.0.0.1', resolve));
 const port = probe.address().port; await new Promise(resolve => probe.close(resolve));
 for (const name of ['server.js', 'package.json', 'lib', 'vendor', 'home3d', 'home-layout-model.js','home-appearance-model.js','home-device-identity.js', 'device-model.js', 'index-world.html', 'index.html', 'login.html', 'account.html', 'preferences.html', 'spaces.html']) fs.cpSync(path.resolve(name), path.join(dir, name), { recursive: true });
 const room = 'Synthetic验收室', target = 'light.synthetic_journey';
 const fixtureFile=path.join(dir,'synthetic-journey-clock.json');let clockOffset=0,coverageProof=null;
 const writeFixture=()=>{fs.writeFileSync(fixtureFile+'.next',JSON.stringify({offsetMs:clockOffset,coverageProof}));fs.renameSync(fixtureFile+'.next',fixtureFile);};
 const advance=ms=>{clockOffset+=ms;writeFixture();};writeFixture();
 let lightState = 'off', brightness = 0, illuminance=20, occupancy='on', modelCalls = 0;
 const targetPosts = [];
 function states() {
  const time = new Date(Date.now()+clockOffset).toISOString();
  return [
   { entity_id: target, state: lightState, last_updated: time, last_changed: time, attributes: { friendly_name: room + ' 主灯', area_name: room, supported_color_modes: ['brightness'], brightness } },
   { entity_id: 'binary_sensor.synthetic_journey_occupancy', state: occupancy, last_updated: time, last_changed: time, attributes: { friendly_name: room + ' 存在', area_name: room, device_class: 'occupancy' } },
   { entity_id: 'sensor.synthetic_journey_illuminance', state: String(illuminance), last_updated: time, last_changed: time, attributes: { friendly_name: room + ' 光照', area_name: room, device_class: 'illuminance', unit_of_measurement: 'lx' } },
  ];
 }
 const fakeHa = http.createServer(async (req, res) => {
  let raw = ''; for await (const chunk of req) raw += chunk;
  const send = (code, data) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(data)); };
  if (req.url === '/api/states') return send(200, states());
  const entity = states().find(item => req.url === '/api/states/' + item.entity_id);
  if (entity && req.method === 'GET') return send(200, entity);
  if (req.url === '/api/services/light/turn_on' && req.method === 'POST') {
   const payload = JSON.parse(raw); targetPosts.push(payload);
   if (payload.entity_id !== target || !Number.isFinite(payload.brightness_pct)) return send(400, { error: 'synthetic target mismatch' });
   lightState = 'on'; brightness = Math.round(payload.brightness_pct * 255 / 100);
   return send(200, [states()[0]]);
  }
  if (req.url.includes('chat/completions')) { modelCalls++; return send(503, { error: 'synthetic model forbidden' }); }
  return send(404, { error: 'synthetic endpoint unavailable' });
 });
 const registrySocket = require('./helpers/ha-registry-socket').attachHaRegistrySocket(fakeHa, () => ({
  areas: [{ area_id: 'synthetic-journey-source', name: 'Synthetic HA source' }], devices: [],
  entities: states().map(entity => ({ entity_id: entity.entity_id, area_id: 'synthetic-journey-source' })),
 }));
 function pushLuxChange(value, id) {
  const before=states().find(entity=>entity.entity_id==='sensor.synthetic_journey_illuminance');
  illuminance=value;
  const after=states().find(entity=>entity.entity_id===before.entity_id);
  const data={entity_id:after.entity_id,old_state:before,new_state:after};
  const options={timeFired:after.last_updated,context:{id,parent_id:null,user_id:null}};
  registrySocket.emitStateChange(data,options);return {data,options};
 }
 function pushOccupancy(value, id) {
  const before=states().find(entity=>entity.entity_id==='binary_sensor.synthetic_journey_occupancy');
  occupancy=value;const after=states().find(entity=>entity.entity_id===before.entity_id);
  registrySocket.emitStateChange({entity_id:after.entity_id,old_state:before,new_state:after},
   {timeFired:after.last_updated,context:{id,parent_id:null,user_id:null}});
 }
 await new Promise(resolve => fakeHa.listen(0, '127.0.0.1', resolve));
 const config = JSON.parse(fs.readFileSync('config.json.example', 'utf8'));
 config.server = { port, host: '127.0.0.1' }; config.rooms = [];
 config.homeAssistant = { url: 'http://127.0.0.1:' + fakeHa.address().port, token: 'synthetic-journey-ha-token' };
 config.camera.rtspUrl = ''; config.cameras = []; config.audio.enabled = false; config.voiceControl.enabled = false;
 config.ai = { ...config.ai, apiKey: 'synthetic-journey-ai-token', baseUrl: config.homeAssistant.url + '/v1/chat/completions' };
 config.automation = { enabled: false, rules: [] };
 fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify(config));
 const env = { ...process.env, TZ: eveningTimezone(), HOMESENSE_CONFIG_PATH: path.join(dir, 'config.json'), HOMESENSE_DATA_DIR: path.join(dir, 'runtime'), HOMESENSE_HOST: '127.0.0.1' };
 for (const key of ['HOMESENSE_MEMORY_URL', 'HOMESENSE_MEMORY_APP_TOKEN', 'HOMESENSE_MEMORY_TOKEN', 'HOMESENSE_ACCESS_TOKEN']) delete env[key];
 let output = '';
 env.HOMESENSE_TEST_JOURNEY_FIXTURE=fixtureFile;
 const child = spawn(process.execPath, ['--require',path.resolve('test/helpers/household-journey-preload.js'),'server.js'], { cwd: dir, env, stdio: ['ignore', 'pipe', 'pipe'] });
 child.stdout.on('data', data => { output = (output + data).slice(-5000); }); child.stderr.on('data', data => { output = (output + data).slice(-5000); });
 t.after(async () => {
  if (child.exitCode === null) { const exit = new Promise(resolve => child.once('exit', resolve)); child.kill('SIGTERM'); await exit; }
  registrySocket.close(); fakeHa.closeAllConnections(); await new Promise(resolve => fakeHa.close(resolve));
  fs.rmSync(dir, { recursive: true, force: true });
 });
 const base = 'http://127.0.0.1:' + port; let cookie;
 async function request(route, body, method = body === undefined ? 'GET' : 'POST', expected = 200) {
  const response = await fetch(base + route, { method, redirect: 'manual', headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  const data = await response.json(); assert.equal(response.status, expected, route + ': ' + JSON.stringify(data)); return data;
 }
 await poll(async () => {
  if (child.exitCode !== null) assert.fail('synthetic server exited: ' + output);
  try { return (await fetch(base + '/healthz')).ok; } catch { return false; }
 }, Boolean, 'isolated server readiness', 8000);
 await request('/api/auth/setup', { username: 'synthetic-journey-admin', password: 'synthetic-journey-password' }, 'POST', 201);
 const login = await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'synthetic-journey-admin', password: 'synthetic-journey-password' }) });
 assert.equal(login.status, 200); cookie = login.headers.get('set-cookie').split(';')[0];
 const me = await request('/api/auth/me'); assert.equal(me.role, 'admin'); assert.ok(me.memberId);
 await request('/api/spaces', { name: room }, 'POST', 201);
 const spaces = await request('/api/spaces'); assert.ok(spaces.spaces.some(space => space.id === room));
 for (const entityId of states().map(entity => entity.entity_id)) await request('/api/spatial/registry/bind', { entityId, spaceId: room });
 const initialLayout=await request('/api/home3d/layout');
 const testRoom={id:'synthetic-journey-room',spaceId:room,name:'Synthetic verification room',x:0,z:0,height:2.7,rotation:0,points:[{x:0,z:0},{x:4,z:0},{x:4,z:4},{x:0,z:4}],openings:[],decor:{kind:'none',items:[]}};
 const savedLayout=await request('/api/home3d/layout',{revision:initialLayout.revision,layout:{...initialLayout,rooms:[testRoom],devices:[{entityId:'binary_sensor.synthetic_journey_occupancy',roomId:testRoom.id,x:2,y:2.5,z:2,rotation:0}] }},'PUT');
 const scopeRoom=savedLayout.rooms[0],scopePlacement=savedLayout.devices[0];
 const exactProof={verified:true,kind:'whole-room',entityId:scopePlacement.entityId,roomId:scopeRoom.id,geometrySignature:sensorSpatialSignature(states()[1],scopeRoom,scopePlacement)};
 const refreshed = await request('/api/home/state/refresh', {});
 assert.equal(refreshed.state.spaces[room].occupancy.value, 'occupied');
 assert.equal(refreshed.state.spaces[room].environment.illuminance.value, 20);
 const options = await request('/api/automations/options'); assert.ok(options.devices.some(device => device.entityId === target && device.spaceId === room));
 const saved = await request('/api/personal-memory/set', { spaceId: room, scene: 'evening-lighting', attribute: 'brightness', value: 40, expectedMemoryId: null, requestId: 'synthetic-journey-preference' });
 assert.equal(saved.result.predicate, 'preference.approved'); assert.equal(saved.result.scopeId, me.memberId);
 const replay = await request('/api/personal-memory/set', { spaceId: room, scene: 'evening-lighting', attribute: 'brightness', value: 40, expectedMemoryId: null, requestId: 'synthetic-journey-preference' });
 assert.equal(replay.result.id, saved.result.id);
 const memory = await request('/api/personal-memory/list'); assert.equal(memory.memories.filter(item => item.predicate === 'preference.approved').length, 1);
 const draft = { name: 'Synthetic default suggestion', scope: { spaceIds: [room], memberIds: [me.memberId] }, policy: { type: 'lighting', config: {} }, actions: [{ entityId: target, domain: 'light', service: 'turn_on', params: {}, parameterConstraints: { brightness: { min: 20, max: 60 } } }], preferenceUse: { scene: 'evening-lighting', attribute: 'brightness', timeWindow: 'evening' }, constraints: { cooldownSec: 300, reserved: false } };
 const created = (await request('/api/automations', { requestId: 'synthetic-journey-create', draft })).definition;
 assert.equal(created.mode, 'suggest'); assert.notEqual(created.authorization.status, 'valid');
 assert.equal(targetPosts.length,0,'snapshot synchronisation and definition creation cannot operate a device');
 pushLuxChange(19,'synthetic-identity-trigger');
 await poll(async () => (await request('/api/automations/' + created.id)).definition, def => /有人，但尚未确认身份/.test(def.status.reason), 'unknown identity must produce an actual reconcile reason', 8000);
 assert.equal((await request('/api/automation/runs')).runs.some(run => run.definitionId === created.id), false);
 assert.equal(targetPosts.length, 0);
 const beforeConfirm = Date.now(), confirmation = await request('/api/care/confirm', { spaceId: room });
 assert.equal(confirmation.status, 'confirmed'); assert.equal(confirmation.isCurrentUser, true); assert.equal('memberId' in confirmation, false);
 assert.ok(confirmation.expiresAt > beforeConfirm && confirmation.expiresAt <= Date.now() + 600000);
 pushLuxChange(18,'synthetic-preference-trigger');
 const suggested = await poll(async () => {
  await request('/api/home/state/refresh', {}); return (await request('/api/automations/' + created.id)).definition;
 }, def => def.status.latestRun?.status === 'suggested', 'confirmed member must produce a real canonical suggestion', 18000);
 assert.equal(suggested.status.latestRun.mode, 'suggest'); assert.equal(suggested.status.latestRun.verified, false);
 const suggestionRun = (await request('/api/automation/runs')).runs.find(run => run.id === suggested.status.latestRun.id);
 assert.equal(suggestionRun.definitionId, created.id); assert.equal(suggestionRun.memberId, me.memberId);
 const recentExperiences = await request('/api/care/sessions');
 assert.ok(Array.isArray(recentExperiences.sessions)); assert.equal(recentExperiences.session, undefined);
 assert.ok(recentExperiences.sessions.some(session => session.runId === suggestionRun.id));
 const exactExperience = await request('/api/care/sessions?runId=' + encodeURIComponent(suggestionRun.id));
 assert.equal(exactExperience.session.runId, suggestionRun.id); assert.equal(exactExperience.session.automationId, created.id);
 assert.equal(exactExperience.session.observedProposal, true); assert.equal(exactExperience.session.verified, false);
 assert.equal((await request('/api/care/sessions?runId=synthetic-unknown-run', undefined, 'GET', 404)).code, 'CARE_SESSION_NOT_FOUND');
 await request('/api/care/sessions?runId=' + suggestionRun.id + '&runId=' + suggestionRun.id, undefined, 'GET', 400);
 await request('/api/care/sessions?runId=' + suggestionRun.id + '&memberId=synthetic-impersonation', undefined, 'GET', 400);
 assert.equal(suggestionRun.result.observedProposal, true); assert.equal(suggestionRun.result.brightness, 40); assert.deepEqual(suggestionRun.actions, []);
 assert.equal(targetPosts.length, 0);
 const off = (await request('/api/automations/' + created.id, { requestId: 'synthetic-journey-disable', expectedRevision: suggested.revision, mode: 'off' }, 'PUT')).definition;
 assert.equal(off.mode, 'off');
 const offView = (await request('/api/automations/' + created.id)).definition; assert.equal(offView.status.code, 'off');
 const autoDraft = { ...draft, name: 'Synthetic explicitly bounded turn-on' };
 const automatic = (await request('/api/automations', { requestId: 'synthetic-journey-auto', draft: autoDraft, mode: 'auto', authorization: { confirmed: true } })).definition;
 assert.equal(targetPosts.length,0,'a new grant still waits for a real household event');
 const authorizedTrigger=pushLuxChange(17,'synthetic-authorized-trigger');
 const verified = await poll(async () => {
  await request('/api/home/state/refresh', {}); return (await request('/api/automations/' + automatic.id)).definition;
 }, def => def.status.latestRun?.verified === true, 'explicit new grant must reach actual fake-HA POST and verification', 12000);
 assert.equal(verified.status.latestRun.status, 'succeeded');
 assert.equal(targetPosts.length, 1); assert.deepEqual(targetPosts[0], { brightness_pct: 40, entity_id: target });
 const execution = (await request('/api/automation/runs')).runs.find(run => run.id === verified.status.latestRun.id);
 assert.equal(execution.definitionId, automatic.id); assert.equal(execution.status, 'succeeded');
 assert.ok(execution.actions.every(action => action.entityId === target && action.verified === true && action.status === 'completed'));
 assert.equal(execution.context.authorizationRevision, automatic.authorization.revision);
 assert.ok(execution.context.homeEventId,'the real execution retains its triggering household event');
 const causation=(await request('/api/home/events')).events.find(event=>event.id===execution.context.homeEventId);
 assert.equal(causation.source.adapter,'ha');assert.equal(causation.observationKind,'change');
 registrySocket.emitStateChange(authorizedTrigger.data,authorizedTrigger.options);
 await request('/api/home/state/refresh',{});
 assert.equal(targetPosts.length,1,'replaying a delivered HA event cannot repeat the verified action');
 const adjustment = await request('/api/care/feedback', { runId: execution.id, verdict: 'adjust', value: 55 }, 'POST', 400);
 assert.match(adjustment.error, /需已结束/);
 let ownMemory = await request('/api/personal-memory/list');
 assert.equal(ownMemory.memories.find(item => item.predicate === 'preference.approved').id, saved.result.id);
 assert.equal(targetPosts.length, 1, 'feedback does not execute or silently update a preference');
 // A real unverified OFF must never be promoted to whole-room vacancy.
 pushOccupancy('off', 'synthetic-journey-unverified-departure');
 await request('/api/home/state/refresh',{});advance(31000);
 let vacancy=await request('/api/home/state/refresh',{});
 assert.equal(vacancy.state.spaces[room].occupancy.value,'unknown');
 assert.equal((await request('/api/care/sessions?runId='+execution.id)).session.endedAt,undefined);
 coverageProof={...exactProof,geometrySignature:'synthetic-mismatched-geometry'};writeFixture();
 vacancy=await request('/api/home/state/refresh',{});
 assert.equal(vacancy.state.spaces[room].occupancy.value,'unknown','mismatched coverage cannot grant negative authority');
 assert.equal((await request('/api/care/sessions?runId='+execution.id)).session.endedAt,undefined);
 // The explicit synthetic adapter supplies a geometry-bound certificate only
 // for this fixture; the shipping server has no coverage-certificate write API.
 coverageProof=exactProof;writeFixture();
 async function finishVerifiedEpisode(runId){
  await request('/api/home/state/refresh',{});advance(31000);
  const vacant=await request('/api/home/state/refresh',{});
  assert.equal(vacant.state.spaces[room].occupancy.value,'vacant');
  assert.equal((await request('/api/care/sessions?runId='+runId)).session.endedAt,undefined,'the original lighting leave delay must still hold');
  advance(61000);await request('/api/home/state/refresh',{});
  return poll(async()=>{await request('/api/home/state/refresh',{});return(await request('/api/care/sessions?runId='+runId)).session;},session=>Number.isFinite(session.endedAt),'verified stable vacancy must end the session',8000);
 }
 await finishVerifiedEpisode(execution.id);
 const endedAdjustment = await request('/api/care/feedback', { runId: execution.id, verdict: 'adjust', value: 55 });
 assert.equal(endedAdjustment.preferenceChanged, false); assert.equal(endedAdjustment.candidateState, 'collecting');
 const duplicateAdjustment = await request('/api/care/feedback', { runId: execution.id, verdict: 'adjust', value: 55 });
 assert.equal(duplicateAdjustment.candidateState, 'collecting', 'one repeated run cannot satisfy independent evidence');
 ownMemory = await request('/api/personal-memory/list');
 assert.equal(ownMemory.memories.find(item=>item.predicate==='preference.approved').id, saved.result.id);
 await request('/api/automations/' + automatic.id, { requestId: 'synthetic-journey-auto-off', expectedRevision: automatic.revision, mode: 'off' }, 'PUT');
 let pending, expectedPosts = 1;
 if (automaticLearning) {
  const evidenceRuns = new Set([execution.id]), occupancyStarts = new Set([execution.context.occupancySince]);
  for (let episode = 2; episode <= 3; episode++) {
   lightState = 'off'; brightness = 0;
   await request('/api/home/state/refresh', {});
   const extra = (await request('/api/automations', { requestId: 'synthetic-learning-' + episode,
    draft: { ...draft, name: 'Synthetic independent learning ' + episode }, mode: 'auto', authorization: { confirmed: true } })).definition;
   pushOccupancy('on', 'synthetic-learning-arrival-' + episode);
   await request('/api/care/confirm', { spaceId: room });
   pushLuxChange(17 - episode, 'synthetic-learning-trigger-' + episode);
   const result = await poll(async () => {
    await request('/api/home/state/refresh', {});
    return (await request('/api/automations/' + extra.id)).definition;
   }, definition => definition.status.latestRun?.verified === true, 'independent episode must execute only its bounded grant', 22000);
   const run = (await request('/api/automation/runs')).runs.find(item => item.id === result.status.latestRun.id);
   expectedPosts++; assert.equal(targetPosts.length, expectedPosts);
   assert.deepEqual(targetPosts.at(-1), { brightness_pct: 40, entity_id: target });
   assert.equal(run.context.memoryId, saved.result.id);
   assert.equal(evidenceRuns.has(run.id), false); assert.equal(occupancyStarts.has(run.context.occupancySince), false);
   evidenceRuns.add(run.id); occupancyStarts.add(run.context.occupancySince);
   pushOccupancy('off', 'synthetic-learning-departure-' + episode);
   await finishVerifiedEpisode(run.id);
   const feedback = await request('/api/care/feedback', { runId: run.id, verdict: 'adjust', value: 55 });
   assert.equal(feedback.preferenceChanged, false);
   assert.equal(feedback.candidateState, episode === 3 ? 'pending' : 'collecting');
   const memories = await request('/api/personal-memory/list');
   assert.equal(memories.memories.find(item => item.predicate === 'preference.approved').id, saved.result.id);
   if (episode === 3) {
    const candidate = memories.memories.find(item => item.id === feedback.candidateId);
    assert.ok(candidate); pending = { result: candidate };
    assert.deepEqual(new Set(candidate.metadata.evidence.map(item => item.runId)), evidenceRuns);
    const replay = await request('/api/care/feedback', { runId: run.id, verdict: 'adjust', value: 55 });
    assert.equal(replay.candidateId, candidate.id);
    assert.equal((await request('/api/personal-memory/list')).memories.filter(item => item.predicate === 'preference.candidate').length, 1);
   }
   await request('/api/automations/' + extra.id, { requestId: 'synthetic-learning-off-' + episode, expectedRevision: extra.revision, mode: 'off' }, 'PUT');
  }
 } else {
  // Explicit review remains a separate fast path, never evidence of automatic learning.
  pending = await request('/api/personal-memory/propose', { spaceId: room, scene: 'evening-lighting', attribute: 'brightness', value: 55 });
 }
 assert.equal(pending.result.predicate, 'preference.candidate');
 assert.equal(pending.result.metadata.baseMemoryId, saved.result.id);
 const originalAdminCookie = cookie;
 await wait(5500);
 assert.equal(targetPosts.length, expectedPosts, 'off must not produce another automatic target POST');
 await request('/api/auth/users', { username: 'synthetic-journey-other', password: 'synthetic-journey-other-password', role: 'member' }, 'POST', 201);
 const otherLogin = await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'synthetic-journey-other', password: 'synthetic-journey-other-password' }) });
 assert.equal(otherLogin.status, 200); cookie = otherLogin.headers.get('set-cookie').split(';')[0];
 const otherRecent = await request('/api/care/sessions'); assert.deepEqual(otherRecent.sessions, []);
 assert.equal((await request('/api/care/sessions?runId=' + suggestionRun.id, undefined, 'GET', 404)).code, 'CARE_SESSION_NOT_FOUND');
 assert.equal((await request('/api/care/sessions?runId=synthetic-unknown-run', undefined, 'GET', 404)).code, 'CARE_SESSION_NOT_FOUND');
 await request('/api/care/feedback', { runId: execution.id, verdict: 'adjust', value: 55 }, 'POST', 400);
 await request('/api/personal-memory/approve', { candidateId: pending.result.id }, 'POST', 404);
 const otherMemories = await request('/api/personal-memory/list');
 assert.equal(otherMemories.memories.some(item => item.id === pending.result.id || item.id === saved.result.id), false);
 cookie = originalAdminCookie;
 const approved = await request('/api/personal-memory/approve', { candidateId: pending.result.id });
 assert.equal(approved.result.predicate, 'preference.approved'); assert.equal(approved.result.value, 55);
 assert.notEqual(approved.result.id, saved.result.id);
 ownMemory = await request('/api/personal-memory/list');
 assert.equal(ownMemory.memories.filter(item => item.predicate === 'preference.approved').length, 1);
 assert.equal(ownMemory.memories.find(item => item.predicate === 'preference.approved').id, approved.result.id);
 const historical = (await request('/api/automation/runs')).runs.find(run => run.id === execution.id);
 assert.equal(historical.context.memoryId, saved.result.id, 'approved preference cannot rewrite past execution evidence');
 const historicalExperience = (await request('/api/care/sessions?runId=' + execution.id)).session;
 assert.equal(historicalExperience.feedback.value, 55); assert.equal(historicalExperience.feedback.basis, 'verified-execution');
 const retained = (await request('/api/automations/' + automatic.id)).definition;
 assert.equal(retained.mode, 'off');
 assert.deepEqual(retained.actions, automatic.actions, 'personal review cannot expand authorized device actions');
 const next = (await request('/api/automations', { requestId: 'synthetic-journey-after-review', draft: { ...draft, name: 'Synthetic reviewed preference suggestion' } })).definition;
 assert.equal(lightState, 'on', 'disabling an automation must not invent a turn-off action');
 lightState = 'off'; brightness = 0; // A new independent occupancy finds the synthetic room dark.
 await request('/api/home/state/refresh', {});
 pushOccupancy('on', 'synthetic-journey-return');
 await request('/api/care/confirm', { spaceId: room });
 pushLuxChange(16, 'synthetic-reviewed-preference-trigger');
 const reviewed = await poll(async () => {
  await request('/api/home/state/refresh', {});
  return (await request('/api/automations/' + next.id)).definition;
 },
  def => def.status.latestRun?.status === 'suggested', 'reviewed preference must reach a subsequent canonical suggestion', 18000);
 const reviewedRun = (await request('/api/automation/runs')).runs.find(run => run.id === reviewed.status.latestRun.id);
 assert.equal(reviewedRun.result.brightness, 55); assert.equal(reviewedRun.context.memoryId, approved.result.id);
 assert.deepEqual(reviewedRun.actions, []); assert.equal(targetPosts.length, expectedPosts);
 assert.equal(modelCalls, 0);
 assert.equal(lightState, 'off', 'a later suggestion cannot operate the device');
});
