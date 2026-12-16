import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import * as pluginModule from '../index.mjs';
import { createNativeSettings } from '../native-settings.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function loadUiHelpers() {
  const code = fs.readFileSync(path.join(ROOT, 'ui', 'app.js'), 'utf8');
  const sandbox = { URL, URLSearchParams, Set, Map, JSON, String, Number, Boolean, Array, Object, Math, RegExp, Date, setTimeout };
  sandbox.globalThis = sandbox;
  vm.runInNewContext(code, sandbox, { filename: 'ui/app.js' });
  return sandbox.__sub2apiSettingsHelpers;
}

test('package.json declares valid Magpie page, settings panel, provider action, and bundled ui assets', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  assert.ok(pkg.files.includes('ui'));
  assert.ok(pkg.files.includes('native-config.mjs'));
  assert.equal(pkg.magpie.page.file, 'ui/settings.html');
  assert.equal(pkg.magpie.page.icon, 'ui/icon.svg');
  assert.ok(fs.existsSync(path.join(ROOT, pkg.magpie.page.file)));
  assert.ok(fs.existsSync(path.join(ROOT, pkg.magpie.page.icon)));
  assert.ok(fs.existsSync(path.join(ROOT, 'ui', 'bridge-shim.js')));
  assert.equal(fs.existsSync(path.join(ROOT, 'ui', 'native-settings.html')), false);
  assert.equal(fs.existsSync(path.join(ROOT, 'ui', 'native-settings.js')), false);
  assert.equal(path.dirname(pkg.magpie.page.icon), path.dirname(pkg.magpie.page.file));

  assert.equal(pkg.magpie.panels[0].slot, 'settings');
  assert.equal(pkg.magpie.panels[0].file, 'ui/settings.html');
  assert.equal(pkg.magpie.actions[0].id, 'manage-sites');
  assert.equal(pkg.magpie.actions[0].menu, 'provider');
  assert.deepEqual(pkg.magpie.permissions, ['providers:list']);
});

test('ui/settings.html complies with Magpie sandbox CSP and unified single-page structure', () => {
  const html = fs.readFileSync(path.join(ROOT, 'ui', 'settings.html'), 'utf8');
  assert.ok(html.includes('<script src="_magpie/bridge.js"></script>'));
  assert.ok(html.includes('<script src="app.js"></script>'));
  assert.ok(html.includes('<link rel="stylesheet" href="style.css">'));
  assert.ok(html.includes('<dialog id="confirmation"'));
  assert.ok(html.includes('<dialog id="native-config-dialog"'));
  assert.ok(html.includes('id="btn-refresh-balance"'));
  assert.ok(html.includes('id="btn-global-native"'));
  // No top-level global Save button or detached "Manage providers" entry banner
  assert.equal(html.includes('id="btn-save"'), false);
  assert.equal(html.includes('id="btn-native-sync"'), false);
  assert.equal(html.includes('id="btn-reset"'), false);
  assert.ok(fs.existsSync(path.join(ROOT, 'ui', 'app.js')));
  assert.ok(fs.existsSync(path.join(ROOT, 'ui', 'style.css')));

  // Every <script> tag must be external (have src) and have an empty body
  const scripts = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)];
  assert.ok(scripts.length >= 2);
  for (const [, attrs, body] of scripts) {
    assert.match(attrs, /\bsrc="/i);
    assert.equal(body.trim(), '');
  }
  assert.equal(/\bon[a-z]+\s*=/i.test(html), false);
  assert.equal(/https?:\/\//i.test(html), false);

  // Removed legacy checkboxes do not appear in UI code, and mode switches carry tooltips
  const appCode = fs.readFileSync(path.join(ROOT, 'ui', 'app.js'), 'utf8');
  assert.equal(appCode.includes('reuseLbl'), false);
  assert.equal(appCode.includes('autoLbl'), false);
  assert.equal(appCode.includes('复用默认'), false);
  assert.equal(appCode.includes('管理供应商'), false);
  assert.ok(appCode.includes('btn.dataset.tip = item.tip'));
  assert.ok(appCode.includes('acc.slotId === providerId'));
  assert.ok(appCode.includes('duplicateSiteRow'));
  assert.ok(appCode.includes('createBalanceBadge'));
  assert.ok(appCode.includes('refreshBalances'));
  assert.ok(appCode.includes('mode: "delete"'));
  assert.ok(appCode.includes('removeAccount'));
  assert.ok(appCode.includes('confirmDeleteAccountTitle'));
  assert.ok(appCode.includes('site-switch'));
  assert.ok(appCode.includes('mode: "disable"'));
  assert.ok(appCode.includes('toggleSiteDisabled'));
  assert.ok(appCode.includes('confirmDisableSiteTitle'));
  assert.ok(appCode.includes('site-host-link'));
  assert.ok(appCode.includes('noopener noreferrer'));
  assert.ok(appCode.includes('open-url'));
  assert.ok(appCode.includes('siteKeysUrl'));
  assert.ok(appCode.includes('trigger.setAttribute("role", "button")'));
  assert.ok(appCode.includes('site-recharge-rate'));
  assert.ok(appCode.includes('edTopUpReadBtn'));
  assert.ok(appCode.includes('ed-inline-action'));
  assert.ok(appCode.includes('showSite: false'));
  assert.ok(appCode.includes('accountDisplayText'));
  assert.ok(appCode.includes('shouldAutoProbeTopUpRate'));
  assert.ok(appCode.includes('applyAutoTopUpRate'));
  assert.ok(appCode.includes('ed-badge'));
  assert.ok(appCode.includes('is-modified'));
  assert.ok(appCode.includes('is-site'));
  assert.ok(appCode.includes('cfg-badge'));
  assert.ok(appCode.includes('modifiedBadge'));
  assert.ok(appCode.includes('nativeFieldBadgeStatus'));
  assert.ok(appCode.includes('countNativeFieldStatuses'));

  const cssCode = fs.readFileSync(path.join(ROOT, 'ui', 'style.css'), 'utf8');
  assert.ok(cssCode.includes('.ed-badge'));
  assert.ok(cssCode.includes('.ed-badge.is-modified'));
  assert.ok(cssCode.includes('.ed-badge.is-site'));
  assert.ok(cssCode.includes('.cfg-badge'));
});

