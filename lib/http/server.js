const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const url = require("node:url");
const { corsOrigin, authenticateRequest } = require("../security-boundary");
const { handleAccountRequest } = require("../account-routes");

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript",
  ".mjs": "application/javascript",
  ".css": "text/css",
  ".json": "application/json",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".svg": "image/svg+xml",
};

/** Transport and authentication boundary. Business routes never create listeners. */
function createHttpServer({
  root,
  version,
  accounts: AccountsStore,
  security: SECURITY,
  dispatchRoutes,
  reviewPreference,
  requestMemory,
}) {
  return http.createServer(async (req, res) => {
    const parsedUrl = url.parse(req.url, true);
    const pathname = parsedUrl.pathname;
    if (pathname === "/healthz" && req.method === "GET") {
      res.writeHead(200, { "Content-Type": "application/json" });
      return res.end(JSON.stringify({ status: "ok", version: version }));
    }

    // Never reflect arbitrary web origins into HomeSense's privileged household API.
    const allowedOrigin = corsOrigin(req, SECURITY);
    if (allowedOrigin) {
      res.setHeader("Access-Control-Allow-Origin", allowedOrigin);
      res.setHeader("Vary", "Origin");
    }
    res.setHeader(
      "Access-Control-Allow-Methods",
      "GET, POST, PUT, DELETE, OPTIONS",
    );
    res.setHeader(
      "Access-Control-Allow-Headers",
      "Content-Type, Authorization",
    );

    if (req.method === "OPTIONS") {
      if (req.headers.origin && !allowedOrigin) {
        res.writeHead(403, { "Content-Type": "application/json" });
        return res.end(JSON.stringify({ error: "不允许的请求来源" }));
      }
      res.writeHead(204);
      return res.end();
    }

    if (
      await handleAccountRequest(req, res, {
        accounts: AccountsStore,
        security: SECURITY,
        pathname,
        reviewPreference,
        requestMemory,
        root: root,
      })
    )
      return;

    // A LAN-bound HomeSense protects the UI, camera media and APIs together. Basic
    // auth gives browsers a native credential flow; Bearer remains available to
    // integrations. Localhost keeps the existing zero-configuration experience.
    if (!AccountsStore.enabled && !authenticateRequest(req, SECURITY)) {
      res.writeHead(401, {
        "Content-Type": "application/json",
        "Cache-Control": "no-store",
        "WWW-Authenticate": 'Basic realm="HomeSense", charset="UTF-8"',
      });
      return res.end(JSON.stringify({ error: "需要知家 访问令牌" }));
    }

    try {
      if (await dispatchRoutes(req, res, parsedUrl)) return;

      // === Static Files ===
      let filePath = pathname === "/" ? "/index-world.html" : pathname;
      filePath = path.join(root, filePath);

      if (fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
        const ext = path.extname(filePath);
        const contentType = MIME_TYPES[ext] || "application/octet-stream";
        const content = fs.readFileSync(filePath);
        res.writeHead(200, { "Content-Type": contentType });
        return res.end(content);
      }

      res.writeHead(404);
      res.end("Not Found");
    } catch (e) {
      console.error("[Server] Error:", e.message);
      if (res.headersSent) { res.destroy(); return; }
      const status=Number.isInteger(e.status)&&e.status>=400&&e.status<=599?e.status:500;
      res.writeHead(status, { "Content-Type": "application/json", "Cache-Control":"no-store" });
      res.end(JSON.stringify({ error: e.message }));
    }
  });
}
module.exports = { createHttpServer };
