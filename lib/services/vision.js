const fs = require("node:fs");
const https = require("node:https");
const http = require("node:http");
const { inspectFrame } = require("../frame-quality");
const { visionFailure, captureHealthError } = require("./vision-errors");

function createVision({
  AutomationEngine,
  FaceIdentity,
  HomeState,
  SNAPSHOT_PATH,
  TokenUsage,
  config,
  spawn,
  now = Date.now,
  checkFrameQuality = inspectFrame,
  getCaptureHealth = () => true,
  getSourceKey = () => null,
}) {
  let lastAnalysis = { text: "等待首次分析...", timestamp: 0, suggestions: [] };

  let analysisInFlight = null, spatialEpoch = 0;
  let pendingFrameAt = 0, activeFrameAt = 0, stopped = false, activeRequest = null;
  const agents = { 'http:': new http.Agent({ keepAlive: true, maxSockets: 1 }), 'https:': new https.Agent({ keepAlive: true, maxSockets: 1 }) };
  const performance = { completed: 0, discarded: 0, coalesced: 0, queued: false, last: null };
  function frameTime() { try { return fs.statSync(SNAPSHOT_PATH).mtimeMs; } catch { return 0; } }
  function maxFrameAge() { return Math.max(5000, Math.min(120000, Number(config.ai?.maxFrameAgeMs) || 15000)); }
  let status = { state: "idle", retryable: false, retryAt: null };
  let rejectedFrameAt = 0;
  function assertCaptureHealth() {
    const code = captureHealthError(getCaptureHealth(), now());
    if (code) throw Object.assign(new Error("摄像头暂不可用"), {code});
  }
  let failures = 0, configuration = '';
  function shouldAnalyze({manual=false}={}) {
    if(!manual && config.perception?.enabled===false)return false;
    const signature = JSON.stringify([config.ai?.baseUrl, config.ai?.model, config.ai?.apiKey]);
    if (signature !== configuration) {
      configuration = signature;
      failures = 0;
      status = { state: "idle", retryable: false, retryAt: null };
    }
    // A new frame can recover source/quality failures immediately. Provider
    // rate limits and authentication failures keep their original cooldown.
    if (['source_stalled','source_unavailable','bad_frame','stale_frame'].includes(status.code) && frameTime() > rejectedFrameAt) status.retryAt = null;
    return status.state !== "blocked" && (!status.retryAt || now() >= status.retryAt);
  }

  const visionSseClients = new Set();

  function broadcastVision(event) {
    const enriched = { ...event, timestamp: Date.now() };
    const payload = `data: ${JSON.stringify(enriched)}\n\n`;
    for (const client of visionSseClients) {
      try {
        client.write(payload);
      } catch {
        visionSseClients.delete(client);
      }
    }
  }

  async function analyzeSnapshotOnce({manual=false}={}) {
    const requestedAt = now(), sourceKey = getSourceKey(), signature = configuration, epoch = spatialEpoch;
      if (!fs.existsSync(SNAPSHOT_PATH)) {
        throw Object.assign(new Error("尚无可用画面"), { code: "snapshot_unavailable" });
      }

      const fd = fs.openSync(SNAPSHOT_PATH, "r");
      let frame, frameAt;
      try { frameAt = fs.fstatSync(fd).mtimeMs; frame = fs.readFileSync(fd); }
      finally { fs.closeSync(fd); }
      activeFrameAt = frameAt;
      if (now() - frameAt > maxFrameAge() || frameAt > now() + 1000)
        throw Object.assign(new Error("画面已过期"), { code: "stale_frame" });
      assertCaptureHealth();
      const quality = await checkFrameQuality(frame);
      if (stopped || epoch !== spatialEpoch || (!manual&&config.perception?.enabled===false)) throw Object.assign(new Error("空间上下文已变化"), { code: "superseded" });
      if (!quality?.usable) throw Object.assign(new Error("画面质量不足，等待恢复"), { code: "bad_frame" });
      if (now() - frameAt > maxFrameAge()) throw Object.assign(new Error("画面已过期"), { code: "stale_frame" });
    if(!manual&&config.perception?.enabled===false)throw Object.assign(Error("自动感知已暂停"),{code:"superseded"});
    return new Promise((resolve, reject) => {
      const imageBase64 = frame.toString("base64");
      const basePrompt =
        config.ai.analysisPrompt ||
        `你是一个智能家居AI助手。请分析这张家庭摄像头画面，简洁描述：
1. 当前场景（房间、光线、人物活动）
2. 环境状态（亮度、是否有人、门窗状态）
3. 基于观察给出2-3条智能家居操作建议（如：调整灯光、开关窗帘、调温等）

输出格式要求：
- scene: 一句话描述场景
- status: 环境状态关键词（逗号分隔）
- suggestions: JSON数组，每项包含 action(操作描述) 和 domain(light/cover/climate/switch)
另加 image_quality: {usable: 布尔值, reason: 简短原因}。画面失真、损坏或无法辨认时 usable=false，不猜测空间、人物或活动，不给操作建议。
请用JSON格式回复。`;
      // Identity remains on-device. Legacy feature-print matches are neither
      // calibrated identity proof nor consent to transmit names to a provider.
      const identityPrompt = "\n人物身份由本机独立处理。不得根据外貌猜测姓名，不输出姓名或以身份匹配自动化规则。";
      const prompt =
        basePrompt +
        "\n必须检查画面质量，输出 image_quality: {usable: 布尔值, reason: 简短原因}。失真、损坏或无法辨认时 usable=false，不猜测空间、人物、活动，不返回操作建议。" +
        identityPrompt +
        AutomationEngine.promptFragment("vision") +
        "\n最终只输出一个完整 JSON 对象，将 image_quality 合并到同一个对象中，不能另起第二个 JSON。必须包含 scene(简短字符串)、status(数组)、occupied(布尔值或null)、suggestions(最多2项)、matched_rules(数组)、image_quality({usable:布尔值,reason:简短字符串})。";

      const payload = JSON.stringify({
        model: config.ai.model || "qwen-vl-plus",
        messages: [
          {
            role: "user",
            content: [
              { type: "text", text: prompt },
              {
                type: "image_url",
                image_url: { url: `data:image/jpeg;base64,${imageBase64}` },
              },
            ],
          },
        ],
        max_tokens: 800,
      });

      let apiUrl;
      try {
        apiUrl = new URL(config.ai.baseUrl);
        if (!["http:", "https:"].includes(apiUrl.protocol)) throw Error();
      } catch { return reject(Object.assign(new Error("模型地址无效"), { code: "invalid_configuration" })); }
      const model = config.ai.model || "qwen-vl-plus";
      const usageContext = { endpoint: apiUrl.href, deployment: config.ai.deployment };
      const options = {
        hostname: apiUrl.hostname,
        port: apiUrl.port || (apiUrl.protocol === "https:" ? 443 : 80),
        path: apiUrl.pathname + apiUrl.search,
        method: "POST",
        agent: agents[apiUrl.protocol],
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${config.ai.apiKey}`,
          "Content-Length": Buffer.byteLength(payload),
        },
      };

      const transport = apiUrl.protocol === "https:" ? https : http;
      const modelStartedAt = now();let usageRecorded=false;
      const req = transport.request(options, (res) => {
        res.on("error", reject);
        res.on("aborted", () => reject(new Error("模型响应中断")));
        let data = "";
        res.on("data", (chunk) => (data += chunk));
        res.on("end", () => {
          try {
            let result;
            try { result = JSON.parse(data); } catch { result = {}; }
            if(!usageRecorded){TokenUsage.recordFromResponse(
              model, "vision_analyze", result,
              { ...usageContext, statusCode: res.statusCode, latencyMs: now() - modelStartedAt, frameAgeMs: now() - frameAt },
            );usageRecorded=true;}
            if (res.statusCode < 200 || res.statusCode >= 300)
              throw Object.assign(new Error("模型服务请求失败"), { statusCode: res.statusCode });
            const content = result.choices?.[0]?.message?.content || "";
            if (typeof content !== "string" || !content.trim()) throw Object.assign(new Error("分析内容为空"), { code: "invalid_response" });
            let parsed;
            try {
              const jsonMatch = content.match(/\{[\s\S]*\}/);
              if (jsonMatch) {
                parsed = JSON.parse(jsonMatch[0]);
              }
            } catch (e) {
              parsed = null;
            }

            if (!parsed || typeof parsed.scene !== "string" || !parsed.scene.trim())
              throw Object.assign(new Error("分析结构无效"), { code: "invalid_response" });
            if (!Array.isArray(parsed.status)) parsed.status = typeof parsed.status === "string" ? parsed.status.split(/[,，]/).map(s => s.trim()).filter(Boolean) : [];
            if (!Array.isArray(parsed.suggestions)) parsed.suggestions = [];
            if (stopped || epoch !== spatialEpoch || (!manual&&config.perception?.enabled===false) || getSourceKey() !== sourceKey || configuration !== signature ||
                JSON.stringify([config.ai?.baseUrl, config.ai?.model, config.ai?.apiKey]) !== signature ||
                now() - frameAt > maxFrameAge()) {
              performance.discarded++;
              throw Object.assign(new Error("旧画面分析已丢弃"), { code: "superseded" });
            }
            assertCaptureHealth();
            if (parsed.image_quality?.usable === false ||
                /严重.{0,8}(?:失真|条纹)|画面.{0,12}(?:损坏|无法辨认)/.test(parsed.scene || ""))
              throw Object.assign(new Error("画面质量不足"), { code: "bad_frame" });
            const timing = { frameAt, requestedAt, completedAt: now(), prepareMs: modelStartedAt - requestedAt,
              modelMs: now() - modelStartedAt, totalMs: now() - requestedAt, frameAgeMs: now() - frameAt };
            performance.completed++;
            performance.last = timing;
            failures = 0;
            status = { state: "ready", retryable: false, retryAt: null };
            lastAnalysis = {
              text: content,
              parsed: parsed,
              timestamp: now(),
              frameTimestamp: frameAt,
              timing,
              suggestions: parsed?.suggestions || [],
            };
            HomeState.ingestVision(
              parsed,
              null,
              frameAt,
            );
            broadcastVision({ type: "complete", analysis: lastAnalysis });
            console.log(
              `[AI] Analysis complete: ${parsed?.scene || content.slice(0, 50)}`,
            );
            // Fire automation rules that matched
            AutomationEngine.updateMatches(
              "vision",
              parsed?.matched_rules || [],
              parsed?.scene || content.slice(0, 200),
            );
            resolve(lastAnalysis);
          } catch (e) {
            reject(e);
          }
        });
      });

      activeRequest = req;
      const deadline = setTimeout(() => req.destroy(Object.assign(new Error("视觉分析超时"), { code: "ETIMEDOUT" })), 30000);
      req.once("close", () => clearTimeout(deadline));
      req.setTimeout(30000, () => req.destroy(Object.assign(new Error("视觉分析超时"), { code: "ETIMEDOUT" })));
      req.on("error",error=>{if(!usageRecorded){usageRecorded=true;TokenUsage.recordFromResponse(model,"vision_analyze",null,{...usageContext,statusCode:error.code==="superseded"?499:502,latencyMs:now()-modelStartedAt});}reject(error);});
      req.write(payload);
      req.end();
    });
  }

  function analyzeSnapshot(reason = "manual") {
    const manual=reason==="manual";
    if(!manual&&config.perception?.enabled===false)return Promise.reject(Object.assign(Error("自动感知已暂停"),{code:"PERCEPTION_PAUSED"}));
    if (stopped) return Promise.reject(new Error("视觉分析已停止"));
    if (analysisInFlight) {
      if (reason === "scene-change" && frameTime() > activeFrameAt) {
        pendingFrameAt = frameTime();
        performance.coalesced++;
        performance.queued = true;
      }
      return analysisInFlight;
    }
    if (!shouldAnalyze({manual})) return Promise.reject(Object.assign(new Error(status.message), status));
    status = { state: "analyzing", retryable: false, retryAt: null };
    broadcastVision({ type: "analyzing", reason });
    const epoch = spatialEpoch;
    analysisInFlight = analyzeSnapshotOnce({manual})
      .catch((error) => {
        if (error.code === "superseded" || stopped || epoch !== spatialEpoch) {
          status = { state: "idle", retryable: false, retryAt: null };
          broadcastVision({ type: "discarded", reason: "画面来源已改变或结果已过期" });
          return { ...lastAnalysis, discarded: true };
        }
        const failure = visionFailure(error);
        rejectedFrameAt = frameTime();
        failures++;
        const delay = Math.min(60000, 5000 * 2 ** Math.min(failures - 1, 4));
        status = { ...failure, state: failure.retryable ? "retrying" : "blocked", retryAt: failure.retryable ? now() + delay : null };
        broadcastVision({ type: "error", reason, error: failure.message, status: { ...status } });
        throw Object.assign(new Error(failure.message), status);
      })
      .finally(() => {
        analysisInFlight = null;
        activeRequest = null;
        const queued = pendingFrameAt;
        pendingFrameAt = 0;
        performance.queued = false;
        if (queued && epoch === spatialEpoch && !stopped && shouldAnalyze()) {
          queueMicrotask(() => {
            if (epoch === spatialEpoch && !stopped && shouldAnalyze()) analyzeSnapshot("scene-change").catch(() => {});
          });
        }
      });
    return analysisInFlight;
  }

  function readVisualFingerprint() {
    return new Promise((resolve, reject) => {
      if (!fs.existsSync(SNAPSHOT_PATH))
        return reject(Object.assign(new Error("尚无可用画面"), { code: "snapshot_unavailable" }));
      const ff = spawn(
        "ffmpeg",
        [
          "-hide_banner",
          "-loglevel",
          "error",
          "-i",
          SNAPSHOT_PATH,
          "-vf",
          "scale=16:16",
          "-pix_fmt",
          "gray",
          "-f",
          "rawvideo",
          "pipe:1",
        ],
        { stdio: ["ignore", "pipe", "ignore"] },
      );
      const chunks = [];
      ff.stdout.on("data", (chunk) => chunks.push(chunk));
      ff.on("error", reject);
      ff.on("close", (code) => {
        const pixels = Buffer.concat(chunks);
        if (code !== 0 || pixels.length < 256)
          return reject(new Error("snapshot fingerprint failed"));
        resolve(pixels.subarray(0, 256));
      });
    });
  }

  function visualDifference(previous, next) {
    if (!previous || previous.length !== next.length) return 1;
    let total = 0;
    for (let i = 0; i < next.length; i++)
      total += Math.abs(next[i] - previous[i]);
    return total / (next.length * 255);
  }
  function invalidateSpatialContext() {
    spatialEpoch++;
    pendingFrameAt = 0;
    performance.queued = false;
    lastAnalysis = { text: "空间归属已变化，等待重新分析", timestamp: 0, suggestions: [] };
    status = { state: "idle", retryable: false, retryAt: null };
    activeRequest?.destroy(Object.assign(new Error("空间上下文已变化"), { code: "superseded" }));
  }
  return {
    invalidateSpatialContext,
    cancelPending() { spatialEpoch++;pendingFrameAt=0;performance.queued=false;activeRequest?.destroy(Object.assign(Error("自动感知已暂停"),{code:"superseded"}));broadcastVision({type:"paused"}); },
    shouldAnalyze,
    get busy() { return Boolean(analysisInFlight); },
    start() { stopped = false; },
    stop() { spatialEpoch++; stopped = true; pendingFrameAt = 0; activeRequest?.destroy(); for (const agent of Object.values(agents)) agent.destroy(); },
    analyzeSnapshot,
    readVisualFingerprint,
    visualDifference,
    broadcastVision,
    visionSseClients,
    get lastAnalysis() {
      shouldAnalyze();
      return { ...lastAnalysis, perceptionEnabled:config.perception?.enabled!==false, status: { ...status }, performance: { ...performance }, stale: Boolean(lastAnalysis.frameTimestamp && now() - lastAnalysis.frameTimestamp > maxFrameAge()) };
    },
  };
}
module.exports = { createVision };