test('ui/app.js helpers align provider IDs with index.mjs, track per-card dirtiness, and isolate single-card commits', () => {
  const ui = loadUiHelpers();
  const { resolveProviderSlots } = pluginModule._internal;

  // Legacy nested options convert cleanly into flat parallel rows and back
  const legacy = {
    name: 'RelayCore',
    site: 'https://relaycore.cn/',
    sites: [
      { id: 'codekey', name: 'CodeKey', site: 'https://codekey.ai' },
      { id: 'wishtoapp', name: '码愿 WishToApp', site: 'https://sub2api.wishtoapp.com', autoIcon: false },
    ],
  };
  const rows = ui.optionsToRows(legacy);
  assert.equal(rows.length, 3);
  assert.equal(rows[0].id, 'sub2api');
  assert.equal(rows[0].name, 'RelayCore');
  assert.equal(rows[2].autoIcon, false);
  assert.equal(ui.isRowDirty(rows[0]), false);

  const saved = structuredClone(ui.rowsToOptions(rows));
  assert.deepEqual(saved, {
    sites: [
      { id: 'sub2api', name: 'RelayCore', site: 'https://relaycore.cn' },
      { id: 'codekey', name: 'CodeKey', site: 'https://codekey.ai' },
      { id: 'wishtoapp', name: '码愿 WishToApp', site: 'https://sub2api.wishtoapp.com', autoIcon: false },
    ],
  });

  // UI preview IDs match runtime resolveProviderSlots IDs exactly
  const uiIds = structuredClone(ui.computeProviderIds(rows));
  const runtimeIds = resolveProviderSlots(saved).map((s) => s.id);
  assert.deepEqual(uiIds, runtimeIds);
  assert.deepEqual(uiIds, ['sub2api', 'sub2api-codekey', 'sub2api-wishtoapp']);

  // Per-card dirty detection and isolated commit: editing row 0 and row 1, then saving only row 0
  rows[0].name = 'RelayCore Pro';
  rows[1].site = 'https://unfinished-edit.example.com';
  assert.equal(ui.isRowDirty(rows[0]), true);
  assert.equal(ui.isRowDirty(rows[1]), true);
  assert.equal(ui.isRowDirty(rows[2]), false);

  const committed = structuredClone(ui.rowsToOptions(ui.buildCommitRows(rows, rows[0]._key)));
  assert.equal(committed.sites[0].name, 'RelayCore Pro');
  assert.equal(committed.sites[1].site, 'https://codekey.ai');

  // Empty list resets cleanly to {}
  assert.deepEqual(structuredClone(ui.rowsToOptions([])), {});

  // Validation requires site URL, allows blank name (auto-fetched), and rejects /v1, HTTP remote, and bad icons
  const badCheck = structuredClone(ui.validateRows(
    [
      { name: 'No Site', site: '' },
      { name: '', site: 'https://example.com/v1' },
      { name: '', site: 'http://example.com' },
      { name: '', site: 'https://ok.example.com', icon: 'http://insecure.example.com/a.png' },
      { name: '', site: 'http://localhost:3000', icon: 'data:image/png;base64,AAAA' },
    ],
    { errSiteRequired: 'site-required', errUrl: 'bad-url', errIcon: 'bad-icon' },
  ));
  assert.equal(badCheck.ok, false);
  assert.equal(badCheck.errors[0].site, 'site-required');
  assert.equal(badCheck.errors[1].site, 'bad-url');
  assert.equal(badCheck.errors[2].site, 'bad-url');
  assert.equal(badCheck.errors[3].icon, 'bad-icon');
  // Native defaults helper & site-level nativeDefaults round-trip
  assert.deepEqual(structuredClone(ui.BUILTIN_NATIVE_DEFAULTS), {
    nameTemplate: '{site} · {group}',
    modelSelection: 'all',
    unlisted: true,
  });
  assert.equal(
    ui.renderNameTemplate('[{site}] {group} ({rate}) - {key}', { site: 'WYZ', group: 'Claude', rate: '', key: 'cc-main' }),
    '[WYZ] Claude - cc-main',
  );
  assert.equal(
    ui.renderNameTemplate('[{site}] {group} ({rate}) - {key}', { site: 'WYZ' }),
    '[WYZ]',
  );
  assert.deepEqual(structuredClone(ui.parseContextsText('128k, gpt-5=1m')), { map: { '*': 128000, 'gpt-5': 1000000 } });
  const withNative = ui.optionsToRows({
    sites: [
      { id: 'wyz', name: 'WYZ', site: 'https://wyz.example.com', nativeDefaults: { unlisted: false, topUpRate: 0.07, maxConcurrency: 5 } },
    ],
  });
  assert.equal(ui.countNativeOverrides(withNative[0].nativeDefaults), 3);
  const roundTripped = structuredClone(ui.rowsToOptions(withNative));
  assert.deepEqual(roundTripped.sites[0].nativeDefaults, { unlisted: false, topUpRate: 0.07, maxConcurrency: 5 });

  // Browser token JSON validation requires both auth_token and refresh_token and strips wrapping quotes
  assert.equal(ui.validateBrowserTokenJson('{"auth_token":"at","refresh_token":"rt"}'), true);
  assert.equal(ui.validateBrowserTokenJson('\'{"auth_token":"at","refresh_token":"rt"}\''), true);
  assert.equal(ui.validateBrowserTokenJson('just-auth-token'), false);
  assert.equal(ui.validateBrowserTokenJson('{"auth_token":"at"}'), false);
  assert.equal(ui.validateBrowserTokenJson('{"refresh_token":"rt"}'), false);

  // Duplicate site URLs produce distinct deduplicated provider IDs and round-trip cleanly
  const dupRows = ui.optionsToRows({
    sites: [
      { id: 'wyz', name: 'WYZ 主号', site: 'https://wyz.example.com' },
      { name: 'WYZ 主号', site: 'https://wyz.example.com' },
      { site: 'https://same.example.com' },
      { site: 'https://same.example.com' },
    ],
  });
  const dupIds = structuredClone(ui.computeProviderIds(dupRows));
  assert.deepEqual(dupIds, ['sub2api-wyz', 'sub2api-wyz-2', 'sub2api-same-example-com', 'sub2api-same-example-com-2']);
  const dupSaved = structuredClone(ui.rowsToOptions(dupRows));
  assert.deepEqual(resolveProviderSlots(dupSaved).map((s) => s.id), dupIds);

  // Disabled state round-trips sparsely (omitted when false, preserved when true) and participates in dirty tracking
  const disRows = ui.optionsToRows({
    sites: [
      { id: 'wyz', name: 'WYZ', site: 'https://wyz.example.com', disabled: true },
      { id: 'on', name: 'ON', site: 'https://on.example.com' },
    ],
  });
  assert.equal(disRows[0].disabled, true);
  assert.equal(disRows[1].disabled, false);
  assert.equal(ui.isRowDirty(disRows[0]), false);
  disRows[0].disabled = false;
  assert.equal(ui.isRowDirty(disRows[0]), true);
  disRows[0].disabled = true;
  const disOut = structuredClone(ui.rowsToOptions(disRows));
  assert.equal(disOut.sites[0].disabled, true);
  assert.equal('disabled' in disOut.sites[1], false);

  assert.equal(ui.siteKeysUrl('https://sub2api.wishtoapp.com'), 'https://sub2api.wishtoapp.com/keys');
  assert.equal(ui.siteKeysUrl('https://relay.example.com/prefix/'), 'https://relay.example.com/prefix/keys');
  assert.equal(ui.siteKeysUrl('http://localhost:3000/'), 'http://localhost:3000/keys');
  assert.equal(ui.siteKeysUrl(''), '');
  assert.equal(ui.siteKeysUrl('https://example.com/v1'), '');
  assert.equal(ui.siteKeysUrl('http://remote.example.com'), '');
  assert.equal(ui.siteKeysUrl('javascript:alert(1)'), '');

  const sampleAcc = {
    email: 'cesaryuan@qq.com',
    label: 'cesaryuan@qq.com · 码愿 WishToApp · https://sub2api.wishtoapp.com',
  };
  assert.equal(ui.accountDisplayText(sampleAcc, { showSite: false }), 'cesaryuan@qq.com');
  assert.equal(ui.accountDisplayText(sampleAcc), 'cesaryuan@qq.com · 码愿 WishToApp · https://sub2api.wishtoapp.com');
  assert.equal(ui.accountDisplayText(sampleAcc, { showSite: true }), 'cesaryuan@qq.com · 码愿 WishToApp · https://sub2api.wishtoapp.com');
  assert.equal(
    ui.accountDisplayText({ email: '', label: 'cesaryuan@qq.com · 码愿 WishToApp · https://sub2api.wishtoapp.com' }, { showSite: false }),
    'cesaryuan@qq.com',
  );
  assert.equal(ui.accountDisplayText({ email: 'cesaryuan@qq.com', label: '' }, { showSite: true }), 'cesaryuan@qq.com');

  assert.equal(ui.shouldAutoProbeTopUpRate({ isDraft: true, disabled: false, nativeDefaults: {} }), true);
  assert.equal(ui.shouldAutoProbeTopUpRate({ isDraft: true, disabled: false, nativeDefaults: { maxConcurrency: 4 } }), true);
  assert.equal(ui.shouldAutoProbeTopUpRate({ isDraft: true, disabled: true, nativeDefaults: {} }), false);
  assert.equal(ui.shouldAutoProbeTopUpRate({ isDraft: false, disabled: false, nativeDefaults: {} }), false);
  assert.equal(ui.shouldAutoProbeTopUpRate({ isDraft: true, disabled: false, nativeDefaults: { topUpRate: 0.1 } }), false);
  assert.equal(ui.shouldAutoProbeTopUpRate({ isDraft: true, disabled: false, nativeDefaults: { topUpRate: null } }), false);

  assert.deepEqual(structuredClone(ui.applyAutoTopUpRate({}, 0.07142)), { topUpRate: 0.0714 });
  assert.deepEqual(
    structuredClone(ui.applyAutoTopUpRate({ maxConcurrency: 4, unlisted: false }, 0.1)),
    { maxConcurrency: 4, unlisted: false, topUpRate: 0.1 },
  );
  assert.deepEqual(structuredClone(ui.applyAutoTopUpRate({ topUpRate: 0.5 }, 0.07)), { topUpRate: 0.5 });
  assert.deepEqual(structuredClone(ui.applyAutoTopUpRate({ topUpRate: null }, 0.07)), { topUpRate: null });
  assert.deepEqual(structuredClone(ui.applyAutoTopUpRate({ maxConcurrency: 4 }, 0)), { maxConcurrency: 4 });
  assert.deepEqual(structuredClone(ui.applyAutoTopUpRate({}, -1)), {});
  assert.deepEqual(structuredClone(ui.applyAutoTopUpRate({}, 1001)), {});

  // Badge status helpers for global defaults ("modified") and site overrides ("site")
  assert.equal(ui.nativeFieldBadgeStatus('nameTemplate', '', { scope: 'global' }), '');
  assert.equal(ui.nativeFieldBadgeStatus('nameTemplate', ui.DEFAULT_NAME_TEMPLATE, { scope: 'global' }), '');
  assert.equal(ui.nativeFieldBadgeStatus('topUpRate', null, { scope: 'global' }), '');
  assert.equal(ui.nativeFieldBadgeStatus('topUpRate', '', { scope: 'global' }), '');
  assert.equal(ui.nativeFieldBadgeStatus('unlisted', true, { scope: 'global' }), '');

  assert.equal(ui.nativeFieldBadgeStatus('unlisted', false, { scope: 'global' }), 'modified');
  assert.equal(ui.nativeFieldBadgeStatus('routing', 'rotate', { scope: 'global' }), 'modified');
  assert.equal(ui.nativeFieldBadgeStatus('topUpRate', '0.0700', { scope: 'global' }), 'modified');
  assert.equal(ui.nativeFieldBadgeStatus('maxConcurrency', '5', { scope: 'global' }), 'modified');
  assert.equal(ui.nativeFieldBadgeStatus('headers', [['X-A', '1']], { scope: 'global' }), 'modified');
  assert.equal(ui.nativeFieldBadgeStatus('extraBody', '{"b":2,"a":1}', { scope: 'global' }), 'modified');
  assert.equal(ui.nativeFieldBadgeStatus('replyHeaders', 'X-Trace', { scope: 'global' }), 'modified');

  assert.equal(
    ui.nativeFieldValueEqual('extraBody', { a: 1, b: 2 }, '{\n  "b": 2,\n  "a": 1\n}'),
    true,
  );
  assert.equal(
    ui.nativeFieldValueEqual('headers', { 'X-A': '1', 'X-B': '2' }, [['X-B', '2'], ['X-A', '1']]),
    true,
  );

  const globalCfg = { unlisted: false, routing: 'rotate', topUpRate: 0.1, extraBody: { a: 1, b: 2 } };
  assert.equal(ui.nativeFieldBadgeStatus('modelSelection', 'all', { scope: 'site', globalConfig: globalCfg }), '');
  assert.equal(ui.nativeFieldBadgeStatus('unlisted', false, { scope: 'site', globalConfig: globalCfg }), 'modified');
  assert.equal(ui.nativeFieldBadgeStatus('routing', 'rotate', { scope: 'site', globalConfig: globalCfg }), 'modified');
  assert.equal(ui.nativeFieldBadgeStatus('extraBody', '{"b": 2, "a": 1}', { scope: 'site', globalConfig: globalCfg }), 'modified');
  assert.equal(ui.nativeFieldBadgeStatus('unlisted', true, { scope: 'site', globalConfig: globalCfg }), 'site');
  assert.equal(ui.nativeFieldBadgeStatus('topUpRate', null, { scope: 'site', globalConfig: globalCfg }), 'site');
  assert.equal(ui.nativeFieldBadgeStatus('priceRate', '0.5', { scope: 'site', globalConfig: globalCfg }), 'site');

  assert.deepEqual(
    structuredClone(ui.countNativeFieldStatuses(globalCfg, { scope: 'global' })),
    { siteCount: 0, modifiedCount: 4 },
  );
  assert.deepEqual(
    structuredClone(ui.countNativeFieldStatuses(
      { unlisted: true, topUpRate: null, routing: 'rotate' },
      { scope: 'site', globalConfig: globalCfg },
    )),
    { siteCount: 2, modifiedCount: 2 },
  );
  assert.deepEqual(
    structuredClone(ui.countNativeFieldStatuses(
      { unlisted: true, topUpRate: null },
      { scope: 'site', globalConfig: globalCfg, keys: new Set(['routing', 'topUpRate', 'extraBody']) },
    )),
    { siteCount: 1, modifiedCount: 2 },
  );
});

