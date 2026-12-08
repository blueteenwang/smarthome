const {resolveUniqueRegistrySpace} = require('../care-cycle-scope');
const {vacuumTelemetry}=require('../vacuum-telemetry');
const {coverSemanticsFor}=require('../cover-semantics');
const {randomUUID}=require('node:crypto');
const {handleHome3dHandoff}=require('./home3d-handoff');
const {createHome3dAgentEvidence}=require('../services/home3d-agent-evidence');
const { createHomeFactsStream } = require('../services/home-facts-stream');
const {projectHouseholdContext} = require('../household-context');
const {handleHome3dCareCycles} = require('./home3d-care-cycles');
const {handleHome3dHouseholdHistory} = require('./home3d-household-history');
const {handleHome3dHouseholdGoals} = require('./home3d-household-goals');
const ALLOWED = new Set([
  "friendly_name",
  "device_class",
  "supported_features",
  "supported_color_modes",
  "brightness",
  "rgb_color",
  "color_temp_kelvin",
  "min_color_temp_kelvin",
  "max_color_temp_kelvin",
  "effect",
  "effect_list",
  "current_position",
  "current_tilt_position",
  "temperature",
  "current_temperature",
  "target_temp_low",
  "target_temp_high",
  "temperature_unit",
  "min_temp",
  "max_temp",
  "target_temp_step",
  "hvac_modes",
  "hvac_action",
  "fan_modes",
  "fan_mode",
  "swing_modes",
  "swing_mode",
  "preset_modes",
  "preset_mode",
  "percentage",
  "percentage_step",
  "oscillating",
  "direction",
  "volume_level",
  "is_volume_muted",
  "media_title",
  "media_duration", "media_position", "media_position_updated_at", "media_content_type",
  "source",
  "source_list",
  "unit_of_measurement",
  "options",
]);
function cleanDevice(d) {
  const attributes=Object.fromEntries(Object.entries(d.attributes||{}).filter(([key])=>ALLOWED.has(key)));
  if ('options' in attributes) {
    const options = attributes.options;
    // Keep exact HA option values: never truncate or rewrite a service target.
    if (!d.entity_id?.startsWith('select.') || !Array.isArray(options) || options.length > 128 ||
        options.some(value => typeof value !== 'string' || !value.length || value.length > 256 || /[\u0000-\u001f\u007f]/.test(value))) delete attributes.options;
    else attributes.options = [...new Set(options)];
  }
  if(d.entity_id?.startsWith('vacuum.')){delete attributes.current_position;Object.assign(attributes,vacuumTelemetry(d));}
  for(const key of ['media_duration','media_position'])if(key in attributes&&(!Number.isFinite(attributes[key])||attributes[key]<0||attributes[key]>604800))delete attributes[key];
  if('media_position_updated_at' in attributes){const at=typeof attributes.media_position_updated_at==='string'?Date.parse(attributes.media_position_updated_at):NaN;if(!Number.isFinite(at)||at>Date.now()+300000)delete attributes.media_position_updated_at;}
  for(const key of ['media_title','media_content_type'])if(key in attributes){if(typeof attributes[key]!=='string')delete attributes[key];else attributes[key]=attributes[key].replace(/[\u0000-\u001f\u007f]/g,'').replace(/https?:\/\/\S+/gi,'[链接]').slice(0,key==='media_title'?160:80);}

  return {
    entity_id: d.entity_id,
    state: String(d.state || "unknown"),
    last_updated: d.last_updated || null,
    attributes,
  };
}
function createHome3dRoutes({
  store,
  HomePlanUnderstanding,
  RoomPhotos,
  RoomGeneration,
  RoomExperience,
  RoomVideo,
  SpatialRegistry,
  HomeState,
  haRequest,
  getHaRealtime,
  sourceReady=()=>true,
  getPositionSourceKey=()=>null,
  waitForRegistry=async()=>({ready:true,pending:false}),
  AgentContext,
  ObservationPlan,
  PlanHandoff,
  CareCycles,
  History, GoalPlanner,
  canStream = () => true,
  authorizeAdmin = req => req.account?.role === "admin",
}) {
  let cache = null,
    cachedAt = 0,
    inFlight = null;
  let cachedSpaceRevision = null,cachedClient=null;
  let catalogSourceClient=null,catalogSourceRevision=randomUUID();
  const factStreams = new Set();
  function sourceRevision() {
    const current = getHaRealtime?.();
    if (current !== catalogSourceClient) {
      catalogSourceClient = current; catalogSourceRevision = randomUUID();
      for (const stream of [...factStreams]) stream.checkSource();
    }
    return catalogSourceRevision;
  }
  const realtimeIsLive=()=>{const status=getHaRealtime?.()?.status;return status?.authenticated===true&&status.eventsReady===true;};
const spaceStamp = () => JSON.stringify([SpatialRegistry.rooms, SpatialRegistry.areaBindings, SpatialRegistry.bindings, SpatialRegistry.environmentSources, SpatialRegistry.managedAreas, SpatialRegistry.haRooms, [...(SpatialRegistry.haBindings || [])], getHaRealtime?.()?.status?.registrySyncedAt || null]);

  // One exact registry join for every consumer of the household projection.
  // Never infer a canonical key from a 3D room label or a device friendly name.
  // Device identity comes from the entity registry, never state attributes or names.
  function registryDeviceId(entityId) {
    const client=getHaRealtime?.();
    if(!client||client.registryPending===true||sourceReady()!==true)return null;
    const entries=client.registry?.entities;
    if(!Array.isArray(entries))return null;
    const matches=entries.filter(entry=>entry.entity_id===entityId);
    const entry=matches.length===1?matches[0]:null;
    return entry&&!entry.disabled_by&&typeof entry.device_id==='string'&&entry.device_id.trim()?entry.device_id:null;
  }

  function registryProjection(layout, household, events) {
    const registryRooms = SpatialRegistry.allRooms();
    const spaceRefs = new Map(),
      aliases = new Map();
    const projectionSpaces = { ...(household.spaces || {}) };
    for (const saved of layout.rooms || []) {
      if (!saved.spaceId) {
        spaceRefs.set(saved.id, null);
        continue;
      }
      const matches = registryRooms.filter((room) => room.id === saved.spaceId);
      let resolved = null;
      if (matches.length === 1) {
        try {
          resolved = SpatialRegistry.resolveSpace
            ? SpatialRegistry.resolveSpace(matches[0].id)
            : matches[0];
        } catch {}
      }
      const valid =
        resolved &&
        resolved.id === matches[0]?.id &&
        typeof resolved.name === "string" &&
        resolved.name.length > 0 &&
        resolved.name.length <= 120 &&
        !/[\u0000-\u001f\u007f]/.test(resolved.name) &&
        resolved.sourceArea?.available !== false &&
        registryRooms.filter((room) => room.name === resolved.name).length ===
          1 &&
        (layout.rooms || []).filter((room) => room.spaceId === saved.spaceId)
          .length === 1;
      const duplicateFacts =
        valid &&
        saved.spaceId !== resolved.name &&
        household.spaces?.[saved.spaceId] &&
        household.spaces?.[resolved.name];
      if (!valid || duplicateFacts) {
        spaceRefs.set(saved.id, null);
        const conflict = {
          occupancy: { value: "unknown", decision: { status: "conflict" } },
          environment: {},
        };
        projectionSpaces[saved.spaceId] = conflict;
        projectionSpaces[saved.id] = conflict;
        continue;
      }
      const ref = { registryId: saved.spaceId, canonicalId: resolved.name };
      spaceRefs.set(saved.id, ref);
      aliases.set(ref.canonicalId, ref.registryId);
      if (household.spaces?.[ref.canonicalId])
        projectionSpaces[ref.registryId] = household.spaces[ref.canonicalId];
    }
    const remap = (value) =>
      value && aliases.has(value.spaceId)
        ? { ...value, spaceId: aliases.get(value.spaceId) }
        : value;
    return {
      spaceRefs,
      household: {
        ...household,
        spaces: projectionSpaces,
        activities: Object.fromEntries(
          Object.entries(household.activities || {}).map(([key, value]) => [
            key,
            remap(value),
          ]),
        ),
        people: Object.fromEntries(
          Object.entries(household.people || {}).map(([key, value]) => [
            key,
            remap(value),
          ]),
        ),
      },
      events: events.map(remap),
    };
  }

  function factsForRoom(room, rooms, snapshot) {
    const spaces = snapshot.spaces || {};
    if (typeof room.id !== 'string' || !room.id || typeof room.name !== 'string' || !room.name ||
      rooms.filter(item => item.id === room.id).length !== 1 ||
      rooms.filter(item => item.name === room.name).length !== 1 ||
      rooms.some(item => item !== room && (item.id === room.name || item.name === room.id))) return null;
    // Match the canonical registry name or its unique ID fallback. As in the
    // household projection, two distinct alias keys with facts are ambiguous.
    const byName = spaces[room.name], byId = spaces[room.id];
    if (room.id !== room.name && byName && byId) return null;
    const facts = byName || byId;
    return facts && typeof facts === 'object' && !Array.isArray(facts) ? facts : null;
  }

  function projectSpaces(snapshot, rooms, { sourceReady: trusted } = {}) {
    return rooms.map(r => {
      const facts = trusted ? factsForRoom(r, rooms, snapshot) : null;
      const occupancyEvidence = facts?.occupancy && typeof facts.occupancy === 'object' && !Array.isArray(facts.occupancy) ? facts.occupancy : null;
      const environment = facts?.environment && typeof facts.environment === 'object' && !Array.isArray(facts.environment) ? facts.environment : null;
      return { id: r.id, name: r.name, source: r.source || "local",
        occupancy: occupancyEvidence?.value || "unknown", occupancyEvidence, environment };
    });
  }

  async function catalog({fresh=false,assertAuthorized=()=>{}}={}) {
    assertAuthorized();
    const requestClient=getHaRealtime?.();
    const directory=requestClient?await waitForRegistry({timeoutMs:800}):{ready:true,pending:false};
    assertAuthorized();
    if(requestClient!==getHaRealtime?.())throw Error("家庭连接已变化，请重新同步");
    const directoryPending=directory.ready!==true;
    const trusted = sourceReady() === true;
    const spaceRevision = spaceStamp();
    if (spaceRevision !== cachedSpaceRevision) { cache = null; cachedAt = 0; cachedSpaceRevision = spaceRevision; }
    if (cache && cache.sourceReady !== trusted) { cache = null; cachedAt = 0; }
    if (!fresh && !directoryPending && cache && cachedClient===requestClient && Date.now() - cachedAt < 3000) return cache;
    if (inFlight) {
      const result = await inFlight;
      assertAuthorized();
      if (requestClient !== getHaRealtime?.() || spaceRevision !== spaceStamp()) throw Error("家庭连接或空间已变化，请重新同步");
      if (!fresh && result.sourceReady === (sourceReady() === true)) return result;
    }
    inFlight = (async () => {
      const states = await haRequest("GET", "/api/states");
      assertAuthorized();
      if(requestClient!==getHaRealtime?.()||spaceRevision!==spaceStamp())throw Error("家庭连接或空间已变化，请重新同步");
      if (!Array.isArray(states)) throw Error();
      HomeState.ingestHaStates?.(states,Date.now());
      const snapshot = HomeState.snapshot();
      const rooms = SpatialRegistry.allRooms();
      if(requestClient!==getHaRealtime?.()||spaceRevision!==spaceStamp())throw Error("家庭连接或空间已变化，请重新同步");
      const currentSourceRevision = sourceRevision(), sourceTrusted = sourceReady() === true;
      if(requestClient!==getHaRealtime?.())throw Error("家庭连接已变化，请重新同步");
      cache = {
        sourceRevision:currentSourceRevision,
        ...(getPositionSourceKey()?{positionSourceKey:getPositionSourceKey()}:{}),
        sourceReady:sourceTrusted,
        householdRevision:Number.isFinite(snapshot.revision)?snapshot.revision:null,
        directoryPending,
        spaces: projectSpaces(snapshot, rooms, { sourceReady: sourceTrusted }),
        devices: states
          .filter(
            (d) =>
              d?.entity_id &&
              /^(light|cover|climate|fan|switch|select|media_player|sensor|binary_sensor|camera|vacuum)\./.test(
                d.entity_id,
              ),
          )
          // Keep real controls ahead of diagnostic sensors when bounding the catalog.
          .sort((a, b) => Number(/^(sensor|binary_sensor)\./.test(a.entity_id)) - Number(/^(sensor|binary_sensor)\./.test(b.entity_id)))
          .slice(0, 1200)
          .map((d) => ({
            ...cleanDevice(d),
            deviceId:registryDeviceId(d.entity_id),
            ...(d.entity_id.startsWith('cover.')?{coverSemantics:coverSemanticsFor(d.entity_id,getHaRealtime?.())}:{}),
            space: SpatialRegistry.resolve(d),
          })),
        live: realtimeIsLive(),
        updatedAt: Date.now(),
      };
      cachedAt = directoryPending?0:Date.now();cachedClient=requestClient;
      return cache;
    })().finally(() => (inFlight = null));
    return inFlight;
  }
  const readAgentEvidence=createHome3dAgentEvidence({store,HomeState,AgentContext,readCatalog:catalog,fallbackCatalog:()=>cache||{spaces:[],devices:[]},projectRegistry:registryProjection,getHaRealtime,sourceReady,spaceStamp,snapshotVerifiedAt:()=>cachedAt});
  const send = (res, status, data) => {
    res.writeHead(status, {
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
    });
    res.end(JSON.stringify(data));
  };
  async function body(req, max) {
    let size = 0;
    const chunks = [];
    for await (const c of req) {
      size += c.length;
      if (size > max) throw Object.assign(Error("文件过大"), { status: 413 });
      chunks.push(c);
    }
    return Buffer.concat(chunks);
  }
  return [
    {
      name: "3D home private layout and state",
      matches: (req, p) => p.startsWith("/api/home3d/"),
      async handle(req, res, url) {
        const principal = Object.freeze({id:req.account?.id,role:req.account?.role});
        const assertAuthorized = () => {
          let authorized=false;
          try { const value=authorizeAdmin(req,principal);if(value&&typeof value.then==="function")value.catch?.(()=>{});authorized=value===true; } catch {}
          if(!authorized)throw Object.assign(Error("当前管理员会话已失效，请重新登录后重试"),{status:403});
        };
        const invoke = operation => { assertAuthorized(); return operation(); };
        const wait = async operation => {
          assertAuthorized();
          try { return await operation(); } finally { assertAuthorized(); }
        };
        const reply = (status,data) => { assertAuthorized(); return send(res,status,data); };
        const readCatalog = () => wait(()=>catalog({fresh:true,assertAuthorized}));
        const p = url.pathname;
        try {
          assertAuthorized();
          const video=p.match(/^\/api\/home3d\/rooms\/([^/]+)\/experience\/video(?:\/(calibrate|anchor|cancel))?$/);
          if(video&&RoomVideo&&RoomExperience){
            const roomId=decodeURIComponent(video[1]),action=video[2],devices=await wait(()=>catalog({assertAuthorized}));
            const params=url.searchParams||new URL(req.url||url.path||"/","http://localhost").searchParams;
            const cameraValues=params.getAll('cameraId');
            if(cameraValues.length>1||cameraValues.length===1&&(!cameraValues[0]||cameraValues[0].length>160))return reply(400,{error:'摄像头选择参数无效'});
            const explicit=cameraValues.length===1;
            const selectCamera=currentCatalog=>{
              const state=invoke(()=>RoomExperience.get(roomId,currentCatalog));
              if(!explicit)return state.camera?.id;
              if(!state.cameras.some(camera=>camera.id===cameraValues[0]))throw Object.assign(Error('所选摄像头不可用，请重新选择'),{status:400});
              return cameraValues[0];
            };
            const cameraId=selectCamera(devices);
            if(req.method==="GET"&&!action){
              const values=(url.searchParams||new URL(req.url||url.path||"/","http://localhost").searchParams).getAll("prepare");
              if(values.length>1||(values.length===1&&values[0]!=="1"))return reply(400,{error:"校准准备参数无效"});
              return reply(200,await wait(()=>RoomVideo.get(roomId,cameraId,devices,{prepare:values.length===1,assertAuthorized})));
            }
            if(req.method==="POST"){
              const input=JSON.parse((await wait(()=>body(req,16384))).toString("utf8"));
              if(action==="anchor")return reply(200,await wait(()=>RoomVideo.anchor(roomId,input,{cameraId,catalog:devices,readCatalog,assertAuthorized,readCameraId:selectCamera})));
              if(action==="calibrate")return reply(202,{job:await wait(()=>RoomVideo.start(roomId,{...input,cameraId,catalog:devices,readCatalog,assertAuthorized,readCameraId:selectCamera}))});
              if(action==="cancel")return reply(200,{job:invoke(()=>RoomVideo.cancel(roomId,input,{cameraId,assertAuthorized}))});
            }
          }
          const experience=p.match(/^\/api\/home3d\/rooms\/([^/]+)\/experience(?:\/(analyze|preferences|bind|anchor|cancel))?$/);
          if(experience&&RoomExperience){const roomId=decodeURIComponent(experience[1]),action=experience[2];
            if(req.method==="GET"&&!action){const devices=await wait(()=>catalog({assertAuthorized}));return reply(200,invoke(()=>RoomExperience.get(roomId,devices)));}
            if(req.method==="POST"){const input=JSON.parse((await wait(()=>body(req,16384))).toString("utf8"));
              if(action==="preferences")return reply(200,{preferences:invoke(()=>RoomExperience.preferences(roomId,input))});
              if(action==="anchor"){const devices=await readCatalog();return reply(200,invoke(()=>RoomExperience.anchor(roomId,input,devices)));}
              if(action==="bind"){const devices=await wait(()=>catalog({assertAuthorized}));return reply(200,invoke(()=>RoomExperience.bind(roomId,input,devices)));}
              if(action==="analyze"){const devices=await wait(()=>catalog({assertAuthorized}));return reply(202,{job:await wait(()=>RoomExperience.start(roomId,{...input,catalog:devices,readCatalog,assertAuthorized}))});}
              if(action==="cancel")return reply(200,{job:invoke(()=>RoomExperience.cancel(roomId,input))});
            }
          }
          const roomPhotos = p.match(/^\/api\/home3d\/rooms\/([^/]+)\/photos(?:\/([a-f0-9-]{36}))?$/i);
          const generation = p.match(/^\/api\/home3d\/rooms\/([^/]+)\/generation(?:\/(apply|undo|cancel))?$/);
          const photo = p.match(/^\/api\/home3d\/photos\/([a-f0-9-]{36})$/i);
          if (photo && req.method === "GET" && RoomPhotos) {
            const bytes=RoomPhotos.image(photo[1]);assertAuthorized();res.writeHead(200,{"Content-Type":"image/jpeg","Cache-Control":"private, no-store","X-Content-Type-Options":"nosniff"});return res.end(bytes);
          }
          if(roomPhotos && RoomPhotos){const roomId=decodeURIComponent(roomPhotos[1]),id=roomPhotos[2];
            if(req.method==="GET"&&!id)return reply(200,{photos:RoomPhotos.list(roomId)});
            if(req.method==="POST"&&!id){const bytes=await wait(()=>body(req,8*1024*1024));return reply(201,{photos:await wait(()=>RoomPhotos.upload(roomId,bytes,{assertAuthorized}))});}
            if(req.method==="DELETE"&&id)return reply(200,{photos:invoke(()=>RoomPhotos.remove(roomId,id))});
            if(req.method==="POST"&&id)return reply(200,{photos:invoke(()=>RoomPhotos.restore(roomId,id))});
          }
          if(generation && RoomGeneration){const roomId=decodeURIComponent(generation[1]),action=generation[2];
            if(req.method==="GET"&&!action){const devices=await wait(()=>catalog({assertAuthorized}));return reply(200,invoke(()=>RoomGeneration.get(roomId,devices)));}
            if(req.method==="POST"){
              const input=JSON.parse((await wait(()=>body(req,16384))).toString("utf8"));
              if(action==="apply"){const devices=await wait(()=>catalog({assertAuthorized}));const choices=Object.fromEntries(["deviceIds","furnitureIds"].filter(key=>Object.hasOwn(input,key)).map(key=>[key,input[key]]));return reply(200,await wait(()=>RoomGeneration.apply(roomId,input.jobId,devices,choices)));}
              if(action==="undo"){const devices=await wait(()=>catalog({assertAuthorized}));return reply(200,await wait(()=>RoomGeneration.undo(roomId,input.jobId,devices)));}
              if(action==="cancel")return reply(200,{job:invoke(()=>RoomGeneration.cancel(roomId,input))});
              if(!action){const devices=await wait(()=>catalog({assertAuthorized}));return reply(202,{job:await wait(()=>RoomGeneration.start(roomId,{...input,catalog:devices,readCatalog,assertAuthorized}))});}
            }
          }
          if (p === "/api/home3d/evaluation-report" && req.method === "GET") {
            if (!HomePlanUnderstanding)
              return reply( 503, { error: "户型理解暂不可用" });
            const html = HomePlanUnderstanding.evaluationReport();
            assertAuthorized();res.writeHead(200, {
              "Content-Type": "text/html; charset=utf-8",
              "Cache-Control": "private, no-store",
              "X-Content-Type-Options": "nosniff",
            });
            return res.end(html);
          }
          if (p === "/api/home3d/recognition/jobs" && req.method === "POST") {
            if (!HomePlanUnderstanding) return reply( 503, { error: "户型理解暂不可用" });
            const input = JSON.parse((await wait(()=>body(req, 16384))).toString("utf8"));
            return reply( 202, { job: await wait(()=>HomePlanUnderstanding.startJob({...input,assertAuthorized})) });
          }
          const task = p.match(/^\/api\/home3d\/recognition\/jobs\/([a-f0-9-]{36})$/i);
          if (task && ["GET", "DELETE"].includes(req.method)) {
            if (!HomePlanUnderstanding) return reply( 503, { error: "户型理解暂不可用" });
            const job = req.method === "DELETE"
              ? invoke(()=>HomePlanUnderstanding.cancelJob(task[1])) : HomePlanUnderstanding.get().job;
            if (!job || job.id !== task[1]) return reply( 404, { error: "识别任务不存在或服务已重启，请重试" });
            return reply( 200, { job });
          }
          if (p === "/api/home3d/recognition" && req.method === "GET") {
            if (!HomePlanUnderstanding)
              return reply( 503, { error: "户型理解暂不可用" });
            return reply( 200, HomePlanUnderstanding.get());
          }
          if (p === "/api/home3d/recognition" && req.method === "POST") {
            if (!HomePlanUnderstanding)
              return reply( 503, { error: "户型理解暂不可用" });
            const input = JSON.parse((await wait(()=>body(req, 16384))).toString("utf8"));
            const controller = new AbortController();
            res.on("close", () => {
              if (!res.writableEnded) controller.abort();
            });
            const proposal = await wait(()=>HomePlanUnderstanding.analyze({
              plan: input.plan,
              revision: input.revision,
              consent: input.consent,
              signal: controller.signal,
              assertAuthorized,
            }));
            if (!res.destroyed) return reply( 200, { proposal });
            return;
          }
          if (p === "/api/home3d/layout" && req.method === "GET")
            return reply( 200, store.get());
          if (p === "/api/home3d/layout" && req.method === "PUT") {
            const input = JSON.parse(
              (await wait(()=>body(req, 512 * 1024))).toString("utf8"),
            );
            return reply( 200, invoke(()=>store.save(input.layout, input.revision)));
          }
          if (p === '/api/home3d/schemes' && req.method === 'GET')
            return reply(200, invoke(() => store.listSchemes()));
          if (p === '/api/home3d/schemes' && req.method === 'POST') {
            const input = JSON.parse((await wait(() => body(req, 512 * 1024))).toString('utf8'));
            return reply(201, invoke(() => store.createScheme({ name: input.name, layout: input.layout, revision: input.revision, activate: input.activate })));
          }
          const scheme = p.match(/^\/api\/home3d\/schemes\/([^/]+)(?:\/(activate))?$/);
          if (scheme) {
            const id = decodeURIComponent(scheme[1]);
            if (!scheme[2] && req.method === 'GET') return reply(200, invoke(() => store.getScheme(id)));
            if (scheme[2] === 'activate' && req.method === 'POST') {
              const input = JSON.parse((await wait(() => body(req, 4096))).toString('utf8'));
              return reply(200, invoke(() => store.activateScheme(id, input.revision)));
            }
            if (!scheme[2] && req.method === 'PATCH') {
              const input = JSON.parse((await wait(() => body(req, 4096))).toString('utf8'));
              return reply(200, invoke(() => store.renameScheme(id, input.name, input.revision)));
            }
            if (!scheme[2] && req.method === 'DELETE') {
              const input = JSON.parse((await wait(() => body(req, 4096))).toString('utf8'));
              return reply(200, invoke(() => store.deleteScheme(id, input.revision)));
            }
          }
          if (p === "/api/home3d/image" && req.method === "POST") {
            if (req.headers["content-type"] !== "image/png")
              return reply( 415, { error: "请使用 PNG 图片" });
            const bytes=await wait(()=>body(req,8*1024*1024));
            return reply(201,invoke(()=>store.upload(bytes)));
          }
          if (p.startsWith("/api/home3d/image/") && req.method === "GET") {
            const bytes = store.image(p.slice("/api/home3d/image/".length));
            assertAuthorized();res.writeHead(200, {
              "Content-Type": "image/png",
              "Cache-Control": "private, no-store",
              "X-Content-Type-Options": "nosniff",
            });
            return res.end(bytes);
          }
          if (p === "/api/home3d/care-cycles") {
            return await handleHome3dCareCycles({req, res, url, CareCycles, store,
              resolveSpace: ref => SpatialRegistry.resolveSpace(ref), assertAuthorized,
              send: (target, code, data) => { assertAuthorized(); return send(target, code, data); }});
          }
          if (p === '/api/home3d/history-query') return await handleHome3dHouseholdHistory({req,res,History,store,resolveSpace:ref=>resolveUniqueRegistrySpace(ref,SpatialRegistry),assertAuthorized,readBody:body,send});
          if (p === '/api/home3d/goals' || p === '/api/home3d/goals/handoff' || p === '/api/home3d/goals/reconcile') return await handleHome3dHouseholdGoals({req,res,url,GoalPlanner,readEvidence:readAgentEvidence,store,resolveSpace:ref=>resolveUniqueRegistrySpace(ref,SpatialRegistry),assertAuthorized,body,send});
          if (p === "/api/home3d/agent-context" && req.method === "GET") {
            const params =
              url.searchParams ||
              (url.query
                ? new URLSearchParams(
                    Object.entries(url.query).flatMap(([key, value]) =>
                      (Array.isArray(value) ? value : [value]).map((v) => [key, v]),
                    ),
                  )
                : new URL(req.url || url.path || "/", "http://localhost").searchParams);
            const roomIds = params.getAll("roomId");
            if (
              [...params.keys()].some((key) => key !== "roomId") ||
              roomIds.length !== 1 ||
              !/^[A-Za-z0-9_-]{1,80}$/.test(roomIds[0])
            )
              return reply(400, { error: "请选择一个有效空间" });
            if (!AgentContext) return reply(503, { error: "空间理解依据暂不可用" });
            const result=await wait(()=>readAgentEvidence({roomId:roomIds[0],user:req.account,assertAuthorized}));
            return reply(200,result.packet);
          }
          if (p === "/api/home3d/agent-plan/handoff" && req.method === "POST") {
            return await handleHome3dHandoff({ req, res, url, PlanHandoff,
              readEvidence: readAgentEvidence, assertAuthorized, body,
              send: (target, code, data) => { assertAuthorized(); return send(target, code, data); } });
          }
          if (p === "/api/home3d/agent-plan" && req.method === "POST") {
            const query =
              url.searchParams ||
              new URL(req.url || url.path || "/", "http://localhost").searchParams;
            if ([...query.keys()].length || Object.keys(url.query || {}).length)
              return reply(400, { error: "观察建议不接受查询参数" });
            if (!AgentContext || !ObservationPlan)
              return reply(503, { error: "观察建议暂不可用" });
            const input = JSON.parse(
              (await wait(() => body(req, 2048))).toString("utf8"),
            );
            if (
              !input ||
              typeof input !== "object" ||
              Array.isArray(input) ||
              Object.keys(input).length !== 4 ||
              !["roomId", "provider", "consent", "requestId"].every((key) =>
                Object.hasOwn(input, key),
              ) ||
              !/^[A-Za-z0-9_-]{1,80}$/.test(input.roomId || "") ||
              !["local", "model"].includes(input.provider) ||
              typeof input.consent !== "boolean" ||
              !/^[A-Za-z0-9._:-]{8,160}$/.test(input.requestId || "")
            )
              return reply(400, { error: "观察建议参数无效" });
            if (input.provider === "model" && input.consent !== true)
              return reply(400, { error: "使用模型选择候选需要明确同意" });
            const controller = new AbortController(),
              abort = () => controller.abort(),
              closed = () => {
                if (!res.writableEnded) abort();
              };
            req.on?.("aborted", abort);
            res.on?.("close", closed);
            const user = Object.freeze({
              id: req.account?.id,
              memberId: req.account?.memberId,
              role: req.account?.role,
            });
            const check = () => {
              assertAuthorized();
              if (
                req.account?.id !== user.id ||
                req.account?.memberId !== user.memberId ||
                req.account?.role !== user.role
              )
                throw Object.assign(Error("当前管理员会话已变化"), { status: 403 });
              if (controller.signal.aborted)
                throw Object.assign(Error("已取消生成建议"), { status: 409 });
            };
            try {
              const initial = await wait(() =>
                readAgentEvidence({
                  roomId: input.roomId,
                  user,
                  assertAuthorized: check,
                  heartbeat: true,
                }),
              );
              const assertCurrent = () => {
                check();
                initial.assertCurrent();
              };
              const refreshContext = async () => {
                assertCurrent();
                const latest = await readAgentEvidence({
                  roomId: input.roomId,
                  user,
                  assertAuthorized: check,
                  heartbeat: true,
                });
                assertCurrent();
                return latest;
              };
              const plan = await wait(() =>
                ObservationPlan.preview({
                  ...initial,
                  user,
                  assertAuthorized: assertCurrent,
                  refreshContext,
                  signal: controller.signal,
                  provider: input.provider,
                  consent: input.consent,
                  requestId: input.requestId,
                }),
              );
              assertCurrent();
              return reply(200, PlanHandoff
                ? PlanHandoff.issue({ plan, ...initial, user, assertAuthorized: assertCurrent })
                : plan);
            } finally {
              req.off?.("aborted", abort);
              res.off?.("close", closed);
            }
          }
          if (p === "/api/home3d/context" && req.method === "GET") {
            let currentCatalog,snapshotAvailable=true;
            try{currentCatalog=cache&&!cache.directoryPending&&cachedClient===getHaRealtime?.()&&cachedSpaceRevision===spaceStamp()&&getHaRealtime?.()?.status.authenticated===true&&sourceReady()?cache:await wait(()=>catalog({assertAuthorized}));}catch(error){if(error.status===403)throw error;snapshotAvailable=false;currentCatalog=cache||{spaces:[],devices:[]};}
            return reply(200,invoke(()=>{
              const layout=store.get(),projection=registryProjection(layout,HomeState.snapshot(),HomeState.recentEvents?.({limit:500})||[]);
              return projectHouseholdContext({layout,catalog:currentCatalog,household:projection.household,events:projection.events,realtime:{...getHaRealtime?.()?.snapshot?.(),sourceReady:sourceReady(),snapshotAvailable,snapshotVerifiedAt:snapshotAvailable?cachedAt:null}});
            }));
          }
          if (p === "/api/home3d/catalog" && req.method === "GET") {
            try {
              return reply( 200, await wait(()=>catalog({assertAuthorized})));
            } catch (error) {
              if(error.status===403)throw error;
              return reply( 503, {
                error: "无法读取 HA 空间与设备，请检查家庭连接",
              });
            }
          }
          if (p === "/api/home3d/events" && req.method === "GET") {
            assertAuthorized();res.writeHead(200, {
              "Content-Type": "text/event-stream",
              "Cache-Control": "no-cache, no-store",
              Connection: "keep-alive",
            });
            res.flushHeaders?.();
            const stream = createHomeFactsStream({ req, res, assertAuthorized, canStream,
              subscribe: listener => HomeState.subscribe(listener), readSnapshot: () => HomeState.snapshot(),
              projectSpaces: (snapshot, options) => projectSpaces(snapshot, SpatialRegistry.allRooms(), options),
              getSourceClient: () => getHaRealtime?.(), getSourceRevision: sourceRevision, getRegistryStamp: spaceStamp,
              sourceReady, isLive: realtimeIsLive, readRevision: () => HomeState.state?.revision || null,
              onClose: () => factStreams.delete(stream),
              projectDevice: payload => {
                const device = { ...cleanDevice(payload), deviceId:registryDeviceId(payload.entity_id), ...(payload.entity_id.startsWith('cover.')?{coverSemantics:coverSemanticsFor(payload.entity_id,getHaRealtime?.())}:{}), space: SpatialRegistry.resolve(payload) };
                if (cache) {
                  const index = cache.devices.findIndex(item => item.entity_id === payload.entity_id);
                  if (index >= 0) cache.devices[index] = device;
                  else cache = null;
                }
                return device;
              },
            });
            factStreams.add(stream); stream.start();
            return;
          }
          return reply( 405, { error: "不支持的 3D Home 操作" });
        } catch (error) {
          if (res.destroyed) return;
          return send(res, error.status || 400, {
            error:
              error.status === 403
                ? "当前管理员会话已失效，请重新登录后重试"
                : error.code === "ENOENT"
                ? "户型图不存在"
                : error.code
                  ? "本机布局存储不可用，请检查权限"
                  : error instanceof SyntaxError
                    ? "布局格式无效"
                    : error.message || "布局操作失败",
          });
        }
      },
    },
  ];
}
module.exports = { createHome3dRoutes, cleanDevice };
