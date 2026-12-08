const { writeJsonAtomic } = require("../atomic-json");

/** voice HTTP endpoints. Dependencies are supplied by the application composition root. */
function createVoiceRoutes({
  CONFIG_PATH,
  VoicePipeline,
  getAudioTranscripts,
  captureAll,
  config,
  notifyXiaoai,
  transcribeAudio,
}) {
  return [
    {
      name: "GET /api/xiaoai/config",
      matches: (req, pathname) =>
        pathname === "/api/xiaoai/config" && req.method === "GET",
      async handle(req, res, parsedUrl) {
        const pathname = parsedUrl.pathname;

        const cfg = config.xiaoai || {};
        res.writeHead(200, { "Content-Type": "application/json" });
        return res.end(
          JSON.stringify({
            enabled: cfg.enabled !== false,
            defaultSpeaker: cfg.defaultSpeaker || null,
            speakers: cfg.speakers || [],
            triggerOn: cfg.triggerOn || {
              nlCommand: true,
              ruleTrigger: true,
              aiSuggestion: false,
            },
            fallbackToLocalSay: !!cfg.fallbackToLocalSay,
            maxLength: cfg.maxLength || 200,
          }),
        );
      },
    },
    {
      name: "POST /api/xiaoai/config",
      matches: (req, pathname) =>
        pathname === "/api/xiaoai/config" && req.method === "POST",
      async handle(req, res, parsedUrl) {
        const pathname = parsedUrl.pathname;

        let body = "";
        req.on("data", (chunk) => (body += chunk));
        req.on("end", () => {
          try {
            const patch = JSON.parse(body || "{}");
            if (!config.xiaoai) config.xiaoai = {};
            if (typeof patch.enabled === "boolean")
              config.xiaoai.enabled = patch.enabled;
            if (typeof patch.defaultSpeaker === "string")
              config.xiaoai.defaultSpeaker = patch.defaultSpeaker;
            if (patch.triggerOn && typeof patch.triggerOn === "object") {
              config.xiaoai.triggerOn = {
                ...(config.xiaoai.triggerOn || {}),
                ...patch.triggerOn,
              };
            }
            if (typeof patch.fallbackToLocalSay === "boolean")
              config.xiaoai.fallbackToLocalSay = patch.fallbackToLocalSay;
            // Persist to config.json
            try {
              writeJsonAtomic(CONFIG_PATH, config);
            } catch (e) {
              console.error("[Xiaoai] persist config failed:", e.message);
            }
            res.writeHead(200, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ ok: true, xiaoai: config.xiaoai }));
          } catch (e) {
            res.writeHead(400, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ ok: false, error: e.message }));
          }
        });
        return;
      },
    },
    {
      name: "POST /api/xiaoai/speak",
      matches: (req, pathname) =>
        pathname === "/api/xiaoai/speak" && req.method === "POST",
      async handle(req, res, parsedUrl) {
        const pathname = parsedUrl.pathname;

        let body = "";
        req.on("data", (chunk) => (body += chunk));
        req.on("end", async () => {
          try {
            const { message, speaker } = JSON.parse(body || "{}");
            // A manual test is an explicit one-off action. It must remain usable
            // while automatic Xiaoai broadcasts are disabled or not yet saved.
            const result = await notifyXiaoai(message, speaker, {
              ignoreEnabled: true,
            });
            res.writeHead(result.ok ? 200 : 400, {
              "Content-Type": "application/json",
            });
            res.end(JSON.stringify(result));
          } catch (e) {
            res.writeHead(500, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ ok: false, error: e.message }));
          }
        });
        return;
      },
    },
    {
      name: "ANY /api/audio/transcripts",
      matches: (req, pathname) => pathname === "/api/audio/transcripts",
      async handle(req, res, parsedUrl) {
        const pathname = parsedUrl.pathname;

        res.writeHead(200, { "Content-Type": "application/json" });
        return res.end(JSON.stringify({ transcripts: getAudioTranscripts() }));
      },
    },
    {
      name: "POST /api/audio/capture",
      matches: (req, pathname) =>
        pathname === "/api/audio/capture" && req.method === "POST",
      async handle(req, res, parsedUrl) {
        const pathname = parsedUrl.pathname;

        if (config.audio?.enabled !== true) {
          res.writeHead(409, { "Content-Type": "application/json" });
          return res.end(JSON.stringify({ error: "音频分析未明确启用，未录音或上传" }));
        }
        res.writeHead(200, { "Content-Type": "application/json" });
        captureAll().then((result) => {
          if (result?.audio && config.audio?.enabled === true) {
            setTimeout(() => { if (config.audio?.enabled === true) transcribeAudio().catch(() => {}); }, 500);
          }
        }).catch(() => {});
        return res.end(JSON.stringify({ started: true }));
      },
    },
    {
      name: "ANY /api/voice/status",
      matches: (req, pathname) => pathname === "/api/voice/status",
      async handle(req, res, parsedUrl) {
        const pathname = parsedUrl.pathname;

        res.writeHead(200, { "Content-Type": "application/json" });
        return res.end(JSON.stringify(VoicePipeline.status()));
      },
    },
    {
      name: "GET /api/voice/source",
      matches: (req, pathname) =>
        pathname === "/api/voice/source" && req.method === "GET",
      async handle(req, res, parsedUrl) {
        const pathname = parsedUrl.pathname;

        res.writeHead(200, { "Content-Type": "application/json" });
        return res.end(
          JSON.stringify({
            audioSource: VoicePipeline.audioSource,
            options: ["rtsp", "local"],
          }),
        );
      },
    },
    {
      name: "POST /api/voice/source",
      matches: (req, pathname) =>
        pathname === "/api/voice/source" && req.method === "POST",
      async handle(req, res, parsedUrl) {
        const pathname = parsedUrl.pathname;

        let body = "";
        req.on("data", (c) => (body += c));
        req.on("end", () => {
          try {
            const { source } = JSON.parse(body);
            const result = VoicePipeline.switchSource(source);
            res.writeHead(200, { "Content-Type": "application/json" });
            res.end(JSON.stringify(result));
          } catch (e) {
            res.writeHead(400, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ ok: false, error: e.message }));
          }
        });
        return;
      },
    },
    {
      name: "POST /api/voice/start",
      matches: (req, pathname) =>
        pathname === "/api/voice/start" && req.method === "POST",
      async handle(req, res, parsedUrl) {
        const pathname = parsedUrl.pathname;

        const previous = config.voiceControl;
        config.voiceControl = { ...previous, enabled: true };
        try { writeJsonAtomic(CONFIG_PATH, config); }
        catch {
          config.voiceControl = previous;
          res.writeHead(503, { "Content-Type": "application/json" });
          return res.end(JSON.stringify({ ok: false, error: "语音启用设置未保存，未启动采集" }));
        }
        const ok = VoicePipeline.start();
        res.writeHead(200, { "Content-Type": "application/json" });
        return res.end(JSON.stringify({ ok, status: VoicePipeline.status() }));
      },
    },
    {
      name: "POST /api/voice/stop",
      matches: (req, pathname) =>
        pathname === "/api/voice/stop" && req.method === "POST",
      async handle(req, res, parsedUrl) {
        const pathname = parsedUrl.pathname;

        if (config.voiceControl) config.voiceControl.enabled = false;
        const ok = VoicePipeline.stop();
        try { writeJsonAtomic(CONFIG_PATH, config); }
        catch {
          res.writeHead(503, { "Content-Type": "application/json" });
          return res.end(JSON.stringify({ ok: false, stopped: true, persisted: false,
            error: "当前语音采集已停止，但停用设置未保存；请修复存储后再次停用，重启前务必确认" }));
        }
        res.writeHead(200, { "Content-Type": "application/json" });
        return res.end(JSON.stringify({ ok, status: VoicePipeline.status() }));
      },
    },
    {
      name: "ANY /api/voice/events",
      matches: (req, pathname) => pathname === "/api/voice/events",
      async handle(req, res, parsedUrl) {
        const pathname = parsedUrl.pathname;

        res.writeHead(200, {
          "Content-Type": "text/event-stream",
          "Cache-Control": "no-cache, no-store, must-revalidate",
          Connection: "keep-alive",
          "X-Accel-Buffering": "no",
        });
        // Send current status snapshot first
        res.write(
          `data: ${JSON.stringify({ type: "state", state: VoicePipeline.state, ts: Date.now() })}\n\n`,
        );
        VoicePipeline.sseClients.add(res);
        const heartbeat = setInterval(() => {
          try {
            res.write(`: hb ${Date.now()}\n\n`);
          } catch (e) {}
        }, 15000);
        const cleanup = () => {
          clearInterval(heartbeat);
          VoicePipeline.sseClients.delete(res);
        };
        req.on("close", cleanup);
        req.on("end", cleanup);
        return; // long-lived
      },
    },
    {
      name: "GET /api/voice/config",
      matches: (req, pathname) =>
        pathname === "/api/voice/config" && req.method === "GET",
      async handle(req, res, parsedUrl) {
        const pathname = parsedUrl.pathname;

        res.writeHead(200, { "Content-Type": "application/json" });
        return res.end(JSON.stringify(config.voiceControl || {}));
      },
    },
    {
      name: "POST /api/voice/config",
      matches: (req, pathname) =>
        pathname === "/api/voice/config" && req.method === "POST",
      async handle(req, res, parsedUrl) {
        const pathname = parsedUrl.pathname;

        let body = "";
        req.on("data", (c) => (body += c));
        req.on("end", () => {
          try {
            const patch = JSON.parse(body || "{}");
            if (
              patch.output?.mode &&
              !["follow", "local", "xiaoai", "silent"].includes(
                patch.output.mode,
              )
            ) {
              throw new Error("invalid voice output mode");
            }
            config.voiceControl = { ...(config.voiceControl || {}), ...patch };
            // Persist to disk (best-effort)
            try {
              writeJsonAtomic(CONFIG_PATH, config);
            } catch (e) {
              console.error("[Voice] config persist failed:", e.message);
            }
            res.writeHead(200, { "Content-Type": "application/json" });
            res.end(
              JSON.stringify({ ok: true, voiceControl: config.voiceControl }),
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
      name: "GET /api/voice/qa/config",
      matches: (req, pathname) =>
        pathname === "/api/voice/qa/config" && req.method === "GET",
      async handle(req, res, parsedUrl) {
        const pathname = parsedUrl.pathname;

        const qa = config.voice?.qa || {};
        res.writeHead(200, { "Content-Type": "application/json" });
        return res.end(
          JSON.stringify({
            enabled: qa.enabled !== false,
            model: qa.model || "qwen-turbo",
            maxTokens: qa.maxTokens || 80,
            timeoutMs: qa.timeoutMs || 8000,
            systemPrompt: qa.systemPrompt || "",
            fallbackText: qa.fallbackText || "",
          }),
        );
      },
    },
    {
      name: "POST /api/voice/qa/config",
      matches: (req, pathname) =>
        pathname === "/api/voice/qa/config" && req.method === "POST",
      async handle(req, res, parsedUrl) {
        const pathname = parsedUrl.pathname;

        let body = "";
        req.on("data", (c) => (body += c));
        req.on("end", () => {
          try {
            const patch = JSON.parse(body || "{}");
            if (!config.voice) config.voice = {};
            if (!config.voice.qa) config.voice.qa = {};
            if (typeof patch.enabled === "boolean")
              config.voice.qa.enabled = patch.enabled;
            if (typeof patch.model === "string")
              config.voice.qa.model = patch.model;
            if (typeof patch.maxTokens === "number")
              config.voice.qa.maxTokens = patch.maxTokens;
            if (typeof patch.timeoutMs === "number")
              config.voice.qa.timeoutMs = patch.timeoutMs;
            if (typeof patch.systemPrompt === "string")
              config.voice.qa.systemPrompt = patch.systemPrompt;
            if (typeof patch.fallbackText === "string")
              config.voice.qa.fallbackText = patch.fallbackText;
            try {
              writeJsonAtomic(CONFIG_PATH, config);
            } catch (e) {
              console.error("[QA] config persist failed:", e.message);
            }
            res.writeHead(200, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ ok: true, qa: config.voice.qa }));
          } catch (e) {
            res.writeHead(400, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ error: e.message }));
          }
        });
        return;
      },
    },
  ];
}

module.exports = { createVoiceRoutes };