/** Run settings actions with a fresh page, a simulated Magpie bridge, and an isolated service. */
function loadSiteActions({ storage, service = false, fetch = async () => { throw new Error('unexpected request'); } }) {
  const code = fs.readFileSync(path.join(ROOT, 'ui', 'app.js'), 'utf8');
  /** Provide the controls used by the sign-in form. */
  function createElement() {
    const handlers = new Map();
    return {
      children: [],
      dataset: {},
      get childElementCount() { return this.children.length; },
      append(...children) { this.children.push(...children); },
      replaceChildren(...children) { this.children = children; },
      showModal() { this.open = true; },
      close() { this.open = false; },
      setAttribute() {},
      addEventListener(type, handler) { handlers.set(type, handler); },
      click() { handlers.get('click')?.(); },
    };
  }
  const sandbox = {
    URL, URLSearchParams, AbortSignal, fetch,
    document: { getElementById: createElement, createElement },
    location: { hash: service ? '#key=fixture' : '', href: 'http://127.0.0.1:38974/' },
    window: {
      magpie: {
        isServiceOrigin: service,
        visible: false,
        async read() { return []; },
        options: {
          async get() { return structuredClone(storage.options); },
          async set(options) { storage.options = structuredClone(options); return options; },
        },
      },
    },
    setTimeout() {},
  };
  const actions = `
    render = () => {};
    globalThis.actions = {
      async load() {
        options = await window.magpie.options.get();
        rows = optionsToRows(options);
      },
      rows: () => rows,
      addDraft(site) { rows.push(makeRow({ site, isDraft: true })); },
      saveSingleRow, confirmDeleteRow, moveRowTo, toggleSiteDisabled, applyPendingPlan,
      signIn(row) {
        Object.assign(getSignInDraft(row._key), { email: 'fixture@example.test', password: 'fixture-' + 'password' });
        const [slotId] = computeProviderIds([row]);
        const drawer = createSignInDrawer({ drawerKey: row._key, slotId, fixedSite: row.site, dict: t() });
        const footer = drawer.children.at(-1);
        footer.children.at(-1).children.at(-1).click();
      },
    };
  })();
  `;
  vm.runInNewContext(code.slice(0, code.indexOf('  // ---- Event Listeners ----')) + actions, sandbox, { filename: 'ui/app.js' });
  return sandbox.actions;
}

