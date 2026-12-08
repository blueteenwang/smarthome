const { AdaptiveVadThreshold } = require("../adaptive-vad");
const { VoiceEchoGuard } = require("../voice-output-router");
const { expandHouseholdFollowUp } = require("../voice-conversation");
const { writeJsonAtomic } = require("../atomic-json");

/** Instance-scoped voice-pipeline; importing this module starts no background work. */
function createVoicePipeline({
  config,
  configPath: CONFIG_PATH,
  media: MediaHub,
  conversation: VoiceConversation,
  commands,
  speech,
  spawn,
  onUtterance = () => {},
  timers = globalThis,
}) {
  const {
    AutomationEngine,
    answerLocalHomeQuestion,
    answerVisualQuestion,
    chitchatLLM,
    executeServiceSafe,
    fuzzyKeywordMatch,
    haRequest,
    looksLikeCommand,
    matchWakeWord,
    naturalizeReply,
    processNLCommand,
    tryBroadcastIntent,
  } = commands;
  const { asrTranscribe, pcmToWav, speakReply } = speech;
  const VoicePipeline = {
    ff: null, // ffmpeg child process
    mediaAudioHandler: null, // subscription callback for shared RTSP ingest
    audioLeftover: Buffer.alloc(0),
    running: false,
    generation: 0,
    restartTimer: null,
    _current(epoch = this.generation) {
      return this.running && config.voiceControl?.enabled === true && config.perception?.enabled!==false && epoch === this.generation;
    },
    _cancelRestart() {
      if (this.restartTimer !== null) timers.clearTimeout(this.restartTimer);
      this.restartTimer = null;
    },
    state: "idle", // idle | listening | recording | asr | parsing | executing
    audioSource: null, // 'rtsp' | 'local' — initialized from config on first start
    sseClients: new Set(),
    // VAD state
    speaking: false,
    speechFrames: 0,
    silenceFrames: 0,
    buffer: [], // pending utterance PCM chunks (Buffer[])
    preRoll: [], // rolling buffer to capture leading 200ms before VAD trigger
    preRollMaxFrames: 0,
    utteranceStartTime: 0,
    // Stats
    startedAt: 0,
    utterancesProcessed: 0,
    lastEvent: null,
    lastError: null,
    wakeArmedUntil: 0, // wake word spoken alone → accept the next utterance briefly
    echoGuard: new VoiceEchoGuard(500),
    adaptiveVad: null,
    currentRms: 0,
    peakRms: 0,
    maxRmsSeen: 0,
    audioFramesReceived: 0,
    lastAudioFrameAt: 0,

    start(source, _isAutoRestart) {
      if (this.running) return false;
      const cfg = config.voiceControl;
      if (cfg?.enabled !== true || config.perception?.enabled===false) return false;
      this._cancelRestart();
      const epoch = ++this.generation;

      // Reset restart counter on user-initiated start (not on auto-restart chain)
      if (!_isAutoRestart) this.restartAttempts = 0;

      // Determine audio source
      if (source) this.audioSource = source;
      else if (!this.audioSource) this.audioSource = cfg.audioSource || "rtsp";
      if (this.audioSource === "rtsp" && MediaHub.audioUnavailable) {
        this.lastError = MediaHub.lastError || "摄像头音轨当前不可用";
        this.broadcast({ type: "error", message: this.lastError });
        return false;
      }
      this.lastError = null;

      // VAD frame size: 100 ms @ 16kHz mono s16le = 1600 samples = 3200 bytes
      this.frameMs = 100;
      this.bytesPerFrame = 16 * 2 * this.frameMs; // 3200
      this.thrOn = cfg.vad?.energyThresholdOn ?? 0.018;
      this.thrOff = cfg.vad?.energyThresholdOff ?? 0.01;
      this.adaptiveVad = new AdaptiveVadThreshold({
        enabled: cfg.vad?.adaptive !== false,
        fixedOn: this.thrOn,
        fixedOff: this.thrOff,
        initialNoiseFloor:
          cfg.vad?.initialNoiseFloor ?? Math.max(0.004, this.thrOff * 0.65),
      });
      this.currentRms = 0;
      this.peakRms = 0;
      this.maxRmsSeen = 0;
      this.audioFramesReceived = 0;
      this.lastAudioFrameAt = 0;
      this.minSpeechFrames = Math.ceil(
        (cfg.vad?.minSpeechMs ?? 300) / this.frameMs,
      );
      this.silenceTimeoutFrames = Math.ceil(
        (cfg.vad?.silenceTimeoutMs ?? 1000) / this.frameMs,
      );
      this.maxUtteranceFrames = Math.ceil(
        (cfg.vad?.maxUtteranceMs ?? 8000) / this.frameMs,
      );
      this.preRollMaxFrames = Math.ceil(
        (cfg.vad?.preRollMs ?? 200) / this.frameMs,
      );
      this.partialIntervalFrames = Math.ceil(
        (cfg.vad?.partialIntervalMs ?? 1500) / this.frameMs,
      );
      this.partialEnabled = cfg.partialAsr !== false;
      this.lastPartialFrameMark = 0;
      this.partialInFlight = false;

      // Preserve frame boundaries across arbitrary stream chunks, regardless of
      // whether PCM comes from the shared RTSP hub or a local ffmpeg process.
      this.audioLeftover = Buffer.alloc(0);
      const consumePcm = (chunk) => {
        if (!this._current(epoch)) return;
        const merged = this.audioLeftover.length
          ? Buffer.concat([this.audioLeftover, chunk])
          : chunk;
        let offset = 0;
        while (merged.length - offset >= this.bytesPerFrame) {
          const frame = merged.subarray(offset, offset + this.bytesPerFrame);
          offset += this.bytesPerFrame;
          this._onFrame(frame, epoch);
        }
        this.audioLeftover = merged.subarray(offset);
      };

      let ffArgs;
      if (this.audioSource === "local") {
        // macOS avfoundation: capture from default audio input device
        const deviceIdx = cfg.localAudioDevice ?? "1"; // "1" = MacBook Pro麦克风
        ffArgs = [
          "-f",
          "avfoundation",
          "-i",
          `:${deviceIdx}`,
          "-f",
          "s16le",
          "-acodec",
          "pcm_s16le",
          "-ar",
          "16000",
          "-ac",
          "1",
          "-fflags",
          "nobuffer",
          "-flush_packets",
          "1",
          "-",
        ];
        this.ff = spawn("ffmpeg", ffArgs, {
          stdio: ["ignore", "pipe", "pipe"],
        });
        this.ff.stdout.on("data", consumePcm);
      } else {
        // Camera audio shares MediaHub's single RTSP connection with homepage
        // video. Keeping the subscription alive across hub restarts prevents a
        // transient camera disconnect from turning voice off.
        this.ff = null;
        this.mediaAudioHandler = consumePcm;
        MediaHub.subscribeAudio(this.mediaAudioHandler);
      }

      this.running = true;
      this.startedAt = Date.now();
      this.state = "listening";
      this.broadcast({
        type: "state",
        state: "listening",
        message: "语音监听已启动",
        audioSource: this.audioSource,
      });
      const pipelineId =
        this.ff?.pid || `media-hub:${MediaHub.ff?.pid || "starting"}`;
      console.log(
        `[Voice] Pipeline started (source=${this.audioSource}, input=${pipelineId}). Wake words: ${cfg.wakeWords.join(", ")}`,
      );

      if (this.ff)
        this.ff.stderr.on("data", (d) => {
          if (epoch !== this.generation) return;
          const s = d.toString();
          // Log more broadly for local source debugging
          if (this.audioSource === "local") {
            const lines = s.trim().split("\n");
            for (const l of lines) {
              if (l && !/^  (lib|config|built)/.test(l))
                console.log("[Voice/ffmpeg/local]", l);
            }
          } else if (
            /error|Error|401|unauthorized|timed out|Connection refused/i.test(s)
          ) {
            console.error("[Voice/ffmpeg]", s.trim().split("\n").pop());
          }
        });

      const currentPid = this.ff?.pid;
      if (this.ff)
        this.ff.on("exit", (code) => {
          // Guard: only handle exit of CURRENT ffmpeg — ignore stale exit from previous instance
          if (epoch !== this.generation || this.ff?.pid !== currentPid) return;
          if (this.videoWatchTimer) {
            clearInterval(this.videoWatchTimer);
            this.videoWatchTimer = null;
          }
          console.log(
            `[Voice] ffmpeg exited (code=${code}, pid=${currentPid})`,
          );
          const stillShouldRun = this._current(epoch);
          this.running = false;
          this.state = "idle";
          if (stillShouldRun && (this.restartAttempts || 0) < 3) {
            // Auto-restart after 5s if pipeline should still be running (max 3 retries — instance-level counter survives across start() calls)
            this.restartAttempts = (this.restartAttempts || 0) + 1;
            const savedSource = this.audioSource; // preserve source across restart
            const attempt = this.restartAttempts;
            console.log(
              `[Voice] Will auto-restart in 5s (attempt ${attempt}/3, source=${savedSource})...`,
            );
            this._cancelRestart();
            this.restartTimer = timers.setTimeout(() => {
              if (epoch !== this.generation) return;
              this.restartTimer = null;
              if (config.voiceControl?.enabled !== true) return;
              if (this.running) return; // user already restarted manually
              if (this.restartAttempts > 3) return;
              console.log(
                `[Voice] Auto-restarting pipeline (attempt ${attempt}/3, source=${savedSource})...`,
              );
              this.start(savedSource, true);
            }, 5000);
            this.restartTimer?.unref?.();
          } else if (stillShouldRun) {
            console.log(
              `[Voice] Auto-restart cap reached (${this.restartAttempts}/3). Giving up. Check RTSP password / mic permissions.`,
            );
            this.broadcast({
              type: "error",
              message: `语音管道连续失败 ${this.restartAttempts} 次，已停止重试。请检查 RTSP 密码或麦克风权限。`,
            });
          }
          this.broadcast({
            type: "state",
            state: "idle",
            message: "语音监听已停止",
          });
        });

      return true;
    },

    stop() {
      const wasActive = this.running || this.restartTimer !== null || Boolean(this.ff || this.mediaAudioHandler);
      this.generation++;
      this._cancelRestart();
      this.wakeArmedUntil = 0;
      this.partialInFlight = false;
      VoiceConversation?.end?.("pipeline-stopped");
      this.running = false;
      this.speaking = false;
      this.buffer = [];
      this.preRoll = [];
      this.audioLeftover = Buffer.alloc(0);
      if (this.mediaAudioHandler) {
        MediaHub.unsubscribeAudio(this.mediaAudioHandler);
        this.mediaAudioHandler = null;
      }
      if (this.videoWatchTimer) {
        clearInterval(this.videoWatchTimer);
        this.videoWatchTimer = null;
      }
      if (this.ff) {
        try {
          this.ff.kill("SIGKILL");
        } catch (e) {}
        this.ff = null;
      }
      this.state = "idle";
      this.broadcast({
        type: "state",
        state: "idle",
        message: "语音监听已关闭",
      });
      console.log("[Voice] Pipeline stopped");
      // Snapshot refresh will auto-resume since VoicePipeline.running becomes false
      return wasActive;
    },

    /** Stop only the shared camera-audio consumer while leaving video alive. */
    onSharedAudioUnavailable(message) {
      if (!this.running || this.audioSource !== "rtsp") return;
      this.generation++;
      this._cancelRestart();
      this.wakeArmedUntil = 0;
      this.partialInFlight = false;
      VoiceConversation?.end?.("audio-unavailable");
      this.running = false;
      this.lastError = message;
      this.state = "idle";
      this.speaking = false;
      this.buffer = [];
      this.preRoll = [];
      if (this.mediaAudioHandler) {
        MediaHub.unsubscribeAudio(this.mediaAudioHandler);
        this.mediaAudioHandler = null;
      }
      this.broadcast({ type: "error", message });
      this.broadcast({ type: "state", state: "idle", message });
      console.error(`[Voice] ${message}`);
    },

    _onFrame(frame, epoch = this.generation) {
      if (!this._current(epoch)) return;
      // Do not feed HomeSense's own local reply back into VAD/ASR. Clear partial
      // utterances as soon as playback starts, then retain a short acoustic tail.
      if (this.echoGuard.shouldSuppress()) {
        this.speaking = false;
        this.speechFrames = 0;
        this.silenceFrames = 0;
        this.buffer = [];
        this.preRoll = [];
        return;
      }
      // Compute RMS energy in [0, 1]
      let sumSq = 0;
      const samples = frame.length / 2;
      for (let i = 0; i < frame.length; i += 2) {
        const s = frame.readInt16LE(i) / 32768;
        sumSq += s * s;
      }
      const rms = Math.sqrt(sumSq / samples);
      this.currentRms = rms;
      this.peakRms = Math.max(rms, this.peakRms * 0.96);
      this.maxRmsSeen = Math.max(this.maxRmsSeen, rms);
      this.audioFramesReceived += 1;
      this.lastAudioFrameAt = Date.now();
      const adaptiveThreshold = this.adaptiveVad?.observe(
        rms,
        this.speaking,
      ) || { on: this.thrOn, off: this.thrOff, noiseFloor: 0 };

      // Maintain pre-roll for capturing leading speech
      this.preRoll.push(frame);
      if (this.preRoll.length > this.preRollMaxFrames) this.preRoll.shift();

      if (!this.speaking) {
        if (rms >= adaptiveThreshold.on) {
          this.speechFrames++;
          if (this.speechFrames >= this.minSpeechFrames) {
            // Speech start confirmed
            this.speaking = true;
            this.silenceFrames = 0;
            this.utteranceStartTime = Date.now();
            // Seed buffer with pre-roll + recent frames
            this.buffer = this.preRoll.slice();
            this.lastPartialFrameMark = 0;
            this.state = "recording";
            this.broadcast({
              type: "state",
              state: "recording",
              message: "正在录音...",
            });
          }
        } else {
          this.speechFrames = 0;
        }
      } else {
        this.buffer.push(frame);
        if (rms < adaptiveThreshold.off) {
          this.silenceFrames++;
          if (this.silenceFrames >= this.silenceTimeoutFrames) {
            this._endUtterance("silence");
          }
        } else {
          this.silenceFrames = 0;
        }
        // Trigger partial ASR every partialIntervalFrames during recording
        if (
          this.partialEnabled &&
          !this.partialInFlight &&
          this.buffer.length - this.lastPartialFrameMark >=
            this.partialIntervalFrames &&
          this.speaking
        ) {
          this.lastPartialFrameMark = this.buffer.length;
          this._runPartialAsr(Buffer.concat(this.buffer));
        }
        // Hard cap on utterance length
        if (this.buffer.length >= this.maxUtteranceFrames) {
          this._endUtterance("max_duration");
        }
      }
    },

    _runPartialAsr(pcm) {
      const epoch = this.generation;
      if (!this._current(epoch)) return;
      this.partialInFlight = true;
      const wav = pcmToWav(pcm);
      asrTranscribe(wav, "partial")
        .then((text) => {
          if (!this._current(epoch)) return;
          this.partialInFlight = false;
          // Partial ASR is a remote request and often returns just after a short
          // utterance has ended. Keep it visible while final ASR is running instead
          // of silently dropping the only subtitle the user could have seen.
          if (text && (this.speaking || this.state === "asr")) {
            this.broadcast({ type: "partial", text });
          }
        })
        .catch((err) => {
          if (!this._current(epoch)) return;
          this.partialInFlight = false;
          // Suppress partial errors — final ASR will retry
        });
    },

    _endUtterance(reason) {
      const epoch = this.generation;
      if (!this._current(epoch) || !this.speaking) return;
      const frames = this.buffer.length;
      const durationMs = frames * this.frameMs;
      this.speaking = false;
      this.speechFrames = 0;
      this.silenceFrames = 0;
      const utterancePcm = Buffer.concat(this.buffer);
      this.buffer = [];

      if (durationMs < 500) {
        this.state = "listening";
        this.broadcast({
          type: "state",
          state: "listening",
          message: "继续监听...",
        });
        return; // Too short to be a real command
      }

      console.log(`[Voice] Utterance captured: ${durationMs}ms (${reason})`);
      this.utterancesProcessed++;
      Promise.resolve().then(() => this._current(epoch) && onUtterance(pcmToWav(utterancePcm))).catch(() => {});
      this._processUtterance(utterancePcm, epoch).catch((err) => {
        if (!this._current(epoch)) return;
        console.error("[Voice] Process error:", err.message);
        this.broadcast({ type: "error", message: err.message });
        this.state = "listening";
        this.broadcast({
          type: "state",
          state: "listening",
          message: "继续监听...",
        });
      });
    },

    async _processUtterance(pcm, epoch = this.generation) {
      const current = () => this._current(epoch);
      const guard = () => {
        if (!current()) throw Object.assign(Error("语音监听已关闭或已更换，本次操作已停止"), { code: "VOICE_CONSENT_REVOKED" });
      };
      if (!current()) return;
      // 1. Wrap PCM to WAV
      const wav = pcmToWav(pcm, 16000, 1);
      this.state = "asr";
      this.broadcast({ type: "state", state: "asr", message: "识别中..." });

      // 2. ASR via qwen-omni-turbo
      const text = await asrTranscribe(wav, "final");
      if (!current()) return;
      this.broadcast({ type: "asr", text });
      console.log(`[Voice] ASR: "${text}"`);

      if (!text || text.length < 2) {
        this.state = "listening";
        this.broadcast({
          type: "state",
          state: "listening",
          message: "没听清，继续监听...",
        });
        return;
      }

      // 3. Wake word check
      const cfg = config.voiceControl;
      let wakeMatch = matchWakeWord(text, cfg.wakeWords || []);
      const explicitlyWoken = wakeMatch.matched;
      if (!wakeMatch.matched && Date.now() < this.wakeArmedUntil) {
        wakeMatch = {
          matched: true,
          wakeWord: (cfg.wakeWords || [])[0] || "管家",
          remainder: text,
          followUp: true,
        };
        console.log(`[Voice] Follow-up accepted inside wake window: "${text}"`);
      }
      if (!wakeMatch.matched && VoiceConversation.isActive()) {
        wakeMatch = {
          matched: true,
          wakeWord:
            VoiceConversation.wakeWord || (cfg.wakeWords || [])[0] || "管家",
          remainder: text,
          conversationFollowUp: true,
        };
        console.log(
          `[Voice] Follow-up accepted inside continuous conversation: "${text}"`,
        );
      }
      if (!wakeMatch.matched) {
        this.broadcast({ type: "ignored", text, reason: "no_wake_word" });
        this.state = "listening";
        this.broadcast({
          type: "state",
          state: "listening",
          message: "继续监听...",
        });
        return;
      }

      const spokenCommand = wakeMatch.remainder.trim();
      this.wakeArmedUntil = 0;
      if (explicitlyWoken) VoiceConversation.start(wakeMatch.wakeWord);
      else VoiceConversation.touch();
      this.broadcast({
        type: "wake",
        wakeWord: wakeMatch.wakeWord,
        text,
        command: spokenCommand,
        continuous: VoiceConversation.isActive(),
      });
      console.log(
        `[Voice] Wake matched: "${wakeMatch.wakeWord}", command: "${spokenCommand}", continuous=${VoiceConversation.isActive()}`,
      );

      if (!spokenCommand) {
        // Wake word alone starts a continuous session. The legacy short wake
        // window remains as a fallback when continuous conversation is disabled.
        if (!VoiceConversation.isActive())
          this.wakeArmedUntil = Date.now() + 8000;
        const ack = VoiceConversation.isActive()
          ? "我在，我们可以连续聊。"
          : "我在，请讲。";
        this.broadcast({ type: "reply", text: ack, success: true });
        speakReply(ack, "qaCommand", { origin: "voice", guard: current });
        this.broadcast({
          type: "state",
          state: "listening",
          message: "请说出指令...",
        });
        this.state = "listening";
        return;
      }

      if (
        VoiceConversation.isActive() &&
        VoiceConversation.shouldExit(spokenCommand)
      ) {
        VoiceConversation.end("user_exit");
        const reply = "好的，对话已结束。";
        this.broadcast({
          type: "conversation_end",
          reason: "user_exit",
          reply,
        });
        this.broadcast({ type: "reply", text: reply, success: true });
        speakReply(reply, "qaCommand", { origin: "voice", guard: current });
        this.state = "listening";
        this.broadcast({
          type: "state",
          state: "listening",
          message: "等待唤醒...",
        });
        return;
      }

      // Only factual household questions inherit terse room/time references.
      // Device actions below continue to use the current utterance verbatim.
      const expandedQuestion = expandHouseholdFollowUp(
        spokenCommand,
        VoiceConversation.lastUserText(),
        (config.rooms || []).map((room) => room.name),
      );

      // Household questions are read-only and deterministic. Resolve them before
      // the command model so “今天下午客厅有人吗” can never become a device action.
      const localQuestion = await answerLocalHomeQuestion(expandedQuestion);
      if (!current()) return;
      if (localQuestion) {
        VoiceConversation.addExchange(spokenCommand, localQuestion.reply, {
          source: localQuestion.source,
        });
        this.broadcast({
          type: "qa",
          text,
          command: spokenCommand,
          expandedQuestion,
          reply: localQuestion.reply,
          source: localQuestion.source,
        });
        this.broadcast({
          type: "reply",
          text: localQuestion.reply,
          success: !!localQuestion.ok,
        });
        speakReply(localQuestion.reply, "qaCommand", { origin: "voice", guard: current });
        AutomationEngine.recordActivity({
          name: "家庭历史问答",
          source: "voice",
          command: spokenCommand,
          reply: localQuestion.reply,
          success: !!localQuestion.ok,
        });
        this.state = "listening";
        this.broadcast({
          type: "state",
          state: "listening",
          message: "继续监听...",
        });
        return;
      }

      const visualQuestion = await answerVisualQuestion(spokenCommand);
      if (!current()) return;
      if (visualQuestion) {
        VoiceConversation.addExchange(spokenCommand, visualQuestion.reply, {
          source: visualQuestion.source,
        });
        this.broadcast({
          type: "qa",
          text,
          command: spokenCommand,
          reply: visualQuestion.reply,
          source: visualQuestion.source,
          capturedAt: visualQuestion.capturedAt,
        });
        this.broadcast({
          type: "reply",
          text: visualQuestion.reply,
          success: !!visualQuestion.ok,
        });
        speakReply(visualQuestion.reply, "qaCommand", { origin: "voice", guard: current });
        AutomationEngine.recordActivity({
          name: "视觉问答",
          source: "voice",
          command: spokenCommand,
          reply: visualQuestion.reply,
          success: !!visualQuestion.ok,
        });
        this.state = "listening";
        this.broadcast({
          type: "state",
          state: "listening",
          message: "继续监听...",
        });
        return;
      }

      // 3b. Smart-home semantic gate. If command doesn't look home-related,
      // delegate to QA fallback (general assistant via LLM) when enabled, otherwise ignore.
      if (cfg.semanticGate !== false && !looksLikeCommand(spokenCommand)) {
        const qaEnabled = config.voice?.qa?.enabled !== false;
        if (qaEnabled) {
          console.log(
            `[Voice] Wake matched, non-home command → QA fallback: "${spokenCommand}"`,
          );
          this.state = "parsing";
          this.broadcast({
            type: "state",
            state: "parsing",
            message: `问答模式: ${spokenCommand}`,
          });
          const local = await answerLocalHomeQuestion(expandedQuestion);
          if (!current()) return;
          const qa = local || (await chitchatLLM(spokenCommand, VoiceConversation.messages()));
          if (!current()) return;
          const reply = qa.reply || "抱歉，这个问题我暂时帮不了。";
          VoiceConversation.addExchange(spokenCommand, reply, {
            source: qa.source,
          });
          this.broadcast({
            type: "qa",
            text,
            command: spokenCommand,
            reply,
            source: qa.source,
          });
          this.broadcast({ type: "reply", text: reply, success: !!qa.ok });
          speakReply(reply, "qaCommand", { origin: "voice", guard: current });
          this.state = "listening";
          this.broadcast({
            type: "state",
            state: "listening",
            message: "继续监听...",
          });
          return;
        }
        console.log(
          `[Voice] Wake matched but command unrelated to smart home, ignored: "${spokenCommand}"`,
        );
        this.broadcast({
          type: "ignored",
          text,
          reason: "not_smart_home",
          command: spokenCommand,
        });
        const msg = "这条指令好像跟智能家居无关，已忽略。";
        this.broadcast({ type: "reply", text: msg, success: false });
        speakReply(msg, "qaCommand", { origin: "voice", guard: current });
        this.state = "listening";
        this.broadcast({
          type: "state",
          state: "listening",
          message: "继续监听...",
        });
        return;
      }

      // 4. NL parse + execute via existing pipeline
      // Broadcast intent shortcut — speak literal text via Xiaoai, bypass parser/QA.
      const broadcast = tryBroadcastIntent(spokenCommand);
      if (broadcast.matched) {
        console.log(
          `[Broadcast] (voice) "${spokenCommand}" → speak "${broadcast.text}" (${broadcast.reason})`,
        );
        VoiceConversation.addExchange(spokenCommand, broadcast.text, {
          source: "broadcast",
        });
        this.broadcast({
          type: "parse",
          parse: { understood: true, broadcast: true, reply: broadcast.text },
        });
        speakReply(broadcast.text, "broadcast", { origin: "broadcast", guard: current });
        this.state = "listening";
        this.broadcast({
          type: "state",
          state: "listening",
          message: "已代播，继续监听...",
        });
        return;
      }

      this.state = "parsing";
      this.broadcast({
        type: "state",
        state: "parsing",
        message: `解析: ${spokenCommand}`,
      });
      const parseResult = await processNLCommand(spokenCommand);
      if (!current()) return;
      this.broadcast({ type: "parse", parse: parseResult });

      if (!parseResult.understood || !parseResult.actions?.length) {
        // This branch is already known to be home-command shaped. Never ask the
        // chat model to improvise a reply here: it could say “已关闭” despite no
        // service dispatch. A failed parser must produce an explicit non-action.
        console.log(
          `[Voice] Home NL failed safely; no device action: "${spokenCommand}"`,
        );
        const msg = parseResult.reply || "没有找到可执行的设备，操作未执行";
        VoiceConversation.addExchange(spokenCommand, msg, {
          source: "command_not_executed",
        });
        this.broadcast({ type: "reply", text: msg, success: false });
        speakReply(msg, "qaCommand", { origin: "voice", guard: current });
        this.state = "listening";
        this.broadcast({
          type: "state",
          state: "listening",
          message: "继续监听...",
        });
        return;
      }

      this.state = "executing";
      this.broadcast({
        type: "state",
        state: "executing",
        message: "执行中...",
      });

      // Execute HA service calls (mirror /api/command logic — fuzzy match + climate guard)
      const states = await haRequest("GET", "/api/states");
      if (!current()) return;
      const executed = [];
      let totalMatches = 0;
      for (const action of parseResult.actions) {
        const matches = states.filter((e) => {
          const domain = e.entity_id.split(".")[0];
          const name = e.attributes?.friendly_name || "";
          return (
            domain === action.domain &&
            fuzzyKeywordMatch(name, action.target_keyword || "")
          );
        });
        totalMatches += matches.length;
        for (const entity of matches) {
          if (!current()) return;
          const recs = await executeServiceSafe({ ...action, evidenceGuard: guard }, entity);
          if (!current()) return;
          for (const r of recs) executed.push(r);
        }
      }

      // Build a fact-based reply from the actual executed records (not from LLM).
      const okCount = executed.filter((r) => r.ok).length;
      const skippedCount = executed.filter((r) => r.skipped).length;
      let finalReply;
      if (totalMatches === 0) {
        const kw = parseResult.actions[0]?.target_keyword || "";
        finalReply = `没找到匹配「${kw}」的设备，操作未执行`;
      } else if (okCount === 0 && skippedCount === 0) {
        finalReply = `找到设备但执行失败，请检查设备状态`;
      } else if (okCount === 0 && skippedCount > 0) {
        finalReply =
          (await naturalizeReply(executed, spokenCommand)) ||
          "所有设备已是该状态，无需更改";
      } else {
        finalReply =
          (await naturalizeReply(executed, spokenCommand)) ||
          parseResult.reply ||
          "已执行";
      }

      if (!current()) return;
      this.broadcast({ type: "executed", executed, reply: finalReply });
      console.log(
        `[Voice] Matched ${totalMatches}, ok=${okCount} skipped=${skippedCount} — reply="${finalReply}"`,
      );
      AutomationEngine.recordActivity({
        name: "语音控制",
        source: "voice",
        command: spokenCommand,
        context: `唤醒词：${wakeMatch.wakeWord}`,
        executed,
        reply: finalReply,
        success: totalMatches > 0 && (okCount > 0 || skippedCount > 0),
      });

      // Speak reply: broadcast through Xiaoai speaker (preferred) and/or local `say`
      if (finalReply) {
        VoiceConversation.addExchange(spokenCommand, finalReply, {
          source: "device_control",
        });
        speakReply(finalReply, "nlCommand", { origin: "voice", guard: current });
      }

      this.state = "listening";
      this.broadcast({
        type: "state",
        state: "listening",
        message: "继续监听...",
      });
    },

    broadcast(event) {
      const enriched = { ...event, ts: Date.now() };
      this.lastEvent = enriched;
      const payload = `data: ${JSON.stringify(enriched)}\n\n`;
      for (const res of this.sseClients) {
        try {
          res.write(payload);
        } catch (e) {
          this.sseClients.delete(res);
        }
      }
    },

    status() {
      const vadThreshold = this.adaptiveVad?.thresholds() || {
        on: this.thrOn || 0,
        off: this.thrOff || 0,
        noiseFloor: 0,
      };
      const audioAgeMs = this.lastAudioFrameAt
        ? Date.now() - this.lastAudioFrameAt
        : null;
      const inputHealth = !this.running
        ? "stopped"
        : audioAgeMs === null || audioAgeMs > 2000
          ? "no_audio"
          : Date.now() - this.startedAt > 60000 &&
              this.utterancesProcessed === 0 &&
              this.maxRmsSeen < vadThreshold.on
            ? "low_signal"
            : "healthy";
      return {
        running: this.running,
        state: this.state,
        audioSource: this.audioSource,
        startedAt: this.startedAt,
        utterancesProcessed: this.utterancesProcessed,
        wakeWords: config.voiceControl?.wakeWords || [],
        enabled: config.voiceControl?.enabled === true,
        outputRoute: config.voiceControl?.output?.mode || "follow",
        localOutputActive: this.echoGuard.activeCount > 0,
        echoGuardRemainingMs: this.echoGuard.remaining(),
        inputHealth,
        audioAgeMs,
        audioFramesReceived: this.audioFramesReceived,
        currentRms: Number(this.currentRms.toFixed(5)),
        peakRms: Number(this.peakRms.toFixed(5)),
        maxRmsSeen: Number(this.maxRmsSeen.toFixed(5)),
        noiseFloor: Number(vadThreshold.noiseFloor.toFixed(5)),
        effectiveThresholdOn: Number(vadThreshold.on.toFixed(5)),
        effectiveThresholdOff: Number(vadThreshold.off.toFixed(5)),
        conversation: VoiceConversation.status(),
        error: this.lastError,
      };
    },

    // Switch audio source — stops current pipeline and restarts with new source
    switchSource(newSource) {
      if (!["rtsp", "local"].includes(newSource))
        return { ok: false, error: "invalid source" };
      if (newSource === this.audioSource && this.running)
        return {
          ok: true,
          audioSource: this.audioSource,
          message: "already using this source",
        };
      const wasRunning = this.running;
      this.stop();
      this.audioSource = newSource;
      // Persist to config
      config.voiceControl.audioSource = newSource;
      try {
        writeJsonAtomic(CONFIG_PATH, config);
      } catch (e) {}
      if (wasRunning) this.start(newSource);
      return { ok: true, audioSource: this.audioSource, running: this.running };
    },
  };
  return VoicePipeline;
}
module.exports = { createVoicePipeline };
