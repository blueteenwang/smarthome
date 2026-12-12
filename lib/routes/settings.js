const url = require("node:url");
const { visionFailure } = require("../services/vision-errors");
const { writeJsonAtomic } = require("../atomic-json");
const { applySettingsPatch } = require("../settings-patch");
const { testHaConnection } = require("../ha-connection-test");
const { createAdminRecheck } = require("../admin-recheck");
const { createHaReconnectRoute } = require('./ha-reconnect');

/** settings HTTP endpoints. Dependencies are supplied by the application composition root. */
function createSettingsRoutes({
  CONFIG_PATH,
  MediaHub,
  SECURITY,
  config,
  restartApplication,
  accounts, onHaConnectionChanged = () => {}, beforeHaConnectionChanged, write = writeJsonAtomic,
  testHa = testHaConnection,
  resetHaTransport, reconnectHa,
}) {
  const recheckTestAdmin = createAdminRecheck({accounts, security: SECURITY});
  return [
    createHaReconnectRoute({accounts,security:SECURITY,config,resetTransport:resetHaTransport,reconnect:reconnectHa,probe:testHa}),
    {
      name: "POST /api/system/restart",
      matches: (req, pathname) =>
        pathname === "/api/system/restart" && req.method === "POST",
      async handle(req, res, parsedUrl) {
        const pathname = parsedUrl.pathname;

        res.writeHead(202, {
          "Content-Type": "application/json",
          Connection: "close",
        });
        res.end(
          JSON.stringify({ ok: true, message: "知家正在释放资源并重启" }),
        );
        setTimeout(() => restartApplication(), 120);
        return;
      },
    },
    {
      name: "GET /api/settings",
      matches: (req, pathname) =>
        pathname === "/api/settings" && req.method === "GET",
      async handle(req, res, parsedUrl) {
        const pathname = parsedUrl.pathname;

        const ai = config.ai || {};
        const ha = config.homeAssistant || {};
        const apiKey = ai.apiKey || "";
        const haToken = ha.token || "";
        // mask sensitive: show first 6 + last 4
        const mask = (s) =>
          s && s.length > 12
            ? `${s.slice(0, 6)}${"*".repeat(Math.min(s.length - 10, 24))}${s.slice(-4)}`
            : s
              ? "***"
              : "";
        res.writeHead(200, { "Content-Type": "application/json" });
        return res.end(
          JSON.stringify({
            llm: {
              baseUrl: ai.baseUrl || "",
              apiKeyMasked: mask(apiKey),
              hasApiKey: !!apiKey,
              visionModel: ai.model || "",
              commandModel: ai.commandModel || "",
              deployment: ai.deployment || "auto",
              qaModel: config.voice?.qa?.model || "",
              asrModel: config.voiceControl?.asrModel || "",
              audioModel: config.audio?.model || "qwen-omni-turbo",
              analysisIntervalSec: ai.analysisIntervalSec || 60,
            },
            homeAssistant: {
              url: ha.url || "",
              tokenMasked: mask(haToken),
              hasToken: !!haToken,
            },
            camera: {
              previewFps: Math.max(
                2,
                Math.min(config.camera?.streamFps || 10, 22),
              ),
              previewWidth: Math.min(config.camera?.streamWidth || 960, 960),
            },
            availableModels: {
              vision: [
                "qwen3-vl-235b-a22b-instruct",
                "qwen3-vl-plus",
                "qwen-vl-max",
                "qwen-vl-plus",
              ],
              command: ["qwen3-max", "qwen-max", "qwen-plus", "qwen-turbo"],
              qa: ["qwen-turbo", "qwen-plus", "qwen3-omni-flash"],
              asr: ["qwen3-omni-flash", "qwen-omni-turbo"],
              audio: ["qwen-omni-turbo", "qwen3-omni-flash"],
            },
            pricing: config.llmPricing || {},
          }),
        );
      },
    },
    {
      name: "PUT /api/settings",
      matches: (req, pathname) =>
        pathname === "/api/settings" && req.method === "PUT",
      async handle(req, res, parsedUrl) {
        const send = (status, body) => {
          res.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" });
          res.end(JSON.stringify(body));
        };
        if (req.account?.role !== "admin") return send(403, { error: "仅管理员可修改连接设置" });
        let grantsInvalidated = false;
        let affectedAutomationCount = 0;
        const grantFeedback = () => ({ affectedAutomationCount, grantsInvalidated });
        const authorizationNotice = () => !grantsInvalidated ? "" : affectedAutomationCount === null
          ? "相关自动化许可可能已失效，请核对并重新授权"
          : `${affectedAutomationCount}项自动化已暂停执行，需重新授权`;
        try {
          let size = 0; const chunks = [];
          for await (const chunk of req) {
            size += chunk.length;
            if (size > 64 * 1024) return send(413, { error: "提交内容过大" });
            chunks.push(chunk);
          }
          const actor = accounts?.session(req);
          if (actor?.role !== "admin" || actor.id !== req.account.id) return send(401, { error: "账号会话已变化，请重新登录" });
          const patch = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
          const next = applySettingsPatch(config, patch);
          const haChanged = JSON.stringify(next.homeAssistant) !== JSON.stringify(config.homeAssistant);
          const previewChanged = next.camera?.streamFps !== config.camera?.streamFps;
          if (haChanged) {
            if (typeof beforeHaConnectionChanged !== 'function' || beforeHaConnectionChanged.constructor.name === 'AsyncFunction') throw Error('HA source authorization guard unavailable');
            // A legacy or failed guard can have side effects without returning an
            // exact count. Only the actual changed-definition array proves zero.
            grantsInvalidated = true;
            affectedAutomationCount = null;
            const result = beforeHaConnectionChanged(next.homeAssistant);
            if (result?.then) { result.catch?.(() => {}); throw Error('HA source authorization guard failed'); }
            if (result === false) throw Error('HA source authorization guard failed');
            if (Array.isArray(result)) {
              affectedAutomationCount = result.length;
              grantsInvalidated = affectedAutomationCount > 0;
            }
          }
          write(CONFIG_PATH, next);
          Object.assign(config, next);
          let connectionRefreshFailed = false;
          if (haChanged) {
            try { onHaConnectionChanged(); } catch { connectionRefreshFailed = true; }
          }
          let previewRefreshFailed = false;
          if (previewChanged) { try { MediaHub.restart("preview FPS changed"); } catch { previewRefreshFailed = true; } }
          const messages = [haChanged ? "设置已保存，正在重新核对HA设备归属" : "设置已保存，连接与模型配置已生效"];
          if (connectionRefreshFailed) messages.push("HA实时连接尚未恢复，请检查家庭连接");
          if (previewRefreshFailed) messages.push("摄像头预览尚未恢复，请重新打开画面");
          if (grantsInvalidated) messages.push(authorizationNotice());
          return send(200, { ok: true, saved: true, sourceChanged: haChanged, connectionRefreshFailed, previewRefreshFailed, ...grantFeedback(),
            message: messages.join("；") });
        } catch (error) {
          const status = error.status || (error instanceof SyntaxError ? 400 : 503);
          const message = status === 400 ? "设置未保存，请核对设置内容与连接地址" : "设置未保存，请检查存储后重试";
          return send(status, { saved: false, error: grantsInvalidated ? `${message}；${authorizationNotice()}` : message, ...grantFeedback() });
        }
      },
    },
    {
      name: "POST /api/settings/test/ha",
      matches: (req, pathname) =>
        pathname === "/api/settings/test/ha" && req.method === "POST",
      async handle(req, res, parsedUrl) {
        const send = (status, body) => { res.writeHead(status, {"Content-Type": "application/json", "Cache-Control": "no-store"}); res.end(JSON.stringify(body)); };
        if (req.account?.role !== 'admin') return send(403, {ok: false, error: '仅管理员可测试家庭连接'});
        const principal = Object.freeze({id: req.account.id, role: req.account.role});
        if (!recheckTestAdmin(req, principal)) return send(401, {ok: false, error: '账号会话已变化，请重新登录'});
        try {
          let size = 0; const chunks = [];
          for await (const chunk of req) {
            size += Buffer.byteLength(chunk);
            if (size > 64 * 1024) return send(413, {ok: false, code: 'HA_INVALID_INPUT', error: '连接测试参数过大'});
            chunks.push(Buffer.from(chunk));
          }
          if (!recheckTestAdmin(req, principal)) return send(401, {ok: false, error: '账号会话已变化，请重新登录'});
          let input;
          try { input = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'); }
          catch { return send(400, {ok: false, code: 'HA_INVALID_INPUT', error: '连接测试参数无效'}); }
          const result = await testHa(input, config.homeAssistant || {});
          if (!recheckTestAdmin(req, principal)) return send(401, {ok: false, error: '账号会话已变化，请重新登录'});
          return send(['HA_INVALID_INPUT','HA_INVALID_TOKEN','HA_INVALID_URL','HA_MISSING_URL','HA_MISSING_TOKEN'].includes(result.code) ? 400 : 200, result);
        } catch {
          return send(400, {ok: false, code: 'HA_INVALID_INPUT', error: '连接测试请求未完成，请重试'});
        }
      },
    },
    {
      name: "POST /api/settings/test/llm",
      matches: (req, pathname) =>
        pathname === "/api/settings/test/llm" && req.method === "POST",
      async handle(req, res, parsedUrl) {
        const pathname = parsedUrl.pathname;

        let body = "";
        req.on("data", (c) => (body += c));
        req.on("end", async () => {
          try {
            const p = JSON.parse(body || "{}");
            const baseUrl = (p.baseUrl || config.ai?.baseUrl || "").trim();
            const apiKey =
              p.apiKey && !p.apiKey.includes("*")
                ? p.apiKey
                : config.ai?.apiKey;
            const model = (
              p.model ||
              config.ai?.commandModel ||
              "qwen-turbo"
            ).trim();
            if (!baseUrl || !apiKey) {
              res.writeHead(400, { "Content-Type": "application/json" });
              return res.end(
                JSON.stringify({ ok: false, error: "baseUrl 或 apiKey 为空" }),
              );
            }
            // baseUrl 通常以 /chat/completions 结尾；若没有则补
            const endpoint = /\/chat\/completions$/.test(baseUrl)
              ? baseUrl
              : `${baseUrl.replace(/\/$/, "")}/chat/completions`;
            const t0 = Date.now();
            const resp = await fetch(endpoint, {
              method: "POST",
              headers: {
                Authorization: `Bearer ${apiKey}`,
                "Content-Type": "application/json",
              },
              body: JSON.stringify({
                model,
                messages: [{ role: "user", content: '回复"ok"' }],
                max_tokens: 4,
              }),
              signal: AbortSignal.timeout(8000),
            });
            const elapsed = Date.now() - t0;
            const text = await resp.text();
            if (!resp.ok) {
              res.writeHead(200, { "Content-Type": "application/json" });
              return res.end(
                JSON.stringify({
                  ok: false,
                  status: resp.status,
                  elapsed,
                  error: visionFailure({ statusCode: resp.status }).message,
                }),
              );
            }
            let parsed;
            try {
              parsed = JSON.parse(text);
            } catch {}
            const reply = parsed?.choices?.[0]?.message?.content || "";
            const usage = parsed?.usage || {};
            res.writeHead(200, { "Content-Type": "application/json" });
            res.end(
              JSON.stringify({
                ok: true,
                elapsed,
                model,
                reply: reply.slice(0, 50),
                usage,
              }),
            );
          } catch (e) {
            res.writeHead(200, { "Content-Type": "application/json" });
            res.end(
              JSON.stringify({ ok: false, error: e.message || String(e) }),
            );
          }
        });
        return;
      },
    },
    {
      name: "GET /api/prompts",
      matches: (req, pathname) =>
        pathname === "/api/prompts" && req.method === "GET",
      async handle(req, res, parsedUrl) {
        const pathname = parsedUrl.pathname;

        res.writeHead(200, { "Content-Type": "application/json" });
        return res.end(
          JSON.stringify({
            analysisPrompt: config.ai?.analysisPrompt || "",
            transcribePrompt: config.audio?.transcribePrompt || "",
            asrPrompt: config.voiceControl?.asrPrompt || "",
            qaSystemPrompt: config.voice?.qa?.systemPrompt || "",
            qaFallbackText: config.voice?.qa?.fallbackText || "",
          }),
        );
      },
    },
    {
      name: "PUT /api/prompts",
      matches: (req, pathname) =>
        pathname === "/api/prompts" && req.method === "PUT",
      async handle(req, res, parsedUrl) {
        const pathname = parsedUrl.pathname;

        let body = "";
        req.on("data", (c) => (body += c));
        req.on("end", () => {
          try {
            const patch = JSON.parse(body || "{}");
            if (typeof patch.analysisPrompt === "string") {
              config.ai = config.ai || {};
              config.ai.analysisPrompt = patch.analysisPrompt;
            }
            if (typeof patch.transcribePrompt === "string") {
              config.audio = config.audio || {};
              config.audio.transcribePrompt = patch.transcribePrompt;
            }
            if (typeof patch.asrPrompt === "string") {
              config.voiceControl = config.voiceControl || {};
              config.voiceControl.asrPrompt = patch.asrPrompt;
            }
            if (typeof patch.qaSystemPrompt === "string") {
              config.voice = config.voice || {};
              config.voice.qa = config.voice.qa || {};
              config.voice.qa.systemPrompt = patch.qaSystemPrompt;
            }
            if (typeof patch.qaFallbackText === "string") {
              config.voice = config.voice || {};
              config.voice.qa = config.voice.qa || {};
              config.voice.qa.fallbackText = patch.qaFallbackText;
            }
            try {
              writeJsonAtomic(CONFIG_PATH, config);
            } catch (e) {
              console.error("[Prompts] persist failed:", e.message);
            }
            res.writeHead(200, { "Content-Type": "application/json" });
            res.end(
              JSON.stringify({
                ok: true,
                analysisPrompt: config.ai?.analysisPrompt || "",
                transcribePrompt: config.audio?.transcribePrompt || "",
                asrPrompt: config.voiceControl?.asrPrompt || "",
                qaSystemPrompt: config.voice?.qa?.systemPrompt || "",
                qaFallbackText: config.voice?.qa?.fallbackText || "",
              }),
            );
          } catch (e) {
            res.writeHead(400, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ error: e.message }));
          }
        });
        return;
      },
    },
    {
      name: "ANY /api/config",
      matches: (req, pathname) => pathname === "/api/config",
      async handle(req, res, parsedUrl) {
        const pathname = parsedUrl.pathname;

        const safeConfig = {
          camera: { captureIntervalSec: config.camera.captureIntervalSec },
          ai: {
            analysisIntervalSec: config.ai.analysisIntervalSec,
            model: config.ai.model,
          },
          audio: {
            enabled: config.audio?.enabled === true,
            captureIntervalSec: config.audio?.captureIntervalSec || 15,
          },
          server: { port: config.server.port, host: SECURITY.host },
          rooms: config.rooms || [],
        };
        res.writeHead(200, { "Content-Type": "application/json" });
        return res.end(JSON.stringify(safeConfig));
      },
    },
  ];
}

module.exports = { createSettingsRoutes };