test('disabling keeps the site enabled until the account service confirms provider cleanup', async () => {
  const site = 'https://alpha.example.test';
  const storage = { options: { sites: [{ id: 'alpha', site }] } };
  const panel = loadSiteActions({ storage });
  await panel.load();
  await panel.toggleSiteDisabled(panel.rows()[0], true);
  assert.equal(storage.options.sites[0].disabled, undefined);

  const page = loadSiteActions({
    storage, service: true,
    /** Simulate the settings capability expiring before the site is disabled. */
    async fetch(url) {
      assert.equal(url.pathname, '/api/accounts');
      return new Response(null, { status: 403 });
    },
  });
  await page.load();
  await page.toggleSiteDisabled(page.rows()[0], true);
  assert.equal(storage.options.sites[0].disabled, undefined);

  let active = true;
  const connected = loadSiteActions({
    storage, service: true,
    /** Keep a native card active until the user confirms the preview. */
    async fetch(url, init) {
      if (url.pathname === '/api/accounts') {
        return Response.json({ accounts: active ? [{ id: 'account', slotId: 'sub2api-alpha', site }] : [] });
      }
      if (url.pathname === '/api/preview') {
        assert.deepEqual(JSON.parse(init.body), { account: 'account', slot: 'sub2api-alpha', mode: 'disable' });
        return Response.json({
          id: 'plan', account: 'account', disableSite: true,
          changes: { deleted: [{ id: 'sub2api-alpha-1', name: 'Alpha' }] },
        });
      }
      assert.equal(url.pathname, '/api/apply');
      assert.equal(storage.options.sites[0].disabled, undefined);
      active = false;
      return Response.json({ changes: {} });
    },
  });
  await connected.load();
  await connected.toggleSiteDisabled(connected.rows()[0], true);
  assert.equal(storage.options.sites[0].disabled, undefined);
  assert.equal(active, true);
  await connected.applyPendingPlan();
  assert.equal(active, false);
  assert.equal(storage.options.sites[0].disabled, true);
});

test('saving a site probes its normalized URL and first login retries after opening a fresh page', async () => {
  const storage = { options: {} };
  const site = 'https://relay.example.test/prefix';
  const probes = [];
  const saved = loadSiteActions({
    storage, service: true,
    /** Keep the rate unavailable until after sign-in. */
    async fetch(url, init) {
      if (url.pathname === '/api/accounts') return Response.json({ accounts: [] });
      probes.push({ path: url.pathname, site: JSON.parse(init.body).site });
      return Response.json({ ok: false, reason: 'sign_in_required' });
    },
  });
  await saved.load();
  saved.addDraft(site + '/');
  await saved.saveSingleRow(saved.rows()[0]);
  assert.deepEqual(probes, [{ path: '/api/site-recharge-rate', site }]);

  const requests = [];
  const reopened = loadSiteActions({
    storage, service: true,
    /** Capture the sign-in form's preview request. */
    async fetch(url, init) {
      requests.push({ path: url.pathname, payload: JSON.parse(init.body) });
      return Response.json({ changes: {} });
    },
  });
  await reopened.load();
  reopened.signIn(reopened.rows()[0]);
  assert.equal(requests[0]?.path, '/api/preview');
  assert.equal(requests[0]?.payload.site, site);
  assert.equal(requests[0]?.payload.autoReadTopUpRate, true);
});

test('reordering and deleting saved sites preserve edits and drafts in the current page', async () => {
  const storage = { options: { sites: [
    { id: 'alpha', site: 'https://alpha.example.test' },
    { id: 'beta', site: 'https://beta.example.test', name: 'Beta' },
    { id: 'gamma', site: 'https://gamma.example.test' },
  ] } };
  const page = loadSiteActions({ storage });
  await page.load();
  page.rows()[1].name = 'Edited Beta';
  page.addDraft('https://draft.example.test');
  await page.moveRowTo(2, 0);
  assert.deepEqual(storage.options.sites.map((site) => site.id), ['gamma', 'alpha', 'beta']);
  assert.equal(page.rows().length, 4);
  assert.equal(page.rows()[2].name, 'Edited Beta');
  await page.confirmDeleteRow(page.rows()[1]);
  assert.deepEqual(storage.options.sites.map((site) => site.id), ['gamma', 'beta']);
  assert.equal(storage.options.sites[1].name, 'Beta');
  assert.equal(page.rows()[1].name, 'Edited Beta');
  assert.equal(page.rows()[2].site, 'https://draft.example.test');
  assert.equal(page.rows()[2].isDraft, true);
});

