const {createHash}=require('node:crypto');
const {createHaCameraObservation}=require('./ha-camera-observation');
const http = require("node:http");
const https = require("node:https");
const { decodeUtf8Body } = require("../utf8-body");

/** Reads the current config for every request; no network work occurs at import. */
function createHaClient({ config, cameraUpstreams, now=Date.now }) {
  const sourceKey=()=>createHash('sha256').update(JSON.stringify([config.homeAssistant?.url,config.homeAssistant?.token])).digest('hex');
  const observation=createHaCameraObservation({sourceKey,now});
  let transportSource, httpAgent, httpsAgent;
  // These pools belong only to this HA client. Recovery never touches Node's
  // global agents or unrelated provider connections.
  function resetHaTransport() {
    httpAgent?.destroy();
    httpsAgent?.destroy();
    httpAgent = new http.Agent({keepAlive: true});
    httpsAgent = new https.Agent({keepAlive: true});
    transportSource = sourceKey();
  }
  function buildHaRequest(apiPath, extra = {}) {
    if (!httpAgent || transportSource !== sourceKey()) resetHaTransport();
    const haUrl = new URL(config.homeAssistant.url);
    const transport = haUrl.protocol === "https:" ? https : http;
    const basePath = haUrl.pathname.replace(/\/$/, "");
    return {
      transport,
      options: {
        agent: haUrl.protocol === "https:" ? httpsAgent : httpAgent,
        hostname: haUrl.hostname.replace(/^\[|\]$/g, ''),
        port: haUrl.port || (haUrl.protocol === "https:" ? 443 : 8123),
        path: `${basePath}${apiPath}`,
        headers: {
          Authorization: `Bearer ${config.homeAssistant.token}`,
          "Content-Type": "application/json",
        },
        ...extra,
      },
    };
  }

  function haRequest(method, apiPath, body) {
    return new Promise((resolve, reject) => {
      const { transport, options } = buildHaRequest(apiPath, {
        method,
        timeout: 8000,
      });

      const req = transport.request(options, (res) => {
        const chunks = [];
        const interrupted = () => reject(Object.assign(new Error("HA response interrupted"), {code: "ECONNRESET"}));
        res.on("error", reject);
        res.on("aborted", interrupted);
        res.on("close", () => { if (!res.complete) interrupted(); });
        res.on("data", (chunk) => chunks.push(chunk));
        res.on("end", () => {
          if (!res.complete) return interrupted();
          const data = decodeUtf8Body(chunks);
          if (res.statusCode < 200 || res.statusCode >= 300) {
            return reject(
              new Error(`HA HTTP ${res.statusCode}: ${data.slice(0, 160)}`),
            );
          }
          try {
            resolve(JSON.parse(data));
          } catch (e) {
            resolve(data);
          }
        });
      });

      req.on("timeout", () => req.destroy(Object.assign(new Error("HA request timeout"), {code: "ETIMEDOUT"})));
      req.on("error", reject);
      if (body) req.write(JSON.stringify(body));
      req.end();
    });
  }

  function haBinaryRequest(apiPath, signal) {
    return new Promise((resolve, reject) => {
      const { transport, options } = buildHaRequest(apiPath, {
        method: "GET",
        timeout: 5000,
      });
      const req = transport.request(options, (res) => {
        res.on("error", () => reject(new Error("HA camera response failed")));
        const chunks = [];
        let bytes = 0;
        res.on("data", (chunk) => {
          bytes += chunk.length;
          if (bytes > 2 * 1024 * 1024) {
            req.destroy(new Error("camera_frame_too_large"));
            return;
          }
          chunks.push(chunk);
        });
        res.on("end", () => {
          if (res.statusCode < 200 || res.statusCode >= 300)
            return reject(new Error(`HA camera HTTP ${res.statusCode}`));
          resolve({
            body: Buffer.concat(chunks),
            contentType: res.headers["content-type"] || "image/jpeg",
          });
        });
      });
      cameraUpstreams.add(req);
      req.on("close", () => cameraUpstreams.delete(req));
      req.on("timeout", () => req.destroy(new Error("HA camera timeout")));
      req.on("error", reject);
      const abort = () => req.destroy(new Error("camera_request_cancelled"));
      if (signal?.aborted) abort();
      else signal?.addEventListener("abort", abort, { once: true });
      req.on("close", () => signal?.removeEventListener("abort", abort));
      req.end();
    });
  }

  function proxyHaCameraStream(req, res, entity) {
    const source=sourceKey();let tap,stopped=false;
    const closeTap=()=>{stopped=true;tap?.close()};
    const { transport, options } = buildHaRequest(
      `/api/camera_proxy_stream/${encodeURIComponent(entity)}`,
      { method: "GET", timeout: 10000 },
    );
    const upstream = transport.request(options, (cameraRes) => {
      if (cameraRes.statusCode < 200 || cameraRes.statusCode >= 300) {
        res.writeHead(502, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            error: `HA camera stream HTTP ${cameraRes.statusCode}`,
          }),
        );
        cameraRes.resume();
        return;
      }
      tap=stopped?{push(){},close(){}}:observation.open(entity,source,cameraRes.headers["content-type"]);
      cameraRes.on("data",chunk=>tap.push(chunk));
      cameraRes.on("end",closeTap);cameraRes.on("close",closeTap);cameraRes.on("aborted",closeTap);
      res.writeHead(200, {
        "Content-Type":
          cameraRes.headers["content-type"] || "multipart/x-mixed-replace",
        "Cache-Control": "no-cache, no-store, must-revalidate",
        Pragma: "no-cache",
        "X-Accel-Buffering": "no",
        Connection: "close",
      });
      try {
        res.flushHeaders();
      } catch (e) {}
      cameraRes.pipe(res);
      cameraRes.on("error", () => {
        closeTap();
        try {
          res.end();
        } catch (e) {}
      });
    });
    cameraUpstreams.add(upstream);
    upstream.on("close", () => {cameraUpstreams.delete(upstream);closeTap()});
    const close = () => {
      closeTap();
      try {
        upstream.destroy();
      } catch (e) {}
    };
    res.on("close", close);
    upstream.on("timeout", () =>
      upstream.destroy(new Error("HA camera stream timeout")),
    );
    upstream.on("error", (e) => {
      closeTap();
      if (!res.headersSent)
        res.writeHead(502, { "Content-Type": "application/json" });
      try {
        res.end(JSON.stringify({ error: "ha_camera_stream_unavailable" }));
      } catch (_) {}
    });
    upstream.end();
  }
  return { buildHaRequest, haRequest, haBinaryRequest, proxyHaCameraStream, resetHaTransport,
    readHaCameraFrame:entity=>observation.read(entity),
    haCameraStreamStatus:entity=>observation.status(entity),
    resetHaCameraFrames:()=>observation.reset(),
  };
}
module.exports = { createHaClient };
