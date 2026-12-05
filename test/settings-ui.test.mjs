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
    nameTemplate: '{site} · {group} · {rate}',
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
