// Same-origin feature panels retain their backend permissions and session.
(() => {
  const headings = document.createElement("style");
  headings.textContent =
    'html:not([data-view="home"]):not([data-view="spaces"]) #greeting,html:not([data-view="home"]):not([data-view="spaces"]) .top-actions{display:none}.view>.section-head>div>.eyebrow,.view>.section-head>div>h2{display:none}';
  document.head.append(headings);
  const settingsCleanup = document.createElement("style");
  settingsCleanup.textContent =
    'html[data-view="settings"] #greeting,html[data-view="settings"] .top-actions,html[data-view="settings"] #view-settings>.section-head h2,html[data-view="settings"] #view-settings>.section-head .eyebrow{display:none}';
  document.head.append(settingsCleanup);
  const style = document.createElement("style");
  style.textContent =
    "[hidden]{display:none!important}.feature-tabs button.active{background:var(--active-surface);border-color:var(--mint);color:var(--text)}.feature-frame{width:100%;min-height:300px;border:0;border-radius:18px;background:var(--panel)}.feature-intro{padding:20px;margin-bottom:16px}.feature-tabs{display:flex;gap:8px;margin:16px 0;flex-wrap:wrap}.feature-tabs button{cursor:pointer}";
  document.head.append(style);
  // Only known application destinations may escape an embedded feature page.
  function embeddedDestination(route) {
    if (route.origin !== location.origin || route.pathname !== "/" || route.search) return null;
    const routes = {
      "": ["home"], "#home": ["home"], "#home/devices": ["spaces"], "#home/3d": ["home3d"],
      "#automations": ["automations", "rules"], "#automations/rules": ["automations", "rules"],
      "#automations/history": ["automations", "history"], "#memory": ["memory"],
      "#perception/state": ["perception", "state"],
    };
    return Object.hasOwn(routes, route.hash) ? routes[route.hash] : null;
  }
  function navigateEmbeddedApp(event, doc, route) {
    const destination = embeddedDestination(route);
    if (!destination) return false;
    event.preventDefault();
    // Modal tasks own their close/dirty/busy handling. Never bypass it to navigate.
    const modal = document.querySelector("dialog[open]") || doc.querySelector("dialog[open]");
    if (modal) { modal.focus?.(); return true; }
    showView(destination[0], { automationTab: destination[1] || null });
    if (document.documentElement.dataset.view !== destination[0]) return true;
    const heading = document.getElementById("pageTitle");
    if (heading) { heading.setAttribute("tabindex", "-1"); heading.focus({preventScroll:true}); }
    return true;
  }
  function accountDestination(route) {
    if (route.origin !== location.origin || route.pathname !== "/account" || !["", "#care-experience"].includes(route.hash)) return null;
    const keys = [...route.searchParams.keys()];
    if (!keys.length) return "/account" + route.hash;
    const runs = route.searchParams.getAll("runId");
    if (keys.length !== 1 || keys[0] !== "runId" || runs.length !== 1 || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,159}$/.test(runs[0]) || route.hash !== "#care-experience") return null;
    return "/account?runId=" + encodeURIComponent(runs[0]) + "#care-experience";
  }
  function navigateAccountLink(event, doc, route) {
    const destination = accountDestination(route);
    if (!destination || event.defaultPrevented || (event.button !== undefined && event.button !== 0) || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return false;
    const account = document.querySelector("iframe[data-account-frame]");
    if (!account) return false;
    event.preventDefault();
    const modal = document.querySelector("dialog[open]") || doc.querySelector("dialog[open]");
    if (modal) { modal.focus?.(); return true; }
    openSetting("account");
    if (document.documentElement.dataset.view !== "settings") return true;
    if (account.getAttribute("src") !== destination) account.src = destination;
    account.focus({preventScroll:true});
    return true;
  }
  function frame(url, title) {
    const el = document.createElement("iframe");
    el.className = "feature-frame";
    el.title = title;
    el.src = url;
    el.loading = "lazy";
    el.addEventListener("load", () => {
      try {
        const doc = el.contentDocument;
        doc.body.classList.add("embedded");
        el.style.display = "block";
        el.setAttribute("scrolling", "no");
        const resize = () => {
          el.style.height =
            Math.max(
              300,
              Math.ceil(doc.body.getBoundingClientRect().height) + 40,
            ) + "px";
        };
        const sizeObserver = new ResizeObserver(resize);
        sizeObserver.observe(doc.body);
        el.contentWindow.addEventListener(
          "pagehide",
          () => sizeObserver.disconnect(),
          { once: true },
        );
        requestAnimationFrame(resize);
        const theme = () => {
          doc.documentElement.dataset.theme = document.documentElement.dataset.theme;
          doc.documentElement.style.colorScheme =
            document.documentElement.dataset.theme === "arctic"
              ? "light"
              : "dark";
        };
        theme();
        const themeObserver = new MutationObserver(theme);
        themeObserver.observe(document.documentElement, {
          attributes: true,
          attributeFilter: ["data-theme", "style"],
        });
        el.contentWindow.addEventListener(
          "pagehide",
          () => themeObserver.disconnect(),
          { once: true },
        );
        const css = doc.createElement("style");
        css.textContent =
          "body{margin:0 auto!important;padding:20px!important;max-width:100%!important;background:transparent!important}body>a:first-of-type{display:none}";
        doc.head.append(css);
        doc.addEventListener("click", (e) => {
          const a = e.target.closest("a");
          if (!a) return;
          const route = new URL(a.href, location.origin);
          if (route.origin !== location.origin) return;
          if (navigateEmbeddedApp(e, doc, route)) return;
          if (navigateAccountLink(e, doc, route)) return;
          if (route.pathname === "/account") return;
          if (route.pathname === "/preferences") {
            e.preventDefault();
            const destination = new URL("/preferences", location.origin);
            const spaceId = route.searchParams.get("spaceId");
            if (spaceId) destination.searchParams.set("spaceId", spaceId);
            location.assign(destination.pathname + destination.search);
          } else if (
            ["/spaces", "/account", "/cameras"].includes(route.pathname)
          ) {
            e.preventDefault();
            openSetting(
              {
                "/spaces": "spaces",
                "/account": "account",
                "/cameras": "vision",
              }[route.pathname],
            );
          }
        });
      } catch {}
    });
    return el;
  }
  const automations = document.getElementById("view-automations");
  const perception = document.getElementById("view-perception");
  const cameraTab = document.createElement("button");
  cameraTab.className = "ghost";
  cameraTab.dataset.perceptionTab = "cameras";
  cameraTab.textContent = "视频感知矩阵";
  perception.querySelector(".automation-tabs").append(cameraTab);
  const cameraPanel = document.createElement("div");
  cameraPanel.className = "automation-panel";
  cameraPanel.dataset.perceptionPanel = "cameras";
  cameraPanel.append(frame("/cameras", "视频感知矩阵管理"));
  document.getElementById("perceptionPanels").append(cameraPanel);
  cameraTab.onclick = () => showPerceptionTab("cameras");
  // Old lighting bookmarks use the same canonical automation workspace.
  const previous = showAutomationTab;
  showAutomationTab = (next, options = {}) => previous(next === "lighting" ? "rules" : next, options);
  const settings = document.getElementById("view-settings");
  const oldEntry = settings.querySelector('a[href="/account"]');
  if (oldEntry) oldEntry.remove();
  const spacesButton = document.createElement("button");
  spacesButton.className = "ghost";
  spacesButton.textContent = "空间管理";
  spacesButton.dataset.settings = "spaces";
  settings.querySelector(".settings-nav").append(spacesButton);
  const spacesPanel = document.createElement("div");
  spacesPanel.className = "settings-panel";
  spacesPanel.dataset.panel = "spaces";
  spacesPanel.append(frame("/spaces", "空间管理"));
  settings.querySelector(".settings-shell").children[1].append(spacesPanel);
  const cameraSettings = document.createElement("div");
  cameraSettings.className = "settings-wide";
  cameraSettings.append(frame("/cameras?manage=1", "统一摄像头配置"));
  settings.querySelector('[data-panel="vision"]').prepend(cameraSettings);
  const cameraAdvanced = document.createElement("details");
  cameraAdvanced.className = "card settings-wide settings-advanced";
  const cameraSummary = document.createElement("summary");
  cameraSummary.textContent = "预览与分析设置";
  cameraAdvanced.append(cameraSummary);
  const visionPanel = settings.querySelector('[data-panel="vision"]');
  for (const card of [...visionPanel.children])
    if (card !== cameraSettings) cameraAdvanced.append(card);
  visionPanel.append(cameraAdvanced);
  for (const id of ["vadOn", "maxUtterance"]) {
    const card = document.getElementById(id)?.closest(".card");
    if (!card) continue;
    const advanced = document.createElement("details");
    advanced.className = "card settings-advanced";
    const summary = document.createElement("summary");
    summary.textContent =
      id === "vadOn" ? "高级设置 · 语音检测" : "高级设置 · 识别与反馈";
    advanced.append(summary);
    while (card.children.length) advanced.append(card.firstElementChild);
    advanced.querySelector("h3")?.remove();
    card.replaceWith(advanced);
  }
  const accountButton = document.createElement("button");
  accountButton.className = "ghost";
  accountButton.textContent = "账号与成员";
  accountButton.dataset.settings = "account";
  settings.querySelector(".settings-nav").append(accountButton);
  const accounts = document.createElement("div");
  accounts.className = "settings-panel";
  accounts.dataset.panel = "account";
  const accountFrame = frame("/account", "账号与成员管理");
  accountFrame.dataset.accountFrame = "";
  accounts.append(accountFrame);
  document.addEventListener("click", event => {
    const link = event.target.closest("a");
    if (link) navigateAccountLink(event, document, new URL(link.href, location.origin));
  });
  settings.querySelector(".settings-shell").children[1].append(accounts);
  const usageButton = document.createElement("button");
  usageButton.className = "ghost";
  usageButton.textContent = "用量与账单";
  usageButton.dataset.settings = "usage";
  settings.querySelector(".settings-nav").append(usageButton);
  const usagePanel = document.createElement("div");
  usagePanel.className = "settings-panel";
  usagePanel.dataset.panel = "usage";
  usagePanel.append(frame("/usage", "模型用量与账单"));
  settings.querySelector(".settings-shell").children[1].append(usagePanel);
  const usageEntry = document.createElement("a");
  usageEntry.href = "#settings/usage";
  usageEntry.textContent = "查看用量账单 →";
  usageEntry.className = "usage-entry";
  usageEntry.onclick = (e) => {
    e.preventDefault();
    openSetting("usage");
  };
  document.getElementById("sideStatus").after(usageEntry);
  const maintenanceButton = document.createElement("button");
  maintenanceButton.dataset.settings = "maintenance";
  maintenanceButton.textContent = "系统维护";
  settings.querySelector(".settings-nav").append(maintenanceButton);
  const maintenance = document.createElement("section");
  maintenance.className = "settings-panel";
  maintenance.dataset.panel = "maintenance";
  maintenance.innerHTML =
    '<div class="card"><h3>系统操作</h3><p class="muted">重启会暂时中断摄像头、语音和自动化；保存的设置不会被删除。</p></div>';
  maintenance
    .querySelector(".card")
    .append(document.getElementById("restartSystem"));
  settings.querySelector(".settings-shell").children[1].append(maintenance);
  const nav = settings.querySelector(".settings-nav");
  nav.id = "settingsCategories";
  settings.dataset.categoriesOpen = "false";
  const categoryPicker = document.createElement("button");
  categoryPicker.className = "settings-category-picker";
  categoryPicker.type = "button";
  categoryPicker.setAttribute("aria-controls", nav.id);
  categoryPicker.setAttribute("aria-expanded", "false");
  const categoryName = document.createElement("span");
  const categoryAction = document.createElement("small");
  categoryAction.textContent = "切换分类 ⌄";
  categoryPicker.append(categoryName, categoryAction);
  nav.before(categoryPicker);
  function closeCategories() {
    settings.dataset.categoriesOpen = "false";
    categoryPicker.setAttribute("aria-expanded", "false");
  }
  categoryPicker.onclick = () => {
    const open = settings.dataset.categoriesOpen !== "true";
    settings.dataset.categoriesOpen = String(open);
    categoryPicker.setAttribute("aria-expanded", String(open));
  };
  nav.addEventListener("keydown", event => {
    if (event.key === "Escape" && settings.dataset.categoriesOpen === "true") {
      closeCategories(); categoryPicker.focus();
    }
  });
  const groups = [
    ["家庭与接入", ["connect", "spaces", "vision"]],
    ["智能与交互", ["ai", "voice", "speaker"]],
    ["系统管理", ["account", "usage", "privacy", "appearance", "maintenance"]],
  ];
  for (const [index, [label, keys]] of groups.entries()) {
    const group = document.createElement("div");
    group.className = "settings-group";
    group.setAttribute("role", "group");
    const title = document.createElement("div");
    title.className = "settings-group-label";
    title.id = "settings-group-" + index;
    title.textContent = label;
    group.setAttribute("aria-labelledby", title.id);
    group.append(title);
    for (const key of keys) {
      const button = nav.querySelector(`[data-settings="${key}"]`);
      if (button) group.append(button);
    }
    nav.append(group);
  }
  const labels = {
    ai: "模型与智能",
    speaker: "音箱播报",
    privacy: "隐私与数据",
    vision: "摄像头",
    connect: "家庭连接",
  };
  for (const [key, label] of Object.entries(labels)) {
    const b = nav.querySelector(`[data-settings="${key}"]`);
    if (b) b.textContent = label;
  }
  const aiPanel = settings.querySelector('[data-panel="ai"]');
  const aiConnection = document.getElementById("aiKey")?.closest(".card");
  if (aiConnection) {
    aiConnection.querySelector("h3").textContent = "模型服务连接";
    aiPanel.prepend(aiConnection);
  }
  const prompts = document.getElementById("analysisPrompt")?.closest(".card");
  if (prompts) {
    const advanced = document.createElement("details");
    advanced.className = "card";
    const summary = document.createElement("summary");
    summary.textContent = "高级设置 · 系统提示词";
    advanced.append(summary);
    while (prompts.children.length) advanced.append(prompts.firstElementChild);
    advanced.querySelector("h3")?.remove();
    prompts.replaceWith(advanced);
  }
  // Configuration is a reading/editing flow, not a two-column dashboard.
  for (const id of [
    "aiKey",
    "aiBaseUrl",
    "modelDeployment",
    "visionModel",
    "commandModel",
    "asrModelAI",
    "analysisPrompt",
    "qaPrompt",
  ]) {
    const input = document.getElementById(id);
    const label = input?.closest(".field")?.querySelector("label");
    if (label) label.htmlFor = id;
  }
  const caption = document.getElementById("voiceCaption");
  const voiceEntry = document.createElement("button");
  voiceEntry.id = "voiceSubtitlesToggle";
  voiceEntry.className = "ghost voice-entry";
  voiceEntry.textContent = "语音字幕";
  voiceEntry.setAttribute("aria-controls", "voiceCaption");
  voiceEntry.setAttribute("aria-expanded", "false");
  voiceEntry.onclick = () => toggleVoiceCaption();
  const topTools = document.createElement("div");
  topTools.className = "top-tools";
  const topActions = document.querySelector(".top-actions");
  if (topActions) topTools.append(topActions);
  topTools.append(voiceEntry);
  document.querySelector(".top").append(topTools);
  caption.setAttribute("role", "region");
  caption.setAttribute("aria-label", "语音实时字幕");
  new MutationObserver(() => {
    voiceEntry.setAttribute(
      "aria-expanded",
      String(caption.classList.contains("visible")),
    );
  }).observe(caption, { attributes: true, attributeFilter: ["class"] });
  const selfSaving = new Set([
    "maintenance",
    "account",
    "usage",
    "spaces",
    "vision",
    "appearance",
    "privacy",
  ]);
  function selectSetting(key, { updateHash = true } = {}) {
    if (!settings.querySelector(`[data-panel="${key}"]`)) key = "connect";
    nav.querySelectorAll("button").forEach((el) => {
      const selected = el.dataset.settings === key;
      el.classList.toggle("active", selected);
      el.setAttribute("aria-pressed", String(selected));
    });
    settings
      .querySelectorAll(".settings-panel")
      .forEach((el) => el.classList.toggle("active", el.dataset.panel === key));
    const selected = nav.querySelector(`[data-settings="${key}"]`);
    settings.querySelector(".section-head .muted").textContent =
      selected?.textContent || "设置";
    categoryName.textContent = selected?.textContent || "设置分类";
    categoryPicker.setAttribute("aria-label", "切换设置分类，当前：" + categoryName.textContent);
    const restoreCategoryFocus = nav.contains(document.activeElement) && matchMedia("(max-width:900px)").matches;
    closeCategories();
    if (restoreCategoryFocus) categoryPicker.focus();
    document.getElementById("saveSettings").hidden = selfSaving.has(key);
    if (updateHash) history.replaceState(null, "", `#settings/${key}`);
  }
  nav.querySelectorAll("button").forEach((button) => {
    button.onclick = () => selectSetting(button.dataset.settings);
  });
  // Vision controls save locally; each section has a specific action instead of a second global save.
  const analysisInput = document.getElementById("analysisIntervalVision");
  if (analysisInput) {
    analysisInput.min = "10";
    const saveAnalysis = document.createElement("button");
    saveAnalysis.className = "ghost";
    saveAnalysis.textContent = "保存分析间隔";
    saveAnalysis.type = "button";
    analysisInput.closest(".field")?.append(saveAnalysis);
    saveAnalysis.onclick = async () => {
      const value = Number(analysisInput.value);
      if (!Number.isFinite(value) || value < 10) {
        toast("分析间隔至少为 10 秒");
        return;
      }
      saveAnalysis.disabled = true;
      try {
        await api("/api/settings", {
          method: "PUT",
          body: JSON.stringify({
            llm: { analysisIntervalSec: Number(analysisInput.value) },
          }),
        });
        toast("分析间隔已保存");
      } catch (e) {
        toast(e.message);
      } finally {
        saveAnalysis.disabled = false;
      }
    };
  }
  const globalSave = document.getElementById("saveSettings"),
    saveHandler = globalSave.onclick;
  globalSave.onclick = async () => {
    globalSave.disabled = true;
    try {
      await saveHandler();
    } catch (e) {
      toast("保存失败 · " + e.message);
    } finally {
      globalSave.disabled = false;
    }
  };
  selectSetting(
    location.hash.startsWith("#settings/")
      ? location.hash.split("/")[1]
      : "connect",
    { updateHash: false },
  );
  document
    .querySelector('.nav [data-view="settings"]')
    .addEventListener("click", () => selectSetting("connect"));
  window.addEventListener("hashchange", () => {
    if (location.hash.startsWith("#settings/")) {
      showView("settings", { updateHash: false });
      selectSetting(location.hash.split("/")[1], { updateHash: false });
    }
  });
  if (location.hash === "#automations/lighting")
    showAutomationTab("rules");
})();

window.addEventListener("homesense-home3d-control", (event) => {
  const device = event.detail?.device || event.detail;
  if (!device?.entity_id || typeof device.state !== "string") return;
  if(event.detail?.intent==='panel-action'&&(document.hidden||document.documentElement.dataset.view!=='home3d'||document.querySelector('#home3d-root')?.dataset.edit!=='false'))return;
  const index = state.devices.findIndex(
    (d) => d.entity_id === device.entity_id,
  );
  if (index < 0) state.devices.push(device);
  else state.devices[index] = DeviceModel.mergeState(state.devices[index],device);
  if(event.detail?.intent === 'panel-action' && event.detail.action) panelDevice(device.entity_id,event.detail.action.key,event.detail.action.value);
  else if(event.detail?.intent === 'action' && event.detail.action) quickDevice(device.entity_id,event.detail.action.key,event.detail.action.value);
  else if(event.detail?.intent === 'toggle') toggleDevice(device.entity_id);
  else openDevice(device.entity_id);
});