test('native-settings service serves unified settings HTML, bridge shim, app.js, and style.css', async (t) => {
  const server = createNativeSettings({
    key: 'a'.repeat(64),
    expires: Date.now() + 60_000,
    list: () => ({ sites: [], accounts: [] }),
    prepare: () => { throw new Error('unused'); },
    apply: () => {},
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;

  for (const [route, expectedType, expectedSnippet] of [
    ['/', 'text/html', '<script src="_magpie/bridge.js"></script>'],
    ['/_magpie/bridge.js', 'text/javascript', 'isServiceOrigin'],
    ['/app.js', 'text/javascript', '__sub2apiSettingsHelpers'],
    ['/style.css', 'text/css', '.site-item'],
  ]) {
    const res = await fetch(base + route);
    assert.equal(res.status, 200, `GET ${route}`);
    assert.match(res.headers.get('content-type') || '', new RegExp(expectedType));
    assert.equal(res.headers.get('access-control-allow-origin'), 'null');
    assert.match(res.headers.get('content-security-policy') || '', /\ballow-popups\b[\s\S]*\ballow-popups-to-escape-sandbox\b/);
    const body = await res.text();
    assert.ok(body.includes(expectedSnippet), `${route} should include ${expectedSnippet}`);
  }
});

test('validateSiteUrl matches normalizeSite rejection rules and pruneUnchangedNativeConfig strips defaults and global matches', () => {
  const helpers = loadUiHelpers();
  for (const bad of [
    'https://@example.com',
    'https://user@example.com',
    'https://example.com/a//b',
    'https://example.com/a%2fb',
    'https://example.com/a/../b',
    'https://example.com/.',
  ]) {
    assert.deepEqual({ ...helpers.validateSiteUrl(bad) }, { ok: false, normalized: '' }, bad);
  }
  assert.deepEqual({ ...helpers.validateSiteUrl('https://example.com/prefix/') }, {
    ok: true,
    normalized: 'https://example.com/prefix',
  });

  const globalPruned = helpers.pruneUnchangedNativeConfig(
    {
      nameTemplate: helpers.DEFAULT_NAME_TEMPLATE,
      modelSelection: 'all',
      priceRate: null,
      countFree: false,
      resetTopUpRate: 2.5,
      extraBody: { stream: true },
    },
    { scope: 'global' },
  );
  assert.deepEqual(JSON.parse(JSON.stringify(globalPruned)), {
    extraBody: { stream: true },
    resetTopUpRate: 2.5,
  });

  const sitePruned = helpers.pruneUnchangedNativeConfig(
    {
      modelSelection: 'bestInFamily',
      priceRate: 0.8,
      unlisted: true,
      topUpRate: 0.25,
    },
    {
      scope: 'site',
      globalConfig: { modelSelection: 'bestInFamily', priceRate: 0.8 },
    },
  );
  assert.deepEqual(JSON.parse(JSON.stringify(sitePruned)), { topUpRate: 0.25 });
});

test('ui/style.css hides hidden editor labels and controls despite flex/grid layout rules', () => {
  const css = fs.readFileSync(path.join(ROOT, 'ui', 'style.css'), 'utf8');
  assert.match(css, /\.ed-label\[hidden\],\s*\.ed-ctl\[hidden\]\s*\{\s*display:\s*none;/);
});

function bootUiDom({
  isServiceOrigin = false,
  initialOptions = {},
  initialHash = '',
  fetchImpl = async () => { throw new Error('unexpected fetch'); },
  onOptionsSet = null,
} = {}) {
  class FakeElement {
    constructor(tag = 'div', id = '') {
      this.tagName = tag.toUpperCase();
      this.id = id;
      this.className = '';
      this.textContent = '';
      this.value = '';
      this.checked = false;
      this.disabled = false;
      this.hidden = false;
      this.open = false;
      this.type = '';
      this.placeholder = '';
      this.inputMode = '';
      this.title = '';
      this.dataset = {};
      this.style = {};
      this.attributes = {};
      this.children = [];
      this._listeners = {};
      this.classList = {
        toggle: (cls, force) => {
          const parts = new Set(this.className.split(/\s+/).filter(Boolean));
          const add = force === undefined ? !parts.has(cls) : Boolean(force);
          if (add) parts.add(cls);
          else parts.delete(cls);
          this.className = [...parts].join(' ');
          return add;
        },
        add: (...cls) => { for (const c of cls) this.classList.toggle(c, true); },
        remove: (...cls) => { for (const c of cls) this.classList.toggle(c, false); },
        contains: (cls) => this.className.split(/\s+/).includes(cls),
      };
    }
    setAttribute(k, v) {
      this.attributes[k] = String(v);
      if (k.startsWith('data-')) {
        const camel = k.slice(5).replace(/-([a-z])/g, (_, ch) => ch.toUpperCase());
        this.dataset[camel] = String(v);
      }
    }
    getAttribute(k) { return this.attributes[k] ?? null; }
    append(...nodes) {
      for (const n of nodes) {
        if (n == null) continue;
        this.children.push(n);
      }
    }
    replaceChildren(...nodes) {
      this.children = [];
      this.append(...nodes);
    }
    addEventListener(ev, fn) { (this._listeners[ev] ||= []).push(fn); }
    removeEventListener(ev, fn) {
      this._listeners[ev] = (this._listeners[ev] || []).filter((f) => f !== fn);
    }
    dispatchEvent(ev) {
      const event = typeof ev === 'string'
        ? { type: ev, preventDefault() {}, stopPropagation() {}, target: this, currentTarget: this }
        : { preventDefault() {}, stopPropagation() {}, target: this, currentTarget: this, ...ev };
      for (const fn of this._listeners[event.type] || []) fn(event);
    }
    click() { this.dispatchEvent('click'); }
    showModal() { this.open = true; }
    close() {
      this.open = false;
      this.dispatchEvent('close');
    }
    focus() {}
    scrollIntoView() {}
    closest() { return null; }
    querySelector() { return null; }
    querySelectorAll() { return []; }
  }

  const byId = {};
  for (const id of [
    'page-title', 'page-subtitle', 'btn-refresh-balance', 'btn-auto-sync', 'btn-global-native', 'btn-add', 'btn-add-bottom',
    'notice', 'sites-list', 'unmatched-section', 'unmatched-title', 'unmatched-hint', 'btn-other-signin',
    'unmatched-list', 'count-info', 'btn-connect-service', 'btn-json', 'json-box', 'json-preview',
    'confirmation', 'confirm-title', 'confirm-summary', 'changes', 'affected', 'affected-title',
    'affected-hint', 'affected-list', 'confirm-cancel', 'confirm-apply',
    'native-config-dialog', 'native-dialog-title', 'native-dialog-scope', 'native-dialog-subtitle',
    'native-dialog-close', 'native-dialog-error', 'native-dialog-body', 'native-dialog-reset',
    'native-dialog-cancel', 'native-dialog-save-apply', 'native-dialog-save',
    'auto-sync-dialog', 'auto-sync-title', 'auto-sync-hint', 'auto-sync-error',
    'auto-sync-default', 'auto-sync-default-label', 'auto-sync-sites', 'auto-sync-cancel', 'auto-sync-save',
    'auto-sync-interval', 'auto-sync-interval-label',
  ]) {
    byId[id] = new FakeElement(id.includes('dialog') || id === 'confirmation' ? 'dialog' : 'div', id);
  }

  let currentOptions = structuredClone(initialOptions);
  const locationObj = {
    href: (isServiceOrigin ? 'http://127.0.0.1:4321/' : 'http://127.0.0.1:1/') + (initialHash || ''),
    hash: initialHash || '',
    protocol: 'http:',
    hostname: '127.0.0.1',
    replace(next) { locationObj.href = next; },
  };
  const historyObj = {
    replaceState(_state, _title, nextUrl) {
      const idx = String(nextUrl).indexOf('#');
      if (idx >= 0) locationObj.hash = String(nextUrl).slice(idx);
    },
  };
  const documentObj = {
    body: new FakeElement('body'),
    getElementById: (id) => byId[id] || null,
    createElement: (tag) => new FakeElement(tag),
    createTextNode: (text) => ({ nodeType: 3, textContent: String(text ?? '') }),
  };
  const windowObj = {
    innerWidth: 1200,
    innerHeight: 800,
    location: locationObj,
    magpie: {
      ready: Promise.resolve({ lang: 'zh' }),
      visible: true,
      isServiceOrigin,
      service: isServiceOrigin ? 'http://127.0.0.1:4321/' : 'http://127.0.0.1:4321/',
      options: {
        get: async () => structuredClone(currentOptions),
        set: async (next) => {
          const saved = onOptionsSet ? await onOptionsSet(next) : structuredClone(next);
          currentOptions = structuredClone(saved);
          return structuredClone(currentOptions);
        },
      },
      read: async () => [],
      reportSize() {},
      onTheme() {},
      onOptions() {},
      onAction() {},
    },
  };

  const sandbox = {
    URL,
    URLSearchParams,
    Set,
    Map,
    JSON,
    String,
    Number,
    Boolean,
    Array,
    Object,
    Math,
    RegExp,
    Date,
    Error,
    TypeError,
    Promise,
    Uint8Array,
    console,
    crypto,
    AbortSignal,
    Request,
    Response,
    Headers,
    fetch: fetchImpl,
    setTimeout: (fn, _ms) => globalThis.setTimeout(fn, 0),
    clearTimeout: globalThis.clearTimeout,
    requestAnimationFrame: (fn) => { fn(); return 1; },
    document: documentObj,
    window: windowObj,
    location: locationObj,
    history: historyObj,
  };
  sandbox.globalThis = sandbox;
  windowObj.window = windowObj;

  const code = fs.readFileSync(path.join(ROOT, 'ui', 'app.js'), 'utf8');
  vm.runInNewContext(code, sandbox, { filename: 'ui/app.js' });

  async function flushAsync() {
    for (let i = 0; i < 12; i++) {
      await new Promise((resolve) => globalThis.setTimeout(resolve, 0));
    }
  }

  function findAll(root, predicate, out = []) {
    if (!root || typeof root !== 'object') return out;
    if (predicate(root)) out.push(root);
    if (Array.isArray(root.children)) {
      for (const child of root.children) findAll(child, predicate, out);
    }
    return out;
  }

  function textOf(node) {
    if (!node) return '';
    if (typeof node.textContent === 'string' && (!node.children || !node.children.length)) return node.textContent;
    let s = '';
    for (const c of node.children || []) s += textOf(c);
    return s || node.textContent || '';
  }

  return { byId, flushAsync, findAll, textOf, getOptions: () => currentOptions };
}

test('scheduled sync saves independent site choices and preserves a site draft', async () => {
  const dom = bootUiDom({
    initialOptions: {
      nativeDefaults: { topUpRate: 0.1, autoSyncKeys: true },
      sites: [
        { id: 'relay', name: 'Relay', site: 'https://relay.example.test', nativeDefaults: { modelSelection: 'free', autoSyncKeys: false } },
        { id: 'other', name: 'Other', site: 'https://other.example.test' },
      ],
    },
  });
  await dom.flushAsync();

  dom.byId['btn-global-native'].click();
  assert.doesNotMatch(dom.textOf(dom.byId['native-dialog-body']), /自动同步原生卡 Key/);
  dom.byId['native-dialog-cancel'].click();
  dom.byId['btn-add'].click();
  dom.byId['btn-auto-sync'].click();
  assert.equal(dom.byId['auto-sync-dialog'].open, true);
  assert.equal(dom.byId['auto-sync-default'].checked, true);
  const interval = dom.byId['auto-sync-interval'];
  assert.equal(interval.value, '180');
  const selections = dom.findAll(dom.byId['auto-sync-sites'], (element) => element.tagName === 'SELECT');
  assert.deepEqual(selections.map((select) => select.value), ['off', '']);
  selections[0].value = '';
  selections[1].value = 'on';
  dom.byId['auto-sync-default'].checked = false;
  interval.value = '2.5';
  dom.byId['auto-sync-save'].click();
  assert.equal(dom.byId['auto-sync-dialog'].open, true);
  assert.match(dom.byId['auto-sync-error'].textContent, /整数分钟/);
  assert.equal(dom.getOptions().autoSyncIntervalMinutes, undefined);
  interval.value = '45';
  dom.byId['auto-sync-save'].click();
  await dom.flushAsync();

  assert.equal(dom.byId['auto-sync-dialog'].open, false);
  assert.equal(dom.byId['sites-list'].children.length, 3);
  const saved = dom.getOptions();
  assert.equal(saved.autoSyncKeys, false);
  assert.equal(saved.autoSyncIntervalMinutes, 45);
  assert.deepEqual(saved.nativeDefaults, { topUpRate: 0.1 });
  assert.deepEqual(saved.sites.map((site) => site.id), ['relay', 'other']);
  assert.deepEqual(saved.sites[0].nativeDefaults, { modelSelection: 'free' });
  assert.equal(saved.sites[0].autoSyncKeys, undefined);
  assert.equal(saved.sites[1].autoSyncKeys, true);
  dom.byId['btn-auto-sync'].click();
  assert.equal(interval.value, '45');
});

test('native settings modal updates rateReadHours in-place without recreating input, excludes hidden rateReadHours, and surfaces save errors', async () => {
  let saveError = null;
  const savedPayloads = [];
  const dom = bootUiDom({
    isServiceOrigin: false,
    initialOptions: {
      sites: [{ id: 'demo', site: 'https://demo.example.test' }],
    },
    onOptionsSet: async (next) => {
      savedPayloads.push(structuredClone(next));
      if (saveError) throw saveError;
      return next;
    },
  });
  await dom.flushAsync();

  dom.byId['btn-global-native'].click();
  assert.equal(dom.byId['native-config-dialog'].open, true);

  const findRow = (labelFragment) => {
    const grids = dom.findAll(dom.byId['native-dialog-body'], (el) => el.className?.includes('ed-grid'));
    for (const grid of grids) {
      for (let i = 0; i < grid.children.length - 1; i++) {
        const lbl = grid.children[i];
        if (lbl.tagName === 'LABEL' && dom.textOf(lbl).includes(labelFragment)) {
          return { lbl, ctl: grid.children[i + 1] };
        }
      }
    }
    return null;
  };

  const topUpRow = findRow('充值折扣');
  const rateReadRow = findRow('读取倍率间隔');
  assert.ok(topUpRow && rateReadRow);
  const topUpInput = dom.findAll(topUpRow.ctl, (el) => el.tagName === 'INPUT')[0];
  const rateReadInput = dom.findAll(rateReadRow.ctl, (el) => el.tagName === 'INPUT')[0];
  assert.ok(topUpInput && rateReadInput);

  assert.equal(rateReadRow.lbl.hidden, true);
  assert.equal(rateReadRow.ctl.hidden, true);

  // Typing a positive topUpRate unhides rateReadHours in place without replacing topUpInput DOM node
  topUpInput.value = '1.5';
  topUpInput.dispatchEvent('input');
  assert.equal(rateReadRow.lbl.hidden, false);
  assert.equal(rateReadRow.ctl.hidden, false);
  assert.equal(findRow('充值折扣').ctl.children.some((c) => c === topUpInput || dom.findAll(c, (x) => x === topUpInput).length > 0), true);

  // Entering invalid rateReadHours then clearing topUpRate hides rateReadHours and skips its validation on save
  rateReadInput.value = '999';
  rateReadInput.dispatchEvent('input');
  topUpInput.value = '';
  topUpInput.dispatchEvent('input');
  assert.equal(rateReadRow.lbl.hidden, true);
  assert.equal(rateReadRow.ctl.hidden, true);

  saveError = new Error('disk full');
  dom.byId['native-dialog-save'].click();
  await dom.flushAsync();
  assert.equal(dom.byId['native-config-dialog'].open, true);
  assert.match(dom.byId['native-dialog-error'].textContent, /disk full/);

  saveError = null;
  dom.byId['native-dialog-save'].click();
  await dom.flushAsync();
  assert.equal(dom.byId['native-config-dialog'].open, false);
  assert.equal(dom.getOptions().nativeDefaults, undefined);

  // When saved with topUpRate + rateReadHours and topUpRate is reset back to built-in default, hidden rateReadHours does not keep Reset enabled
  const domReset = bootUiDom({
    isServiceOrigin: false,
    initialOptions: {
      nativeDefaults: { topUpRate: 2, rateReadHours: 24 },
      sites: [{ id: 'demo', site: 'https://demo.example.test' }],
    },
  });
  await domReset.flushAsync();
  domReset.byId['btn-global-native'].click();
  assert.equal(domReset.byId['native-dialog-reset'].disabled, false);
  const topUpBadgeChip = domReset.findAll(
    domReset.findAll(domReset.byId['native-dialog-body'], (el) => el.tagName === 'LABEL' && domReset.textOf(el).includes('充值折扣'))[0],
    (el) => el.tagName === 'BUTTON',
  )[0];
  assert.ok(topUpBadgeChip);
  topUpBadgeChip.click();
  assert.equal(domReset.byId['native-dialog-reset'].disabled, true);
});

test('connectToService retries transient 403s on service origin and closing confirm dialog clears pendingPlan', async () => {
  let phase = 'boot';
  let reconnectAccountsAttempts = 0;
  let applyCalls = 0;
  const sampleAccounts = [
    { id: 'acc-1', slotId: 'sub2api-demo', label: 'a@b.test', site: 'https://demo.example.test', email: 'a@b.test', mode: 'plugin', modes: ['plugin'] },
  ];

  const dom = bootUiDom({
    isServiceOrigin: true,
    initialHash: '#key=' + 'a'.repeat(64),
    initialOptions: {
      nativeSyncSession: { key: 'a'.repeat(64), expires: Date.now() - 1000 },
      sites: [{ id: 'demo', site: 'https://demo.example.test' }],
    },
    fetchImpl: async (url) => {
      const target = String(url);
      if (target.endsWith('/api/accounts')) {
        if (phase === 'reconnect') {
          reconnectAccountsAttempts++;
          if (reconnectAccountsAttempts <= 2) {
            return Response.json({ error: 'expired' }, { status: 403 });
          }
        }
        return Response.json({ accounts: sampleAccounts, sites: [] });
      }
      if (target.endsWith('/api/preview')) {
        return Response.json({
          id: 'plan-1',
          label: 'Demo',
          mode: 'group',
          saveSession: true,
          changes: { created: [{ id: 'sub2api-demo', name: 'Demo' }], updated: [], deleted: [] },
          references: [],
        });
      }
      if (target.endsWith('/api/apply')) {
        applyCalls++;
        return Response.json({ ok: true });
      }
      return Response.json({});
    },
  });
  await dom.flushAsync();

  phase = 'reconnect';
  dom.byId['btn-connect-service'].click();
  await dom.flushAsync();
  assert.equal(reconnectAccountsAttempts, 3);

  const actionWrap = dom.findAll(dom.byId['sites-list'], (el) => el.className?.includes('inline-account-bar'))[0];
  assert.ok(actionWrap, 'service should stay ready and render account controls after 403 retries succeed');
  const previewBtn = actionWrap.children.find((child) => child.tagName === 'BUTTON');
  assert.ok(previewBtn);

  previewBtn.click();
  await dom.flushAsync();
  assert.equal(dom.byId['confirmation'].open, true);

  // Closing the dialog (e.g. Escape) clears pendingPlan so a stray confirm-apply click cannot apply
  dom.byId['confirmation'].close();
  dom.byId['confirm-apply'].click();
  await dom.flushAsync();
  assert.equal(applyCalls, 0);
});

test('clicking expired session badge opens inline credential editor and updates credentials via /api/reauth', async () => {
  let reauthPayloads = [];
  let reauthed = false;
  const dom = bootUiDom({
    isServiceOrigin: true,
    initialHash: '#key=' + 'c'.repeat(64),
    initialOptions: {
      nativeSyncSession: { key: 'c'.repeat(64), expires: Date.now() + 60_000 },
      sites: [{ id: 'demo', site: 'https://demo.example.test' }],
    },
    fetchImpl: async (url, init = {}) => {
      const target = String(url);
      if (target.endsWith('/api/accounts')) {
        return Response.json({
          accounts: [
            {
              id: 'acc-exp',
              slotId: 'sub2api-demo',
              label: 'alice@example.test · https://demo.example.test',
              site: 'https://demo.example.test',
              email: 'alice@example.test',
              authMethod: 'token',
              mode: 'group',
              modes: ['group'],
              balance: reauthed
                ? { balance: '$18.00', amount: 18, fetchedAt: Date.now() }
                : { error: 'Sign-in is required.', signIn: 'expired', fetchedAt: Date.now() },
            },
          ],
          sites: [],
        });
      }
      if (target.endsWith('/api/reauth')) {
        reauthPayloads.push(JSON.parse(init.body));
        reauthed = true;
        return Response.json({ ok: true, account: 'acc-exp', authMethod: 'token' });
      }
      if (target.endsWith('/api/balances')) {
        return Response.json({
          balances: {
            'acc-exp': reauthed
              ? { balance: '$18.00', amount: 18, fetchedAt: Date.now() }
              : { error: 'Sign-in is required.', signIn: 'expired', fetchedAt: Date.now() },
          },
        });
      }
      return Response.json({});
    },
  });
  await dom.flushAsync();

  // Collapsed site row displays "会话过期" badge
  const expiredBtn = dom.findAll(dom.byId['sites-list'], (el) => el.className?.includes('balance-pill') && el.className?.includes('is-warn'))[0];
  assert.ok(expiredBtn, 'expected expired balance badge on collapsed site row');
  assert.equal(expiredBtn.textContent, '会话过期');

  // Clicking "会话过期" expands the site row and opens the reauth credential drawer on browser-token tab
  expiredBtn.click();
  const reauthDrawer = dom.findAll(dom.byId['sites-list'], (el) => el.className?.includes('signin-drawer') && el.className?.includes('is-reauth'))[0];
  assert.ok(reauthDrawer, 'expected inline reauth drawer to open after clicking expired badge');

  const tokenInput = dom.findAll(reauthDrawer, (el) => el.tagName === 'INPUT')[0];
  const submitBtn = dom.findAll(reauthDrawer, (el) => el.tagName === 'BUTTON' && el.className?.includes('btn-primary'))[0];
  assert.ok(tokenInput && submitBtn);
  assert.equal(submitBtn.textContent, '更新凭证');
  assert.equal(submitBtn.disabled, true);

  const pair = JSON.stringify({ auth_token: 'at-new-1', refresh_token: 'rt-new-1' });
  tokenInput.value = pair;
  tokenInput.dispatchEvent('input');
  assert.equal(submitBtn.disabled, false);

  submitBtn.click();
  await dom.flushAsync();

  assert.equal(reauthPayloads.length, 1);
  assert.deepEqual(reauthPayloads[0], { account: 'acc-exp', method: 'token', token: pair });
  assert.equal(
    dom.findAll(dom.byId['sites-list'], (el) => el.className?.includes('signin-drawer') && el.className?.includes('is-reauth')).length,
    0,
    'reauth drawer should close after successful update',
  );
  const refreshedBadge = dom.findAll(dom.byId['sites-list'], (el) => el.className?.includes('balance-pill') && el.className?.includes('is-ok'))[0];
  assert.ok(refreshedBadge, 'balance badge should update to healthy balance after reauth');
  assert.equal(refreshedBadge.textContent, '$18.00');
});

test('key sync defaults to applyConfig=false, respects checkbox opt-in, and site config modal offers Save & apply', async () => {
  const previewPayloads = [];
  const dom = bootUiDom({
    isServiceOrigin: true,
    initialHash: '#key=' + 'd'.repeat(64),
    initialOptions: {
      nativeSyncSession: { key: 'd'.repeat(64), expires: Date.now() + 60_000 },
      sites: [{ id: 'demo', name: 'Demo', site: 'https://demo.example.test' }],
    },
    fetchImpl: async (url, init = {}) => {
      const target = String(url);
      if (target.endsWith('/api/accounts')) {
        return Response.json({
          accounts: [
            {
              id: 'acc-native',
              slotId: 'sub2api-demo',
              label: 'alice@example.test · https://demo.example.test',
              site: 'https://demo.example.test',
              email: 'alice@example.test',
              mode: 'group',
              modes: ['group'],
            },
          ],
          sites: [],
        });
      }
      if (target.endsWith('/api/preview')) {
        const body = JSON.parse(init.body);
        previewPayloads.push(body);
        return Response.json({
          id: `plan-${previewPayloads.length}`,
          account: body.account,
          label: 'alice@example.test',
          applyConfig: body.applyConfig === true,
          changes: { created: [], updated: [{ id: 'sub2api-demo-1', name: 'Demo · Group 1' }], deleted: [] },
          references: [],
        });
      }
      if (target.endsWith('/api/apply')) {
        return Response.json({ changes: { created: [], updated: [{ id: 'sub2api-demo-1', name: 'Demo · Group 1' }], deleted: [] } });
      }
      return Response.json({});
    },
  });
  await dom.flushAsync();

  // Expand the saved site row to access account sync controls
  const expandBtn = dom.findAll(dom.byId['sites-list'], (el) => el.className?.includes('chevron-btn'))[0];
  assert.ok(expandBtn);
  expandBtn.click();

  // Default Sync keys sends applyConfig: false
  const syncBtn = () => dom.findAll(dom.byId['sites-list'], (el) => el.tagName === 'BUTTON' && el.textContent === '同步 Key')[0];
  assert.ok(syncBtn());
  syncBtn().click();
  await dom.flushAsync();
  assert.equal(previewPayloads.length, 1);
  assert.equal(previewPayloads[0].applyConfig, false);
  assert.doesNotMatch(dom.byId['confirm-summary'].textContent, /供应商配置/);
  dom.byId['confirm-cancel'].click();

  // Opting into "应用供应商配置" sends applyConfig: true and shows notice in confirm dialog
  const applyCfgLabel = dom.findAll(dom.byId['sites-list'], (el) => el.className?.includes('check-label') && dom.textOf(el).includes('应用供应商配置'))[0];
  assert.ok(applyCfgLabel);
  const applyCfgCb = dom.findAll(applyCfgLabel, (el) => el.tagName === 'INPUT')[0];
  applyCfgCb.checked = true;
  applyCfgCb.dispatchEvent('change');
  syncBtn().click();
  await dom.flushAsync();
  assert.equal(previewPayloads.length, 2);
  assert.equal(previewPayloads[1].applyConfig, true);
  assert.match(dom.byId['confirm-summary'].textContent, /供应商配置/);
  dom.byId['confirm-apply'].click();
  await dom.flushAsync();

  // Global config modal hides Save & apply; site config modal shows it for a saved site with a native account
  dom.byId['btn-global-native'].click();
  assert.equal(dom.byId['native-dialog-save-apply'].hidden, true);
  dom.byId['native-dialog-cancel'].click();

  const siteCfgBtn = dom.findAll(dom.byId['sites-list'], (el) => el.tagName === 'BUTTON' && dom.textOf(el).includes('供应商配置'))[0];
  assert.ok(siteCfgBtn);
  siteCfgBtn.click();
  assert.equal(dom.byId['native-dialog-save-apply'].hidden, false);

  // Edit contexts and click "保存并应用" -> persists site defaults and opens preview with applyConfig: true
  const contextsInput = dom.findAll(dom.byId['native-dialog-body'], (el) => el.tagName === 'INPUT' && el.placeholder?.includes('128k'))[0];
  assert.ok(contextsInput);
  contextsInput.value = '*=128k';
  contextsInput.dispatchEvent('input');
  dom.byId['native-dialog-save-apply'].click();
  await dom.flushAsync();

  assert.equal(dom.byId['native-config-dialog'].open, false);
  assert.equal(dom.getOptions().sites[0].nativeDefaults.contexts, '*=128k');
  assert.equal(previewPayloads.length, 3);
  assert.deepEqual(previewPayloads[2], { account: 'acc-native', mode: 'group', prune: false, applyConfig: true });
  assert.equal(dom.byId['confirmation'].open, true);
});
