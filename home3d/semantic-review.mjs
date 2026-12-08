const G = globalThis.HomeLayout;
const clone = (v) => JSON.parse(JSON.stringify(v));
const esc = (v) =>
  String(v ?? "").replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
export function geometryReviewCopy(result) {
  const count = value => Number.isSafeInteger(value) && value >= 0;
  if (!count(result?.referenceCount) || result.referenceCount === 0)
    return '尚无有效人工参考，无法评估边界。';
  const metric = result.geometryMetrics;
  const valid = metric && typeof metric === 'object' && !Array.isArray(metric) &&
    count(result.predictedCount) && ['tp', 'fp', 'fn'].every(key => count(metric[key])) &&
    metric.tp + metric.fn === result.referenceCount && metric.tp + metric.fp === result.predictedCount;
  const summary = valid
    ? `边界匹配 ${metric.tp}/${result.referenceCount} · 误框 ${metric.fp} · 漏框 ${metric.fn}。`
    : Number.isFinite(result.meanIoU) && result.meanIoU >= 0 && result.meanIoU <= 1
      ? `旧报告平均 IoU ${(result.meanIoU * 100).toFixed(1)}% · 缺少几何误差统计。`
      : '边界误差统计暂不可用。';
  return summary + (result.passed === true
    ? '通过暂定门槛，仍需核对。'
    : '未通过门槛，不能作为已验证的空间。');
}
export function initiallySelected(room, assessment) {
  return (
    assessment?.geometrySource !== "model" &&
    assessment?.requiresReview !== true &&
    typeof assessment?.confidence === "number" &&
    assessment.confidence >= 0.7 &&
    !/待确认|未确认|未知/.test(room.name)
  );
}
export function progressView({
  phase = "preparing",
  elapsedMs = 0,
  status = "running",
} = {}) {
  const phases = [
    "preparing",
    "waiting_model",
    "reading_response",
    "reviewing_model",
    "validating",
  ];
  const stage=phase==="reading_review"?"reviewing_model":phase==="validating_review"?"validating":phase;
  const index = Math.max(0, phases.indexOf(stage));
  const seconds = Math.max(0, Math.floor(elapsedMs / 1000));
  const title =
    status === "cancelling"
      ? "正在取消识别"
      : [
          "准备户型图",
          "AI 正在理解户型",
          "正在整理识别结果",
          "AI 正在复核户型",
          "正在校验空间边界",
        ][index];
  const descriptions = [
    "正在检查图纸与模型连接。",
    "正在识别房间、门洞与空间关系。",
    "模型已返回，正在整理可审阅的空间。",
    "对照原图复核遗漏、错误合并与轮廓偏差。",
    "检查边界与重叠，完成后进入审阅。",
  ];
  return {
    index,
    seconds,
    title,
    description:
      status === "cancelling"
        ? "正在等待服务确认取消，布局保持不变。"
        : descriptions[index],
    hint:
      seconds >= 90
        ? "接近等待时限，超时后可检查连接再重试。"
        : seconds >= 30
          ? "这张图纸处理较久，任务仍在运行。你可以继续等待或取消。"
          : "完成后先审阅，再决定是否应用到布局。",
  };
}
export class SemanticPlanReview {
  constructor({ root, button, getLayout, getCatalog, apply, status, refine, openLocal }) {
    this.refine = refine;
    this.openLocal = openLocal;
    this.root = root;
    this.button = button;
    this.getLayout = getLayout;
    this.getCatalog = getCatalog;
    this.apply = apply;
    this.status = status;
    this.proposal = null;
    this.running = false;
    this.mount();
    button.onclick = () => this.open();
  }
  async api(method = "GET", body, route = "") {
    const controller = new AbortController();
    if (method === "POST") this.controller = controller;
    const timer = setTimeout(() => controller.abort(), 12000);
    try {
      const response = await fetch("/api/home3d/recognition" + route, {
        method,
        signal: controller.signal,
        headers: { "Content-Type": "application/json" },
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
      if (response.status === 401) {
        location.href = "/login";
        throw Error("请先登录");
      }
      const data = await response.json();
      if (!response.ok)
        throw Object.assign(Error(data.error || "户型理解失败"), {
          status: response.status,
        });
      return data;
    } finally {
      clearTimeout(timer);
      if (this.controller === controller) this.controller = null;
    }
  }
  compatible(p) {
    return (
      p && JSON.stringify(p.plan) === JSON.stringify(this.getLayout().plan)
    );
  }
  async refresh() {
    try {
      const data = await this.api();
      this.model = data.model;
      this.configured = data.configured;
      if (data.job && ["running", "cancelling"].includes(data.job.status))
        this.pendingId = data.job.id;
      this.evaluation = data.evaluation || null;
      this.proposal = this.compatible(data.proposal) ? data.proposal : null;
      this.button.textContent = this.pendingId
        ? "查看识别进度"
        : this.proposal
          ? "审阅 AI 户型"
          : data.configured === false ? "本机识别空间" : "AI 理解户型";
      return data;
    } catch { return null; }
  }
  mount() {
    const holder = document.createElement("div");
    holder.innerHTML = `<dialog class="hs-dialog hs-dialog-compact h3-semantic-consent" aria-labelledby="semanticConsentTitle"><header class="hs-dialog-header"><h2 id="semanticConsentTitle">AI 理解户型</h2><button class="hs-close" type="button" data-dialog-close aria-label="关闭户型理解">×</button></header><form><div class="hs-dialog-body"><div data-consent-copy><p>先理解整张户型图，再对照原图复核房间和边界；本机墙线用于辅助校正。</p><p class="h3-dialog-note" data-model></p><label><input type="checkbox" name="consent" required> 我同意将当前户型图发送给已配置的视觉模型服务。</label><p class="h3-dialog-note">可能产生模型费用，记录到用量账单。可能进行两轮图纸分析。仅发送户型图和本次房间候选，不发送 HA 凭据、设备标识或设备清单。结果先进入审阅，不自动改写布局或执行设备操作。</p></div><section data-semantic-progress class="h3-recognition-progress" hidden></section></div><footer class="hs-dialog-footer"><button class="secondary" type="button" data-cancel-analysis>取消</button><button type="submit">发送图纸并识别</button></footer></form></dialog><dialog class="hs-dialog h3-semantic-review" aria-labelledby="semanticReviewTitle"><header class="hs-dialog-header"><h2 id="semanticReviewTitle">审阅房间理解结果</h2><button class="hs-close" type="button" data-dialog-close aria-label="关闭语义识别审阅">×</button></header><div class="hs-dialog-body"><p data-summary></p><div class="h3-semantic-warning" data-evaluation hidden></div><button type="button" class="secondary" data-preview-zoom>放大底图</button><div class="h3-semantic-preview" data-preview></div><div data-warnings></div><fieldset class="h3-semantic-mode"><legend>如何应用到当前布局</legend><label><input type="radio" name="semantic-mode" value="rebuild" checked> 按完整房间重建草稿，校正碎片</label><label><input type="radio" name="semantic-mode" value="append"> 仅补充不重叠空间</label></fieldset><p class="h3-dialog-note" data-consequence></p><div class="h3-semantic-room-list" data-rooms></div></div><footer class="hs-dialog-footer"><button class="secondary" type="button" data-rerun>重新识别</button><button class="secondary" type="button" data-dialog-close>暂不应用</button><button type="button" data-apply>应用所选空间到草稿</button></footer></dialog>`;
    this.root.append(holder);
    [this.consentDialog, this.reviewDialog] = holder.querySelectorAll("dialog");
    this.form = this.consentDialog.querySelector("form");
    this.modelNote = this.consentDialog.querySelector("[data-model]");
    this.progress = this.consentDialog.querySelector(
      "[data-semantic-progress]",
    );
    this.form.onsubmit = (e) => {
      e.preventDefault();
      this.run();
    };
    this.consentDialog.querySelector("[data-cancel-analysis]").onclick = () => {
      if (this.running) {
        this.cancelled = true;
        this.controller?.abort();
        if (this.pendingId) {
          this.progress.textContent = "正在取消识别…";
          this.api("DELETE", null, "/jobs/" + this.pendingId).catch(() => {
            this.progress.textContent =
              "取消请求未送达，请检查连接；后台任务最长运行 120 秒。";
          });
        }
      } else HomeUI.close(this.consentDialog);
    };
    this.reviewDialog.querySelector("[data-rerun]").onclick = () => {
      HomeUI.close(this.reviewDialog, { force: true });
      this.openConsent();
    };
    this.reviewDialog.querySelector("[data-preview-zoom]").onclick = () => {
      this.zoomed = !this.zoomed;
      this.preview();
      this.reviewDialog.querySelector("[data-preview-zoom]").textContent = this
        .zoomed
        ? "适应窗口"
        : "放大底图";
    };
    this.reviewDialog.querySelector("[data-apply]").onclick = () =>
      this.applyProposal();
    this.reviewDialog
      .querySelectorAll('[name="semantic-mode"]')
      .forEach((input) => (input.onchange = () => this.consequence()));
  }
  async open() {
    if (!this.getLayout().plan) {
      this.status("请先导入户型图，再使用 AI 理解。", true);
      return;
    }
    await this.refresh();
    if (this.pendingId) {
      this.openConsent();
      this.form.elements.consent.checked = true;
      this.run();
    } else if (this.proposal) this.openReview();
    else if(this.configured === false){
      if(this.openLocal)return this.openLocal();
      this.status("尚未配置视觉模型，请使用本机轮廓识别。",true);
    }else this.openConsent();
  }
  openConsent() {
    this.form.reset();
    this.progress.textContent = "";
    this.progress.hidden = true;
    this.consentDialog.classList.remove("is-recognizing");
    this.modelNote.textContent =
      "使用当前视觉模型：" + (this.model || "尚未配置，请先检查 AI 设置");
    HomeUI.open(this.consentDialog, this.button);
  }
  paintProgress(job = {}) {
    const view = progressView(job);
    this.progress.hidden = false;
    const signature = view.title + "|" + view.hint;
    if (
      this.progress.dataset.stage !== signature ||
      !this.progress.querySelector("[data-progress-seconds]")
    ) {
      this.progress.dataset.stage = signature;
      this.progress.innerHTML = `<div class="h3-recognition-top"><span class="h3-recognition-spinner" aria-hidden="true"></span><div><h3 role="status" aria-live="polite">${esc(view.title)}</h3><p>${esc(view.description)}</p></div><span class="h3-recognition-time" aria-label="已等待时间"><b data-progress-seconds></b><small>已等待</small></span></div><ol class="h3-recognition-steps">${["准备图纸", "理解空间", "整理结果", "复核户型", "校验边界"].map((label, index) => `<li class="${index < view.index ? "is-done" : index === view.index ? "is-current" : ""}" ${index === view.index ? 'aria-current="step"' : ""}><span aria-hidden="true">${index < view.index ? "✓" : index + 1}</span>${label}</li>`).join("")}</ol><p class="h3-recognition-hint">${esc(view.hint)}</p><p class="h3-recognition-footnote">仅生成候选方案 · 当前布局不会改变</p>`;
    }
    this.progress.querySelector("[data-progress-seconds]").textContent =
      view.seconds + "s";
  }
  async run() {
    if (this.running || !this.form.elements.consent.checked) return;
    this.running = true;
    this.cancelled = false;
    this.base = clone(this.getLayout());
    HomeUI.busy(this.consentDialog, true);
    const cancel = this.consentDialog.querySelector("[data-cancel-analysis]");
    cancel.disabled = false;
    cancel.textContent = "取消识别";
    this.consentDialog.classList.add("is-recognizing");
    this.latestProgress = {
      phase: "preparing",
      elapsedMs: 0,
      sampledAt: Date.now(),
    };
    this.paintProgress(this.latestProgress);
    const started = Date.now();
    const progressTimer = setInterval(
      () =>
        this.paintProgress({
          ...this.latestProgress,
          status: this.cancelled ? "cancelling" : "running",
          elapsedMs:
            this.latestProgress.elapsedMs +
            Date.now() -
            this.latestProgress.sampledAt,
        }),
      1000,
    );
    try {
      const resume = Boolean(this.pendingId);
      this.pendingId ||= crypto.randomUUID();
      let task;
      try {
        task = resume
          ? await this.api("GET", null, "/jobs/" + this.pendingId)
          : await this.api(
              "POST",
              {
                requestId: this.pendingId,
                plan: this.base.plan,
                revision: this.base.revision,
                consent: true,
              },
              "/jobs",
            );
      } catch (error) {
        if (error.status === 404) {
          this.pendingId = null;
          throw error;
        }
        if (this.cancelled) throw error;
        // A lost start response must not cause a second paid model request.
        task = await this.api("GET", null, "/jobs/" + this.pendingId);
      }
      while (true) {
        if (this.cancelled) throw new DOMException("cancelled", "AbortError");
        const job = task.job;
        this.latestProgress = {
          ...job,
          elapsedMs: job.elapsedMs || 0,
          sampledAt: Date.now(),
        };
        this.paintProgress(this.latestProgress);
        if (job.status === "completed") {
          this.pendingId = null;
          break;
        }
        if (["failed", "cancelled"].includes(job.status)) {
          this.pendingId = null;
          throw Error(job.error || "识别已取消，当前布局未修改");
        }
        if (Date.now() - started > 135000)
          throw Error("等待结果超时，请检查连接后重新打开查看任务状态。");
        await new Promise((resolve) => setTimeout(resolve, 1200));
        task = await this.api("GET", null, "/jobs/" + this.pendingId);
      }
      const result = await this.api();
      this.proposal = result.proposal;
      this.evaluation = null;
      if (!this.compatible(this.proposal))
        throw Error("户型底图已改变，请重新识别");
      HomeUI.busy(this.consentDialog, false);
      HomeUI.close(this.consentDialog, { force: true });
      this.button.textContent = "审阅 AI 户型";
      this.openReview();
    } catch (e) {
      HomeUI.busy(this.consentDialog, false);
      HomeUI.error(
        this.consentDialog,
        e.name === "AbortError"
          ? "识别已取消或超时，当前布局未修改。"
          : e.message,
      );
    } finally {
      clearInterval(progressTimer);
      this.consentDialog.classList.remove("is-recognizing");
      this.phase = null;
      if (this.cancelled && this.pendingId) {
        try {
          await this.api("DELETE", null, "/jobs/" + this.pendingId);
          this.pendingId = null;
          this.progress.textContent = "识别已取消，当前布局未修改。";
        } catch {
          this.progress.textContent =
            "无法确认取消结果；请检查连接。后台任务最长运行 120 秒。";
        }
      } else this.progress.textContent = "";
      this.running = false;
      cancel.textContent = "取消";
    }
  }
  consequence() {
    const rebuild =
        this.reviewDialog.querySelector('[name="semantic-mode"]:checked')
          .value === "rebuild",
      current = this.getLayout();
    this.reviewDialog.querySelector("[data-consequence]").textContent = rebuild
      ? "将用所选完整房间替换当前 " +
        current.rooms.length +
        " 个轮廓。保留仍落在新空间内的设备世界位置，其余回到未放置清单；不删除 HA 设备。可撤销，点击保存布局后才持久化。同名空间保留材质与家具；未匹配空间的自定义布置不会迁移，建议先导出布局。"
      : "保留现有房间和设备，仅补充不重叠空间；这种方式不会合并当前已有碎片。";
  }
  async openReview() {
    // Versioned numbered evidence was already geometrically resolved and reviewed
    // by the backend. Re-running the legacy worker can resurrect rejected frames.
    const backendReviewed = Number.isInteger(this.proposal?.recognitionVersion) &&
      this.proposal.recognitionVersion >= 2 &&
      this.proposal.verification?.method === 'numbered-wall-evidence' &&
      this.proposal.verification?.status === 'completed';
    if(this.refine && !this.proposal?.hybrid && !backendReviewed){
      if(this.refining)return;
      this.refining=true;
      try{const original=this.proposal,base=JSON.stringify(this.getLayout());const next=await this.refine(original);
        if(this.proposal!==original||JSON.stringify(this.getLayout())!==base)throw Error("核对期间布局已变化，未采用结果");
        this.proposal=next;this.evaluation=null;
      }catch(error){if(error?.name==='AbortError')return;this.status(error.message||"图纸边界核对失败，候选尚未应用",true);return;}
      finally{this.refining=false;}
    }
    if (!this.compatible(this.proposal)) {
      this.status("识别结果对应另一张底图，请重新识别。", true);
      return;
    }
    this.reviewBase = JSON.stringify(this.getLayout());
    const p = this.proposal;
    const evaluation = this.evaluation,
      gate = this.reviewDialog.querySelector("[data-evaluation]");
    gate.hidden = false;
    gate.innerHTML = "";
    if (evaluation) {
      const result = evaluation.accepted;
      gate.innerHTML = '<p>本图人工参考对照：' + esc(geometryReviewCopy(result)) +
        '</p><a href="/api/home3d/evaluation-report" target="_blank" rel="noopener">查看逐区对照报告</a>';
    }
    gate.insertAdjacentHTML(
      "beforeend",
      '<label><input type="checkbox" data-reference-confirmed> 我已对照底图核对所选空间，作为待校准草稿应用。</label>',
    );
    const checkbox = gate.querySelector("[data-reference-confirmed]");
    checkbox.onchange = () => {
      this.reviewDialog.querySelector("[data-apply]").disabled =
        !checkbox.checked;
    };
    this.reviewDialog.querySelector("[data-apply]").disabled = true;
    this.reviewDialog.querySelector("[data-summary]").textContent =
      backendReviewed ? "墙线与房名复核得到 "+p.rooms.length+" 个空间候选；请对照底图核对边界与遗漏。" : p.hybrid?.version >= 2 ? "综合理解得到 "+p.rooms.length+" 个空间候选；请对照底图核对边界与遗漏。" : p.hybrid ? "本机提取 "+p.rooms.length+" 个轮廓，可靠对应 "+p.hybrid.matchedNames+" 个名称；请核对遗漏与边界。" : "模型提出 "+p.rooms.length+" 个房间候选；请核对遗漏与边界。";
    this.reviewDialog.querySelector("[data-warnings]").innerHTML =
      p.warnings
        .map((v) => '<p class="h3-semantic-warning">' + esc(v) + "</p>")
        .join("") +
      (p.rejectedCandidates || [])
        .map(
          (v) =>
            '<p class="h3-semantic-warning">未生成轮廓：' +
            esc(v.name) +
            " · " +
            esc(v.reason) +
            "</p>",
        )
        .join("");
    this.reviewDialog.querySelector("[data-rooms]").innerHTML = p.rooms
      .map((r, i) => {
        const assessment = p.assessment.find((a) => a.id === r.id);
        return `<div class="h3-semantic-room"><label><input type="checkbox" data-room-id="${r.id}" ${initiallySelected(r, assessment) ? "checked" : ""}> ${i + 1}. 采用此空间</label><label>空间名称<input type="text" data-name-id="${r.id}" maxlength="60" value="${esc(r.name)}"></label><p>${G.area(r.points).toFixed(1)} ㎡ · ${assessment?.geometrySource === "model" ? "模型轮廓，待核对" : assessment?.geometrySource === "local-refined" ? "模型理解＋本机墙线校正" : assessment?.geometrySource === "local" ? "本机墙线轮廓" : "待核对轮廓"} · ${assessment?.confidence === null ? "未给出可信度" : "模型自评 " + Math.round((assessment?.confidence || 0) * 100) + "%（非实测准确率）"}</p><p>${esc(assessment?.note || "请人工核对边界与空间归属")}${initiallySelected(r, assessment) ? "" : " · 不确定候选，默认不采用"}</p></div>`;
      })
      .join("");
    this.preview();
    this.reviewDialog
      .querySelectorAll("[data-room-id]")
      .forEach((input) => (input.onchange = () => this.preview()));
    this.consequence();
    HomeUI.open(this.reviewDialog, this.button);
  }
  preview() {
    const p = this.proposal,
      plan = p.plan;
    const norm = (r) =>
      r.points.map((q) => {
        const w = G.localToWorld(r, q),
          v = G.worldToLocal(
            { x: plan.x, z: plan.z, rotation: plan.rotation },
            w,
          );
        return [
          (v.x / plan.width + 0.5) * p.imageSize.width,
          (v.z / plan.depth + 0.5) * p.imageSize.height,
        ];
      });
    const selected = new Set(
      [...this.reviewDialog.querySelectorAll("[data-room-id]:checked")].map(
        (e) => e.dataset.roomId,
      ),
    );
    const svg = `<svg viewBox="0 0 ${p.imageSize.width} ${p.imageSize.height}" class="${this.zoomed ? "h3-preview-zoomed" : ""}" role="img" aria-label="户型底图与候选房间边界，请结合下方清单核对"><image href="/api/home3d/image/${p.imageId}" width="${p.imageSize.width}" height="${p.imageSize.height}"/>${p.rooms
      .map(
        (r, i) =>
          `<polygon points="${norm(r)
            .map((v) => v.join(","))
            .join(
              " ",
            )}" fill="${r.color}" fill-opacity="${selected.has(r.id) ? 0.38 : 0.04}" stroke="${selected.has(r.id) ? "#34e8b3" : "#888"}" stroke-width="2" vector-effect="non-scaling-stroke"><title>${i + 1}. ${esc(r.name)}</title></polygon>`,
      )
      .join("")}</svg>`;
    this.reviewDialog.querySelector("[data-preview]").innerHTML = svg;
  }
  applyProposal() {
    try {
      if (
        !this.reviewDialog.querySelector("[data-reference-confirmed]")?.checked
      )
        throw Error("请先对照底图核对所选空间，再应用待校准草稿");
      if (
        !this.compatible(this.proposal) ||
        JSON.stringify(this.getLayout()) !== this.reviewBase
      )
        throw Error("审阅期间布局已改变，请关闭后重新审阅，避免覆盖修改。");
      const rooms = this.proposal.rooms
        .filter(
          (r) =>
            this.reviewDialog.querySelector('[data-room-id="' + r.id + '"]')
              ?.checked,
        )
        .map((r) => ({
          ...clone(r),
          name: this.reviewDialog
            .querySelector('[data-name-id="' + r.id + '"]')
            .value.trim(),
        }));
      if (!rooms.length) throw Error("请至少选择一个房间");
      const current = this.getLayout(),
        catalog = this.getCatalog(),
        rebuild =
          this.reviewDialog.querySelector('[name="semantic-mode"]:checked')
            .value === "rebuild";
      let next, message;
      if (rebuild) {
        const result = G.rebuildRoomLayout(current, rooms, catalog.spaces);
        next = G.autoPlace(result.layout, catalog).layout;
        message =
          "已按完整房间重建布局草稿；" +
          result.unplaced +
          " 台原有设备需重新放置；" +
          (result.parkedFurniture || 0) +
          " 件越界家具已隐藏保留。请校准并保存，可撤销。";
      } else {
        const result = G.mergeRoomCandidates(current, rooms);
        if (!result.added)
          throw Error("候选均与当前空间重叠；要校正碎片，请选择重建草稿。");
        next = result.layout;
        message =
          "已补充 " +
          result.added +
          " 个空间；跳过 " +
          result.overlapping +
          " 个重叠候选。请校准并保存。";
      }
      G.validate(next);
      HomeUI.close(this.reviewDialog, { force: true });
      this.apply(next, message);
    } catch (error) {
      HomeUI.error(this.reviewDialog, error.message);
    }
  }
}

// Preserve the existing import contract while local review remains independent.
export {LocalPlanReview} from "./local-plan-review.mjs";
