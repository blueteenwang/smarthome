/* Shared task dialogs. Native dialog provides modal focus containment and background inertness. */
(() => {
  const homeDocument = document;
  const host = (() => {
    try {
      if (parent !== window && parent.location.origin === location.origin)
        return parent;
    } catch {}
    return window;
  })();
  const dialogs = new Map();
  const states = new WeakMap();
  function styles() {
    if (host.document.querySelector("link[data-home-dialog-style]")) return;
    const link = host.document.createElement("link");
    link.rel = "stylesheet";
    link.href = "/interaction.css";
    link.dataset.homeDialogStyle = "";
    host.document.head.append(link);
  }
  function resolve(id) {
    const dialog =
      typeof id === "string"
        ? dialogs.get(id) || homeDocument.getElementById(id)
        : id;
    if (!dialog) throw Error("dialog_not_found");
    return dialog;
  }
  function register(dialog) {
    if (states.has(dialog)) return dialog;
    const state = {
      dirty: false,
      busy: false,
      trigger: null,
      placeholder: null,
      buttons: new Map(),
    };
    states.set(dialog, state);
    dialog.setAttribute("tabindex", "-1");
    if (dialog.id) dialogs.set(dialog.id, dialog);
    dialog.querySelectorAll("label").forEach((label, index) => {
      const control =
        label.querySelector("input,select,textarea") ||
        (label.nextElementSibling?.matches("input,select,textarea")
          ? label.nextElementSibling
          : null);
      if (!control) return;
      if (!control.id) control.id = (dialog.id || "task") + "-field-" + index;
      label.htmlFor = control.id;
      const title = [...label.childNodes]
        .filter((node) => node.nodeType === 3)
        .map((node) => node.textContent)
        .join("")
        .trim();
      if (title) control.setAttribute("aria-label", title);
      const hint = label.querySelector("small");
      if (hint) {
        if (!hint.id) hint.id = control.id + "-hint";
        control.setAttribute("aria-describedby", hint.id);
      }
    });
    dialog.addEventListener("input", () => {
      if (dialog.dataset.guardChanges !== "false") state.dirty = true;
    });
    dialog.addEventListener("change", () => {
      if (dialog.dataset.guardChanges !== "false") state.dirty = true;
    });
    dialog.addEventListener("keydown", (event) => {
      if (event.key !== "Tab") return;
      const items = [
        ...dialog.querySelectorAll(
          'button:not(:disabled),input:not(:disabled):not([type=hidden]),select:not(:disabled),textarea:not(:disabled),a[href],[tabindex]:not([tabindex="-1"])',
        ),
      ].filter((el) => el.getClientRects().length && !el.closest("[inert]"));
      const first = items[0],
        last = items[items.length - 1],
        active = dialog.ownerDocument.activeElement;
      if (!first) {
        event.preventDefault();
        dialog.focus();
      } else if (
        event.shiftKey &&
        (active === first || !dialog.contains(active))
      ) {
        event.preventDefault();
        last.focus();
      } else if (
        !event.shiftKey &&
        (active === last || !dialog.contains(active))
      ) {
        event.preventDefault();
        first.focus();
      }
    });
    dialog.addEventListener("cancel", (event) => {
      event.preventDefault();
      requestClose(dialog);
    });
    dialog.addEventListener("click", async (event) => {
      if (event.target.closest("[data-dialog-close]")) {
        requestClose(dialog);
        return;
      }
      const link = event.target.closest("a[data-feature]");
      if (!link) return;
      event.preventDefault();
      if (state.busy) return;
      if (
        state.dirty &&
        !(await confirm(
          {
            title: "离开当前编辑？",
            message: "尚未保存的内容将被清除。",
            action: "离开编辑",
            cancel: "继续编辑",
            danger: true,
          },
          dialog,
        ))
      )
        return;
      close(dialog, { force: true });
      if (typeof host.openSetting === "function")
        host.openSetting(link.dataset.feature);
      else host.location.href = link.href;
    });
    dialog.addEventListener("close", () => {
      state.dirty = false;
      const root = host.document.documentElement;
      if (
        !host.document.querySelector("dialog[open]") &&
        root.hasAttribute("data-dialog-scroll-lock")
      ) {
        root.style.overflow = root.dataset.dialogScrollLock;
        delete root.dataset.dialogScrollLock;
      }
      dialog
        .querySelectorAll("[data-reset-on-close]")
        .forEach((form) => form.reset());
      if (state.placeholder?.isConnected) {
        state.placeholder.replaceWith(dialog);
        state.placeholder = null;
      }
      let trigger = state.trigger;
      if (trigger && !trigger.isConnected) {
        const doc = trigger.ownerDocument;
        trigger = trigger.id
          ? doc.getElementById(trigger.id)
          : trigger.dataset.device
            ? doc.querySelector(
                '[data-device="' + CSS.escape(trigger.dataset.device) + '"]',
              )
            : null;
      }
      if (trigger?.isConnected) trigger.focus({ preventScroll: true });
      dialog.dispatchEvent(new CustomEvent("task-closed"));
    });
    return dialog;
  }
  function open(id, trigger) {
    const dialog = register(resolve(id)),
      state = states.get(dialog);
    if (dialog.open) return dialog;
    styles();
    state.trigger = trigger || homeDocument.activeElement;
    state.dirty = false;
    dialog.querySelectorAll("[data-dialog-error]").forEach((el) => {
      el.textContent = "";
      el.hidden = true;
    });
    if (dialog.ownerDocument !== host.document) {
      state.placeholder = homeDocument.createComment("task-dialog");
      dialog.replaceWith(state.placeholder);
      host.document.body.append(dialog);
    }
    const root = host.document.documentElement;
    if (!root.hasAttribute("data-dialog-scroll-lock")) {
      root.dataset.dialogScrollLock = root.style.overflow;
      root.style.overflow = "hidden";
    }
    dialog.showModal();
    const initial =
      dialog.querySelector("[autofocus]") ||
      [
        ...dialog.querySelectorAll(
          'input:not([type="hidden"]):not(:disabled),select:not(:disabled),textarea:not(:disabled),button',
        ),
      ].find(
        (el) =>
          el.getClientRects().length && !el.classList.contains("hs-close"),
      ) ||
      dialog.querySelector("[data-dialog-close]");
    initial?.focus({ preventScroll: true });
    return dialog;
  }
  function close(id, { force = false } = {}) {
    const dialog = resolve(id),
      state = states.get(dialog);
    if (state?.busy) return false;
    if (!force) {
      requestClose(dialog);
      return false;
    }
    if (dialog.open) dialog.close();
    return true;
  }
  async function requestClose(dialog) {
    const state = states.get(dialog);
    if (state.busy) return;
    const pending = dialog.querySelector("[data-inline-confirm]");
    if (pending) {
      pending.querySelector("[data-confirm-cancel]")?.click();
      return;
    }
    if (
      state.dirty &&
      !(await confirm(
        {
          title: "放弃未保存的更改？",
          message: "尚未提交的内容将被清除。",
          action: "放弃更改",
          cancel: "继续编辑",
          danger: true,
        },
        dialog,
      ))
    )
      return;
    close(dialog, { force: true });
  }
  function busy(id, value) {
    const dialog = resolve(id),
      state = states.get(dialog);
    state.busy = value;
    dialog.setAttribute("aria-busy", String(value));
    dialog.querySelector("[data-dialog-body]")?.toggleAttribute("inert", value);
    dialog.querySelectorAll("button").forEach((button) => {
      if (value) {
        state.buttons.set(button, button.disabled);
        button.disabled = true;
      } else if (state.buttons.has(button))
        button.disabled = state.buttons.get(button);
    });
    if (!value) state.buttons.clear();
  }
  function error(id, message) {
    const dialog = resolve(id),
      el = dialog.querySelector("[data-dialog-error]");
    if (!el) return;
    el.textContent = message;
    el.hidden = !message;
    if (message) el.focus();
  }
  function confirm(
    options,
    current = host.document.querySelector("dialog.hs-dialog[open]"),
  ) {
    const {
      title,
      message,
      action = "继续",
      cancel = "取消",
      danger = false,
    } = options;
    return new Promise((resolveAnswer) => {
      const doc = host.document,
        box = doc.createElement(current ? "div" : "dialog");
      box.className = current
        ? "hs-inline-confirm"
        : "hs-dialog hs-dialog-small";
      if (current) box.dataset.inlineConfirm = "";
      const heading = doc.createElement("h2");
      heading.textContent = title;
      const headingId = "confirm-" + Math.random().toString(36).slice(2);
      heading.id = headingId;
      box.setAttribute("aria-labelledby", headingId);
      const description = doc.createElement("p");
      description.textContent = message;
      const body = doc.createElement("div");
      body.className = "hs-dialog-body";
      body.append(heading, description);
      const footer = doc.createElement("div");
      footer.className = "hs-dialog-footer";
      const back = doc.createElement("button");
      back.textContent = cancel;
      back.type = "button";
      back.className = "hs-secondary";
      back.dataset.confirmCancel = "";
      const proceed = doc.createElement("button");
      proceed.textContent = action;
      proceed.type = "button";
      proceed.className = danger ? "hs-danger" : "hs-primary";
      footer.append(back, proceed);
      box.append(body, footer);
      const priorFocus = host.document.activeElement;
      let settled = false;
      function finish(value) {
        if (settled) return;
        settled = true;
        if (!current) {
          close(box, { force: true });
          box.remove();
        } else {
          box.remove();
          if (priorFocus?.isConnected) priorFocus.focus();
        }
        resolveAnswer(value);
      }
      back.onclick = () => finish(false);
      proceed.onclick = () => finish(true);
      if (current) current.append(box);
      else {
        box.dataset.guardChanges = "false";
        doc.body.append(box);
        register(box);
        box.addEventListener("close", () => finish(false), { once: true });
        open(box);
      }
      back.focus();
    });
  }
  function find(id) {
    const local = homeDocument.getElementById(id);
    if (local) return local;
    for (const dialog of dialogs.values()) {
      if (dialog.id === id) return dialog;
      const child = dialog.querySelector('[id="' + CSS.escape(id) + '"]');
      if (child) return child;
    }
    return null;
  }
  // Load before the first task opens, including tasks hosted by a parent page.
  styles();
  homeDocument.querySelectorAll("dialog.hs-dialog").forEach(register);
  window.HomeUI = {
    open,
    close,
    busy,
    error,
    confirm,
    find,
    clean: (id) => {
      states.get(resolve(id)).dirty = false;
    },
  };
  window.addEventListener("pagehide", () => {
    for (const dialog of dialogs.values()) {
      if (dialog.open) {
        states.get(dialog).busy = false;
        close(dialog, { force: true });
      }
    }
  });
})();
