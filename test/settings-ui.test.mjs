import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import * as pluginModule from '../index.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function loadUiHelpers() {
  const code = fs.readFileSync(path.join(ROOT, 'ui', 'app.js'), 'utf8');
  const sandbox = { URL, Set, JSON, String, Array, Object, Math, RegExp, setTimeout };
  sandbox.globalThis = sandbox;
  vm.runInNewContext(code, sandbox, { filename: 'ui/app.js' });
  return sandbox.__sub2apiSettingsHelpers;
}

test('package.json declares valid Magpie page, settings panel, provider action, and bundled ui assets', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  assert.ok(pkg.files.includes('ui'));
  assert.equal(pkg.magpie.page.file, 'ui/settings.html');
  assert.equal(pkg.magpie.page.icon, 'ui/icon.svg');
  assert.ok(fs.existsSync(path.join(ROOT, pkg.magpie.page.file)));
  assert.ok(fs.existsSync(path.join(ROOT, pkg.magpie.page.icon)));
  assert.equal(path.dirname(pkg.magpie.page.icon), path.dirname(pkg.magpie.page.file));

  assert.equal(pkg.magpie.panels[0].slot, 'settings');
  assert.equal(pkg.magpie.panels[0].file, 'ui/settings.html');
  assert.equal(pkg.magpie.actions[0].id, 'manage-sites');
  assert.equal(pkg.magpie.actions[0].menu, 'provider');
  assert.deepEqual(pkg.magpie.permissions, ['providers:list']);
});

test('ui/settings.html complies with Magpie sandbox CSP (no inline scripts, handlers, or external assets)', () => {
  const html = fs.readFileSync(path.join(ROOT, 'ui', 'settings.html'), 'utf8');
  assert.ok(html.includes('<script src="_magpie/bridge.js"></script>'));
  assert.ok(html.includes('<script src="app.js"></script>'));
  assert.ok(html.includes('<link rel="stylesheet" href="style.css">'));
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
});

test('ui/app.js helpers align provider IDs with index.mjs and round-trip options cleanly', () => {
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
  assert.equal(rows[0].reuseDefault, true);
  assert.equal(rows[0].name, 'RelayCore');
  assert.equal(rows[2].autoIcon, false);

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
  assert.deepEqual(badCheck.errors[4], {});
});
