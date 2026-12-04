// Lightweight Magpie postMessage bridge for ui/settings.html when served from
// the local native-settings loopback service (where Magpie's static _magpie/bridge.js
// is not mounted). Implements the exact window.magpie API that ui/app.js uses.
(() => {
  "use strict";

  const waiting = new Map();
  let nextId = 0;
  const themeListeners = [];
  const visibilityListeners = [];
  let actionHandler = null;
  const queuedActions = [];

  function call(method, params) {
    const id = "s2a-" + (++nextId);
    return new Promise((resolve, reject) => {
      waiting.set(id, { resolve, reject });
      parent.postMessage({ magpie: 1, id, method, params }, "*");
    });
  }

  function applyTheme(theme) {
    if (!theme || typeof theme !== "object") return;
    const root = document.documentElement;
    root.dataset.theme = theme.dark ? "dark" : "light";
    root.style.colorScheme = theme.dark ? "dark" : "light only";
    if (theme.lang) root.lang = theme.lang;
    for (const [k, v] of Object.entries(theme.tokens || {})) {
      root.style.setProperty("--magpie-" + k, v);
    }
  }

  function reportSize() {
    const dialog = document.querySelector("dialog[open]");
    const baseHeight = document.documentElement.getBoundingClientRect().height;
    const dialogHeight = dialog ? dialog.scrollHeight + 48 : 0;
    parent.postMessage({
      magpie: 1,
      method: "size",
      params: { height: Math.ceil(Math.max(baseHeight, dialogHeight)) },
    }, "*");
  }

  addEventListener("message", (event) => {
    if (event.source !== parent) return;
    const msg = event.data;
    if (!msg || typeof msg !== "object" || msg.magpie !== 1) return;
    if (msg.event === "theme") {
      api.theme = msg.data;
      applyTheme(msg.data);
      for (const fn of themeListeners) { try { fn(msg.data); } catch {} }
      return;
    }
    if (msg.event === "visibility") {
      api.visible = !!msg.data?.visible;
      for (const fn of visibilityListeners) { try { fn(api.visible); } catch {} }
      return;
    }
    if (msg.event === "action") {
      if (actionHandler) { try { actionHandler(msg.data); } catch {} }
      else queuedActions.push(msg.data);
      return;
    }
    const pending = waiting.get(msg.id);
    if (!pending) return;
    waiting.delete(msg.id);
    if (msg.error) pending.reject(new Error(msg.error));
    else pending.resolve(msg.result);
  });

  const ready = (parent !== window ? call("hello") : Promise.resolve({ dark: false, lang: "zh", tokens: {}, context: {}, service: "", visible: true }))
    .then((result) => {
      const theme = result || { dark: false, lang: "zh", tokens: {} };
      api.theme = theme;
      api.context = theme.context || {};
      api.service = theme.service || "";
      api.visible = theme.visible !== false;
      applyTheme(theme);
      return theme;
    });

  const api = {
    ready,
    theme: { dark: false, lang: "zh", tokens: {} },
    context: {},
    service: "",
    visible: true,
    isServiceOrigin: true,
    reportSize,
    onTheme(fn) {
      if (typeof fn === "function") themeListeners.push(fn);
    },
    onVisibility(fn) {
      if (typeof fn === "function") visibilityListeners.push(fn);
    },
    onAction(fn) {
      actionHandler = typeof fn === "function" ? fn : null;
      if (actionHandler && queuedActions.length) {
        for (const item of queuedActions.splice(0)) {
          try { actionHandler(item); } catch {}
        }
      }
    },
    options: {
      get: () => call("options.get"),
      set: (options) => call("options.set", { options }),
    },
    read: (name, params) => call("read", { name, params }),
  };

  window.magpie = api;

  if (typeof ResizeObserver === "function") {
    const startObserve = () => {
      if (document.documentElement) {
        new ResizeObserver(reportSize).observe(document.documentElement);
      }
    };
    if (document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", startObserve, { once: true });
    } else {
      startObserve();
    }
  }
})();
