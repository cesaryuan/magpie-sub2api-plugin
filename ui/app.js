(() => {
  "use strict";

  const DEFAULT_ID = "sub2api";
  const MAX_SITES = 17;
  const NATIVE_SYNC_PORT = 38974;
  const MODES = ["plugin", "group", "site"];
  const CHANGE_ACTIONS = ["created", "updated", "deleted"];

  const I18N = {
    zh: {
      title: "Sub2API 站点",
      subtitle: "点击任意站点行展开编辑，可直接在行内切换供应商模式或登录账号。",
      add: "+ 添加站点",
      addBottom: "+ 添加新站点",
      save: "保存",
      saving: "保存中…",
      discard: "放弃",
      cancel: "取消",
      saved: "站点配置已保存。",
      deletedSite: "已删除站点。",
      reorderedSite: "已更新站点顺序。",
      saveFailed: "保存失败：",
      loadFailed: "读取配置失败：",
      showJson: "查看 JSON",
      hideJson: "收起 JSON",
      emptyTitle: "尚未添加 Sub2API 站点",
      emptyText: "添加中转站地址后，即可在同一列表中登录账号并切换插件或原生供应商模式。",
      emptyBtn: "+ 添加第一个站点",
      emptySignInBtn: "直接登录站点账号",
      siteLabel: "站点地址",
      sitePlaceholder: "https://sub2api.example.com",
      nameLabel: "显示名称（可选）",
      namePlaceholder: "留空自动获取",
      nameAutoPlaceholder: (n) => `自动：${n}`,
      idLabel: "自定义 ID（可选）",
      idPlaceholder: "留空自动生成",
      iconLabel: "自定义图标 URL（可选）",
      iconPlaceholder: "留空自动获取",
      up: "上移",
      down: "下移",
      remove: "删除",
      confirmRemove: "确认删除",
      unnamed: "未命名站点",
      draft: "待保存",
      active: "已启用",
      notLoggedIn: "未登录",
      count: (n) => `共 ${n} / ${MAX_SITES} 个站点`,
      countDefault: "默认模式 · 1 个 Sub2API 供应商",
      errSiteRequired: "请填写站点地址",
      errUrl: "请输入有效的 HTTPS 根地址（本机支持 HTTP），不含 /v1 或 /api/v1",
      errIcon: "图标需为 https:// 或 data:image/ 地址",
      errRateLimit: "保存过于频繁，请 1 秒后再试。",
      accountsHeading: "已登录账号",
      accountsCount: (n) => `${n} 个账号`,
      accountsEmpty: "尚未登录此站点账号",
      accountsSaveFirst: "保存站点地址后即可查看或登录账号。",
      accountsConnecting: "正在连接本地账号服务…",
      accountsConnectBtn: "连接查看账号",
      accountsOpenSidebar: "请在侧栏「Sub2API 站点」页管理账号和模式。",
      accountsExpired: "本地账号服务会话已过期。",
      reconnect: "重新连接",
      signInBtn: "登录账号",
      addAccountBtn: "+ 添加账号",
      signInOtherBtn: "登录其他站点",
      methodPassword: "邮箱和密码",
      methodToken: "浏览器令牌",
      emailLabel: "登录邮箱",
      emailPlaceholder: "you@example.com",
      passwordLabel: "密码",
      passwordPlaceholder: "站点登录密码",
      tokenLabel: "浏览器令牌",
      tokenPlaceholder: "粘贴 auth_token 或含 refresh_token 的 JSON",
      tokenHint: "F12 控制台运行 localStorage.getItem('auth_token') 获取。",
      modePlugin: "插件",
      modeGroup: "原生·分组",
      modeSite: "原生·合并",
      modeFullPlugin: "插件供应商",
      modeFullGroup: "原生 · 按分组",
      modeFullSite: "原生 · 合并 Key",
      modeHintPlugin: "保留插件路由、自动同步 Key 与每日签到。",
      modeHintGroup: "每个分组生成独立原生卡片，同名模型可分开选择。",
      modeHintSite: "该账号所有 Key 合并到一张原生卡片，由 Magpie 统一调度。",
      currentModePrefix: "当前：",
      pruneLabel: "删除无可用 Key 的原生供应商",
      actionSwitch: "切换模式",
      actionSwitchTip: "预览并切换该账号在 Magpie 中的供应商模式",
      actionSync: "同步 Key",
      actionSyncTip: "从站点重新拉取最新 API Key 与分组，对比并同步到当前供应商",
      actionLoginPreview: "登录并预览",
      planning: "正在读取站点 Key 并计算变更…",
      applying: "正在应用变更…",
      unchanged: "当前供应商已是最新状态，无需修改。",
      applySuccess: "变更已应用，可在 Magpie 供应商页面查看。",
      unmatchedTitle: "其他已登录账号",
      unmatchedHint: "未归属上方站点列表的账号，可直接切换模式或同步 Key。",
      confirmTitle: "确认供应商变更",
      confirmApply: "确认应用",
      confirmDeleteHint: "删除卡片会移除该卡片的模型选择与路由设置，历史用量记录会保留。",
      confirmSaveSession: "同时保存本次登录，便于之后同步 Key 或切换模式。",
      changeCreated: "新增",
      changeUpdated: "更新",
      changeDeleted: "删除",
      changeCleared: "清空失效 Key",
      changeAccountAdded: "添加账号",
      changeAccountRemoved: "移除此账号（保留共享卡片）",
      affectedTitle: "以下配置仍引用旧供应商",
      affectedHint: "切换后请重新为这些配置选择模型。",
      refAgent: "Agent",
      refGroup: "路由组",
      refProvider: "供应商",
      serviceErrorPrefix: "账号服务不可用：",
      expandAria: "展开或收起站点详情",
    },
    en: {
      title: "Sub2API Sites",
      subtitle: "Click any site row to edit details, or switch provider modes and sign in inline.",
      add: "+ Add site",
      addBottom: "+ Add new site",
      save: "Save",
      saving: "Saving…",
      discard: "Discard",
      cancel: "Cancel",
      saved: "Site saved.",
      deletedSite: "Site removed.",
      reorderedSite: "Site order updated.",
      saveFailed: "Save failed: ",
      loadFailed: "Failed to load options: ",
      showJson: "Show JSON",
      hideJson: "Hide JSON",
      emptyTitle: "No Sub2API sites yet",
      emptyText: "Add a relay site URL to sign in and switch between plugin and native providers in one place.",
      emptyBtn: "+ Add first site",
      emptySignInBtn: "Sign in to a site",
      siteLabel: "Site URL",
      sitePlaceholder: "https://sub2api.example.com",
      nameLabel: "Display name (optional)",
      namePlaceholder: "Auto-fetched",
      nameAutoPlaceholder: (n) => `Auto: ${n}`,
      idLabel: "Custom ID (optional)",
      idPlaceholder: "Auto-generated",
      iconLabel: "Custom icon URL (optional)",
      iconPlaceholder: "Auto-fetched",
      up: "Move up",
      down: "Move down",
      remove: "Remove",
      confirmRemove: "Confirm remove",
      unnamed: "Untitled site",
      draft: "Unsaved",
      active: "Active",
      notLoggedIn: "Not signed in",
      count: (n) => `${n} / ${MAX_SITES} sites`,
      countDefault: "Default · 1 Sub2API provider",
      errSiteRequired: "Site URL is required",
      errUrl: "Enter a valid HTTPS root URL (HTTP allowed for localhost) without /v1 or /api/v1",
      errIcon: "Icon must be an https:// URL or data:image/ URI",
      errRateLimit: "Please wait a second before saving again.",
      accountsHeading: "Signed-in accounts",
      accountsCount: (n) => `${n} account${n === 1 ? "" : "s"}`,
      accountsEmpty: "No account signed in for this site",
      accountsSaveFirst: "Save the site URL to view or sign in accounts.",
      accountsConnecting: "Connecting to local account service…",
      accountsConnectBtn: "Connect to view accounts",
      accountsOpenSidebar: "Open Sub2API Sites from the sidebar to manage accounts and modes.",
      accountsExpired: "Local account session expired.",
      reconnect: "Reconnect",
      signInBtn: "Sign in",
      addAccountBtn: "+ Add account",
      signInOtherBtn: "Sign in to another site",
      methodPassword: "Email & password",
      methodToken: "Browser token",
      emailLabel: "Email",
      emailPlaceholder: "you@example.com",
      passwordLabel: "Password",
      passwordPlaceholder: "Account password",
      tokenLabel: "Browser token",
      tokenPlaceholder: "Paste auth_token or JSON with refresh_token",
      tokenHint: "Run localStorage.getItem('auth_token') in your site's browser console.",
      modePlugin: "Plugin",
      modeGroup: "Native · Group",
      modeSite: "Native · Merged",
      modeFullPlugin: "Plugin provider",
      modeFullGroup: "Native · by group",
      modeFullSite: "Native · all keys",
      modeHintPlugin: "Uses plugin routing, automatic key sync, and daily check-in.",
      modeHintGroup: "Creates one native provider card per group so overlapping models stay separate.",
      modeHintSite: "Merges all keys into one native provider card managed directly by Magpie.",
      currentModePrefix: "Current: ",
      pruneLabel: "Delete native providers without usable keys",
      actionSwitch: "Switch",
      actionSwitchTip: "Preview and switch this account's provider mode in Magpie",
      actionSync: "Sync keys",
      actionSyncTip: "Fetch the latest API keys and groups from the site and sync changes into Magpie",
      actionLoginPreview: "Sign in & preview",
      planning: "Reading keys and preparing preview…",
      applying: "Applying changes…",
      unchanged: "Your providers are already up to date.",
      applySuccess: "Changes applied. View results in Providers.",
      unmatchedTitle: "Other signed-in accounts",
      unmatchedHint: "Accounts not linked to a site row above.",
      confirmTitle: "Review provider changes",
      confirmApply: "Apply changes",
      confirmDeleteHint: "Removing a card clears its model picks and routing rules. Usage history is preserved.",
      confirmSaveSession: "This sign-in will be saved for future syncs and mode switches.",
      changeCreated: "Add",
      changeUpdated: "Update",
      changeDeleted: "Delete",
      changeCleared: "Clear unusable keys",
      changeAccountAdded: "Add account",
      changeAccountRemoved: "Remove this account (keep shared card)",
      affectedTitle: "Still referencing old providers",
      affectedHint: "Choose new models for these configurations after switching.",
      refAgent: "Agent",
      refGroup: "Routing group",
      refProvider: "Provider",
      serviceErrorPrefix: "Account service unavailable: ",
      expandAria: "Expand or collapse site details",
    },
  };

  let nextRowKey = 1;

  function isObject(v) {
    return v !== null && typeof v === "object" && !Array.isArray(v);
  }

  function isLoopback(host) {
    const h = String(host || "").toLowerCase();
    return h === "localhost" || h === "127.0.0.1" || h === "::1" || h === "[::1]";
  }

  function validateSiteUrl(raw) {
    const text = String(raw || "").trim();
    if (!text) return { ok: true, normalized: "" };
    if (text.length > 2048 || /[\u0000-\u0020\u007f\\?#]/.test(text)) return { ok: false, normalized: "" };
    let parsed;
    try { parsed = new URL(text); } catch { return { ok: false, normalized: "" }; }
    if (parsed.username || parsed.password) return { ok: false, normalized: "" };
    if (parsed.protocol !== "https:" && !(parsed.protocol === "http:" && isLoopback(parsed.hostname))) {
      return { ok: false, normalized: "" };
    }
    const p = (parsed.pathname === "/" ? "" : parsed.pathname).replace(/\/+$/, "");
    if (/(?:^|\/)(?:api\/)?v1$/i.test(p)) return { ok: false, normalized: "" };
    return { ok: true, normalized: parsed.origin + p };
  }

  function validateIconUrl(raw) {
    const text = String(raw || "").trim();
    if (!text) return true;
    if (text.length > 384 * 1024) return false;
    return /^(?:https:\/\/|data:image\/)/i.test(text);
  }

  function normalizeRowSnapshot(row) {
    const siteCheck = validateSiteUrl(row.site);
    return {
      id: String(row.id || "").trim(),
      name: String(row.name || "").trim(),
      site: siteCheck.ok ? siteCheck.normalized : String(row.site || "").trim(),
      icon: String(row.icon || "").trim(),
      autoIcon: row.autoIcon !== false,
    };
  }

  function isRowDirty(row) {
    if (!row) return false;
    if (row.isDraft || !row._saved) return true;
    const cur = normalizeRowSnapshot(row);
    const prev = row._saved;
    return cur.id !== prev.id || cur.name !== prev.name || cur.site !== prev.site || cur.icon !== prev.icon;
  }

  function computeProviderIds(rows) {
    const used = new Set();
    return rows.map((row, idx) => {
      const rawId = row.reuseDefault ? DEFAULT_ID : String(row.id || "").trim();
      let host = "";
      const urlCheck = validateSiteUrl(row.site);
      if (urlCheck.ok && urlCheck.normalized) {
        try { host = new URL(urlCheck.normalized).host; } catch {}
      }
      const source = rawId || String(row.name || "").trim() || host;
      let slug = source.toLowerCase().replace(/[^a-z0-9_-]+/g, "-").replace(/-+/g, "-").replace(/^[-_]+|[-_]+$/g, "");
      if (slug === DEFAULT_ID) {
        if (!used.has(DEFAULT_ID)) {
          used.add(DEFAULT_ID);
          return DEFAULT_ID;
        }
        slug = "";
      }
      if (slug.startsWith(`${DEFAULT_ID}-`)) slug = slug.slice(DEFAULT_ID.length + 1);
      if (!slug || !/^[a-z0-9]/.test(slug)) slug = `site-${idx + 1}`;
      const base = `${DEFAULT_ID}-${slug}`.slice(0, 48).replace(/[-_]+$/, "") || `${DEFAULT_ID}-site-${idx + 1}`;
      let candidate = base;
      for (let n = 2; used.has(candidate); n++) {
        const suffix = `-${n}`;
        candidate = `${base.slice(0, 48 - suffix.length)}${suffix}`;
      }
      used.add(candidate);
      return candidate;
    });
  }

  function makeRow({ id = "", name = "", site = "", icon = "", autoIcon = true, isDraft = false }) {
    const row = {
      _key: "r" + (nextRowKey++),
      id,
      name,
      site,
      icon,
      autoIcon: autoIcon !== false,
      isDraft,
      open: isDraft,
      confirmDelete: false,
      _saved: null,
    };
    if (!isDraft) {
      row._saved = normalizeRowSnapshot(row);
    }
    return row;
  }

  function optionsToRows(options) {
    const opts = isObject(options) ? options : {};
    const rows = [];
    const topName = typeof opts.name === "string" ? opts.name.trim() : "";
    const topSite = typeof opts.site === "string" ? opts.site.trim() : "";
    const topIcon = typeof opts.icon === "string" ? opts.icon.trim() : "";
    if (topName || topSite || topIcon) {
      rows.push(makeRow({
        id: DEFAULT_ID,
        name: topName || "Sub2API",
        site: topSite,
        icon: topIcon,
        autoIcon: opts.autoIcon !== false,
      }));
    }
    if (Array.isArray(opts.sites)) {
      let hasDefault = rows.some((r) => r.id === DEFAULT_ID);
      for (const item of opts.sites) {
        if (!isObject(item) || rows.length >= MAX_SITES) continue;
        const id = typeof item.id === "string" ? item.id.trim() : "";
        const name = typeof item.name === "string" ? item.name.trim() : "";
        const site = typeof item.site === "string" ? item.site.trim() : "";
        const icon = typeof item.icon === "string" ? item.icon.trim() : "";
        if (!id && !name && !site) continue;
        const isDef = id.toLowerCase() === DEFAULT_ID && !hasDefault;
        if (isDef) hasDefault = true;
        rows.push(makeRow({
          id: isDef ? DEFAULT_ID : id.replace(/^sub2api-/i, ""),
          name,
          site,
          icon,
          autoIcon: item.autoIcon !== false,
        }));
      }
    }
    return rows;
  }

  function rowsToOptions(rows) {
    if (!Array.isArray(rows) || !rows.length) return {};
    const ids = computeProviderIds(rows);
    const sites = [];
    for (let i = 0; i < rows.length && sites.length < MAX_SITES; i++) {
      const row = rows[i];
      const name = String(row.name || "").trim();
      const siteCheck = validateSiteUrl(row.site);
      const site = siteCheck.ok ? siteCheck.normalized : String(row.site || "").trim();
      const icon = String(row.icon || "").trim();
      const computedId = ids[i];
      const storedId = computedId === DEFAULT_ID
        ? DEFAULT_ID
        : computedId.startsWith(`${DEFAULT_ID}-`)
          ? computedId.slice(DEFAULT_ID.length + 1)
          : computedId;
      const entry = { id: storedId };
      if (name) entry.name = name;
      if (site) entry.site = site;
      if (icon) entry.icon = icon;
      if (row.autoIcon === false) entry.autoIcon = false;
      sites.push(entry);
    }
    return sites.length ? { sites } : {};
  }

  function validateRow(row, t) {
    const err = {};
    const site = String(row.site || "").trim();
    if (!site) {
      err.site = t.errSiteRequired;
    } else if (!validateSiteUrl(site).ok) {
      err.site = t.errUrl;
    }
    if (row.icon && !validateIconUrl(row.icon)) {
      err.icon = t.errIcon;
    }
    return { ok: !err.site && !err.icon, errors: err };
  }

  function validateRows(rows, t) {
    const errors = rows.map(() => ({}));
    let hasError = false;
    rows.forEach((row, idx) => {
      const res = validateRow(row, t);
      errors[idx] = res.errors;
      if (!res.ok) hasError = true;
    });
    return { ok: !hasError, errors };
  }

  function siteHostOf(raw) {
    const check = validateSiteUrl(raw);
    if (!check.ok || !check.normalized) return "";
    try { return new URL(check.normalized).host; } catch { return ""; }
  }

  function monogramOf(title, host) {
    const clean = String(title || host || "S2").trim();
    const first = [...clean][0] || "S";
    if (/[\u4e00-\u9fff]/.test(first)) return first;
    const words = clean.replace(/[^A-Za-z0-9]+/g, " ").trim().split(/\s+/).filter(Boolean);
    if (words.length >= 2) return (words[0][0] + words[1][0]).toUpperCase();
    return clean.replace(/[^A-Za-z0-9]/g, "").slice(0, 2).toUpperCase() || "S2";
  }

  function toneOf(seed) {
    let h = 0;
    const text = String(seed || "");
    for (let i = 0; i < text.length; i++) h = (h * 31 + text.charCodeAt(i)) | 0;
    return Math.abs(h) % 6;
  }

  function buildCommitRows(allRows, commitKey) {
    const committed = [];
    for (const row of allRows) {
      if (row._key === commitKey) {
        committed.push(row);
      } else if (!row.isDraft && row._saved) {
        committed.push({
          ...row,
          id: row._saved.id,
          name: row._saved.name,
          site: row._saved.site,
          icon: row._saved.icon,
          autoIcon: row._saved.autoIcon,
        });
      }
    }
    return committed;
  }

  // Expose pure helpers for Node unit tests
  globalThis.__sub2apiSettingsHelpers = {
    validateSiteUrl,
    validateIconUrl,
    computeProviderIds,
    optionsToRows,
    rowsToOptions,
    validateRow,
    validateRows,
    isRowDirty,
    buildCommitRows,
  };

  if (typeof document === "undefined" || !document.getElementById) return;

  const launchHash = new URLSearchParams(location.hash.slice(1));
  let serviceKey = launchHash.get("key") || "";

  let lang = "zh";
  let options = {};
  let rows = [];
  let rowErrors = new Map();
  let activeProviders = new Map();
  let savingKey = "";
  let globalBusy = false;
  let showJson = false;

  // Local account / native-provider service state
  let serviceState = "idle"; // idle | connecting | ready | panel_only | expired | error
  let serviceError = "";
  let accounts = [];
  let accountDrafts = new Map(); // accountId -> { mode, prune }
  let openSignInKey = ""; // row._key or "__other__"
  let signInDrafts = new Map(); // key -> { method, site, email, password, token, mode }
  let pendingPlan = null;
  let applyingPlan = false;

  const el = {
    title: document.getElementById("page-title"),
    subtitle: document.getElementById("page-subtitle"),
    btnAdd: document.getElementById("btn-add"),
    btnAddBottom: document.getElementById("btn-add-bottom"),
    notice: document.getElementById("notice"),
    list: document.getElementById("sites-list"),
    unmatchedSection: document.getElementById("unmatched-section"),
    unmatchedTitle: document.getElementById("unmatched-title"),
    unmatchedHint: document.getElementById("unmatched-hint"),
    btnOtherSignIn: document.getElementById("btn-other-signin"),
    unmatchedList: document.getElementById("unmatched-list"),
    countInfo: document.getElementById("count-info"),
    btnConnectService: document.getElementById("btn-connect-service"),
    btnJson: document.getElementById("btn-json"),
    jsonBox: document.getElementById("json-box"),
    jsonPreview: document.getElementById("json-preview"),
    dialog: document.getElementById("confirmation"),
    confirmTitle: document.getElementById("confirm-title"),
    confirmSummary: document.getElementById("confirm-summary"),
    changes: document.getElementById("changes"),
    affected: document.getElementById("affected"),
    affectedTitle: document.getElementById("affected-title"),
    affectedHint: document.getElementById("affected-hint"),
    affectedList: document.getElementById("affected-list"),
    confirmCancel: document.getElementById("confirm-cancel"),
    confirmApply: document.getElementById("confirm-apply"),
  };

  const t = () => (lang.startsWith("zh") ? I18N.zh : I18N.en);

  function isOnServiceOrigin() {
    return Boolean(window.magpie?.isServiceOrigin && serviceKey);
  }

  function isDesktopWindow() {
    return location.protocol === "wails:" || location.hostname === "wails.localhost";
  }

  function canReachService() {
    return isOnServiceOrigin() || Boolean(window.magpie?.service) || isDesktopWindow();
  }

  function isSidebarPageSurface() {
    if (isOnServiceOrigin()) return true;
    if (window.magpie?.service) return true;
    return isDesktopWindow() && window.innerWidth > 0 && window.innerHeight > 120;
  }

  function validLease(session) {
    return Boolean(
      session &&
      typeof session === "object" &&
      /^[a-f0-9]{64}$/.test(session.key || "") &&
      Number.isFinite(session.expires) &&
      session.expires > Date.now() + 180_000,
    );
  }

  function configuredServicePort(opts) {
    const configured = Number(opts?.nativeSyncPort);
    return Number.isInteger(configured) && configured >= 1024 && configured <= 65535 ? configured : NATIVE_SYNC_PORT;
  }

  function modeShortLabel(mode, dict) {
    if (mode === "group") return dict.modeGroup;
    if (mode === "site") return dict.modeSite;
    return dict.modePlugin;
  }

  function modeFullLabel(mode, dict) {
    if (mode === "group") return dict.modeFullGroup;
    if (mode === "site") return dict.modeFullSite;
    return dict.modeFullPlugin;
  }

  function modeHint(mode, dict) {
    if (mode === "group") return dict.modeHintGroup;
    if (mode === "site") return dict.modeHintSite;
    return dict.modeHintPlugin;
  }

  function modeItems(dict) {
    return [
      { value: "plugin", label: dict.modePlugin, tip: `${dict.modeFullPlugin}：${dict.modeHintPlugin}` },
      { value: "group", label: dict.modeGroup, tip: `${dict.modeFullGroup}：${dict.modeHintGroup}` },
      { value: "site", label: dict.modeSite, tip: `${dict.modeFullSite}：${dict.modeHintSite}` },
    ];
  }

  function setNotice(kind, message) {
    el.notice.className = "notice" + (message ? ` show ${kind}` : "");
    el.notice.textContent = message || "";
    window.magpie?.reportSize?.();
  }

  function getAccountDraft(acc) {
    let draft = accountDrafts.get(acc.id);
    if (!draft) {
      draft = { mode: acc.mode || (acc.modes?.[0] ?? "plugin"), prune: false };
      accountDrafts.set(acc.id, draft);
    }
    return draft;
  }

  function getSignInDraft(key, defaultMode = "group") {
    let draft = signInDrafts.get(key);
    if (!draft) {
      draft = { method: "password", site: "", email: "", password: "", token: "", mode: defaultMode };
      signInDrafts.set(key, draft);
    }
    return draft;
  }

  function reportSizeLater() {
    if (typeof window.magpie?.reportSize === "function") {
      requestAnimationFrame(() => window.magpie.reportSize());
    }
  }

  // ---- Service Communication ----

  async function serviceRequest(route, payload, { retries = 4 } = {}) {
    if (!isOnServiceOrigin()) {
      throw new Error(t().accountsExpired);
    }
    let lastErr;
    for (let attempt = 0; attempt <= retries; attempt++) {
      try {
        const headers = { Authorization: "Bearer " + serviceKey };
        if (payload !== undefined) headers["Content-Type"] = "application/json";
        const res = await fetch(new URL("api/" + route, location.href), {
          method: payload !== undefined ? "POST" : "GET",
          headers,
          body: payload !== undefined ? JSON.stringify(payload) : undefined,
          credentials: "omit",
          signal: AbortSignal.timeout(55_000),
        });
        if (res.status === 502 && attempt < retries) {
          await new Promise((r) => setTimeout(r, 350));
          continue;
        }
        let data = {};
        try { data = await res.json(); } catch {}
        if (!res.ok) {
          if (res.status === 403) {
            serviceState = "expired";
            render();
            throw new Error(t().accountsExpired);
          }
          throw new Error(data.error || `HTTP ${res.status}`);
        }
        return data;
      } catch (err) {
        lastErr = err;
        const isTransient = err?.name === "TypeError" || /failed to fetch|load failed|network/i.test(String(err?.message || ""));
        if (isTransient && attempt < retries) {
          await new Promise((r) => setTimeout(r, 350));
          continue;
        }
        throw err;
      }
    }
    throw lastErr;
  }

  async function connectToService({ mintIfNeeded = true } = {}) {
    if (!canReachService()) {
      serviceState = "panel_only";
      render();
      return;
    }
    serviceState = "connecting";
    serviceError = "";
    render();
    try {
      let session = options.nativeSyncSession;
      if (!validLease(session)) {
        if (!mintIfNeeded) {
          serviceState = "idle";
          render();
          return;
        }
        const keyBytes = new Uint8Array(32);
        crypto.getRandomValues(keyBytes);
        const key = Array.from(keyBytes, (b) => b.toString(16).padStart(2, "0")).join("");
        session = { key, expires: Date.now() + 15 * 60_000 };
        options = await window.magpie.options.set({ ...options, nativeSyncSession: session });
        if (window.magpie?.isServiceOrigin) {
          serviceKey = session.key;
          try { history.replaceState(null, "", "#" + new URLSearchParams({ key: session.key }).toString()); } catch {}
          await loadServiceAccounts({ retries: 10 });
          render();
          return;
        }
        const next = new URL(location.href);
        next.searchParams.set("_sync", String(Date.now()));
        next.hash = "open-service";
        location.replace(next.href);
        return;
      }
      const port = configuredServicePort(options);
      const base = window.magpie?.service || `http://127.0.0.1:${port}/`;
      const target = new URL(base);
      target.hash = new URLSearchParams({ key: session.key }).toString();
      location.replace(target.href);
    } catch (err) {
      serviceState = "error";
      serviceError = String(err?.message || err || "");
      render();
    }
  }

  async function refreshActiveProviders() {
    try {
      const list = await window.magpie.read("providers:list");
      if (Array.isArray(list)) {
        activeProviders = new Map(
          list
            .filter((p) => p && typeof p.id === "string" && p.id)
            .map((p) => [p.id, typeof p.name === "string" ? p.name : ""]),
        );
      }
    } catch {}
  }

  async function loadServiceAccounts({ retries = 4 } = {}) {
    if (!isOnServiceOrigin()) return;
    try {
      const data = await serviceRequest("accounts", undefined, { retries });
      accounts = Array.isArray(data?.accounts) ? data.accounts : [];
      for (const acc of accounts) {
        const existing = accountDrafts.get(acc.id);
        if (!existing || !MODES.includes(existing.mode)) {
          accountDrafts.set(acc.id, { mode: acc.mode || acc.modes?.[0] || "plugin", prune: false });
        }
      }
      serviceState = "ready";
      serviceError = "";
    } catch (err) {
      if (serviceState !== "expired") {
        serviceState = "error";
        serviceError = String(err?.message || err || "");
      }
    }
  }

  // ---- Persistence Helpers ----

  async function persistSiteRows(targetRows, { successMessage = "", savedKey = "" } = {}) {
    const dict = t();
    const { name, site, id, icon, autoIcon, sites, ...retained } = options;
    if (isOnServiceOrigin() && serviceKey) {
      retained.nativeSyncSession = { key: serviceKey, expires: Date.now() + 15 * 60_000 };
    }
    const payload = { ...retained, ...rowsToOptions(targetRows) };
    savingKey = savedKey || "__all__";
    render();
    try {
      const saved = await window.magpie.options.set(payload);
      options = saved || payload;
      const freshSavedRows = optionsToRows(options);
      const updatedRows = [];
      let savedCursor = 0;
      for (const cur of rows) {
        if (cur._key === savedKey) {
          const fresh = freshSavedRows[savedCursor++];
          if (fresh) {
            fresh._key = cur._key;
            fresh.open = cur.open;
            updatedRows.push(fresh);
          }
        } else if (cur.isDraft) {
          updatedRows.push(cur);
        } else {
          const fresh = freshSavedRows[savedCursor++];
          if (fresh) {
            if (isRowDirty(cur)) {
              cur._saved = fresh._saved;
              updatedRows.push(cur);
            } else {
              fresh._key = cur._key;
              fresh.open = cur.open;
              updatedRows.push(fresh);
            }
          }
        }
      }
      while (savedCursor < freshSavedRows.length) {
        updatedRows.push(freshSavedRows[savedCursor++]);
      }
      rows = savedKey ? updatedRows : freshSavedRows;
      rowErrors.delete(savedKey);
      if (successMessage) setNotice("ok", successMessage);
      await refreshActiveProviders();
      if (isOnServiceOrigin()) {
        await loadServiceAccounts({ retries: 8 });
      }
      for (const delay of [1600, 3600]) {
        setTimeout(() => {
          if (window.magpie?.visible !== false) {
            refreshActiveProviders().then(() => render());
          }
        }, delay);
      }
      return true;
    } catch (err) {
      const msg = String(err?.message || err || "");
      if (/once a second|429/i.test(msg)) setNotice("err", dict.errRateLimit);
      else setNotice("err", dict.saveFailed + msg);
      return false;
    } finally {
      savingKey = "";
      render();
    }
  }

  async function saveSingleRow(row) {
    const dict = t();
    const check = validateRow(row, dict);
    if (!check.ok) {
      rowErrors.set(row._key, check.errors);
      row.open = true;
      render();
      return;
    }
    rowErrors.delete(row._key);
    const commitRows = buildCommitRows(rows, row._key);
    await persistSiteRows(commitRows, { successMessage: dict.saved, savedKey: row._key });
  }

  function discardSingleRow(row) {
    rowErrors.delete(row._key);
    setNotice("", "");
    if (row.isDraft || !row._saved) {
      rows = rows.filter((r) => r._key !== row._key);
    } else {
      row.id = row._saved.id;
      row.name = row._saved.name;
      row.site = row._saved.site;
      row.icon = row._saved.icon;
      row.autoIcon = row._saved.autoIcon;
      row.confirmDelete = false;
    }
    render();
  }

  function addDraftRow() {
    const dict = t();
    if (rows.length >= MAX_SITES) {
      setNotice("err", `最多支持 ${MAX_SITES} 个站点`);
      return;
    }
    setNotice("", "");
    const draft = makeRow({ isDraft: true });
    rows.push(draft);
    render();
    const input = el.list.querySelector(`[data-row-key="${draft._key}"] .site-panel input`);
    if (input) input.focus();
  }

  async function moveRow(index, delta) {
    const target = index + delta;
    if (target < 0 || target >= rows.length || savingKey) return;
    const [moved] = rows.splice(index, 1);
    rows.splice(target, 0, moved);
    setNotice("", "");
    const savedRows = rows.filter((r) => !r.isDraft && r._saved).map((r) => ({
      ...r,
      id: r._saved.id,
      name: r._saved.name,
      site: r._saved.site,
      icon: r._saved.icon,
      autoIcon: r._saved.autoIcon,
    }));
    if (!moved.isDraft && savedRows.length) {
      await persistSiteRows(savedRows, { successMessage: t().reorderedSite });
    } else {
      render();
    }
  }

  async function confirmDeleteRow(row) {
    rowErrors.delete(row._key);
    setNotice("", "");
    if (row.isDraft) {
      rows = rows.filter((r) => r._key !== row._key);
      render();
      return;
    }
    const remaining = rows
      .filter((r) => r._key !== row._key && !r.isDraft && r._saved)
      .map((r) => ({
        ...r,
        id: r._saved.id,
        name: r._saved.name,
        site: r._saved.site,
        icon: r._saved.icon,
        autoIcon: r._saved.autoIcon,
      }));
    rows = rows.filter((r) => r._key !== row._key);
    await persistSiteRows(remaining, { successMessage: t().deletedSite });
  }

  // ---- Provider Mode Preview & Apply ----

  async function runPreview(payload, { clearSecretsFrom = null } = {}) {
    const dict = t();
    globalBusy = true;
    setNotice("info", dict.planning);
    render();
    try {
      const plan = await serviceRequest("preview", payload);
      if (clearSecretsFrom) {
        clearSecretsFrom.password = "";
        clearSecretsFrom.token = "";
      }
      const hasChanges = plan.saveSession || CHANGE_ACTIONS.some((a) => plan.changes?.[a]?.length);
      if (!hasChanges) {
        setNotice("ok", dict.unchanged);
        return;
      }
      setNotice("", "");
      pendingPlan = plan;
      renderConfirmDialog(plan);
      el.dialog.showModal();
      reportSizeLater();
    } catch (err) {
      setNotice("err", String(err?.message || err || ""));
    } finally {
      globalBusy = false;
      render();
    }
  }

  async function applyPendingPlan() {
    if (!pendingPlan || applyingPlan) return;
    const dict = t();
    applyingPlan = true;
    el.confirmApply.disabled = true;
    el.confirmCancel.disabled = true;
    el.confirmApply.textContent = dict.applying;
    try {
      await serviceRequest("apply", { id: pendingPlan.id });
      const appliedAccount = pendingPlan.account;
      el.dialog.close();
      pendingPlan = null;
      openSignInKey = "";
      setNotice("ok", dict.applySuccess);
      await Promise.all([refreshActiveProviders(), loadServiceAccounts({ retries: 4 })]);
      const fresh = accounts.find((a) => a.id === appliedAccount);
      if (fresh) {
        accountDrafts.set(fresh.id, { mode: fresh.mode || fresh.modes?.[0] || "plugin", prune: false });
      }
    } catch (err) {
      el.dialog.close();
      pendingPlan = null;
      setNotice("err", String(err?.message || err || ""));
    } finally {
      applyingPlan = false;
      el.confirmApply.disabled = false;
      el.confirmCancel.disabled = false;
      el.confirmApply.textContent = t().confirmApply;
      render();
      reportSizeLater();
    }
  }

  function renderConfirmDialog(plan) {
    const dict = t();
    el.confirmTitle.textContent = dict.confirmTitle;
    el.confirmCancel.textContent = dict.cancel;
    el.confirmApply.textContent = applyingPlan ? dict.applying : dict.confirmApply;
    const summaryParts = [
      plan.label,
      plan.changes?.deleted?.length ? dict.confirmDeleteHint : "",
      plan.saveSession ? dict.confirmSaveSession : "",
    ].filter(Boolean);
    el.confirmSummary.textContent = summaryParts.join(" ");

    el.changes.replaceChildren();
    const titles = {
      created: dict.changeCreated,
      updated: dict.changeUpdated,
      deleted: dict.changeDeleted,
    };
    for (const action of CHANGE_ACTIONS) {
      const items = plan.changes?.[action] || [];
      if (!items.length) continue;
      const group = document.createElement("section");
      group.className = "change-group";
      const h = document.createElement("h3");
      if (action === "created") h.className = "is-created";
      if (action === "deleted") h.className = "is-deleted";
      const titleSpan = document.createElement("span");
      titleSpan.textContent = titles[action];
      const countSpan = document.createElement("span");
      countSpan.textContent = String(items.length);
      h.append(titleSpan, countSpan);

      const ul = document.createElement("ul");
      for (const item of items) {
        const li = document.createElement("li");
        const nameEl = document.createElement("span");
        nameEl.textContent = item.name;
        const note = item.cleared
          ? dict.changeCleared
          : item.accountOnly
            ? (item.role === "source" ? dict.changeAccountRemoved : dict.changeAccountAdded)
            : "";
        const sub = document.createElement("small");
        sub.textContent = note ? `${item.id} · ${note}` : item.id;
        li.append(nameEl, sub);
        ul.append(li);
      }
      group.append(h, ul);
      el.changes.append(group);
    }

    const refs = plan.references || [];
    el.affected.hidden = !refs.length;
    el.affectedTitle.textContent = dict.affectedTitle;
    el.affectedHint.textContent = dict.affectedHint;
    const refKind = { agent: dict.refAgent, group: dict.refGroup, provider: dict.refProvider };
    el.affectedList.replaceChildren(...refs.map((ref) => {
      const li = document.createElement("li");
      li.textContent = `${refKind[ref.type] || ref.type} ${ref.name}: ${ref.models.join(", ")}`;
      return li;
    }));
  }

  // ---- UI Components ----

  function createAvatar(row, title, host) {
    const box = document.createElement("span");
    box.className = `site-avatar tone-${toneOf(host || title || row._key)}`;
    box.setAttribute("aria-hidden", "true");
    if (typeof row.icon === "string" && /^data:image\//i.test(row.icon.trim())) {
      const img = document.createElement("img");
      img.src = row.icon.trim();
      img.alt = "";
      box.append(img);
    } else {
      box.textContent = monogramOf(title, host);
    }
    return box;
  }

  function createSegmented(items, activeValue, { disabled = false, onChange }) {
    const group = document.createElement("div");
    group.className = "seg-group";
    group.setAttribute("role", "radiogroup");
    for (const item of items) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "seg-btn" + (item.value === activeValue ? " is-active" : "");
      btn.setAttribute("role", "radio");
      btn.setAttribute("aria-checked", String(item.value === activeValue));
      btn.textContent = item.label;
      if (item.tip) {
        btn.dataset.tip = item.tip;
        btn.title = item.tip;
      }
      btn.disabled = disabled;
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        if (item.value !== activeValue) onChange(item.value);
      });
      group.append(btn);
    }
    return group;
  }

  function createField({ label, value, placeholder, type = "text", error, onInput, onKeyDown, disabled = false, autocomplete }) {
    const wrap = document.createElement("div");
    wrap.className = "field";
    const lbl = document.createElement("label");
    lbl.textContent = label;
    const input = document.createElement("input");
    input.type = type;
    input.value = value || "";
    input.placeholder = placeholder || "";
    input.disabled = disabled;
    if (autocomplete) input.autocomplete = autocomplete;
    if (error) input.classList.add("invalid");
    input.addEventListener("input", (e) => onInput(e.target.value));
    if (onKeyDown) input.addEventListener("keydown", onKeyDown);
    wrap.append(lbl, input);
    if (error) {
      const errEl = document.createElement("span");
      errEl.className = "field-error";
      errEl.textContent = error;
      wrap.append(errEl);
    }
    return { wrap, input };
  }

  function createInlineModeControls(acc, dict) {
    const draft = getAccountDraft(acc);
    const currentModes = Array.isArray(acc.modes) ? acc.modes : [];
    const currentPrimary = acc.mode || currentModes[0] || "";
    const isSwitching = currentPrimary && draft.mode !== currentPrimary;
    const canPrune = draft.mode !== "plugin" && currentModes.includes(draft.mode);
    const busy = globalBusy || Boolean(savingKey);

    const wrap = document.createElement("div");
    wrap.className = "inline-account-bar";

    const seg = createSegmented(
      modeItems(dict),
      draft.mode,
      {
        disabled: busy,
        onChange: (nextMode) => {
          draft.mode = nextMode;
          if (nextMode === "plugin" || !currentModes.includes(nextMode)) draft.prune = false;
          render();
        },
      },
    );

    const actionBtn = document.createElement("button");
    actionBtn.type = "button";
    actionBtn.className = "btn btn-sm " + (isSwitching ? "btn-primary" : "btn-subtle");
    actionBtn.textContent = isSwitching ? dict.actionSwitch : dict.actionSync;
    const actionTip = isSwitching ? dict.actionSwitchTip : dict.actionSyncTip;
    actionBtn.dataset.tip = actionTip;
    actionBtn.title = actionTip;
    actionBtn.disabled = busy;
    actionBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      runPreview({
        account: acc.id,
        mode: draft.mode,
        prune: canPrune && draft.prune,
      });
    });

    wrap.append(seg, actionBtn);
    return { wrap, draft, canPrune };
  }

  function createAccountSubRow(acc, dict) {
    const currentModes = Array.isArray(acc.modes) ? acc.modes : [];
    const { wrap: controls, draft, canPrune } = createInlineModeControls(acc, dict);
    const busy = globalBusy || Boolean(savingKey);

    const box = document.createElement("div");
    box.className = "account-row";

    const line = document.createElement("div");
    line.className = "account-row-line";

    const identity = document.createElement("div");
    identity.className = "account-identity";
    const emailEl = document.createElement("span");
    emailEl.className = "account-email";
    emailEl.textContent = acc.label;
    identity.append(emailEl);

    for (const m of currentModes) {
      const pill = document.createElement("span");
      pill.className = "mode-pill" + (m !== "plugin" ? " is-native" : "");
      pill.textContent = dict.currentModePrefix + modeFullLabel(m, dict);
      identity.append(pill);
    }

    line.append(identity, controls);

    const metaRow = document.createElement("div");
    metaRow.className = "account-meta-row";
    const hint = document.createElement("p");
    hint.className = "field-hint";
    hint.textContent = modeHint(draft.mode, dict);
    metaRow.append(hint);

    if (canPrune) {
      const pruneLbl = document.createElement("label");
      pruneLbl.className = "check-label";
      const pruneCb = document.createElement("input");
      pruneCb.type = "checkbox";
      pruneCb.checked = !!draft.prune;
      pruneCb.disabled = busy;
      pruneCb.addEventListener("change", () => { draft.prune = pruneCb.checked; });
      pruneLbl.append(pruneCb, document.createTextNode(dict.pruneLabel));
      metaRow.append(pruneLbl);
    }

    box.append(line, metaRow);
    return box;
  }

  function createSignInDrawer({ drawerKey, slotId = "", fixedSite = "", dict }) {
    const draft = getSignInDraft(drawerKey, "group");
    const drawer = document.createElement("div");
    drawer.className = "signin-drawer";

    const top = document.createElement("div");
    top.className = "signin-top";

    const methodSeg = createSegmented(
      [
        { value: "password", label: dict.methodPassword },
        { value: "token", label: dict.methodToken },
      ],
      draft.method,
      {
        disabled: globalBusy,
        onChange: (nextMethod) => {
          draft.method = nextMethod;
          render();
        },
      },
    );

    const modeSeg = createSegmented(
      modeItems(dict),
      draft.mode,
      {
        disabled: globalBusy,
        onChange: (nextMode) => {
          draft.mode = nextMode;
          render();
        },
      },
    );

    top.append(methodSeg, modeSeg);
    drawer.append(top);

    const submitBtn = document.createElement("button");
    submitBtn.type = "button";
    submitBtn.className = "btn btn-sm btn-primary";
    submitBtn.textContent = dict.actionLoginPreview;

    const updateReady = () => {
      const hasSite = Boolean(fixedSite || draft.site.trim());
      const hasCreds = draft.method === "token"
        ? Boolean(draft.token.trim())
        : Boolean(draft.email.trim() && draft.password);
      submitBtn.disabled = globalBusy || !hasSite || !hasCreds;
    };

    const onEnter = (e) => {
      if (e.key === "Enter" && !submitBtn.disabled) {
        e.preventDefault();
        submitBtn.click();
      } else if (e.key === "Escape") {
        e.preventDefault();
        openSignInKey = "";
        render();
      }
    };

    const fields = document.createElement("div");
    fields.className = "signin-fields";

    if (!fixedSite) {
      fields.append(createField({
        label: dict.siteLabel,
        value: draft.site,
        placeholder: dict.sitePlaceholder,
        type: "url",
        disabled: globalBusy,
        autocomplete: "url",
        onInput: (val) => { draft.site = val; updateReady(); },
        onKeyDown: onEnter,
      }).wrap);
    }

    if (draft.method === "password") {
      fields.append(
        createField({
          label: dict.emailLabel,
          value: draft.email,
          placeholder: dict.emailPlaceholder,
          type: "email",
          disabled: globalBusy,
          autocomplete: "username",
          onInput: (val) => { draft.email = val; updateReady(); },
          onKeyDown: onEnter,
        }).wrap,
        createField({
          label: dict.passwordLabel,
          value: draft.password,
          placeholder: dict.passwordPlaceholder,
          type: "password",
          disabled: globalBusy,
          autocomplete: "current-password",
          onInput: (val) => { draft.password = val; updateReady(); },
          onKeyDown: onEnter,
        }).wrap,
      );
    } else {
      const tokField = createField({
        label: dict.tokenLabel,
        value: draft.token,
        placeholder: dict.tokenPlaceholder,
        type: "password",
        disabled: globalBusy,
        autocomplete: "off",
        onInput: (val) => { draft.token = val; updateReady(); },
        onKeyDown: onEnter,
      });
      const tokHint = document.createElement("p");
      tokHint.className = "field-hint";
      tokHint.textContent = dict.tokenHint;
      tokField.wrap.append(tokHint);
      fields.append(tokField.wrap);
    }
    drawer.append(fields);

    const footer = document.createElement("div");
    footer.className = "signin-footer";

    const hint = document.createElement("p");
    hint.className = "field-hint";
    hint.textContent = modeHint(draft.mode, dict);

    const actions = document.createElement("div");
    actions.className = "signin-footer-actions";

    const cancelBtn = document.createElement("button");
    cancelBtn.type = "button";
    cancelBtn.className = "btn btn-sm btn-ghost";
    cancelBtn.textContent = dict.cancel;
    cancelBtn.disabled = globalBusy;
    cancelBtn.addEventListener("click", () => {
      openSignInKey = "";
      render();
    });

    submitBtn.addEventListener("click", () => {
      const payload = {
        account: "",
        slot: slotId,
        site: fixedSite || draft.site.trim(),
        method: draft.method,
        mode: draft.mode,
        prune: false,
      };
      if (draft.method === "token") {
        payload.token = draft.token;
      } else {
        payload.email = draft.email;
        payload.password = draft.password;
      }
      runPreview(payload, { clearSecretsFrom: draft });
    });

    updateReady();
    actions.append(cancelBtn, submitBtn);
    footer.append(hint, actions);
    drawer.append(footer);
    return drawer;
  }

  // ---- Main Render ----

  function updateChrome() {
    const dict = t();
    const busy = Boolean(savingKey) || globalBusy;
    document.title = dict.title;
    el.title.textContent = dict.title;
    el.subtitle.textContent = dict.subtitle;
    el.btnAdd.textContent = dict.add;
    el.btnAdd.disabled = busy || rows.length >= MAX_SITES;
    el.btnAddBottom.textContent = dict.addBottom;
    el.btnAddBottom.hidden = rows.length === 0 || rows.length >= MAX_SITES;
    el.btnAddBottom.disabled = busy;
    el.btnJson.textContent = showJson ? dict.hideJson : dict.showJson;
    el.countInfo.textContent = rows.length ? dict.count(rows.length) : dict.countDefault;
    el.btnConnectService.textContent = serviceState === "expired" ? dict.reconnect : dict.accountsConnectBtn;
    el.btnConnectService.hidden = !canReachService() || serviceState === "ready" || serviceState === "connecting" || rows.length > 0;
    el.btnConnectService.disabled = busy;
    el.jsonBox.hidden = !showJson;
    if (showJson) {
      el.jsonPreview.textContent = JSON.stringify(rowsToOptions(rows), null, 2);
    }
  }

  function renderUnmatched(dict) {
    const configuredSites = new Set(
      rows
        .filter((r) => !r.isDraft)
        .map((r) => {
          const check = validateSiteUrl(r.site);
          return check.ok ? check.normalized : "";
        })
        .filter(Boolean),
    );
    const unmatched = accounts.filter((acc) => !configuredSites.has(acc.site));
    const drawerOpen = openSignInKey === "__other__";
    const showSection = serviceState === "ready" && (unmatched.length > 0 || drawerOpen);
    el.unmatchedSection.hidden = !showSection;
    if (!showSection) return;

    el.unmatchedTitle.textContent = dict.unmatchedTitle;
    el.unmatchedHint.textContent = dict.unmatchedHint;
    el.btnOtherSignIn.textContent = drawerOpen ? dict.cancel : dict.signInOtherBtn;
    el.btnOtherSignIn.disabled = globalBusy || Boolean(savingKey);

    el.unmatchedList.replaceChildren();
    for (const acc of unmatched) {
      el.unmatchedList.append(createAccountSubRow(acc, dict));
    }
    if (drawerOpen) {
      el.unmatchedList.append(createSignInDrawer({
        drawerKey: "__other__",
        slotId: "",
        fixedSite: "",
        dict,
      }));
    }
  }

  function render() {
    const dict = t();
    const ids = computeProviderIds(rows);
    const busy = Boolean(savingKey) || globalBusy;
    el.list.replaceChildren();
    el.list.classList.toggle("is-empty", rows.length === 0);

    if (!rows.length) {
      const empty = document.createElement("div");
      empty.className = "empty-state";
      const h = document.createElement("h2");
      h.textContent = dict.emptyTitle;
      const p = document.createElement("p");
      p.textContent = dict.emptyText;
      const actions = document.createElement("div");
      actions.className = "empty-actions";

      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "btn btn-primary";
      btn.textContent = dict.emptyBtn;
      btn.disabled = busy;
      btn.addEventListener("click", addDraftRow);
      actions.append(btn);

      if (serviceState === "ready") {
        const signInBtn = document.createElement("button");
        signInBtn.type = "button";
        signInBtn.className = "btn";
        signInBtn.textContent = dict.emptySignInBtn;
        signInBtn.disabled = busy;
        signInBtn.addEventListener("click", () => {
          openSignInKey = openSignInKey === "__other__" ? "" : "__other__";
          render();
        });
        actions.append(signInBtn);
      }

      empty.append(h, p, actions);
      el.list.append(empty);
      renderUnmatched(dict);
      updateChrome();
      reportSizeLater();
      return;
    }

    rows.forEach((row, index) => {
      const providerId = ids[index];
      const rowErr = rowErrors.get(row._key) || {};
      const dirty = isRowDirty(row);
      const isSavingThis = savingKey === row._key;
      const siteUrlChanged = !row.isDraft && row._saved && normalizeRowSnapshot(row).site !== row._saved.site;
      const urlCheck = validateSiteUrl(row.site);
      const normalizedSite = urlCheck.ok ? urlCheck.normalized : "";
      const host = siteHostOf(row.site);
      const fetchedName = activeProviders.get(providerId) || "";
      const displayTitleOf = (r) => r.name.trim() || fetchedName || siteHostOf(r.site) || dict.unnamed;
      const titleText = displayTitleOf(row);

      const siteAccounts = (!row.isDraft && !siteUrlChanged && serviceState === "ready" && normalizedSite)
        ? accounts.filter((acc) => acc.site === normalizedSite)
        : [];
      const singleAcc = siteAccounts.length === 1 ? siteAccounts[0] : null;
      const drawerOpen = openSignInKey === row._key;

      const item = document.createElement("article");
      item.className = "site-item" + (row.open ? " is-open" : "") + (row.isDraft ? " is-draft" : dirty ? " is-dirty" : "");
      item.dataset.rowKey = row._key;

      // ---- Compact Magpie-style Main Row ----
      const mainRow = document.createElement("div");
      mainRow.className = "site-row";

      const trigger = document.createElement("button");
      trigger.type = "button";
      trigger.className = "site-row-trigger";
      trigger.setAttribute("aria-expanded", String(!!row.open));
      trigger.addEventListener("click", () => {
        row.open = !row.open;
        render();
      });

      const avatar = createAvatar(row, titleText, host);

      const who = document.createElement("div");
      who.className = "site-who";

      const line1 = document.createElement("div");
      line1.className = "site-line1";
      const titleEl = document.createElement("span");
      titleEl.className = "site-title";
      titleEl.textContent = titleText;
      const idTag = document.createElement("span");
      idTag.className = "id-tag";
      idTag.textContent = providerId;
      line1.append(titleEl, idTag);
      if (row.isDraft) {
        const draftTag = document.createElement("span");
        draftTag.className = "status-draft";
        draftTag.textContent = dict.draft;
        line1.append(draftTag);
      }

      const subParts = [];
      if (host) subParts.push(host);
      if (singleAcc) {
        subParts.push(singleAcc.label.replace(/\s*·\s*[^·]+$/, "") || singleAcc.label);
      } else if (siteAccounts.length > 1) {
        subParts.push(dict.accountsCount(siteAccounts.length));
      } else if (!row.isDraft && !siteUrlChanged && serviceState === "ready") {
        subParts.push(dict.notLoggedIn);
      }
      const subEl = document.createElement("div");
      subEl.className = "site-sub";
      subEl.textContent = subParts.join(" · ") || dict.sitePlaceholder;

      who.append(line1, subEl);
      trigger.append(avatar, who);

      // Right horizontal strip: contextual Save/Discard + inline mode switcher / sign-in + status + chevron
      const right = document.createElement("div");
      right.className = "row-inline-right";

      const saveGroup = document.createElement("div");
      saveGroup.className = "row-save-group";
      saveGroup.hidden = !dirty;

      const btnDiscard = document.createElement("button");
      btnDiscard.type = "button";
      btnDiscard.className = "btn btn-sm btn-ghost";
      btnDiscard.textContent = row.isDraft ? dict.cancel : dict.discard;
      btnDiscard.disabled = busy;
      btnDiscard.addEventListener("click", (e) => {
        e.stopPropagation();
        discardSingleRow(row);
      });

      const btnSaveRow = document.createElement("button");
      btnSaveRow.type = "button";
      btnSaveRow.className = "btn btn-sm btn-primary";
      btnSaveRow.textContent = isSavingThis ? dict.saving : dict.save;
      btnSaveRow.disabled = busy;
      btnSaveRow.addEventListener("click", (e) => {
        e.stopPropagation();
        saveSingleRow(row);
      });

      saveGroup.append(btnDiscard, btnSaveRow);
      right.append(saveGroup);

      if (!row.isDraft && !siteUrlChanged && serviceState === "ready") {
        if (!row.open && singleAcc) {
          right.append(createInlineModeControls(singleAcc, dict).wrap);
        } else if (!row.open && siteAccounts.length === 0) {
          const btnSignIn = document.createElement("button");
          btnSignIn.type = "button";
          btnSignIn.className = "btn btn-sm btn-subtle";
          btnSignIn.textContent = dict.signInBtn;
          btnSignIn.disabled = busy;
          btnSignIn.addEventListener("click", (e) => {
            e.stopPropagation();
            row.open = true;
            openSignInKey = row._key;
            render();
          });
          right.append(btnSignIn);
        } else if (siteAccounts.length > 0 && (row.open || siteAccounts.length > 1)) {
          const accBadge = document.createElement("span");
          accBadge.className = "mode-pill is-native";
          accBadge.textContent = dict.accountsCount(siteAccounts.length);
          right.append(accBadge);
        }
      } else if (!row.isDraft && !siteUrlChanged && serviceState !== "connecting" && serviceState !== "panel_only" && canReachService()) {
        const btnConn = document.createElement("button");
        btnConn.type = "button";
        btnConn.className = "btn btn-sm btn-subtle";
        btnConn.textContent = serviceState === "expired" ? dict.reconnect : dict.accountsConnectBtn;
        btnConn.disabled = busy;
        btnConn.addEventListener("click", (e) => {
          e.stopPropagation();
          connectToService({ mintIfNeeded: true });
        });
        right.append(btnConn);
      }

      const isPluginActive = activeProviders.has(providerId) || activeProviders.has(`${providerId}-plugin`);
      const isNativeActive = siteAccounts.some((acc) => {
        if (Array.isArray(acc.nativeIds) && acc.nativeIds.length) {
          return acc.nativeIds.some((id) => activeProviders.has(id)) || activeProviders.size === 0;
        }
        return Array.isArray(acc.modes) && acc.modes.some((m) => m === "group" || m === "site");
      });
      if (!row.isDraft && (isPluginActive || isNativeActive)) {
        const dot = document.createElement("span");
        dot.className = "status-dot";
        dot.textContent = dict.active;
        right.append(dot);
      }

      const chevron = document.createElement("button");
      chevron.type = "button";
      chevron.className = "chevron-btn";
      chevron.setAttribute("aria-label", dict.expandAria);
      chevron.setAttribute("aria-expanded", String(!!row.open));
      chevron.textContent = "›";
      chevron.addEventListener("click", (e) => {
        e.stopPropagation();
        row.open = !row.open;
        render();
      });
      right.append(chevron);

      mainRow.append(trigger, right);
      item.append(mainRow);

      // ---- Expanded Inline Workbench Panel (4-column horizontal edit + toolbar + accounts/login) ----
      const panel = document.createElement("div");
      panel.className = "site-panel";
      panel.hidden = !row.open;

      const syncCardDirtyUI = () => {
        const nowDirty = isRowDirty(row);
        item.classList.toggle("is-dirty", !row.isDraft && nowDirty);
        saveGroup.hidden = !nowDirty;
        const nextTitle = displayTitleOf(row);
        const nextHost = siteHostOf(row.site);
        titleEl.textContent = nextTitle;
        idTag.textContent = computeProviderIds(rows)[index];
        if (!singleAcc && siteAccounts.length === 0) {
          subEl.textContent = nextHost || dict.sitePlaceholder;
        }
        if (showJson) {
          el.jsonPreview.textContent = JSON.stringify(rowsToOptions(rows), null, 2);
        }
      };

      const handleFieldKey = (e) => {
        if (e.key === "Enter" && isRowDirty(row) && !busy) {
          e.preventDefault();
          saveSingleRow(row);
        } else if (e.key === "Escape" && isRowDirty(row) && !busy) {
          e.preventDefault();
          discardSingleRow(row);
        }
      };

      const editGrid = document.createElement("div");
      editGrid.className = "edit-grid";
      editGrid.append(
        createField({
          label: dict.siteLabel,
          value: row.site,
          placeholder: dict.sitePlaceholder,
          type: "url",
          error: rowErr.site,
          disabled: busy,
          onInput: (val) => {
            row.site = val;
            if (rowErrors.get(row._key)?.site) {
              rowErrors.set(row._key, { ...rowErrors.get(row._key), site: "" });
              render();
              return;
            }
            syncCardDirtyUI();
          },
          onKeyDown: handleFieldKey,
        }).wrap,
        createField({
          label: dict.nameLabel,
          value: row.name,
          placeholder: fetchedName ? dict.nameAutoPlaceholder(fetchedName) : dict.namePlaceholder,
          disabled: busy,
          onInput: (val) => {
            row.name = val;
            syncCardDirtyUI();
          },
          onKeyDown: handleFieldKey,
        }).wrap,
        createField({
          label: dict.idLabel,
          value: row.id,
          placeholder: dict.idPlaceholder,
          disabled: busy,
          onInput: (val) => {
            row.id = val;
            syncCardDirtyUI();
          },
          onKeyDown: handleFieldKey,
        }).wrap,
        createField({
          label: dict.iconLabel,
          value: row.icon,
          placeholder: dict.iconPlaceholder,
          error: rowErr.icon,
          disabled: busy,
          onInput: (val) => {
            row.icon = val;
            if (rowErrors.get(row._key)?.icon) {
              rowErrors.set(row._key, { ...rowErrors.get(row._key), icon: "" });
              render();
              return;
            }
            syncCardDirtyUI();
          },
          onKeyDown: handleFieldKey,
        }).wrap,
      );
      panel.append(editGrid);

      // Compact inline toolbar (move, delete, prune option for single-account, + add account)
      const toolbar = document.createElement("div");
      toolbar.className = "panel-toolbar";

      const tbLeft = document.createElement("div");
      tbLeft.className = "panel-toolbar-left";

      const btnUp = document.createElement("button");
      btnUp.type = "button";
      btnUp.className = "btn btn-ghost btn-icon";
      btnUp.title = dict.up;
      btnUp.setAttribute("aria-label", dict.up);
      btnUp.textContent = "↑";
      btnUp.disabled = busy || index === 0;
      btnUp.addEventListener("click", () => moveRow(index, -1));

      const btnDown = document.createElement("button");
      btnDown.type = "button";
      btnDown.className = "btn btn-ghost btn-icon";
      btnDown.title = dict.down;
      btnDown.setAttribute("aria-label", dict.down);
      btnDown.textContent = "↓";
      btnDown.disabled = busy || index === rows.length - 1;
      btnDown.addEventListener("click", () => moveRow(index, 1));

      tbLeft.append(btnUp, btnDown);

      if (row.confirmDelete) {
        const confirmWrap = document.createElement("span");
        confirmWrap.className = "row-confirm-delete";
        const btnConfirmDel = document.createElement("button");
        btnConfirmDel.type = "button";
        btnConfirmDel.className = "btn btn-sm btn-danger-solid";
        btnConfirmDel.textContent = dict.confirmRemove;
        btnConfirmDel.disabled = busy;
        btnConfirmDel.addEventListener("click", () => confirmDeleteRow(row));

        const btnCancelDel = document.createElement("button");
        btnCancelDel.type = "button";
        btnCancelDel.className = "btn btn-sm btn-ghost";
        btnCancelDel.textContent = dict.cancel;
        btnCancelDel.disabled = busy;
        btnCancelDel.addEventListener("click", () => {
          row.confirmDelete = false;
          render();
        });
        confirmWrap.append(btnConfirmDel, btnCancelDel);
        tbLeft.append(confirmWrap);
      } else {
        const btnDel = document.createElement("button");
        btnDel.type = "button";
        btnDel.className = "btn btn-ghost btn-danger";
        btnDel.textContent = dict.remove;
        btnDel.disabled = busy;
        btnDel.addEventListener("click", () => {
          if (row.isDraft) {
            confirmDeleteRow(row);
          } else {
            rows.forEach((r) => { r.confirmDelete = false; });
            row.confirmDelete = true;
            render();
          }
        });
        tbLeft.append(btnDel);
      }

      const tbRight = document.createElement("div");
      tbRight.className = "panel-toolbar-right";

      toolbar.append(tbLeft, tbRight);
      panel.append(toolbar);

      // Expanded accounts area: always show existing accounts & sign-in controls clearly
      const sub = document.createElement("div");
      sub.className = "panel-accounts";

      if (row.isDraft || siteUrlChanged) {
        const note = document.createElement("p");
        note.className = "field-hint";
        note.textContent = dict.accountsSaveFirst;
        sub.append(note);
      } else if (serviceState === "connecting") {
        const note = document.createElement("p");
        note.className = "field-hint";
        note.textContent = dict.accountsConnecting;
        sub.append(note);
      } else if (serviceState === "panel_only") {
        const note = document.createElement("p");
        note.className = "field-hint";
        note.textContent = dict.accountsOpenSidebar;
        sub.append(note);
      } else if (serviceState !== "ready") {
        const head = document.createElement("div");
        head.className = "panel-accounts-head";
        const note = document.createElement("p");
        note.className = "field-hint";
        note.textContent = serviceState === "expired"
          ? dict.accountsExpired
          : serviceError
            ? dict.serviceErrorPrefix + serviceError
            : dict.accountsEmpty;
        head.append(note);
        if (canReachService()) {
          const btnConn = document.createElement("button");
          btnConn.type = "button";
          btnConn.className = "btn btn-sm btn-subtle";
          btnConn.textContent = serviceState === "expired" ? dict.reconnect : dict.accountsConnectBtn;
          btnConn.disabled = busy;
          btnConn.addEventListener("click", () => connectToService({ mintIfNeeded: true }));
          head.append(btnConn);
        }
        sub.append(head);
      } else {
        const accHead = document.createElement("div");
        accHead.className = "panel-accounts-head";
        const accTitle = document.createElement("span");
        accTitle.className = "panel-accounts-title";
        accTitle.textContent = dict.accountsHeading;
        const accCount = document.createElement("span");
        accCount.textContent = siteAccounts.length ? dict.accountsCount(siteAccounts.length) : dict.accountsEmpty;
        accTitle.append(accCount);
        accHead.append(accTitle);

        if (!drawerOpen) {
          const addAccBtn = document.createElement("button");
          addAccBtn.type = "button";
          addAccBtn.className = "btn btn-sm " + (siteAccounts.length ? "btn-ghost" : "btn-subtle");
          addAccBtn.textContent = siteAccounts.length ? dict.addAccountBtn : dict.signInBtn;
          addAccBtn.disabled = busy;
          addAccBtn.addEventListener("click", () => {
            openSignInKey = row._key;
            render();
          });
          accHead.append(addAccBtn);
        }
        sub.append(accHead);

        for (const acc of siteAccounts) {
          sub.append(createAccountSubRow(acc, dict));
        }

        if (drawerOpen) {
          sub.append(createSignInDrawer({
            drawerKey: row._key,
            slotId: providerId,
            fixedSite: normalizedSite,
            dict,
          }));
        }
      }

      panel.append(sub);

      item.append(panel);
      el.list.append(item);
    });

    renderUnmatched(dict);
    updateChrome();
    reportSizeLater();
  }

  // ---- Event Listeners ----

  el.btnAdd.addEventListener("click", addDraftRow);
  el.btnAddBottom.addEventListener("click", addDraftRow);
  el.btnConnectService.addEventListener("click", () => connectToService({ mintIfNeeded: true }));
  el.btnOtherSignIn.addEventListener("click", () => {
    openSignInKey = openSignInKey === "__other__" ? "" : "__other__";
    render();
  });
  el.btnJson.addEventListener("click", () => {
    showJson = !showJson;
    updateChrome();
    reportSizeLater();
  });
  el.confirmCancel.addEventListener("click", () => {
    if (!applyingPlan) {
      pendingPlan = null;
      el.dialog.close();
      reportSizeLater();
    }
  });
  el.confirmApply.addEventListener("click", applyPendingPlan);
  el.dialog.addEventListener("cancel", (e) => {
    if (applyingPlan) e.preventDefault();
  });
  el.dialog.addEventListener("close", reportSizeLater);

  // ---- Boot ----

  async function boot() {
    if (!window.magpie) return;
    try {
      const theme = await window.magpie.ready;
      lang = String(theme?.lang || "zh").toLowerCase();
      window.magpie.onTheme((nextTheme) => {
        lang = String(nextTheme?.lang || "zh").toLowerCase();
        render();
        if (pendingPlan && el.dialog.open) renderConfirmDialog(pendingPlan);
      });
      if (typeof window.magpie.onAction === "function") {
        window.magpie.onAction((action) => {
          const targetId = action?.provider?.id;
          if (!targetId) return;
          const ids = computeProviderIds(rows);
          const hit = ids.indexOf(targetId);
          if (hit >= 0) {
            rows[hit].open = true;
            render();
            const card = el.list.querySelector(`[data-row-key="${rows[hit]._key}"]`);
            if (card?.scrollIntoView) card.scrollIntoView({ behavior: "smooth", block: "nearest" });
          }
        });
      }

      const [opts] = await Promise.all([
        window.magpie.options.get(),
        refreshActiveProviders(),
      ]);
      options = isObject(opts) ? opts : {};
      rows = optionsToRows(options);

      if (isOnServiceOrigin()) {
        serviceState = "connecting";
        render();
        await loadServiceAccounts({ retries: 6 });
        render();
        return;
      }

      if (canReachService() && location.hash === "#open-service" && validLease(options.nativeSyncSession)) {
        await connectToService({ mintIfNeeded: false });
        return;
      }

      if (canReachService() && validLease(options.nativeSyncSession) && isSidebarPageSurface()) {
        await connectToService({ mintIfNeeded: false });
        return;
      }

      if (canReachService() && isSidebarPageSurface() && !new URL(location.href).searchParams.has("_sync")) {
        await connectToService({ mintIfNeeded: true });
        return;
      }

      serviceState = canReachService() ? "idle" : "panel_only";
      render();
    } catch (err) {
      setNotice("err", t().loadFailed + String(err?.message || err));
      render();
    }
  }

  boot();
})();
