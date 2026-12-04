(() => {
  "use strict";

  const DEFAULT_ID = "sub2api";
  const MAX_SITES = 17;

  const I18N = {
    zh: {
      title: "Sub2API 站点设置",
      subtitle: "将多个 Sub2API 中转站配置为独立供应商，各自拥有名称、图标、模型列表与路由。",
      nativeSyncTitle: "账号与供应商",
      nativeSyncHint: "登录账号，添加插件供应商或原生供应商，也可切换现有模式。",
      nativeSyncPanelHint: "在侧栏打开「Sub2API 站点」即可管理账号和供应商。",
      nativeSyncDirty: "请先保存站点修改。",
      nativeSyncOpen: "管理供应商",
      nativeSyncFailed: "无法打开供应商设置",
      add: "+ 添加站点",
      save: "保存配置",
      saving: "正在保存…",
      saved: "配置已保存，Magpie 正在自动重载供应商。",
      saveFailed: "保存失败：",
      loadFailed: "读取配置失败：",
      reset: "恢复默认",
      resetDone: "已恢复为默认单个 Sub2API 供应商（点击「保存配置」生效）。",
      showJson: "查看 JSON",
      hideJson: "收起 JSON",
      dirty: "有未保存的修改",
      emptyText: "当前使用默认的单个 Sub2API 供应商。点击下方按钮可自定义名称或添加多个独立中转站。",
      emptyBtn: "+ 添加第一个站点",
      nameLabel: "显示名称（可选）",
      namePlaceholder: "留空则保存后自动从站点获取",
      nameAutoPlaceholder: (n) => `自动获取：${n}`,
      siteLabel: "站点地址 *",
      sitePlaceholder: "https://sub2api.example.com",
      idLabel: "自定义 ID（留空自动生成）",
      idPlaceholder: "留空自动生成，或填 sub2api",
      iconLabel: "自定义图标 URL（留空自动获取）",
      iconPlaceholder: "https://example.com/logo.png",
      reuseDefault: "复用默认 sub2api 账号（免重新登录）",
      autoIcon: "自动获取站点名称与图标",
      advShow: "高级选项",
      advHide: "收起高级选项",
      up: "上移",
      down: "下移",
      remove: "删除",
      unnamed: "未命名站点",
      active: "已注册",
      count: (n) => `已配置 ${n} / ${MAX_SITES} 个站点`,
      countDefault: "默认模式：1 个 Sub2API 供应商",
      errSiteRequired: "请填写站点地址",
      errUrl: "请输入有效的 HTTPS 根地址（本机测试支持 HTTP），不要包含 /v1 或 /api/v1",
      errIcon: "图标需为 https:// 链接或 data:image/ 地址",
      errFixBeforeSave: "请先修正标红的输入项再保存。",
      errMax: `最多支持配置 ${MAX_SITES} 个独立站点。`,
      errRateLimit: "保存过于频繁，请 1 秒后再试。",
    },
    en: {
      title: "Sub2API Sites",
      subtitle: "Register multiple Sub2API relay sites as separate providers with their own names, icons, models, and routing.",
      nativeSyncTitle: "Accounts and providers",
      nativeSyncHint: "Sign in to add a plugin or native provider, or change how an account is used.",
      nativeSyncPanelHint: "Open Sub2API Sites from the sidebar to manage accounts and providers.",
      nativeSyncDirty: "Save your site edits first.",
      nativeSyncOpen: "Manage providers",
      nativeSyncFailed: "Could not open provider settings",
      add: "+ Add site",
      save: "Save changes",
      saving: "Saving…",
      saved: "Saved. Magpie is reloading Sub2API providers.",
      saveFailed: "Save failed: ",
      loadFailed: "Failed to load options: ",
      reset: "Reset to default",
      resetDone: "Reset to the single default Sub2API provider (click Save changes to apply).",
      showJson: "Show JSON",
      hideJson: "Hide JSON",
      dirty: "Unsaved changes",
      emptyText: "Using the single default Sub2API provider. Add sites below to customize names or split relays into separate providers.",
      emptyBtn: "+ Add first site",
      nameLabel: "Display name (optional)",
      namePlaceholder: "Leave blank to auto-fetch from site",
      nameAutoPlaceholder: (n) => `Auto-fetched: ${n}`,
      siteLabel: "Site URL *",
      sitePlaceholder: "https://sub2api.example.com",
      idLabel: "Custom ID (optional, auto-generated)",
      idPlaceholder: "Auto-generated, or sub2api",
      iconLabel: "Custom icon URL (optional, auto-fetched)",
      iconPlaceholder: "https://example.com/logo.png",
      reuseDefault: "Reuse default sub2api account (no re-login needed)",
      autoIcon: "Auto-fetch site title and icon",
      advShow: "Advanced",
      advHide: "Hide advanced",
      up: "Move up",
      down: "Move down",
      remove: "Remove",
      unnamed: "Untitled site",
      active: "Active",
      count: (n) => `${n} / ${MAX_SITES} sites configured`,
      countDefault: "Default mode: 1 Sub2API provider",
      errSiteRequired: "Site URL is required",
      errUrl: "Enter a valid HTTPS root URL (HTTP allowed for localhost) without /v1 or /api/v1",
      errIcon: "Icon must be an https:// URL or data:image/ URI",
      errFixBeforeSave: "Fix the highlighted fields before saving.",
      errMax: `At most ${MAX_SITES} sites are supported.`,
      errRateLimit: "Please wait a second before saving again.",
    },
  };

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
    const path = (parsed.pathname === "/" ? "" : parsed.pathname).replace(/\/+$/, "");
    if (/(?:^|\/)(?:api\/)?v1$/i.test(path)) return { ok: false, normalized: "" };
    return { ok: true, normalized: parsed.origin + path };
  }

  function validateIconUrl(raw) {
    const text = String(raw || "").trim();
    if (!text) return true;
    if (text.length > 384 * 1024) return false;
    return /^(?:https:\/\/|data:image\/)/i.test(text);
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

  function optionsToRows(options) {
    const opts = isObject(options) ? options : {};
    const rows = [];
    const topName = typeof opts.name === "string" ? opts.name.trim() : "";
    const topSite = typeof opts.site === "string" ? opts.site.trim() : "";
    const topIcon = typeof opts.icon === "string" ? opts.icon.trim() : "";
    if (topName || topSite || topIcon) {
      rows.push({
        id: DEFAULT_ID,
        name: topName || "Sub2API",
        site: topSite,
        icon: topIcon,
        autoIcon: opts.autoIcon !== false,
        reuseDefault: true,
        expanded: false,
      });
    }
    if (Array.isArray(opts.sites)) {
      for (const item of opts.sites) {
        if (!isObject(item) || rows.length >= MAX_SITES) continue;
        const id = typeof item.id === "string" ? item.id.trim() : "";
        const name = typeof item.name === "string" ? item.name.trim() : "";
        const site = typeof item.site === "string" ? item.site.trim() : "";
        const icon = typeof item.icon === "string" ? item.icon.trim() : "";
        if (!id && !name && !site) continue;
        const isDef = id.toLowerCase() === DEFAULT_ID && !rows.some((r) => r.reuseDefault);
        rows.push({
          id: isDef ? DEFAULT_ID : id.replace(/^sub2api-/i, ""),
          name,
          site,
          icon,
          autoIcon: item.autoIcon !== false,
          reuseDefault: isDef,
          expanded: false,
        });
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

  function validateRows(rows, t) {
    const errors = rows.map(() => ({}));
    let hasError = false;
    rows.forEach((row, idx) => {
      const site = String(row.site || "").trim();
      if (!site) {
        errors[idx].site = t.errSiteRequired;
        hasError = true;
      } else if (!validateSiteUrl(site).ok) {
        errors[idx].site = t.errUrl;
        hasError = true;
      }
      if (row.icon && !validateIconUrl(row.icon)) {
        errors[idx].icon = t.errIcon;
        hasError = true;
      }
    });
    return { ok: !hasError, errors };
  }

  function siteHostOf(raw) {
    const check = validateSiteUrl(raw);
    if (!check.ok || !check.normalized) return "";
    try { return new URL(check.normalized).host; } catch { return ""; }
  }

  // Expose pure helpers for Node unit tests
  globalThis.__sub2apiSettingsHelpers = {
    validateSiteUrl,
    validateIconUrl,
    computeProviderIds,
    optionsToRows,
    rowsToOptions,
    validateRows,
  };

  if (typeof document === "undefined" || !document.getElementById) return;

  let lang = "zh";
  let rows = [];
  let baseline = "";
  let saving = false;
  let showJson = false;
  let activeProviders = new Map();
  let lastErrors = [];

  const el = {
    title: document.getElementById("page-title"),
    subtitle: document.getElementById("page-subtitle"),
    nativeSyncTitle: document.getElementById("native-sync-title"),
    nativeSyncHint: document.getElementById("native-sync-hint"),
    btnNativeSync: document.getElementById("btn-native-sync"),
    btnAdd: document.getElementById("btn-add"),
    btnSave: document.getElementById("btn-save"),
    btnJson: document.getElementById("btn-json"),
    btnReset: document.getElementById("btn-reset"),
    notice: document.getElementById("notice"),
    list: document.getElementById("sites-list"),
    countInfo: document.getElementById("count-info"),
    dirtyPill: document.getElementById("dirty-pill"),
    jsonBox: document.getElementById("json-box"),
    jsonPreview: document.getElementById("json-preview"),
  };

  const t = () => (lang.startsWith("zh") ? I18N.zh : I18N.en);
  const NATIVE_SYNC_PORT = 38974;
  let options = {}, nativeBusy = false, nativeAvailable = false;

  function setNotice(kind, message) {
    el.notice.className = "notice" + (message ? ` show ${kind}` : "");
    el.notice.textContent = message || "";
  }

  function isDirty() {
    return JSON.stringify(rowsToOptions(rows)) !== baseline;
  }

  function updateChrome() {
    const dict = t();
    document.title = dict.title;
    el.title.textContent = dict.title;
    el.subtitle.textContent = dict.subtitle;
    el.nativeSyncTitle.textContent = dict.nativeSyncTitle;
    el.nativeSyncHint.textContent = !nativeAvailable ? dict.nativeSyncPanelHint : isDirty() ? dict.nativeSyncDirty : dict.nativeSyncHint;
    el.btnNativeSync.textContent = dict.nativeSyncOpen;
    el.btnNativeSync.disabled = !nativeAvailable || nativeBusy || saving || isDirty();
    for (const btn of el.list.querySelectorAll("[data-connect-site]")) btn.disabled = el.btnNativeSync.disabled;
    el.btnAdd.textContent = dict.add;
    el.btnAdd.disabled = saving || rows.length >= MAX_SITES;
    el.btnSave.textContent = saving ? dict.saving : dict.save;
    const dirty = isDirty();
    el.btnSave.disabled = saving || !dirty;
    el.dirtyPill.textContent = dict.dirty;
    el.dirtyPill.classList.toggle("show", dirty);
    el.btnJson.textContent = showJson ? dict.hideJson : dict.showJson;
    el.btnReset.textContent = dict.reset;
    el.btnReset.disabled = saving || rows.length === 0;
    el.countInfo.textContent = rows.length ? dict.count(rows.length) : dict.countDefault;
    el.jsonBox.hidden = !showJson;
    if (showJson) {
      el.jsonPreview.textContent = JSON.stringify(rowsToOptions(rows), null, 2);
    }
  }

  function createField({ label, value, placeholder, type = "text", error, onInput, disabled = false }) {
    const wrap = document.createElement("div");
    wrap.className = "field";
    const lbl = document.createElement("label");
    lbl.textContent = label;
    const input = document.createElement("input");
    input.type = type;
    input.value = value || "";
    input.placeholder = placeholder || "";
    input.disabled = disabled || saving;
    if (error) input.classList.add("invalid");
    input.addEventListener("input", (e) => onInput(e.target.value));
    wrap.append(lbl, input);
    if (error) {
      const errEl = document.createElement("span");
      errEl.className = "field-error";
      errEl.textContent = error;
      wrap.append(errEl);
    }
    return wrap;
  }

  function render() {
    const dict = t();
    const ids = computeProviderIds(rows);
    el.list.textContent = "";

    if (!rows.length) {
      const empty = document.createElement("div");
      empty.className = "empty-state";
      const p = document.createElement("p");
      p.textContent = dict.emptyText;
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "btn";
      btn.textContent = dict.emptyBtn;
      btn.addEventListener("click", addRow);
      empty.append(p, btn);
      el.list.append(empty);
      updateChrome();
      return;
    }

    rows.forEach((row, index) => {
      const rowErr = lastErrors[index] || {};
      const providerId = ids[index];
      const item = document.createElement("div");
      item.className = "site-row";

      const head = document.createElement("div");
      head.className = "site-row-head";

      const meta = document.createElement("div");
      meta.className = "site-meta";
      const fetchedName = activeProviders.get(providerId) || "";
      const rowDisplayTitle = (r) => r.name.trim() || fetchedName || siteHostOf(r.site) || dict.unnamed;
      const title = document.createElement("span");
      title.className = "site-title";
      title.textContent = rowDisplayTitle(row);
      const idBadge = document.createElement("span");
      idBadge.className = "badge";
      idBadge.textContent = providerId;
      meta.append(title, idBadge);
      if (activeProviders.has(providerId)) {
        const activeBadge = document.createElement("span");
        activeBadge.className = "badge badge-active";
        activeBadge.textContent = dict.active;
        meta.append(activeBadge);
      }

      const tools = document.createElement("div");
      tools.className = "row-tools";
      const btnConnect = document.createElement("button");
      btnConnect.type = "button";
      btnConnect.className = "btn btn-ghost";
      btnConnect.dataset.connectSite = providerId;
      btnConnect.textContent = dict.nativeSyncOpen;
      btnConnect.addEventListener("click", () => openNativeSettings(providerId));
      const btnUp = document.createElement("button");
      btnUp.type = "button";
      btnUp.className = "btn btn-ghost btn-icon";
      btnUp.title = dict.up;
      btnUp.textContent = "↑";
      btnUp.disabled = saving || index === 0;
      btnUp.addEventListener("click", () => moveRow(index, -1));

      const btnDown = document.createElement("button");
      btnDown.type = "button";
      btnDown.className = "btn btn-ghost btn-icon";
      btnDown.title = dict.down;
      btnDown.textContent = "↓";
      btnDown.disabled = saving || index === rows.length - 1;
      btnDown.addEventListener("click", () => moveRow(index, 1));

      const btnDel = document.createElement("button");
      btnDel.type = "button";
      btnDel.className = "btn btn-ghost btn-danger";
      btnDel.textContent = dict.remove;
      btnDel.disabled = saving;
      btnDel.addEventListener("click", () => removeRow(index));

      tools.append(btnConnect, btnUp, btnDown, btnDel);
      head.append(meta, tools);

      const mainGrid = document.createElement("div");
      mainGrid.className = "grid-main";
      mainGrid.append(
        createField({
          label: dict.siteLabel,
          value: row.site,
          placeholder: dict.sitePlaceholder,
          type: "url",
          error: rowErr.site,
          onInput: (val) => {
            row.site = val;
            if (lastErrors[index]?.site) { lastErrors[index].site = ""; render(); return; }
            title.textContent = rowDisplayTitle(row);
            idBadge.textContent = computeProviderIds(rows)[index];
            updateChrome();
          },
        }),
        createField({
          label: dict.nameLabel,
          value: row.name,
          placeholder: fetchedName ? dict.nameAutoPlaceholder(fetchedName) : dict.namePlaceholder,
          error: rowErr.name,
          onInput: (val) => {
            row.name = val;
            if (lastErrors[index]?.name) { lastErrors[index].name = ""; render(); return; }
            title.textContent = rowDisplayTitle(row);
            idBadge.textContent = computeProviderIds(rows)[index];
            updateChrome();
          },
        }),
      );

      const advBtn = document.createElement("button");
      advBtn.type = "button";
      advBtn.className = "btn btn-ghost adv-toggle";
      advBtn.textContent = (row.expanded ? "▾ " : "▸ ") + (row.expanded ? dict.advHide : dict.advShow);
      advBtn.addEventListener("click", () => {
        row.expanded = !row.expanded;
        render();
      });

      const advBox = document.createElement("div");
      advBox.className = "adv-box";
      advBox.hidden = !row.expanded;
      advBox.append(
        createField({
          label: dict.idLabel,
          value: row.reuseDefault ? DEFAULT_ID : row.id,
          placeholder: dict.idPlaceholder,
          disabled: row.reuseDefault,
          onInput: (val) => {
            row.id = val;
            idBadge.textContent = computeProviderIds(rows)[index];
            updateChrome();
          },
        }),
        createField({
          label: dict.iconLabel,
          value: row.icon,
          placeholder: dict.iconPlaceholder,
          error: rowErr.icon,
          onInput: (val) => {
            row.icon = val;
            if (lastErrors[index]?.icon) { lastErrors[index].icon = ""; render(); return; }
            updateChrome();
          },
        }),
      );

      const checks = document.createElement("div");
      checks.className = "checks";

      const reuseLbl = document.createElement("label");
      reuseLbl.className = "check-label";
      const reuseCb = document.createElement("input");
      reuseCb.type = "checkbox";
      reuseCb.checked = !!row.reuseDefault;
      reuseCb.disabled = saving;
      reuseCb.addEventListener("change", () => {
        if (reuseCb.checked) {
          rows.forEach((other, i) => {
            if (i !== index && other.reuseDefault) {
              other.reuseDefault = false;
              if (other.id === DEFAULT_ID) other.id = "";
            }
          });
          row.reuseDefault = true;
          row.id = DEFAULT_ID;
        } else {
          row.reuseDefault = false;
          if (row.id === DEFAULT_ID) row.id = "";
        }
        render();
      });
      reuseLbl.append(reuseCb, document.createTextNode(dict.reuseDefault));

      const autoLbl = document.createElement("label");
      autoLbl.className = "check-label";
      const autoCb = document.createElement("input");
      autoCb.type = "checkbox";
      autoCb.checked = row.autoIcon !== false;
      autoCb.disabled = saving;
      autoCb.addEventListener("change", () => {
        row.autoIcon = autoCb.checked;
        updateChrome();
      });
      autoLbl.append(autoCb, document.createTextNode(dict.autoIcon));

      checks.append(reuseLbl, autoLbl);
      advBox.append(checks);

      item.append(head, mainGrid, advBtn, advBox);
      el.list.append(item);
    });

    updateChrome();
  }

  function addRow() {
    if (rows.length >= MAX_SITES) {
      setNotice("err", t().errMax);
      return;
    }
    setNotice("", "");
    rows.push({
      id: "",
      name: "",
      site: "",
      icon: "",
      autoIcon: true,
      reuseDefault: false,
      expanded: false,
    });
    lastErrors = [];
    render();
    const inputs = el.list.querySelectorAll(".site-row:last-child input");
    if (inputs[0]) inputs[0].focus();
  }

  function moveRow(index, delta) {
    const target = index + delta;
    if (target < 0 || target >= rows.length) return;
    const [moved] = rows.splice(index, 1);
    rows.splice(target, 0, moved);
    lastErrors = [];
    setNotice("", "");
    render();
  }

  function removeRow(index) {
    rows.splice(index, 1);
    lastErrors = [];
    setNotice("", "");
    render();
  }

  async function saveOptions() {
    const dict = t();
    const check = validateRows(rows, dict);
    lastErrors = check.errors;
    if (!check.ok) {
      rows.forEach((row, i) => {
        if (check.errors[i]?.icon) row.expanded = true;
      });
      setNotice("err", dict.errFixBeforeSave);
      render();
      return;
    }
    // Replace the site configuration while retaining the settings service session and port.
    const { name, site, id, icon, autoIcon, sites, ...retained } = options;
    const payload = { ...retained, ...rowsToOptions(rows) };
    saving = true;
    setNotice("info", dict.saving);
    render();
    try {
      const saved = await window.magpie.options.set(payload);
      options = saved;
      rows = optionsToRows(saved);
      baseline = JSON.stringify(rowsToOptions(rows));
      lastErrors = [];
      setNotice("ok", dict.saved);
      await refreshActiveProviders();
      for (const delay of [1500, 3500]) {
        setTimeout(() => {
          if (window.magpie?.visible !== false) {
            refreshActiveProviders().then(() => render());
          }
        }, delay);
      }
    } catch (err) {
      const msg = String(err?.message || err || "");
      if (/once a second|429/i.test(msg)) setNotice("err", dict.errRateLimit);
      else setNotice("err", dict.saveFailed + msg);
    } finally {
      saving = false;
      render();
    }
  }

  /** Navigate this Magpie iframe to its page service, which can make authenticated requests. */
  async function openNativeSettings(slot = "") {
    const readyToOpen = location.hash === "#open-native-sync";
    const selected = slot || (readyToOpen ? new URL(location.href).searchParams.get("_site") ?? "" : "");
    nativeBusy = true;
    updateChrome();
    try {
      let session = options.nativeSyncSession;
      if (!session || session.expires < Date.now() + 180_000 || !/^[a-f0-9]{64}$/.test(session.key)) {
        const key = Array.from(crypto.getRandomValues(new Uint8Array(32)), (byte) => byte.toString(16).padStart(2, "0")).join("");
        session = { key, expires: Date.now() + 15 * 60_000 };
        options = await window.magpie.options.set({ ...options, nativeSyncSession: session });
        // Saving options restarts Magpie's host. Fetch the settings document again so
        // Magpie warms the new host before the iframe moves to the service.
        const next = new URL(location.href);
        next.searchParams.set("_sync", String(Date.now()));
        if (selected) next.searchParams.set("_site", selected);
        next.hash = "open-native-sync";
        location.replace(next.href);
        return;
      }
      const configured = Number(options.nativeSyncPort);
      const port = Number.isInteger(configured) && configured >= 1024 && configured <= 65535 ? configured : NATIVE_SYNC_PORT;
      const url = new URL(window.magpie.service || `http://127.0.0.1:${port}/`);
      const back = new URL(location.href);
      back.searchParams.delete("_sync");
      back.searchParams.delete("_site");
      if (readyToOpen) back.hash = "";
      url.hash = new URLSearchParams({ key: session.key, back: back.href, slot: selected }).toString();
      location.replace(url.href);
    } catch (err) {
      setNotice("err", `${t().nativeSyncFailed} · ${err.message}`);
    } finally {
      nativeBusy = false;
      updateChrome();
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

  el.btnAdd.addEventListener("click", addRow);
  el.btnNativeSync.addEventListener("click", () => openNativeSettings());
  el.btnSave.addEventListener("click", saveOptions);
  el.btnJson.addEventListener("click", () => {
    showJson = !showJson;
    updateChrome();
  });
  el.btnReset.addEventListener("click", () => {
    rows = [];
    lastErrors = [];
    setNotice("info", t().resetDone);
    render();
  });

  async function boot() {
    if (!window.magpie) return;
    try {
      const theme = await window.magpie.ready;
      lang = String(theme?.lang || "zh").toLowerCase();
      window.magpie.onTheme((nextTheme) => {
        lang = String(nextTheme?.lang || "zh").toLowerCase();
        render();
      });
      if (typeof window.magpie.onAction === "function") {
        window.magpie.onAction((action) => {
          const targetId = action?.provider?.id;
          if (!targetId) return;
          const ids = computeProviderIds(rows);
          const hit = ids.indexOf(targetId);
          if (hit >= 0) {
            rows[hit].expanded = true;
            render();
            const cards = el.list.querySelectorAll(".site-row");
            if (cards[hit]?.scrollIntoView) cards[hit].scrollIntoView({ behavior: "smooth", block: "nearest" });
          }
        });
      }
      const [opts] = await Promise.all([
        window.magpie.options.get(),
        refreshActiveProviders(),
      ]);
      options = opts;
      nativeAvailable = Boolean(window.magpie.service) || location.protocol === "wails:" || location.hostname === "wails.localhost";
      rows = optionsToRows(opts);
      baseline = JSON.stringify(rowsToOptions(rows));
      render();
      if (nativeAvailable && location.hash === "#open-native-sync") await openNativeSettings();
    } catch (err) {
      setNotice("err", t().loadFailed + String(err?.message || err));
      render();
    }
  }

  boot();
})();
