(() => {
  "use strict";

  const dict = {
    zh: {
      "native-title": "添加和切换供应商", "native-subtitle": "登录 Sub2API 账号，选择它在 Magpie 中使用的供应商模式。",
      back: "返回站点设置", "account-label": "Sub2API 账号", "mode-label": "供应商模式",
      "plugin-option": "插件供应商", "group-option": "原生供应商 · 按分组", "site-option": "原生供应商 · 合并所有 Key",
      "slot-label": "站点", "method-label": "登录方式", "password-option": "邮箱和密码", "token-option": "浏览器令牌",
      "address-label": "站点地址", "email-label": "登录邮箱", "password-label": "密码", "token-label": "浏览器令牌",
      "token-hint": "可粘贴 auth_token，或含 auth_token 和 refresh_token 的 JSON。",
      "affected-title": "仍引用旧供应商", "affected-hint": "切换后请重新选择这些配置使用的模型。",
      pluginHint: "使用 Sub2API 插件的模型路由、自动同步 Key 和签到。",
      groupHint: "每个分组使用一张供应商卡片，同名模型可以分开选择。",
      siteHint: "此账号的 Key 合并到一张卡片，同名模型由 Magpie 选择 Key。",
      "prune-label": "删除已无可用 Key 的原生供应商",
      preview: "预览变更", "confirm-title": "确认供应商变更", cancel: "取消", apply: "确认应用",
      loading: "正在读取已登录账号…", newAccount: "登录账号", otherSite: "输入站点地址",
      planning: "正在读取站点 Key 并计算变更…", applying: "正在应用…",
      unchanged: "当前供应商已是最新状态。", success: "已保存。可在供应商页面查看结果。",
      currentMode: "当前模式", accountAdded: "添加账号", accountRemoved: "移除此账号，保留共享卡片",
      saveSession: "保存这次登录，以便之后同步 Key 或切换模式。",
      agent: "Agent", group: "路由组", provider: "供应商",
      expired: "同步页面授权已过期，请返回站点设置重新打开。",
      created: "新增", updated: "更新", deleted: "删除", none: "无",
      cleared: "清空失效 Key", deleteHint: "删除会移除旧卡片及其模型选择、路由等设置。已有用量记录会保留。",
    },
    en: {
      "native-title": "Add or change providers", "native-subtitle": "Sign in to a Sub2API account and choose how Magpie should use it.",
      back: "Back to site settings", "account-label": "Sub2API account", "mode-label": "Provider mode",
      "plugin-option": "Plugin provider", "group-option": "Native providers by group", "site-option": "One native provider with all keys",
      "slot-label": "Site", "method-label": "Sign-in method", "password-option": "Email and password", "token-option": "Browser token",
      "address-label": "Site URL", "email-label": "Email", "password-label": "Password", "token-label": "Browser token",
      "token-hint": "Paste auth_token, or JSON containing auth_token and refresh_token.",
      "affected-title": "Still using the old providers", "affected-hint": "Choose new models for these configurations after switching.",
      pluginHint: "Use the plugin's model routing, automatic key sync and daily check-in.",
      groupHint: "Each group gets a provider card, so models with the same name can be selected separately.",
      siteHint: "This account's keys share one card. Magpie chooses a key for models with the same name.",
      "prune-label": "Delete native providers that have no usable keys",
      preview: "Preview changes", "confirm-title": "Review provider changes", cancel: "Cancel", apply: "Apply changes",
      loading: "Loading signed-in accounts…", newAccount: "Sign in to an account", otherSite: "Enter a site URL",
      planning: "Reading keys and preparing the preview…", applying: "Applying changes…",
      unchanged: "Your providers are up to date.", success: "Changes saved. View the results in Providers.",
      currentMode: "Current mode", accountAdded: "Add the account", accountRemoved: "Remove this account from the shared card",
      saveSession: "Save this sign-in for future key syncs or mode changes.",
      agent: "Agent", group: "Routing group", provider: "Provider",
      expired: "The sync session expired. Open it again from site settings.",
      created: "Add", updated: "Update", deleted: "Delete", none: "None",
      cleared: "Clear unusable keys", deleteHint: "Deleting a card removes its settings. Its existing usage history is preserved.",
    },
  };
  const launch = new URLSearchParams(location.hash.slice(1));
  const key = launch.get("key");
  const back = launch.get("back");
  let text = dict.zh, plan = null, busy = false, loaded = false;
  let accounts = [], sites = [];
  const actions = ["created", "updated", "deleted"];
  const labels = ["native-title", "native-subtitle", "back", "account-label", "mode-label", "plugin-option", "group-option",
    "site-option", "slot-label", "method-label", "password-option", "token-option", "address-label", "email-label",
    "password-label", "token-label", "token-hint", "prune-label", "preview", "confirm-title", "cancel", "apply",
    "affected-title", "affected-hint"];
  /** Get a control in the settings page. */
  const el = (id) => document.getElementById(id);
  const account = el("account"), mode = el("mode"), dialog = el("confirmation");

  /** Display progress or the result beside the sync controls. */
  function status(message, tone = "info") {
    const region = el("status");
    region.className = `notice${message ? " show " + tone : ""}`;
    region.textContent = message;
  }

  /** Restyle the service document with the theme from the existing Magpie iframe. */
  function theme(value) {
    const root = document.documentElement;
    root.dataset.theme = value.dark ? "dark" : "light";
    root.style.colorScheme = value.dark ? "dark" : "light";
    root.lang = value.lang || "en";
    for (const [token, valueOfToken] of Object.entries(value.tokens || {})) {
      root.style.setProperty("--magpie-" + token, valueOfToken);
    }
    text = root.lang.startsWith("zh") ? dict.zh : dict.en;
    for (const id of labels) el(id).textContent = text[id];
    if (account.options.length) account.options[0].textContent = text.newAccount;
    if (el("slot").options[0]?.value === "") el("slot").options[0].textContent = text.otherSite;
    renderForm();
    if (plan && dialog.open) renderChanges(plan.changes);
  }

  /** Update the fields and mode guidance for the selected account and sign-in method. */
  function renderForm() {
    const signingIn = account.value === "";
    const usingToken = el("method").value === "token";
    const configuredSite = sites.find((item) => item.id === el("slot").value);
    el("credentials").hidden = !signingIn;
    el("address-field").hidden = Boolean(configuredSite);
    el("password-fields").hidden = usingToken;
    el("token-field").hidden = !usingToken;
    el("mode-hint").textContent = text[mode.value + "Hint"];
    const current = accounts.find((entry) => entry.id === account.value);
    const oldModes = current?.modes ?? [];
    el("current-mode").hidden = !oldModes.length;
    el("current-mode").textContent = [text.currentMode, ...oldModes.map((kind) => text[kind + "-option"])].join(" · ");
    el("prune").parentElement.hidden = mode.value === "plugin" || !oldModes.includes(mode.value);
    const ready = !signingIn || ((configuredSite || el("address").value.trim()) &&
      (usingToken ? el("token").value.trim() : el("email").value.trim() && el("password").value));
    el("preview").disabled = busy || !loaded || !ready;
  }

  /** Render just the account, provider labels and affected model picks from the approved preview. */
  function renderChanges(changes) {
    const list = el("changes");
    list.replaceChildren();
    el("confirm-summary").textContent = [plan.label, changes.deleted.length ? text.deleteHint : "",
      plan.saveSession ? text.saveSession : ""].filter(Boolean).join(" ");
    for (const action of actions) {
      const section = document.createElement("section");
      const heading = document.createElement("h3");
      heading.textContent = `${text[action]} · ${changes[action].length}`;
      if (action === "deleted") heading.className = "native-delete";
      section.append(heading);
      const rows = document.createElement("ul");
      for (const item of changes[action]) {
        const row = document.createElement("li");
        const name = document.createElement("span");
        name.textContent = item.name;
        const details = document.createElement("small");
        const note = item.cleared ? text.cleared : item.accountOnly
          ? item.role === "source" ? text.accountRemoved : text.accountAdded
          : "";
        details.textContent = [item.id, note].filter(Boolean).join(" · ");
        row.append(name, details);
        rows.append(row);
      }
      if (!rows.children.length) {
        const empty = document.createElement("li");
        empty.className = "field-hint";
        empty.textContent = text.none;
        rows.append(empty);
      }
      section.append(rows);
      list.append(section);
    }
    const refs = plan.references ?? [];
    el("affected").hidden = !refs.length;
    el("affected-list").replaceChildren(...refs.map((ref) => {
      const item = document.createElement("li");
      item.textContent = `${text[ref.type]} · ${ref.name} · ${ref.models.join(", ")}`;
      return item;
    }));
  }

  /** Read or write only the local settings service via its per-installation capability. */
  async function request(route, payload) {
    const headers = { Authorization: "Bearer " + key };
    if (payload) headers["Content-Type"] = "application/json";
    const result = await fetch(new URL("api/" + route, location.href), {
      method: payload ? "POST" : "GET", headers, body: payload ? JSON.stringify(payload) : undefined,
      credentials: "omit", signal: AbortSignal.timeout(55_000),
    });
    const data = await result.json();
    if (!result.ok) throw new Error(result.status === 403 ? text.expired : data.error);
    return data;
  }

  /** Disable repeat clicks while a request is outstanding. */
  function working(value) {
    busy = value;
    el("back").disabled = value;
    account.disabled = value || !loaded;
    mode.disabled = value;
    for (const id of ["slot", "address", "method", "email", "password", "token", "prune"]) el(id).disabled = value;
    el("apply").disabled = value;
    el("cancel").disabled = value;
    renderForm();
  }

  /** Build the change list and show the confirmation only once the plan is ready. */
  async function preview() {
    working(true);
    status(text.planning);
    try {
      const payload = { account: account.value, mode: mode.value, slot: el("slot").value, prune: el("prune").checked };
      if (!payload.account) {
        Object.assign(payload, { site: el("address").value, method: el("method").value });
        if (payload.method === "token") payload.token = el("token").value;
        else Object.assign(payload, { email: el("email").value, password: el("password").value });
      }
      plan = await request("preview", payload);
      el("password").value = "";
      el("token").value = "";
      if (!plan.saveSession && !actions.some((action) => plan.changes[action].length)) {
        status(text.unchanged, "ok");
        return;
      }
      status("");
      renderChanges(plan.changes);
      dialog.showModal();
      reportSize();
    } catch (error) {
      status(error.message, "err");
    } finally {
      working(false);
    }
  }

  /** Apply the server-side snapshot named in the currently open confirmation. */
  async function apply() {
    working(true);
    try {
      el("apply").textContent = text.applying;
      await request("apply", { id: plan.id });
      dialog.close();
      status(text.success, "ok");
      await loadAccounts(plan.account);
    } catch (error) {
      dialog.close();
      status(error.message, "err");
    } finally {
      plan = null;
      el("apply").textContent = text.apply;
      working(false);
    }
  }

  /** Return to Magpie's original settings document in this frame. */
  function goBack() {
    try {
      const url = new URL(back);
      if (!["http:", "https:", "wails:"].includes(url.protocol) ||
          !/^\/_magpie\/plugin\/[a-f0-9]{32}\/settings\.html$/.test(url.pathname)) return;
      location.replace(url.href);
    } catch {}
  }

  /** Keep the Magpie Settings panel sized to the service document after navigating. */
  function reportSize() {
    parent.postMessage({ magpie: 1, method: "size", params: {
      height: Math.ceil(Math.max(document.documentElement.getBoundingClientRect().height, dialog.open ? dialog.scrollHeight + 32 : 0)),
    } }, "*");
  }

  /** Receive only the host window's theme response and subsequent changes. */
  function onHostMessage(event) {
    if (event.source !== parent || event.data?.magpie !== 1) return;
    if (event.data.event === "theme") theme(event.data.data);
    if (event.data.id === "sub2api-native-hello" && event.data.result) theme(event.data.result);
  }

  /** Rehydrate selections after signing in or switching modes. */
  async function loadAccounts(preferredAccount) {
    const previous = account.value;
    const previousSlot = el("slot").value;
    ({ accounts, sites } = await request("accounts"));
    const preferredSite = sites.find((item) => item.id === launch.get("slot"));
    const visible = preferredSite ? accounts.filter((item) => item.site === preferredSite.site) : accounts;
    account.replaceChildren(new Option(text.newAccount, ""), ...visible.map((item) => new Option(item.label, item.id)));
    if (preferredSite) {
      el("slot").replaceChildren(new Option(preferredSite.name, preferredSite.id));
    } else {
      el("slot").replaceChildren(new Option(text.otherSite, ""), ...sites.map((item) => new Option(item.name, item.id)));
      el("slot").value = previousSlot || (sites.length === 1 ? sites[0].id : "");
    }
    const current = visible.find((item) => item.id === (preferredAccount || previous)) ||
      (!loaded && visible.length === 1 ? visible[0] : undefined);
    if (current) {
      account.value = current.id;
      if (current.mode) mode.value = current.mode;
    }
    loaded = true;
    renderForm();
  }

  /** Initialize the modal and fetch accounts after the themed view is ready. */
  async function boot() {
    window.addEventListener("message", onHostMessage);
    parent.postMessage({ magpie: 1, id: "sub2api-native-hello", method: "hello" }, "*");
    new ResizeObserver(reportSize).observe(document.documentElement);
    el("back").addEventListener("click", goBack);
    el("preview").addEventListener("click", preview);
    el("apply").addEventListener("click", apply);
    el("cancel").addEventListener("click", () => dialog.close());
    dialog.addEventListener("cancel", (event) => { if (busy) event.preventDefault(); });
    dialog.addEventListener("close", reportSize);
    account.addEventListener("change", () => {
      const current = accounts.find((entry) => entry.id === account.value);
      if (current?.mode) mode.value = current.mode;
      el("prune").checked = false;
      renderForm();
    });
    for (const id of ["mode", "slot", "method", "address", "email", "password", "token"]) {
      el(id).addEventListener("input", renderForm);
    }
    if (!key || parent === window) {
      status(text.expired, "err");
      return;
    }
    status(text.loading);
    try {
      await loadAccounts();
      status("");
    } catch (error) {
      status(error.message, "err");
    } finally {
      working(false);
    }
  }
  boot();
})();
