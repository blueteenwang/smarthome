(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.HomeCameraPreview = factory();
})(typeof globalThis === "object" ? globalThis : this, () => {
  const EMPTY_IMAGE = "data:image/gif;base64,R0lGODlhAQABAAD/ACwAAAAAAQABAAACADs=";
  class CameraPreview {
    constructor({
      image,
      label,
      cameraId = null,
      sourceLabel = () => null,
      onStatus = () => {},
      isVisible,
      request = (...args) => fetch(...args),
      now = () => Date.now(),
      schedule = (...args) => setTimeout(...args),
      cancel = (...args) => clearTimeout(...args),
      objectUrl = (blob) => URL.createObjectURL(blob),
      revoke = (url) => URL.revokeObjectURL(url),
    }) {
      Object.assign(this, {
        image,
        label,
        cameraId,
        sourceLabel,
        onStatus,
        isVisible,
        request,
        now,
        schedule,
        cancel,
        objectUrl,
        revoke,
      });
      this.version = 0;
      this.attempt = 0;
      this.mode = null;
      this.active = false;
      this.timers = new Set();
      this.urls = [];
    }
    endpoint(kind) {
      if (this.cameraId === null || this.cameraId === undefined) return {live:'/api/media/live',status:'/api/media/status',frame:'/api/snapshot'}[kind];
      if (!/^[a-zA-Z0-9_-]{1,80}$/.test(this.cameraId)) throw Error('invalid_camera_id');
      return '/api/cameras/' + encodeURIComponent(this.cameraId) + '/' + kind;
    }
    later(fn, ms) {
      const timer = this.schedule(() => {
        this.timers.delete(timer);
        fn();
      }, ms);
      this.timers.add(timer);
      return timer;
    }
    text(value, kind = "connecting", evidence = {}) {
      this.checkRetainedScope();
      if (kind === "ready") {
        const age = this.now() - evidence.frameAt;
        if (!Number.isFinite(evidence.frameAt) || age < 0 || age > 3000 || !this.rememberFrame(evidence.frameAt)) {
          kind = 'recovering'; value = '正在等待浏览器解码当前画面…'; evidence = {};
        } else if (this.retainedCanvas) this.retainedCanvas.hidden = true;
      }
      const retained = kind !== "ready" && Boolean(this.retainedCanvas);
      if (retained) {
        this.retainedCanvas.hidden = false;
        const age = Math.max(0, Math.floor((this.now() - this.retainedFrameAt) / 1000));
        value = `画面已暂停 · ${age} 秒前 · 正在自动重连`;
      }
      this.label().textContent = value;
      this.onStatus({ kind, message: value, ...evidence, retained,
        retainedFrameAt: retained ? this.retainedFrameAt : null });
    }
    clearRetainedFrame() {
      this.retainedCanvas?.remove();
      if (this.retainedImage?.style) this.retainedImage.style.aspectRatio = this.originalAspectRatio;
      this.retainedCanvas = null;
      this.retainedFrameAt = null;
      this.retainedCameraId = null;
      this.retainedImage = null;
    }
    checkRetainedScope() {
      if (this.retainedCanvas && this.retainedCameraId !== this.cameraId)
        this.clearRetainedFrame();
    }
    observeSource(status) {
      const key = JSON.stringify([this.cameraId, status.cameraName || null,
        status.source || null, status.sourceGeneration || null]);
      const changed = Boolean(this.sourceKey && this.sourceKey !== key);
      if (changed) this.clearRetainedFrame();
      this.sourceKey = key;
      return changed;
    }
    rememberFrame(frameAt) {
      const image = this.image(), doc = image.ownerDocument;
      if (!doc?.createElement || !(image.naturalWidth > 1) || !(image.naturalHeight > 1)) return false;
      // A single bounded, in-memory copy survives reconnecting the image URL.
      // It is a presentation layer only, never a capture or model input.
      const canvas = doc.createElement("canvas");
      try {
        const scale = Math.min(1, 960 / Math.max(image.naturalWidth, image.naturalHeight));
        canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
        canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
        const context = canvas.getContext("2d");
        if (!context) return false;
        context.drawImage(image, 0, 0, canvas.width, canvas.height);
        canvas.setAttribute("aria-hidden", "true");
        canvas.dataset.cameraRetained = "true";
        const computed = doc.defaultView?.getComputedStyle?.(image) || image.style || {};
        canvas.style.cssText = "position:absolute;inset:0;width:100%;height:100%;pointer-events:none;border-radius:inherit";
        canvas.style.objectFit = computed.objectFit || 'contain';
        canvas.style.objectPosition = computed.objectPosition || '50% 50%';
        canvas.hidden = true;
        if (image.style) {
          if (this.retainedImage !== image) this.originalAspectRatio = image.style.aspectRatio;
          this.retainedImage = image;
          image.style.aspectRatio = `${image.naturalWidth} / ${image.naturalHeight}`;
        }
        this.retainedCanvas?.remove();
        image.after(canvas);
        this.retainedCanvas = canvas;
        this.retainedCameraId = this.cameraId;
        this.retainedFrameAt = Number.isFinite(frameAt) ? frameAt : this.now();
        return true;
      } catch {
        canvas.remove();
        // Unsupported or unreadable local pixels must not fabricate a frame.
        return false;
      }
    }
    recovering(message = "画面正在自动恢复…") {
      this.recoverySince ??= this.now();
      this.text(message, this.now() - this.recoverySince >= 30000 ? "failed" : "recovering");
    }
    start({ force = false } = {}) {
      if (!this.isVisible() || (this.active && !force)) return;
      this.stop(false);
      this.active = true;
      this.started = this.now();
      this.recoverySince = null;
      this.beginLive();
      this.pollStatus();
    }
    stop(clear = true) {
      this.version++;
      this.active = false;
      this.mode = null;
      for (const timer of this.timers) this.cancel(timer);
      this.timers.clear();
      this.statusAbort?.abort();
      this.frameAbort?.abort();
      this.clearRetainedFrame();
      this.sourceKey = null;
      this.liveResetReady = false;
      const image = this.image();
      image.onload = null;
      image.onerror = null;
      if (clear)
        image.src = EMPTY_IMAGE;
      for (const url of this.urls) this.revoke(url);
      this.urls = [];
    }
    beginLive() {
      if (!this.active || !this.isVisible()) return;
      this.mode = "live";
      this.attempt++;
      this.liveStarted = this.now();
      this.frameAbort?.abort();
      this.liveResetReady = false;
      const version = this.version, attempt = this.attempt, cameraId = this.cameraId,
        image = this.image();
      const current = () => this.active && version === this.version && attempt === this.attempt && cameraId === this.cameraId && this.mode === 'live';
      if (this.recoverySince !== null) this.recovering();
      else this.text(
        this.now() - this.started < 45000
          ? "正在连接摄像头…"
          : "摄像头尚未连接 · 正在重试",
        this.now() - this.started < 45000 ? "connecting" : "failed",
      );
      // A changed src can retain the old current request while its replacement
      // loads. Decode a static empty image first so naturalWidth cannot be an
      // old camera frame. MJPEG itself need not emit recurring load events.
      const connect = () => {
        if (!current() || this.liveResetReady || image.naturalWidth !== 1 || image.naturalHeight !== 1) return;
        this.liveResetReady = true;
        image.onload = () => {};
        image.onerror = () => { if (current()) this.beginSnapshot(); };
        image.src = this.endpoint('live') + '?t=' + this.now();
        this.liveUrl = image.src;
      };
      image.onload = connect;
      image.onerror = () => { if (current()) this.recovering('浏览器暂未解码画面，正在自动重试…'); };
      image.src = EMPTY_IMAGE;
      if (typeof image.decode === 'function') {
        try { Promise.resolve(image.decode()).then(connect, () => { if (current()) this.recovering('浏览器暂未解码画面，正在自动重试…'); }); }
        catch { if (current()) this.recovering('浏览器暂未解码画面，正在自动重试…'); }
      }
    }
    async pollStatus() {
      if (!this.active || !this.isVisible()) {
        this.stop();
        return;
      }
      const version = this.version, attempt = this.attempt, cameraId = this.cameraId,
        controller = new AbortController();
      this.statusAbort = controller;
      const timeout = this.later(() => controller.abort(), 3500);
      try {
        const response = await this.request(this.endpoint("status"), {
          signal: controller.signal,
          cache: "no-store",
        });
        // A request from the previous page/session must not stop a new preview
        // when its delayed authentication failure arrives after login/restart.
        if (version !== this.version || attempt !== this.attempt || cameraId !== this.cameraId) return;
        if (response.status === 401 || response.status === 403) {
          this.stop();
          this.text(response.status === 401 ? "登录已失效，请重新登录" : "当前账号无权查看摄像头，请切换有权限的账号", response.status === 401 ? "auth" : "forbidden");
          return;
        }
        if (response.status === 404) {
          this.stop(); this.text('摄像头已停用或不存在，请重新选择', 'unconfigured'); return;
        }
        if (!response.ok) throw Error("status_unavailable");
        const status = await response.json();
        if (version !== this.version || attempt !== this.attempt || cameraId !== this.cameraId) return;
        const source = this.sourceLabel();
        if (source) { source.textContent = status.cameraName || "主摄像头"; source.title=source.textContent; }
        if (status.configured === false) {
          this.stop();
          this.text("尚未设置可用的主摄像头", "unconfigured");
          return;
        }
        if (this.observeSource(status)) {
          this.beginLive();
          return;
        }
        if (status.lastCorruptFrameAt && this.now() - status.lastCorruptFrameAt < 5000) {
          this.recovering("画面质量异常，正在自动恢复…");
          return;
        }
        const age = status.frameAgeMs ?? status.videoAgeMs;
        const hasFrames =
          status.completeFrames !== undefined
            ? status.completeFrames > 0
            : status.videoBytes > 0;
        if (this.mode === "live") {
          if (hasFrames && Number.isFinite(age) && age >= 0 && age < 3000 && (status.source !== 'ha' || status.healthy === true)) {
            const image = this.image();
            if (!this.liveResetReady || image.src !== this.liveUrl || (image.currentSrc && image.currentSrc !== image.src) || !(image.naturalWidth > 1) || !(image.naturalHeight > 1)) {
              this.recovering('正在等待浏览器解码当前画面…');
              if (this.now() - this.liveStarted >= 15000) this.beginSnapshot();
              return;
            }
            this.recoverySince = null;
            const fps = Number(status.observedFps);
            this.text(
              fps > 0 ? `实时画面 · ${fps} FPS` : "实时画面 · 已连接",
              "ready", { source: status.source || 'rtsp', frameAt: this.now() - age, frameAgeMs: age },
            );
          } else if (hasFrames && status.awaitingSourceFrame && age < 45000) {
            this.recoverySince = null;
            this.text(`来源画面更新较慢 · 上次更新 ${Math.round(age / 1000)} 秒前`, 'slow');
          } else if (hasFrames) {
            this.recovering(`画面正在自动恢复 · 上次更新 ${Math.round(age / 1000)} 秒前`);
            this.beginSnapshot();
          } else if (this.now() - this.liveStarted < 15000)
            this.text(
              this.now()-this.started<45000
                ? `正在等待摄像头首帧 · ${Math.floor((this.now() - this.started) / 1000)} 秒`
                : `正在恢复摄像头连接 · 本次等待 ${Math.floor((this.now()-this.liveStarted)/1000)} 秒`,
              this.now()-this.started<45000?'connecting':'recovering',
            );
          else this.beginSnapshot();
        } else if (this.now() >= this.retryAt) this.beginLive();
      } catch {
        if (version === this.version && attempt === this.attempt && this.mode === "live") {
          this.recovering("连接暂时中断，正在自动恢复…");
          if (this.now() - this.liveStarted > 6000) this.beginSnapshot();
        }
      } finally {
        this.cancel(timeout);
        this.timers.delete(timeout);
        if (version === this.version && this.active)
          this.later(() => this.pollStatus(), 2000);
      }
    }
    beginSnapshot() {
      if (!this.active || this.mode === "snapshot") return;
      this.mode = "snapshot";
      this.attempt++;
      this.etag=null;this.snapshotLoaded=false;
      this.retryAt = this.now() + 4000;
      this.etag = null;
      this.image().onload = null;
      this.image().onerror = null;
      this.recovering();
      // Retry independently of status requests; a failed status endpoint must
      // never leave the browser waiting for a manual reconnect.
      const version = this.version;
      this.later(() => {
        if (this.active && this.mode === "snapshot" && this.version === version)
          this.beginLive();
      }, 4000);
      this.snapshot();
    }
    async snapshot() {
      if (!this.active || this.mode !== "snapshot" || !this.isVisible()) return;
      const version = this.version, attempt = this.attempt, cameraId = this.cameraId,
        controller = new AbortController();
      this.frameAbort = controller;
      const timeout = this.later(() => controller.abort(), 2500);
      try {
        const response = await this.request(this.endpoint("frame"), {
          signal: controller.signal,
          cache: "no-store",
          headers: this.etag ? { "If-None-Match": this.etag } : {},
        });
        if (version !== this.version || attempt !== this.attempt || cameraId !== this.cameraId || this.mode !== "snapshot") return;
        if (response.status === 401 || response.status === 403) {
          this.stop();
          this.text(response.status === 401 ? "登录已失效，请重新登录" : "当前账号无权查看摄像头，请切换有权限的账号", response.status === 401 ? "auth" : "forbidden");
          return;
        }
        const rawAge = response.headers.get("X-Frame-Age-Ms"), age = rawAge === null ? null : Number(rawAge);
        const frameAt = Number.isFinite(age) && age >= 0 ? this.now() - age : null;
        if (response.status === 304) {
          if (Number.isFinite(frameAt) && this.snapshotLoaded && this.image().naturalWidth > 1 && frameAt <= this.snapshotFrameAt)
            this.text("最近画面 · 正在恢复实时连接", "ready", { frameAt: this.snapshotFrameAt, frameAgeMs: this.now() - this.snapshotFrameAt });
          else this.recovering("快照尚未确认，正在自动恢复…");
          return;
        }
        if (!response.ok || !/^image\/jpeg(?:\s*;|$)/i.test(response.headers.get("Content-Type") || "")) {
          this.recovering("摄像头暂未返回画面，正在自动重连…"); return;
        }
        const blob = await response.blob();
        if (version !== this.version || attempt !== this.attempt || cameraId !== this.cameraId || this.mode !== "snapshot") return;
        this.etag = response.headers.get("ETag");
        const url = this.objectUrl(blob), image = this.image();
        this.urls.push(url);
        image.onload = () => {
          if (version !== this.version || attempt !== this.attempt || cameraId !== this.cameraId || this.mode !== "snapshot" || image.src !== url || image.naturalWidth <= 1) return;
          this.snapshotLoaded=true;
          this.snapshotFrameAt = frameAt;
          if (Number.isFinite(frameAt) && this.now() - frameAt >= 0 && this.now() - frameAt <= 3000) { this.recoverySince=null; this.text("最近画面 · 正在恢复实时连接", "ready", { frameAt, frameAgeMs: this.now() - frameAt }); }
          else if (age === null) this.text("参考快照 · 原始帧时间未提供", "snapshot");
          else this.recovering("快照已过期，正在恢复实时连接…");
        };
        image.onerror = () => { if(version===this.version&&attempt===this.attempt&&this.mode==='snapshot')this.recovering("快照无法显示，正在自动重连…"); };
        image.src = url;
        while (this.urls.length > 2) this.revoke(this.urls.shift());
      } catch {
      } finally {
        this.cancel(timeout);
        this.timers.delete(timeout);
        if (version === this.version && attempt === this.attempt && this.active && this.mode === "snapshot")
          this.later(() => this.snapshot(), 400);
      }
    }
  }
  return CameraPreview;
});
