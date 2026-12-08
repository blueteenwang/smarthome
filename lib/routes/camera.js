const { cameraRoutes } = require("../camera-routes");

// Snapshot results are historical. Project the active preview separately without
// starting capture or forwarding internal source fields to the browser.
function cameraStatus(camera,live){
  const snapshotStatus=camera.status||'not_checked';
  let liveStatus='not_connected';
  const age=live?.frameAgeMs;
  if(camera.enabled===false)liveStatus='paused';
  else if(live?.running===true){
    liveStatus=live.healthy===true&&Number.isFinite(age)&&age>=0&&age<3000&&live.completeFrames>0?'live':live.completeFrames>0?'recovering':'connecting';
  }
  return {...camera,snapshotStatus,liveStatus,liveFrameAgeMs:Number.isFinite(age)&&age>=0?age:null};
}

/** camera HTTP endpoints. Dependencies are supplied by the application composition root. */
function createCameraRoutes({
  CameraRegistry,
  SpatialRegistry,
  haRequest,
  primaryCameraUrl,
  proxyHaCameraStream,
  haCameraStreamStatus,
  LiveCameras,
  getSpatialRevision,
  authorizeAdmin,
}) {
  return [
    {
      name: "camera.selected-live",
      matches: (req, pathname) => /^\/api\/cameras\/[a-zA-Z0-9_-]{1,80}\/(live|status|frame)$/.test(pathname),
      async handle(req,res,parsedUrl){
        const reply=(code,value)=>{res.writeHead(code,{'Content-Type':'application/json','Cache-Control':'no-store'});res.end(JSON.stringify(value));};
        if(req.account?.role!=='admin')return reply(403,{error:'admin_required'});
        if(req.method!=='GET')return reply(405,{error:'method_not_allowed'});
        const [,id,kind]=parsedUrl.pathname.match(/^\/api\/cameras\/([a-zA-Z0-9_-]{1,80})\/(live|status|frame)$/);
        try{
          if(!LiveCameras)return reply(503,{error:'camera_preview_unavailable'});
          if(kind==='live')return await LiveCameras.live(req,res,id);
          if(kind==='status')return reply(200,LiveCameras.status(id));
          const frame=LiveCameras.frame(id);if(!frame)return reply(503,{error:'camera_frame_pending'});
          res.writeHead(200,{'Content-Type':'image/jpeg','Cache-Control':'no-store','X-Content-Type-Options':'nosniff','X-Frame-Age-Ms':String(Math.max(0,Date.now()-frame.at))});res.end(frame.jpeg);
        }catch{if(!res.headersSent)return reply(404,{error:'camera_preview_unavailable'});res.end();}
      },
    },
    {
      name: "camera.ha-status",
      matches: (req, pathname) =>
        CameraRegistry.primary()?.source === "ha" &&
        pathname === "/api/media/status",
      async handle(req, res) {
        const primary=CameraRegistry.primary();
        const live=LiveCameras?.status(primary.id);
        res.writeHead(200, {
          "Content-Type": "application/json",
          "Cache-Control": "no-store",
        });
        res.end(
          JSON.stringify(live||{
            configured: true,
            source: "ha",
            cameraName: primary?.name || null,
            ...(haCameraStreamStatus?.(CameraRegistry.primary()?.haEntityId) || {
              running: false, healthy: false, completeFrames: 0, frameAgeMs: null,
            }),
          }),
        );
      },
    },
    {
      name: "camera.ha-fmp4",
      matches: (req, pathname) =>
        CameraRegistry.primary()?.source === "ha" &&
        pathname === "/api/stream/fmp4",
      async handle(req, res, parsedUrl) {
        const pathname = parsedUrl.pathname;
        res.writeHead(409, { "Content-Type": "application/json" });
        return res.end(
          JSON.stringify({
            error: "ha_camera_fmp4_not_supported",
            fallback: "/api/camera/frame",
          }),
        );
      },
    },
    {
      name: "camera.ha-primary",
      matches: (req, pathname) =>
        CameraRegistry.primary()?.source === "ha" &&
        /^\/api\/(?:stream$|snapshot$|camera\/(?:live|frame)$|media\/live$)/.test(
          pathname,
        ),
      async handle(req, res, parsedUrl) {
        const pathname = parsedUrl.pathname;

        const camera = CameraRegistry.primary();
        if (pathname.endsWith("/live") || pathname === "/api/stream") {
          proxyHaCameraStream(req, res, camera.haEntityId);
          return;
        }
        try {
          const frame = await CameraRegistry.frame(camera.id);
          res.writeHead(200, {
            "Content-Type": "image/jpeg",
            "Cache-Control": "no-store",
          });
          return res.end(frame);
        } catch {
          res.writeHead(503, { "Content-Type": "application/json" });
          return res.end(JSON.stringify({ error: "ha_camera_unavailable" }));
        }
      },
    },
    {
      name: "camera.primary-required",
      matches: (req, pathname) =>
        !primaryCameraUrl() &&
        /^\/api\/(?:stream(?:\/|$)|snapshot$|capture$|camera\/|media\/live$)/.test(
          pathname,
        ),
      async handle(req, res, parsedUrl) {
        const pathname = parsedUrl.pathname;

        res.writeHead(503, {
          "Content-Type": "application/json",
          "Cache-Control": "no-store",
        });
        return res.end(
          JSON.stringify({ error: "primary_camera_paused_or_missing" }),
        );
      },
    },
    {
      name: "camera.registry",
      matches: (req, pathname) => pathname.startsWith("/api/cameras"),
      async handle(req, res, parsedUrl) {
        const pathname = parsedUrl.pathname;
        if(pathname==='/api/cameras'&&req.method==='GET'){
          if(req.account?.role!=='admin'){res.writeHead(403,{'Content-Type':'application/json','Cache-Control':'no-store'});return res.end(JSON.stringify({error:'admin_required'}));}
          const cameras=CameraRegistry.list().map(camera=>{let live;try{live=LiveCameras?.status(camera.id)}catch{}return cameraStatus(camera,live)});
          res.writeHead(200,{'Content-Type':'application/json','Cache-Control':'no-store'});
          return res.end(JSON.stringify({cameras,maxCameras:8,concurrency:CameraRegistry.concurrency}));
        }
        const principal=req.account?Object.freeze({id:req.account.id,memberId:req.account.memberId,role:req.account.role}):null;
        await cameraRoutes(req, res, {
          matrix: CameraRegistry,
          pathname,
          getSpatialRevision,
          assertAuthorized:()=>authorizeAdmin?authorizeAdmin(req,principal)===true:req.account?.role==='admin',
          discover: async () => {
            const states = await haRequest("GET", "/api/states");
            return states
              .filter((e) => e.entity_id?.startsWith("camera."))
              .map((e) => ({
                entityId: e.entity_id,
                name: e.attributes?.friendly_name || e.entity_id,
                spaceId: SpatialRegistry.resolve(e)?.id || "unbound",
                available: !["unavailable", "unknown"].includes(e.state),
                linkedId:
                  CameraRegistry.cameras.find(
                    (c) => c.haEntityId === e.entity_id,
                  )?.id || null,
              }));
          },
        });
        if(req.method!=="GET")LiveCameras?.sync();
      },
    },
    {
      name: "camera.retired-rtsp",
      matches: (req, pathname) =>
        pathname === "/api/rtsp/config" || pathname === "/api/rtsp/test",
      async handle(req, res, parsedUrl) {
        const pathname = parsedUrl.pathname;

        res.writeHead(410, { "Content-Type": "application/json" });
        return res.end(
          JSON.stringify({
            error: "camera_configuration_moved",
            message: "请在设置中的摄像头管理统一配置",
          }),
        );
      },
    },
  ];
}

module.exports = { createCameraRoutes, cameraStatus };
