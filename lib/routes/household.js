const {projectCoverEntity}=require('../cover-semantics');
const {createHouseholdMediaRoute}=require('../http/ha-media');
const {createHaSelectRoute}=require('./ha-select');
const { publicSpaces } = require("../space-config");
const { createSpaceSourceRoutes } = require('./space-sources');

/** household HTTP endpoints. Dependencies are supplied by the application composition root. */
function createHouseholdRoutes({
  CONFIG_PATH,
  DecisionQuality,
  getHaRealtime,
  HomeState,
  RuntimeStore,
  SpatialEngine,
  SpatialRegistry,
  config,
  envHistory,
  haRequest,
  getLastEnvSnapshot,
  sampleEnvHistory,
  accounts, invalidateGrants, onSpaceSourcesChanged, beginManualLearning, recordManualControl, authorizeAdmin, productAnalyticsObserver,
}) {
  return [
    createHouseholdMediaRoute({config,accounts,haRequest}),
    createHaSelectRoute({config,accounts,haRequest,getHaRealtime}),
    ...createSpaceSourceRoutes({
      config, configPath: CONFIG_PATH, registry: SpatialRegistry, accounts,
      invalidateGrants, onChanged: onSpaceSourcesChanged,
      readDevice: id => HomeState.snapshot().devices?.[id],
      refreshDevice: async id => {
        const entity = await haRequest("GET", "/api/states/" + encodeURIComponent(id));
        if (entity?.entity_id !== id) throw Object.assign(Error("设备目录已变化"), { status: 409 });
        HomeState.ingestHaStates([entity], Date.now());
      },
      getSync: () => ({
        connected: Boolean(getHaRealtime()?.status.authenticated),
        syncedAt: getHaRealtime()?.status.registrySyncedAt || null,
        error: getHaRealtime()?.status.registryError || null,
      }),
    }),
    {
      name: "GET /api/spaces",
      matches: (req, pathname) =>
        pathname === "/api/spaces" && req.method === "GET",
      async handle(req, res, parsedUrl) {
        const pathname = parsedUrl.pathname;

        res.writeHead(200, {
          "Content-Type": "application/json",
          "Cache-Control": "no-store",
        });
        return res.end(
          JSON.stringify({
            spaces: publicSpaces(SpatialRegistry.allRooms()),
            sync: {
              connected: Boolean(getHaRealtime()?.status.authenticated),
              syncedAt: getHaRealtime()?.status.registrySyncedAt || null,
              error: getHaRealtime()?.status.registryError || null,
            },
          }),
        );
      },
    },
    {
      name: "GET /api/home/state",
      matches: (req, pathname) =>
        pathname === "/api/home/state" && req.method === "GET",
      async handle(req, res, parsedUrl) {
        const pathname = parsedUrl.pathname;
        const state = HomeState.snapshot();
        res.writeHead(200, {
          "Content-Type": "application/json",
          "Cache-Control": "no-store",
        });
        return res.end(JSON.stringify(state));
      },
    },
    {
      name: "GET /api/spatial/intelligence",
      matches: (req, pathname) =>
        pathname === "/api/spatial/intelligence" && req.method === "GET",
      async handle(req, res, parsedUrl) {
        const pathname = parsedUrl.pathname;

        const household = HomeState.snapshot();
        res.writeHead(200, {
          "Content-Type": "application/json",
          "Cache-Control": "no-store",
        });
        return res.end(
          JSON.stringify({
            realtime: getHaRealtime()?.snapshot() || {
              connected: false,
              authenticated: false,
            },
            registry: SpatialRegistry.snapshot(),
            ...SpatialEngine.snapshot(household),
          }),
        );
      },
    },
    {
      name: "GET /api/decision-quality",
      matches: (req, pathname) =>
        pathname === "/api/decision-quality" && req.method === "GET",
      async handle(req, res, parsedUrl) {
        const pathname = parsedUrl.pathname;

        res.writeHead(200, {
          "Content-Type": "application/json",
          "Cache-Control": "no-store",
        });
        return res.end(JSON.stringify(DecisionQuality.summary()));
      },
    },
    {
      name: "GET /api/quality/baseline",
      matches: (req, pathname) =>
        pathname === "/api/quality/baseline" && req.method === "GET",
      async handle(req, res, parsedUrl) {
        const pathname = parsedUrl.pathname;

        const days = Math.max(
          1,
          Math.min(Number(parsedUrl.query.days) || 7, 30),
        );
        res.writeHead(200, {
          "Content-Type": "application/json",
          "Cache-Control": "no-store",
        });
        return res.end(
          JSON.stringify({
            generatedAt: Date.now(),
            window: RuntimeStore.qualityWindow(days),
            decision: DecisionQuality.summary().metrics,
            targets: {
              criticalMisfires: 0,
              perceptionToStateP95Ms: 500,
              stateToActionP95Ms: 2000,
              verificationRate: 99,
              correctionRateMax: 5,
            },
          }),
        );
      },
    },
    {
      name: "GET /api/spatial/registry",
      matches: (req, pathname) =>
        pathname === "/api/spatial/registry" && req.method === "GET",
      async handle(req, res, parsedUrl) {
        const pathname = parsedUrl.pathname;

        res.writeHead(200, {
          "Content-Type": "application/json",
          "Cache-Control": "no-store",
        });
        return res.end(JSON.stringify(SpatialRegistry.snapshot()));
      },
    },
    {
      name: "GET /api/home/events",
      matches: (req, pathname) =>
        pathname === "/api/home/events" && req.method === "GET",
      async handle(req, res, parsedUrl) {
        const pathname = parsedUrl.pathname;

        const limit = Number(parsedUrl.query.limit) || 100;
        const type =
          typeof parsedUrl.query.type === "string"
            ? parsedUrl.query.type
            : undefined;
        const events=HomeState.recentEvents({limit,type});
        res.writeHead(200, {
          "Content-Type": "application/json",
          "Cache-Control": "no-store",
        });
        return res.end(JSON.stringify({events}));
      },
    },
    {
      name: "POST /api/home/state/refresh",
      matches: (req, pathname) =>
        pathname === "/api/home/state/refresh" && req.method === "POST",
      async handle(req, res, parsedUrl) {
        const pathname = parsedUrl.pathname;

        const states = await haRequest("GET", "/api/states");
        const events = HomeState.ingestHaStates(states, Date.now());
        const state = HomeState.snapshot();
        res.writeHead(200, { "Content-Type": "application/json" });
        return res.end(
          JSON.stringify({
            ok: true,
            eventCount: events.length,
            state,
          }),
        );
      },
    },
    {
      name: "ANY /api/ha/states",
      matches: (req, pathname) => pathname === "/api/ha/states",
      async handle(req, res, parsedUrl) {
        const pathname = parsedUrl.pathname;

        const states = await haRequest("GET", "/api/states");
        res.writeHead(200, { "Content-Type": "application/json" });
        return res.end(JSON.stringify(Array.isArray(states)?states.map(entity=>projectCoverEntity(entity,getHaRealtime?.())):states));
      },
    },
    {
      name: "GET /api/env/snapshot",
      matches: (req, pathname) =>
        pathname === "/api/env/snapshot" && req.method === "GET",
      async handle(req, res, parsedUrl) {
        const pathname = parsedUrl.pathname;

        // Force refresh if cache is stale (>10s) or missing
        const stale =
          !getLastEnvSnapshot() || Date.now() - getLastEnvSnapshot().ts > 10000;
        if (stale) await sampleEnvHistory();
        res.writeHead(200, { "Content-Type": "application/json" });
        return res.end(
          JSON.stringify({
            snapshot: getLastEnvSnapshot(),
            history: envHistory,
          }),
        );
      },
    },
    {
      name: "GET /api/ha/states/:entity",
      matches: (req, pathname) => pathname.startsWith("/api/ha/states/") && req.method === "GET",
      async handle(req, res, parsedUrl) {
        const send = (code, data) => { res.writeHead(code, { "Content-Type": "application/json", "Cache-Control": "no-store" }); res.end(JSON.stringify(data)); };
        let id;
        try { id = decodeURIComponent(parsedUrl.pathname.slice("/api/ha/states/".length)); }
        catch { return send(400, { error: "设备标识无效" }); }
        if (id.length > 160 || !/^[a-z0-9_]+\.[a-z0-9_]+$/.test(id)) return send(400, { error: "设备标识无效" });
        try {
          const device = await haRequest("GET", "/api/states/" + encodeURIComponent(id));
          if (device?.entity_id !== id) return send(502, { error: "暂时无法读取此设备状态" });
          return send(200, projectCoverEntity(device,getHaRealtime?.()));
        } catch { return send(502, { error: "暂时无法读取此设备状态" }); }
      },
    },
    {
      name: "POST /api/ha/services/",
      matches: (req, pathname) =>
        pathname.startsWith("/api/ha/services/") && req.method === "POST",
      async handle(req, res, parsedUrl) {
        const pathname = parsedUrl.pathname;

        const servicePath = pathname.replace("/api/ha/services/", "");
        let body = "";
        req.on("data", (chunk) => (body += chunk));
        req.on("end", async () => {
          try {
            const input = JSON.parse(body || "{}");
            const analyticsSource = productAnalyticsObserver?.capture();
            let recordLearning = null;
            try { recordLearning = await beginManualLearning?.(req, servicePath, input); } catch {}
            if (authorizeAdmin && !authorizeAdmin(req, req.account)) {
              res.writeHead(403, {"Content-Type":"application/json"});
              return res.end(JSON.stringify({error:"账号权限已变化，请重新登录"}));
            }
            recordManualControl?.(req, servicePath, input);
            const result = await haRequest(
              "POST",
              `/api/services/${servicePath}`,
              input,
            );
            // Optional learning only observes verified manual choices. Failure
            // to learn must not turn a successful physical control into failure.
            let existingVerified=false;
            try { existingVerified=await recordLearning?.()===true; } catch {}
            try { if(req.headers['x-homesense-interaction']==='manual'&&authorizeAdmin?.(req,req.account)===true)productAnalyticsObserver?.manual({source:analyticsSource,servicePath,input,result,existingVerified}); } catch {}
            res.writeHead(200, { "Content-Type": "application/json" });
            res.end(JSON.stringify(result));
          } catch (error) {
            // EventEmitter does not observe rejected async callbacks. Converting
            // HA failures into an HTTP response prevents one bad device service
            // call from terminating the entire HomeSense process.
            console.error(`[HA Service] ${servicePath} failed:`, error.message);
            res.writeHead(502, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ ok: false, error: error.message }));
          }
        });
        return;
      },
    },
  ];
}

module.exports = { createHouseholdRoutes };
