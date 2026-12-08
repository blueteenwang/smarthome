const { readSharedMemory } = require("../memory-client");

/** insights HTTP endpoints. Dependencies are supplied by the application composition root. */
function createInsightsRoutes({
  MemoryEngine,
  TokenUsage,
  analyzeSnapshot,
  getLastAnalysis,
  visionSseClients,
}) {
  return [
    {
      name: "ANY /api/analysis",
      matches: (req, pathname) => pathname === "/api/analysis",
      async handle(req, res, parsedUrl) {
        const pathname = parsedUrl.pathname;

        res.writeHead(200, { "Content-Type": "application/json" });
        return res.end(JSON.stringify(getLastAnalysis()));
      },
    },
    {
      name: "ANY /api/analysis/events",
      matches: (req, pathname) => pathname === "/api/analysis/events",
      async handle(req, res, parsedUrl) {
        const pathname = parsedUrl.pathname;

        res.writeHead(200, {
          "Content-Type": "text/event-stream",
          "Cache-Control": "no-cache, no-store",
          Connection: "keep-alive",
          "X-Accel-Buffering": "no",
        });
        try {
          res.flushHeaders();
        } catch {}
        visionSseClients.add(res);
        res.write(
          `data: ${JSON.stringify({ type: "connected", analysis: getLastAnalysis(), timestamp: Date.now() })}\n\n`,
        );
        const heartbeat = setInterval(() => {
          try {
            res.write(": heartbeat\n\n");
          } catch {}
        }, 20000);
        req.on("close", () => {
          clearInterval(heartbeat);
          visionSseClients.delete(res);
        });
        return;
      },
    },
    {
      name: "GET /api/memory",
      matches: (req, pathname) =>
        pathname === "/api/memory" && req.method === "GET",
      async handle(req, res, parsedUrl) {
        const pathname = parsedUrl.pathname;

        res.writeHead(200, { "Content-Type": "application/json" });
        MemoryEngine.load();
        return res.end(JSON.stringify(MemoryEngine.summary()));
      },
    },
    {
      name: "GET /api/memory/shared",
      matches: (req, pathname) =>
        pathname === "/api/memory/shared" && req.method === "GET",
      async handle(req, res, parsedUrl) {
        const pathname = parsedUrl.pathname;

        const result = await readSharedMemory({
          baseUrl: process.env.HOMESENSE_MEMORY_URL,
          token: process.env.HOMESENSE_MEMORY_TOKEN,
        });
        res.writeHead(200, {
          "Content-Type": "application/json",
          "Cache-Control": "no-store",
        });
        return res.end(JSON.stringify(result));
      },
    },
    {
      name: "GET /api/memory/export",
      matches: (req, pathname) => pathname === "/api/memory/export" && req.method === "GET",
      async handle(req, res) {
        if (req.account?.role !== "admin") {
          res.writeHead(403, { "Content-Type": "application/json", "Cache-Control": "no-store" });
          return res.end(JSON.stringify({ error: "仅管理员可导出旧版家庭记录" }));
        }
        let data;
        try { MemoryEngine.load(); data = MemoryEngine.export(); }
        catch (error) {
          if (error.code !== "legacy_memory_unavailable") throw error;
          res.writeHead(503, { "Content-Type": "application/json", "Cache-Control": "no-store" });
          return res.end(JSON.stringify({ error: error.code, message: error.message }));
        }
        res.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store", "Content-Disposition": 'attachment; filename="legacy-memory.json"' });
        return res.end(JSON.stringify({ format: "homesense-legacy-memory", readOnly: true, data }));
      },
    },
    {
      name: "retired memory feedback writes",
      matches: (req, pathname) =>
        (pathname === "/api/memory/feedback" && req.method === "POST") ||
        (pathname.startsWith("/api/memory/feedback/") && req.method === "DELETE"),
      async handle(req, res) {
        res.writeHead(410, { "Content-Type": "application/json", "Cache-Control": "no-store" });
        return res.end(JSON.stringify({ error: "legacy_memory_read_only", message: "旧版家庭反馈已只读。长期设置请前往本人偏好；本次结果请前往账号中的“照顾体验”反馈，并核对运行编号。", preferencesUrl: "/preferences", historyUrl: "/#automations/history", feedbackUrl: "/account#care-experience", exportUrl: "/api/memory/export" }));
      },
    },
    {
      name: "POST /api/analyze",
      matches: (req, pathname) =>
        pathname === "/api/analyze" && req.method === "POST",
      async handle(req, res, parsedUrl) {
        const pathname = parsedUrl.pathname;

        const result = await analyzeSnapshot();
        res.writeHead(200, { "Content-Type": "application/json" });
        return res.end(JSON.stringify(result));
      },
    },
  ];
}

module.exports = { createInsightsRoutes };
