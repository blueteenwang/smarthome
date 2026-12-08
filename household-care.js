/* Shared member identity and continuous-care tasks. No biometric data is echoed. */
(() => {
  const $ = (id) => HomeUI.find(id);
  const make = (tag, value) => {
    const e = document.createElement(tag);
    e.textContent = value;
    return e;
  };
  async function api(route, input) {
    const response = await fetch("/api/care/" + route, {
      method: input ? "POST" : "GET",
      headers: { "Content-Type": "application/json" },
      body: input ? JSON.stringify(input) : undefined,
      signal: AbortSignal.timeout(25000),
    });
    const data = await response.json();
    if (!response.ok) throw Object.assign(Error(data.error || "请求未完成"), {status: response.status});
    return data;
  }
  function dialog(id, title, body, action, formId) {
    const d = document.createElement("dialog");
    d.id = id;
    d.className = "hs-dialog hs-dialog-compact";
    d.setAttribute("aria-labelledby", id + "Title");
    d.innerHTML = `<header class="hs-dialog-header"><h2 id="${id}Title">${title}</h2><button type="button" class="hs-close" data-dialog-close aria-label="关闭">×</button></header><div class="hs-dialog-body" data-dialog-body>${body}<p data-dialog-error role="alert" hidden></p></div><footer class="hs-dialog-footer"><button type="button" class="hs-secondary" data-dialog-close>取消</button><button class="hs-primary" type="submit" form="${formId}">${action}</button></footer>`;
    document.body.append(d);
    return d;
  }
  const experienceSpaceNames = new Map();
  function sessionTime(value, missing) {
    if (value === undefined || value === null) return missing;
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? "时间未记录" : date.toLocaleString();
  }
  function sessionSummary(session) {
    const space = experienceSpaceNames.get(session.spaceId) || "该空间";
    const brightness = Number.isFinite(session.brightness) ? session.brightness + "%" : "尚无可展示亮度";
    const effect = session.mode === "observe" ? "建议亮度（未执行） " + brightness
      : session.verified ? Number.isFinite(session.brightness) ? "目标亮度" + brightness + " · 已验证" : "已验证，未记录当时亮度"
      : "拟设目标亮度 " + brightness + " · 尚未验证";
    return space + " · " + effect + "。开始：" + sessionTime(session.startedAt, "时间未记录") +
      "；结束：" + sessionTime(session.endedAt, "尚未结束") + "。";
  }
  let openedTargetRun = null, memberSettingsGeneration = 0, presenceExpiryTimer;
  async function memberSettings() {
    const mount = document.getElementById("identitySettings");
    if (!mount) return;
    const settingsGeneration = ++memberSettingsGeneration;
    if (presenceExpiryTimer !== undefined) clearTimeout(presenceExpiryTimer);
    try {
      const d = await api("profile");
      mount.hidden = false;
      mount.replaceChildren(
        make("h2", "我的成员资料"),
        make(
          "p",
          "人脸与声音仅在本机匹配，资料只关联当前账号。识别不授予设备或登录权限；声音仅作辅助证据。",
        ),
      );
      const nickname = document.createElement("div");
      nickname.className = "section-bar";
      nickname.append(make("h3", d.displayName || "家庭成员"));
      const editName = make("button", "修改称呼");
      editName.className = "secondary";
      editName.onclick = () => {
        if (!$("memberNameDialog"))
          dialog(
            "memberNameDialog",
            "修改成员称呼",
            '<form id="memberNameForm"><label>称呼<input id="memberDisplayName" maxlength="40" required autocomplete="nickname"></label><p>用于家庭界面展示，不改变登录账号和权限，也不发送给云端模型。</p></form>',
            "保存称呼",
            "memberNameForm",
          );
        $("memberDisplayName").value = d.displayName || "";
        $("memberNameForm").onsubmit = async (event) => {
          event.preventDefault();
          HomeUI.busy("memberNameDialog", true);
          try {
            await api("profile", { displayName: $("memberDisplayName").value });
            HomeUI.busy("memberNameDialog", false);
            HomeUI.close("memberNameDialog", { force: true });
            await memberSettings();
          } catch (e) {
            HomeUI.error("memberNameDialog", e.message);
          } finally {
            HomeUI.busy("memberNameDialog", false);
          }
        };
        HomeUI.open("memberNameDialog");
      };
      nickname.append(editName);
      mount.append(nickname);
      for (const kind of ["face", "voice"]) {
        const value = d.features[kind],
          name = kind === "face" ? "我的样子" : "我的声音";
        const row = document.createElement("div");
        row.className = "section-bar identity-row";
        const copy = document.createElement("div");
        copy.append(
          make("h3", name),
          make(
            "p",
            `${value.enabled ? "已启用" : "未启用"} · ${value.samples} 个样本${d.providers[kind] ? "" : " · 本地组件尚未就绪"}`,
          ),
        );
        const actions = document.createElement("div");
        actions.className = "identity-actions";
        const add = make("button", value.samples ? "补充样本" : "登记本人样本");
        add.className = "secondary";
        add.disabled = !d.providers[kind];
        add.onclick = () => openEnrollment(kind);
        actions.append(add);
        if (value.enabled) {
          const disable = make("button", "暂停识别");
          disable.className = "secondary";
          disable.onclick = async () => {
            try {
              await api("identity/disable", { kind });
              await memberSettings();
            } catch (e) {
              $("status").textContent = e.message;
            }
          };
          actions.append(disable);
        }
        if (value.samples) {
          const erase = make("button", "清除样本");
          erase.className = "secondary";
          erase.onclick = async () => {
            if (
              !(await HomeUI.confirm({
                title: "清除本人识别样本？",
                message: "本机此类特征将被删除，不能恢复；个人偏好仍保留。",
                action: "清除样本",
                danger: true,
              }))
            )
              return;
            try {
              await api("identity/disable", { kind, erase: true });
              await memberSettings();
            } catch (e) {
              $("status").textContent = e.message;
            }
          };
          actions.append(erase);
        }
        row.append(copy, actions);
        mount.append(row);
      }
      const temporary = document.createElement("details");
      temporary.id = "member-presence";
      temporary.open = location.hash === "#member-presence";
      temporary.append(make("summary", "临时确认我所在的空间"));
      const placeLabel = make("label", "空间"),
        place = document.createElement("select");
      placeLabel.append(place);
      experienceSpaceNames.clear();
      const spacesResponse = await fetch("/api/spaces");
      if (spacesResponse.ok) {
        const spaces = await spacesResponse.json();
        for (const room of spaces.spaces || []) {
          if (typeof room.id !== "string" || !room.id) continue;
          const name = typeof room.name === "string" && room.name.trim() ? room.name : "该空间";
          experienceSpaceNames.set(room.id, name);
          const o = make("option", name);
          o.value = room.id;
          place.append(o);
        }
      }
      const requestedSpace = new URLSearchParams(location.search || "").get("spaceId");
      if (requestedSpace && [...place.options].some(option => option.value === requestedSpace)) place.value = requestedSpace;
      else if (requestedSpace) temporary.append(make("p", "链接中的空间当前不可选，请从本人可访问的空间中重新选择。"));
      temporary.append(make("p", "仅在你本人确实位于该空间时点击确认，最多有效10分钟；不会替其他成员确认身份，也不增加设备权限。"));
      const presenceStatus = make("p", "选择空间后查看本人确认状态。");
      presenceStatus.id = "memberPresenceStatus";
      presenceStatus.setAttribute("role", "status");
      presenceStatus.setAttribute("aria-live", "polite");
      const confirm = make("button", "我正在这里");
      const clear = make("button", "不是我，撤销确认");
      confirm.className = clear.className = "secondary";
      let presenceBusy = false, presenceRead = 0;
      const currentSpace = () => place.value || place.options[0]?.value || "";
      const controls = () => {
        confirm.disabled = clear.disabled = presenceBusy || !place.options.length;
        place.disabled = presenceBusy;
      };
      const showPresence = (result) => {
        if (presenceExpiryTimer !== undefined) clearTimeout(presenceExpiryTimer);
        const isSelf = result?.isCurrentUser === true ||
          (typeof d.memberId === "string" && result?.memberId === d.memberId);
        if (result?.status === "confirmed" && isSelf && Number.isFinite(result.expiresAt) && result.expiresAt > Date.now()) {
          presenceStatus.textContent = "已确认本人在这里 · 到期或离开后自动失效";
          if (typeof setTimeout === "function") presenceExpiryTimer = setTimeout(async () => {
            if (settingsGeneration !== memberSettingsGeneration || presenceBusy) return;
            presenceStatus.textContent = "本人确认已到期；当前身份待确认，不使用个人偏好。";
            await readPresence();
          }, Math.min(result.expiresAt - Date.now(), 600000));
        } else if (result?.status === "ambiguous") {
          presenceStatus.textContent = "存在多人或身份冲突；暂不使用个人偏好。";
        } else if (result?.status === "tentative") {
          presenceStatus.textContent = "身份仍在确认；暂不使用个人偏好。";
        } else {
          presenceStatus.textContent = "当前未确认本人在这里；不会据此使用本人的个人偏好。";
        }
      };
      const readPresence = async () => {
        const selected = currentSpace(), read = ++presenceRead;
        if (presenceExpiryTimer !== undefined) clearTimeout(presenceExpiryTimer);
        if (!selected) return;
        presenceStatus.textContent = "正在读取本人确认状态…";
        try {
          const result = await api("identity/self?spaceId=" + encodeURIComponent(selected));
          if (read === presenceRead && settingsGeneration === memberSettingsGeneration && currentSpace() === selected) showPresence(result);
        } catch (error) {
          if (read === presenceRead && settingsGeneration === memberSettingsGeneration)
            presenceStatus.textContent = "本人状态暂时无法读取，请重新选择空间重试。";
        }
      };
      const submitPresence = async (route) => {
        if (presenceBusy || !currentSpace()) return;
        const selected = currentSpace();
        presenceBusy = true;
        ++presenceRead;
        controls();
        presenceStatus.textContent = route === "confirm" ? "正在确认…" : "正在撤销本人确认…";
        try {
          const result = await api(route, { spaceId: selected });
          if (settingsGeneration !== memberSettingsGeneration) return;
          showPresence(result);
        } catch (error) {
          if (settingsGeneration === memberSettingsGeneration) presenceStatus.textContent = error.message;
        } finally {
          presenceBusy = false;
          controls();
        }
      };
      confirm.onclick = () => submitPresence("confirm");
      clear.onclick = () => submitPresence("identity/clear");
      place.onchange = readPresence;
      controls();
      temporary.append(placeLabel, presenceStatus, confirm, clear);
      await readPresence();
      mount.append(temporary);
      if (location.hash === "#member-presence") temporary.scrollIntoView?.({block: "start"});
      const query = new URLSearchParams(location.search || "");
      const requestedRun = query.has("runId") ? query.get("runId") : null;
      let outcomes = {sessions: []}, experienceError = null, targetSession = null, targetMissing = false;
      try {
        if (requestedRun !== null) {
          const valid = query.getAll("runId").length === 1 && !query.has("memberId") && requestedRun.length <= 240 && /^[A-Za-z0-9][A-Za-z0-9._:-]*$/.test(requestedRun);
          if (!valid) { targetMissing = true; }
          else {
            const result = await api("sessions?runId=" + encodeURIComponent(requestedRun));
            if (result.session?.runId === requestedRun) targetSession = result.session;
            else targetMissing = true;
          }
        } else outcomes = await api("sessions");
      } catch (error) { if (requestedRun && error.status === 404) targetMissing = true; else experienceError = error.message; }
      const completed = targetSession ? [targetSession] : outcomes.sessions.filter(canEvaluateOutcome).slice(0, 10);
      const history = document.createElement("section");
      history.id = "care-experience";
      history.setAttribute("aria-labelledby", "careExperienceTitle");
      const heading = make("h3", "我的照顾体验");
      heading.id = "careExperienceTitle";
      history.append(heading, make("p", "评价已结束的建议或照顾。临时需要不会用于学习；长期偏好始终由本人明确保存或确认。"));
      if (requestedRun !== null) {
        const all = make("a", "查看我的近期体验"); all.href = "/account#care-experience"; history.append(all);
      }
      if (targetMissing) history.append(make("p", "本人没有这次可用体验，记录可能不属于当前成员、已过期或不存在。请查看我的近期体验。"));
      if (experienceError) {
        history.append(make("p", "体验记录暂时无法读取：" + experienceError));
        const retry = make("button", "重试体验记录");
        retry.className = "secondary";
        retry.onclick = memberSettings;
        history.append(retry);
      } else if (!targetMissing && !completed.length) history.append(make("p", "暂无可评价的已结束记录。完成一次建议或照顾后，可在这里记录本次感受。"));
      for (const session of completed) {
        const row = document.createElement("div");
        row.append(make("p", sessionSummary(session)));
        if (canEvaluateOutcome(session)) appendOutcomeActions(row, session);
        else { row.append(make("p", "这次运行尚未结束或尚未验证，当前不能评价。请稍后刷新，或查看共同运行结果。")); const retry = make("button", "刷新这次体验"); retry.onclick = memberSettings; const runs = make("a", "查看运行结果"); runs.href = "/#automations/history"; row.append(retry, runs); }
        history.append(row);
      }
      mount.append(history);
      if (location.hash === "#care-experience") history.scrollIntoView?.({block: "start"});
      if (targetSession && canEvaluateOutcome(targetSession) && !legacyOutcome(targetSession) && openedTargetRun !== requestedRun) {openedTargetRun = requestedRun; openOutcome(targetSession);}
      mount.append(
        make(
          "small",
          "原始照片和声音提取后即删除，最多保留每类5个本地特征。相似分数不是身份准确率。未登记时仍可通过“我正在这里”临时确认。",
        ),
      );
      window.dispatchEvent(new CustomEvent("homesense-member-updated"));
    } catch (e) {
      mount.hidden = false;
      mount.replaceChildren(make("h2", "认识我"), make("p", e.message));
    }
  }
  let enrollmentKind = "face";
  function openEnrollment(kind) {
    enrollmentKind = kind;
    if (!$("identityEnroll"))
      dialog(
        "identityEnroll",
        "登记本人样本",
        '<form id="identityEnrollForm" data-reset-on-close><p id="identityEnrollNote"></p><label>选择样本<input id="identityMedia" type="file" required></label><label><input id="identityConsent" type="checkbox" required>我同意仅在本机提取并保存我本人的识别特征，可随时暂停或清除。</label></form>',
        "本地登记",
        "identityEnrollForm",
      );
    $("identityEnrollNote").textContent =
      kind === "face"
        ? "选择只有本人一张清晰人脸的JPG或PNG。"
        : "选择3–30秒本人单独说话的WAV：16kHz、单声道、16位PCM。声音不会用于克隆或授权高风险操作。";
    $("identityMedia").accept =
      kind === "face" ? "image/jpeg,image/png" : "audio/wav,audio/x-wav";
    $("identityEnrollForm").onsubmit = async (event) => {
      event.preventDefault();
      const file = $("identityMedia").files[0];
      if (!file || file.size > 8 * 1024 * 1024)
        return HomeUI.error("identityEnroll", "请选择不超过8MB的样本");
      HomeUI.busy("identityEnroll", true);
      try {
        const media = await new Promise((resolve, reject) => {
          const r = new FileReader();
          r.onload = () => resolve(r.result);
          r.onerror = reject;
          r.readAsDataURL(file);
        });
        await api("enroll", {
          kind: enrollmentKind,
          consent: $("identityConsent").checked,
          media,
        });
        HomeUI.busy("identityEnroll", false);
        HomeUI.close("identityEnroll", { force: true });
        await memberSettings();
      } catch (e) {
        HomeUI.error("identityEnroll", e.message);
      } finally {
        HomeUI.busy("identityEnroll", false);
      }
    };
    HomeUI.open("identityEnroll");
  }
  // Member self-service stays here; automation authoring has one workspace.
  const mount = null;
  function preferenceLink(spaceId) {
    const link = make("a", "设置长期偏好");
    link.href = "/preferences" + (spaceId ? "?spaceId=" + encodeURIComponent(spaceId) : "");
    return link;
  }
  function canEvaluateOutcome(session) {
    return Boolean(session?.endedAt && ((session.mode === "observe" && session.observedProposal) || (session.mode === "execute" && session.verified)));
  }
  function legacyOutcome(session) {
    return Boolean(session.legacyFeedback) && !session.feedback?.id;
  }
  function appendOutcomeActions(target, session) {
    if (session.legacyFeedback) {
      const old = session.legacyFeedback;
      const verdict = {suitable: "当时合适", temporary: "当时为临时需要", adjust: "当时建议调整"}[old.verdict] || "旧体验记录";
      const value = old.verdict === "adjust" && Number.isFinite(old.value) ? " · 建议亮度 " + old.value + "%" : "";
      target.append(make("p", "旧反馈，仅供查看，不用于新学习 · " + verdict + value));
    }
    if (!legacyOutcome(session)) {
      const feedback = make("button", session.feedback?.id ? "修改反馈" : session.mode === "observe" ? "评价这个建议" : "评价这次照顾");
      feedback.className = "secondary";
      feedback.onclick = () => openOutcome(session);
      target.append(feedback);
    }
    target.append(preferenceLink(session.spaceId));
  }
  function feedbackMessage(result, verdict) {
    if (verdict === "temporary") return "已记录本次临时需要，不参与学习，长期偏好未改变。";
    if (result.candidateState === "handled") return "反馈已保存。这组反馈的建议已处理，不会重复生成；可直接设置长期偏好。长期偏好未改变。";
    if (result.candidateState === "pending") return "反馈已保存，已有待确认建议。请在个人偏好中核对；长期偏好未改变。";
    if (result.candidateState === "unavailable") return "反馈已保存，记忆暂时不可用。可稍后到个人偏好查看；长期偏好未改变。";
    if (result.candidateState === "collecting") return "反馈已保存。系统会自动整理合格的结果证据，当前无需操作；长期偏好未改变。";
    return "反馈已保存，仅记录本次体验，长期偏好未改变。";
  }
  function openOutcome(session) {
    if (!canEvaluateOutcome(session)) { $("status").textContent = "这次运行尚未结束或尚未验证，当前不能评价。请稍后刷新。"; return; }
    if (legacyOutcome(session)) {
      $(mount ? "careStatus" : "status").textContent = "旧反馈仅供查看，不用于新学习。可直接设置长期偏好。";
      return;
    }
    if (!$("careOutcome"))
      dialog(
        "careOutcome",
        "评价这次照顾",
        '<form id="careOutcomeForm"><p id="careOutcomeSummary"></p><label>你的感受<select id="careVerdict"><option value="suitable">这次合适</option><option value="temporary">只是临时需要，不要学习</option><option value="adjust">这次亮度不合适，记录建议亮度</option></select></label><div id="careValueLabel" hidden><label>本次建议亮度 %<input id="careValue" type="number" min="1" max="100" value="40"></label></div><p>反馈只记录本次体验。合格的真实结果证据会由系统自动整理为待确认建议；长期偏好需本人确认，观察建议不代表设备已执行。明确希望以后这样，请使用“设置长期偏好”。</p></form>',
        "保存反馈",
        "careOutcomeForm",
      );
    $("careOutcomeSummary").textContent = sessionSummary(session);
    $("careOutcomeTitle").textContent =
      session.mode === "observe"
        ? "评价这次观察建议（未执行）"
        : "评价这次照顾";
    $("careVerdict").options[0].textContent =
      session.mode === "observe" ? "这个建议适合我" : "这次照顾合适";
    $("careVerdict").value = session.feedback?.verdict || "suitable";
    $("careValue").value = session.feedback?.value || session.brightness;
    const mode = () => {
      $("careValueLabel").hidden = $("careVerdict").value !== "adjust";
    };
    mode();
    $("careVerdict").onchange = mode;
    let longTerm = $("careOutcomePreference");
    if (!longTerm) {
      longTerm = preferenceLink(session.spaceId);
      longTerm.id = "careOutcomePreference";
      $("careOutcomeForm").append(longTerm);
    }
    longTerm.href = preferenceLink(session.spaceId).href;
    const initialVerdict = $("careVerdict").value, initialValue = String($("careValue").value);
    longTerm.onclick = async event => {
      event.preventDefault();
      if (($("careVerdict").value !== initialVerdict || String($("careValue").value) !== initialValue) &&
          !await HomeUI.confirm({title: "前往长期偏好？", message: "本次反馈尚未保存。返回后仍可重新评价这条记录。", action: "前往长期偏好", cancel: "继续反馈"})) return;
      HomeUI.close("careOutcome", {force: true});
      location.href = longTerm.href;
    };
    $("careOutcomeForm").onsubmit = async (e) => {
      e.preventDefault();
      HomeUI.busy("careOutcome", true);
      try {
        const verdict = $("careVerdict").value;
        const result = await api("feedback", {
          ...(session.runId ? {runId: session.runId} : {}),
          sessionId: session.id,
          verdict: $("careVerdict").value,
          value: Number($("careValue").value),
        });
        HomeUI.busy("careOutcome", false);
        HomeUI.close("careOutcome", { force: true });
        if (!mount) await memberSettings();
        $(mount ? "careStatus" : "status").textContent = feedbackMessage(result, verdict);
      } catch (err) {
        HomeUI.error("careOutcome", err.message);
      } finally {
        HomeUI.busy("careOutcome", false);
      }
    };
    HomeUI.open("careOutcome");
  }
  memberSettings();

})();
