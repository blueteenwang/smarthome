const { lightingOptions } = require("../lighting-options");

/** lighting HTTP endpoints. Dependencies are supplied by the application composition root. */
function createLightingRoutes({
  HomeState,
  LightingObservation,
  LightingRecords,
  SpatialRegistry,
  definitionService,
}) {
  return [
    ...(definitionService ? [{
      name: "retired lighting workbench writers",
      matches: (req, path) => req.method === "POST" && ["/api/lighting/observe", "/api/lighting/feedback"].includes(path),
      async handle(req, res) {
        res.writeHead(410, { "Content-Type": "application/json", "Cache-Control": "no-store" });
        res.end(JSON.stringify({ error: "请在统一自动化中查看运行，并在账号中反馈实际照顾体验", automationsUrl: "/#automations", feedbackUrl: "/account#care-experience", deviceAction: false }));
      },
    }] : []),
    {
      name: "GET /api/lighting/readiness",
      matches: (req, pathname) =>
        pathname === "/api/lighting/readiness" && req.method === "GET",
      async handle(req, res, parsedUrl) {
        if (req.account?.role !== "admin" || !req.account.memberId) {
          res.writeHead(403);
          return res.end(
            JSON.stringify({ error: "请使用关联成员身份的本地管理员账号" }),
          );
        }
        const result = await LightingObservation.inspect({
          snapshot: HomeState.snapshot(),
          user: req.account,
          spaceId: parsedUrl.query.spaceId,
          entityId: parsedUrl.query.entityId,
          useMyPreference: parsedUrl.query.useMyPreference === "true",
        });
        res.writeHead(200, {
          "Content-Type": "application/json",
          "Cache-Control": "no-store",
        });
        return res.end(JSON.stringify(result));
      },
    },
    {
      name: "GET /api/lighting/review",
      matches: (req, pathname) =>
        pathname === "/api/lighting/review" && req.method === "GET",
      async handle(req, res, parsedUrl) {
        const pathname = parsedUrl.pathname;

        if (req.account?.role !== "admin" || !req.account.memberId) {
          res.writeHead(403);
          return res.end(
            JSON.stringify({ error: "请使用关联成员身份的本地管理员账号" }),
          );
        }
        const days = parsedUrl.query.days === undefined ? 7 : Number(parsedUrl.query.days);
        const spaceId = parsedUrl.query.spaceId;
        if ((parsedUrl.query.days !== undefined && typeof parsedUrl.query.days !== 'string') || ![1, 7, 30].includes(days) || (spaceId !== undefined && (typeof spaceId !== 'string' || spaceId.length > 200))) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ error: '请选择最近1、7或30天及有效空间' }));
        }
        try {
          const report = LightingRecords.review(req.account.memberId, { days, spaceId });
          res.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" });
          return res.end(JSON.stringify(report));
        } catch {
          res.writeHead(503, { "Content-Type": "application/json", "Cache-Control": "no-store" });
          return res.end(JSON.stringify({ error: "照明记录暂不可用，请稍后重试" }));
        }
      },
    },
    {
      name: "GET /api/lighting/history",
      matches: (req, pathname) =>
        pathname === "/api/lighting/history" && req.method === "GET",
      async handle(req, res, parsedUrl) {
        const pathname = parsedUrl.pathname;

        if (req.account?.role !== "admin" || !req.account.memberId) {
          res.writeHead(403);
          return res.end(
            JSON.stringify({ error: "请使用关联成员身份的本地管理员账号" }),
          );
        }
        try {
          const observations = LightingRecords.history(req.account.memberId);
          res.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" });
          return res.end(JSON.stringify({ observations }));
        } catch {
          res.writeHead(503, { "Content-Type": "application/json", "Cache-Control": "no-store" });
          return res.end(JSON.stringify({ error: "照明记录暂不可用，请稍后重试" }));
        }
      },
    },
    {
      name: "POST /api/lighting/feedback",
      matches: (req, pathname) =>
        pathname === "/api/lighting/feedback" && req.method === "POST",
      async handle(req, res, parsedUrl) {
        const pathname = parsedUrl.pathname;

        if (req.account?.role !== "admin" || !req.account.memberId) {
          res.writeHead(403);
          return res.end(
            JSON.stringify({ error: "请使用关联成员身份的本地管理员账号" }),
          );
        }
        try {
          let size = 0;
          const chunks = [];
          for await (const chunk of req) {
            size += chunk.length;
            if (size > 4096) throw Error("body_too_large");
            chunks.push(chunk);
          }
          const input = JSON.parse(Buffer.concat(chunks).toString("utf8"));
          const result = LightingRecords.feedback({
            memberId: req.account.memberId,
            observationId: input.observationId,
            verdict: input.verdict,
          });
          res.writeHead(200, {
            "Content-Type": "application/json",
            "Cache-Control": "no-store",
          });
          return res.end(
            JSON.stringify({
              ok: true,
              result,
              preferenceChanged: false,
              deviceAction: false,
            }),
          );
        } catch (error) {
          const unavailable = error.code === "LIGHTING_PREVIEW_STORE_UNAVAILABLE";
          res.writeHead(unavailable ? 503 : 400, { "Content-Type": "application/json", "Cache-Control": "no-store" });
          return res.end(JSON.stringify({ error: unavailable ? "照明记录暂不可用，请稍后重试" : "反馈无效或记录已过期" }));
        }
      },
    },
    {
      name: "GET /api/lighting/options",
      matches: (req, pathname) =>
        pathname === "/api/lighting/options" && req.method === "GET",
      async handle(req, res, parsedUrl) {
        const pathname = parsedUrl.pathname;

        if (req.account?.role !== "admin") {
          res.writeHead(403);
          return res.end(JSON.stringify({ error: "admin_required" }));
        }
        const spaces = lightingOptions(
          HomeState.snapshot(),
          (device) =>
            SpatialRegistry.resolve({
              entity_id: device.entityId,
              attributes: device.attributes,
            })?.id,
        );
        res.writeHead(200, {
          "Content-Type": "application/json",
          "Cache-Control": "no-store",
        });
        return res.end(
          JSON.stringify({ spaces, mode: "observe", executionEnabled: false }),
        );
      },
    },
    {
      name: "POST /api/lighting/observe",
      matches: (req, pathname) =>
        pathname === "/api/lighting/observe" && req.method === "POST",
      async handle(req, res, parsedUrl) {
        const pathname = parsedUrl.pathname;

        let size = 0;
        const chunks = [];
        try {
          if (req.account?.role !== "admin" || !req.account.memberId) {
            res.writeHead(403);
            return res.end(JSON.stringify({ error: "admin_required" }));
          }
          for await (const chunk of req) {
            size += chunk.length;
            if (size > 4096) throw Error("body_too_large");
            chunks.push(chunk);
          }
          const input = JSON.parse(Buffer.concat(chunks).toString("utf8"));
          const result = await LightingObservation.observe({
            snapshot: HomeState.snapshot(),
            user: req.account,
            spaceId: input.spaceId,
            entityId: input.entityId,
            useMyPreference: input.useMyPreference === true,
          });
          res.writeHead(200, {
            "Content-Type": "application/json",
            "Cache-Control": "no-store",
          });
          return res.end(JSON.stringify(result));
        } catch (error) {
          const unavailable = error.code === "LIGHTING_PREVIEW_STORE_UNAVAILABLE";
          res.writeHead(unavailable ? 503 : 400, { "Content-Type": "application/json", "Cache-Control": "no-store" });
          return res.end(
            JSON.stringify({
              error: unavailable ? "照明记录暂不可用，请稍后重试" : "观察失败：请检查空间灯具绑定、个人记忆连接与偏好",
            }),
          );
        }
      },
    },
  ];
}

module.exports = { createLightingRoutes };
