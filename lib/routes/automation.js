const { createAutomationControlRoutes } = require("./automation-control");
const { attachDeviceGuard } = require("../rule-policy");
const { bindRuleTarget } = require("../rule-policy");
const { createAutomationHistoryReader } = require("../automation-history");
const { compileRuleIntent } = require("../rule-policy");

/** automation HTTP endpoints. Dependencies are supplied by the application composition root. */
function createAutomationRoutes({ AutomationEngine, HomeState, AutomationRuntime, definitionService, getEntity, getFeedbackUrl, authorizeAdmin }) {
  const readAutomationHistory = createAutomationHistoryReader();
  return [
    ...(definitionService ? [{
      name: "retired automation definition writers",
      matches: (req, path) => ((path === "/api/rules" && req.method === "POST") || (path.startsWith("/api/rules/") && ["PUT", "DELETE"].includes(req.method)) || (path === "/api/automation/toggle" && req.method === "POST")),
      async handle(req, res) {
        res.writeHead(410, { "Content-Type": "application/json", "Cache-Control": "no-store" });
        res.end(JSON.stringify({ error: "请在统一自动化中管理，旧写入口已退出", automationsUrl: "/#automations", deviceAction: false }));
      },
    }] : []),
    ...(AutomationRuntime ? createAutomationControlRoutes({ AutomationRuntime, getEntity, authorizeAdmin }) : []),
    {
      name: "GET /api/automation/timeline",
      matches: (req, pathname) =>
        pathname === "/api/automation/timeline" && req.method === "GET",
      async handle(req, res, parsedUrl) {
        const pathname = parsedUrl.pathname;

        try {
          // Flush only pending events. A history read must not rewrite state.json.
          if (HomeState.ledger && HomeState.pendingEvents?.length) {
            HomeState.ledger.appendEvents(HomeState.pendingEvents);
            HomeState.pendingEvents = [];
          }
          const result = readAutomationHistory({
            records: AutomationRuntime?.records(), ledger: HomeState.ledger,
            events: HomeState.events || HomeState.recentEvents({ limit: 500 }),
            activities: AutomationEngine.history || [],
            limit: parsedUrl.query.limit === undefined ? 50 : Number(parsedUrl.query.limit),
            before: parsedUrl.query.before,
            definitionId: parsedUrl.query.definitionId,
          });
          if (getFeedbackUrl) for (const item of result.timeline) {
            if (item.kind !== "lighting") continue;
            try { const link = getFeedbackUrl(req.account, item.runId || item.id); if (link) item.feedbackUrl = link; }
            catch { item.feedbackUnavailable = true; }
          }
          res.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" });
          return res.end(JSON.stringify(result));
        } catch (error) {
          res.writeHead(error.statusCode || 503, { "Content-Type": "application/json", "Cache-Control": "no-store" });
          return res.end(JSON.stringify({ error: error.statusCode === 400 ? error.message : '运行记录暂不可用，请稍后重试' }));
        }
      },
    },
    {
      name: "POST /api/rules/compile",
      matches: (req, pathname) =>
        pathname === "/api/rules/compile" && req.method === "POST",
      async handle(req, res, parsedUrl) {
        const pathname = parsedUrl.pathname;

        let body = "";
        req.on("data", (chunk) => {
          body += chunk;
          if (body.length > 64 * 1024) req.destroy();
        });
        req.on("end", () => {
          try {
            const { intent } = JSON.parse(body || "{}");
            const draft = attachDeviceGuard(
              compileRuleIntent(intent),
              HomeState.snapshot(),
            );
            res.writeHead(200, { "Content-Type": "application/json" });
            res.end(
              JSON.stringify({ draft, saved: false, deviceAction: false }),
            );
          } catch (error) {
            res.writeHead(400, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ error: error.message }));
          }
        });
        return;
      },
    },
    {
      name: "GET /api/rules",
      matches: (req, pathname) =>
        pathname === "/api/rules" && req.method === "GET",
      async handle(req, res, parsedUrl) {
        const pathname = parsedUrl.pathname;

        res.writeHead(200, { "Content-Type": "application/json" });
        return res.end(
          JSON.stringify({
            enabled: AutomationEngine.enabled,
            rules: AutomationEngine.rules,
            defaultCooldownSec: AutomationEngine.defaultCooldown,
          }),
        );
      },
    },
    {
      name: "POST /api/rules",
      matches: (req, pathname) =>
        pathname === "/api/rules" && req.method === "POST",
      async handle(req, res, parsedUrl) {
        const pathname = parsedUrl.pathname;

        let body = "";
        req.on("data", (c) => (body += c));
        req.on("end", () => {
          try {
            let rule = JSON.parse(body || "{}");
            if (rule.policy) {
              const snapshot = HomeState.snapshot();
              rule = attachDeviceGuard(rule, snapshot);
              if (rule.targetEntityId) {
                const allowedTargets = rule.explanation?.targetCandidates || [];
                if (
                  !allowedTargets.some(
                    (candidate) => candidate.entityId === rule.targetEntityId,
                  )
                ) {
                  throw new Error("所选设备不属于该动作的候选目标");
                }
                rule = bindRuleTarget(rule, rule.targetEntityId, snapshot);
              }
            }
            const created = AutomationEngine.add(rule);
            res.writeHead(200, { "Content-Type": "application/json" });
            res.end(JSON.stringify(created));
          } catch (e) {
            res.writeHead(400, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ error: e.message }));
          }
        });
        return;
      },
    },
    {
      name: "PUT /api/rules/",
      matches: (req, pathname) =>
        pathname.startsWith("/api/rules/") && req.method === "PUT",
      async handle(req, res, parsedUrl) {
        const pathname = parsedUrl.pathname;

        const id = pathname.replace("/api/rules/", "").split("/")[0];
        let body = "";
        req.on("data", (c) => (body += c));
        req.on("end", () => {
          try {
            const patch = JSON.parse(body || "{}");
            const updated = AutomationEngine.update(id, patch);
            if (!updated) {
              res.writeHead(404, { "Content-Type": "application/json" });
              return res.end(JSON.stringify({ error: "rule not found" }));
            }
            res.writeHead(200, { "Content-Type": "application/json" });
            res.end(JSON.stringify(updated));
          } catch (e) {
            res.writeHead(400, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ error: e.message }));
          }
        });
        return;
      },
    },
    {
      name: "DELETE /api/rules/",
      matches: (req, pathname) =>
        pathname.startsWith("/api/rules/") && req.method === "DELETE",
      async handle(req, res, parsedUrl) {
        const pathname = parsedUrl.pathname;

        const id = pathname.replace("/api/rules/", "").split("/")[0];
        const ok = AutomationEngine.remove(id);
        res.writeHead(ok ? 200 : 404, { "Content-Type": "application/json" });
        return res.end(JSON.stringify({ success: ok }));
      },
    },
    {
      name: "POST /api/automation/toggle",
      matches: (req, pathname) =>
        pathname === "/api/automation/toggle" && req.method === "POST",
      async handle(req, res, parsedUrl) {
        const pathname = parsedUrl.pathname;

        let body = "";
        req.on("data", (c) => (body += c));
        req.on("end", () => {
          try {
            const { enabled } = JSON.parse(body || "{}");
            AutomationEngine.enabled = !!enabled;
            AutomationEngine.save();
            res.writeHead(200, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ enabled: AutomationEngine.enabled }));
          } catch (e) {
            res.writeHead(400, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ error: e.message }));
          }
        });
        return;
      },
    },
    {
      name: "ANY /api/rules/history",
      matches: (req, pathname) => pathname === "/api/rules/history",
      async handle(req, res, parsedUrl) {
        const pathname = parsedUrl.pathname;

        res.writeHead(200, { "Content-Type": "application/json" });
        return res.end(JSON.stringify({ history: AutomationEngine.history }));
      },
    },
    {
      name: "ANY /api/rules/events",
      matches: (req, pathname) => pathname === "/api/rules/events",
      async handle(req, res, parsedUrl) {
        const pathname = parsedUrl.pathname;

        res.writeHead(200, {
          "Content-Type": "text/event-stream",
          "Cache-Control": "no-cache",
          Connection: "keep-alive",
        });
        res.write(`data: ${JSON.stringify({ type: "connected" })}\n\n`);
        AutomationEngine.sseClients.add(res);
        const hb = setInterval(() => {
          try {
            res.write(": hb\n\n");
          } catch (e) {}
        }, 30000);
        req.on("close", () => {
          clearInterval(hb);
          AutomationEngine.sseClients.delete(res);
        });
        return;
      },
    },
    {
      name: "POST /api/rules/:id/trigger",
      matches: (req, pathname) =>
        pathname.match(/^\/api\/rules\/[^/]+\/trigger$/) &&
        req.method === "POST",
      async handle(req, res, parsedUrl) {
        const pathname = parsedUrl.pathname;

        const id = pathname.split("/")[3];
        const rule = AutomationEngine.rules.find((r) => r.id === id);
        if (!rule) {
          res.writeHead(404, { "Content-Type": "application/json" });
          return res.end(JSON.stringify({ error: "rule not found" }));
        }
        if (!AutomationEngine.mode(rule).canEvaluate) {
          res.writeHead(409, { "Content-Type": "application/json" });
          return res.end(JSON.stringify({ error: "规则已停用或家庭自动化已暂停" }));
        }
        AutomationEngine.trigger(id).catch(() => {});
        res.writeHead(200, { "Content-Type": "application/json" });
        return res.end(JSON.stringify({ triggered: true }));
      },
    },
  ];
}

module.exports = { createAutomationRoutes };
