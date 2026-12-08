const https = require("node:https");
const { resolveVoiceOutput } = require("../voice-output-router");

function createSpeech({
  TokenUsage,
  config,
  haRequest,
  spawn,
  getVoicePipeline,
}) {
  // ============ TTS (Text-to-Speech for local mode) ============
  // Uses macOS `say` with a lifecycle guard so playback is never transcribed as input.
  function permitted(options = {}) {
    try { return options.guard?.() !== false; } catch { return false; }
  }
  function ttsSpeak(text, options = {}) {
    if (!text || !permitted(options)) return null;
    const cfg = config.voiceControl?.tts || {};
    if (cfg.enabled === false) return null;
    const voice = cfg.voice || "Tingting";
    const rate = cfg.rate || 200; // words per minute
    // Sanitize text for shell (remove quotes and newlines)
    const safe = text.replace(/["'`\n\r\\$]/g, " ").slice(0, 200);
    getVoicePipeline().echoGuard.begin();
    const child = spawn("say", ["-v", voice, "-r", String(rate), safe], {
      stdio: "ignore",
    });
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      getVoicePipeline().echoGuard.end(
        Date.now(),
        config.voiceControl?.output?.echoGuardMs ?? 500,
      );
    };
    child.on("error", (e) => {
      console.error("[TTS] say error:", e.message);
      finish();
    });
    child.on("exit", finish);
    console.log(`[TTS] Speaking: "${safe.slice(0, 40)}..."`);
    return child;
  }

  // ============ Xiaoai Speaker (broadcast via Mi Home notify entity) ============
  // Routes a short text reply to a Xiaomi smart speaker / display via HA notify.send_message.
  /**
   * Sends text to a configured Xiaoai notify entity.
   * Manual diagnostics may bypass the automation master switch so a founder can
   * verify the selected speaker before saving or enabling automatic broadcasts.
   */
  async function notifyXiaoai(text, speakerEntityId, options = {}) {
    if (!text) return { ok: false, reason: "empty" };
    if (!permitted(options)) return { ok: false, reason: "revoked" };
    const cfg = config.xiaoai || {};
    if (cfg.enabled === false && !options.ignoreEnabled)
      return { ok: false, reason: "disabled" };
    const target = speakerEntityId || cfg.defaultSpeaker;
    if (!target) return { ok: false, reason: "no_target" };
    const maxLen = cfg.maxLength || 200;
    const safe = String(text)
      .replace(/[\r\n\t]+/g, " ")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, maxLen);
    if (!safe) return { ok: false, reason: "empty_after_sanitize" };
    try {
      if (!permitted(options)) return { ok: false, reason: "revoked" };
      await haRequest("POST", "/api/services/notify/send_message", {
        entity_id: target,
        message: safe,
      });
      const shortName = target.replace(/^notify\./, "").slice(0, 40);
      console.log(`[Xiaoai] → ${shortName}: "${safe.slice(0, 60)}"`);
      return { ok: true, target, message: safe };
    } catch (e) {
      console.error(`[Xiaoai] send failed (${target}):`, e.message);
      if (cfg.fallbackToLocalSay && permitted(options)) ttsSpeak(text, options);
      return { ok: false, reason: "ha_error", error: e.message };
    }
  }

  // Detect "broadcast" intent — user wants Xiaoai to literally speak some text.
  // Examples:
  //   "小爱同学说『离电视远一点』" → broadcast "离电视远一点"
  //   "让小爱告诉孩子吃饭了"        → broadcast "孩子吃饭了"
  //   "小爱播放语音『XXX』"         → broadcast "XXX"
  //   "帮我广播：注意安全"          → broadcast "注意安全"
  // Returns { matched: bool, text: string, reason: string }.
  function tryBroadcastIntent(command) {
    if (!command) return { matched: false };
    const txt = String(command).trim();
    if (!txt) return { matched: false };

    // Pattern A: 触发词 + 各种引号包裹的内容（最高优先级，最准确）
    // 触发词 tolerant 到 ASR 错字：小爱同X / 小爱 / 让小爱 / 帮我...
    const quoteRe =
      /(?:小爱(?:同[学这]?)?|让小爱|帮(?:我|忙))[^「『""'']{0,12}(?:说|告诉|播放|广播|播报|提醒|讲|喊)[^「『""'']{0,8}[「『""'']([^」』""'']{2,80})[」』""'']/;
    const qm = txt.match(quoteRe);
    if (qm && qm[1]) {
      return { matched: true, text: qm[1].trim(), reason: "quoted" };
    }

    // Pattern B: 触发词后面直接接内容（无引号），需要明确的"播报型"触发词避免误触
    // 必须以触发词开头或紧贴"小爱说"等
    const directRe =
      /^(?:小爱(?:同[学这]?)?\s*(?:说|告诉|播放语音|广播|播报|讲|喊)[:：，,\s]*|让小爱(?:说|告诉|播放|广播|播报|讲|喊)[:：，,\s]*|帮(?:我|忙)(?:说|告诉|广播|播报|喊)[:：，,\s]*)(.{2,80})$/;
    const dm = txt.match(directRe);
    if (dm && dm[1]) {
      let content = dm[1].trim();
      // Strip leading "一句『话』:" patterns
      content = content
        .replace(/^[一这那]?[句段段话内容][:：,，\s]*/, "")
        .trim();
      if (content.length >= 2) {
        return { matched: true, text: content, reason: "direct" };
      }
    }

    return { matched: false };
  }

  // Unified single-destination reply router. Explicit broadcast requests still
  // target Xiaoai; ordinary browser text input remains text-only in follow mode.
  function speakReply(text, eventType, options = {}) {
    if (!text || !permitted(options)) return options.awaitCompletion ? Promise.resolve({ ok: false, reason: "revoked", route: "silent" }) : "silent";
    const xiaoai = config.xiaoai || {};
    const eventEnabled = eventType
      ? xiaoai.triggerOn?.[eventType] !== false
      : true;
    const route = resolveVoiceOutput({
      mode: config.voiceControl?.output?.mode || "follow",
      origin: options.origin || "web",
      audioSource:
        getVoicePipeline()?.audioSource ||
        config.voiceControl?.audioSource ||
        "rtsp",
      eventEnabled,
      xiaoaiEnabled: xiaoai.enabled !== false,
      localEnabled: config.voiceControl?.tts?.enabled !== false,
    });
    if (route === "xiaoai") {
      const request = notifyXiaoai(text, undefined, options);
      if (options.awaitCompletion) return request.then(result => ({ ...result, route }));
      request.catch(() => {});
    } else if (route === "local") {
      const child = ttsSpeak(text, options);
      if (options.awaitCompletion) return Promise.resolve({ ok: Boolean(child), verified: false, route });
    }
    return options.awaitCompletion ? Promise.resolve({ ok: false, reason: "disabled", route }) : route;
  }

  // PCM (s16le) → WAV (RIFF) Buffer
  function pcmToWav(pcm, sampleRate, channels) {
    const byteRate = sampleRate * channels * 2;
    const blockAlign = channels * 2;
    const dataSize = pcm.length;
    const header = Buffer.alloc(44);
    header.write("RIFF", 0);
    header.writeUInt32LE(36 + dataSize, 4);
    header.write("WAVE", 8);
    header.write("fmt ", 12);
    header.writeUInt32LE(16, 16); // PCM chunk size
    header.writeUInt16LE(1, 20); // PCM format
    header.writeUInt16LE(channels, 22);
    header.writeUInt32LE(sampleRate, 24);
    header.writeUInt32LE(byteRate, 28);
    header.writeUInt16LE(blockAlign, 32);
    header.writeUInt16LE(16, 34); // bits per sample
    header.write("data", 36);
    header.writeUInt32LE(dataSize, 40);
    return Buffer.concat([header, pcm]);
  }

  // One-shot ASR via DashScope qwen-omni-turbo (multimodal-generation endpoint)
  function asrTranscribe(wavBuffer, kind) {
    return new Promise((resolve, reject) => {
      const audioBase64 = wavBuffer.toString("base64");
      const cfg = config.voiceControl;
      const model = cfg?.asrModel || "qwen-omni-turbo";
      const usageType =
        kind === "partial" ? "voice_asr_partial" : "voice_asr_final";
      const prompt =
        cfg?.asrPrompt ||
        "请逐字精准转写这段中文家庭语音指令的内容。只输出转写文本，不要加任何解释、标点或前缀。如果是噪音或无意义声音，输出空字符串。";

      const payload = JSON.stringify({
        model,
        input: {
          messages: [
            {
              role: "user",
              content: [
                { audio: `data:audio/wav;base64,${audioBase64}` },
                { text: prompt },
              ],
            },
          ],
        },
        parameters: { result_format: "message" },
      });

      const options = {
        hostname: "dashscope.aliyuncs.com",
        path: "/api/v1/services/aigc/multimodal-generation/generation",
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${config.ai.apiKey}`,
          "Content-Length": Buffer.byteLength(payload),
        },
      };

      const timer = setTimeout(
        () => {
          try {
            req.destroy(new Error("ASR timeout"));
          } catch (e) {}
          reject(new Error("ASR timeout"));
        },
        (config.voiceControl?.responseTimeoutSec || 10) * 1000,
      );

      const req = https.request(options, (res) => {
        let data = "";
        res.on("data", (c) => (data += c));
        res.on("end", () => {
          clearTimeout(timer);
          try {
            const r = JSON.parse(data);
            TokenUsage.recordFromResponse(model, usageType, r, { deployment: "remote", statusCode: res.statusCode });
            // Two response shapes possible across qwen-omni versions
            const msg = r.output?.choices?.[0]?.message?.content;
            let text = "";
            if (typeof msg === "string") text = msg;
            else if (Array.isArray(msg))
              text = msg
                .map((p) => p.text || "")
                .join("")
                .trim();
            else if (r.output?.text) text = r.output.text;
            // Strip common ASR noise
            text = (text || "").replace(/^["「『]|["」』。.\s]+$/g, "").trim();
            resolve(text);
          } catch (e) {
            reject(new Error("ASR parse failed: " + data.slice(0, 200)));
          }
        });
      });
      req.on("error", (e) => {
        clearTimeout(timer);
        reject(e);
      });
      req.write(payload);
      req.end();
    });
  }

  // Wake word matcher with multi-alias support and lenient prefix
  function matchWakeWord(text, wakeWords) {
    if (!text || !wakeWords?.length) return { matched: false };
    const normalizeWakeText = (value) =>
      value
        .toLowerCase()
        .replace(/诺娃|诺瓦/g, "nova")
        .replace(/\s+/g, "")
        .replace(/[，。、,.!?！？]/g, "");
    const normalized = normalizeWakeText(text);
    for (const w of wakeWords) {
      const wn = normalizeWakeText(w);
      // Prefix or near-prefix (allow 1 char before)
      const idx = normalized.indexOf(wn);
      if (idx >= 0 && idx <= 2) {
        const remainder = normalized.slice(idx + wn.length);
        return { matched: true, wakeWord: w, remainder };
      }
    }
    return { matched: false };
  }

  // Detect whether an utterance looks like a smart-home command without a wake word.
  // Three signals — any one matches => true:
  //   1. Action verb prefix (打开/关闭/开/关/调亮/打开/把/让/帮我/请...)
  //   2. State-feeling descriptors (太亮/太暗/太热/太冷/有点冷/不够亮...)
  //   3. Device + state keyword (灯+开/关，空调+温度，窗帘+开/关...)
  function looksLikeCommand(text) {
    if (!text) return false;
    const t = text.replace(/\s+/g, "").replace(/[，。、,.!?！？]/g, "");
    if (t.length < 3 || t.length > 40) return false;

    // 1) Action verb prefix
    const verbPrefix =
      /^(打开|关闭|关掉|开启|关上|开|关|调亮|调暗|调高|调低|调到|设置|设定|切换|启动|停止|播放|暂停|把|让|帮我|帮忙|请|麻烦|你能|你可以|能不能|可不可以|来|给我)/;
    if (verbPrefix.test(t)) return true;

    // 2) State-feeling descriptors (implies wanting an adjustment)
    const stateDescriptor =
      /(太亮|太暗|太黑|太热|太冷|太吵|太响|有点冷|有点热|有点暗|有点亮|不够亮|不够暗|凉快|暖和|刺眼|看不清)[了的吗呀啊]?/;
    if (stateDescriptor.test(t)) return true;

    // 3) Device noun + action context
    const deviceWords =
      /(灯|台灯|吊灯|射灯|筒灯|灯光|空调|冷气|暖气|风扇|窗帘|纱帘|电视|音响|扫地机|加湿器|插座|开关|空气净化器|净化器)/;
    const actionContext =
      /(打开|关闭|关掉|开|关|调|开下|关下|来|启动|停|开起来|关起来|开了|关了|开吧|关吧)/;
    if (deviceWords.test(t) && actionContext.test(t)) return true;

    return false;
  }

  return {
    ttsSpeak,
    notifyXiaoai,
    tryBroadcastIntent,
    speakReply,
    pcmToWav,
    asrTranscribe,
    matchWakeWord,
    looksLikeCommand,
  };
}
module.exports = { createSpeech };
