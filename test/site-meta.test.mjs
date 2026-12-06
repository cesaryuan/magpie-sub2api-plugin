import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as pluginModule from '../index.mjs';
import { _internal as pluginInternals } from '../index.mjs';
import {
  cleanSiteName,
  detectImageMime,
  discoverSiteIcon,
  parsePageIcons,
  parsePageTitle,
  validateIconValue,
} from '../icon.mjs';

const SITE = 'https://relaycore.example.test';
const EMAIL = 'user@example.test';
const PASSWORD = 'synthetic-password-not-real';
const ACCESS = 'synthetic.jwt.access';
const REFRESH = 'synthetic.jwt.refresh';
const KEY_OPENAI = 'sk-synthetic-openai-key';
const PNG_BYTES = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52]);
const SVG_TEXT = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><circle cx="8" cy="8" r="6"/></svg>';

function envelope(data) {
  return new Response(JSON.stringify({ code: 0, data }), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });
}

function list(data) {
  return new Response(JSON.stringify({ object: 'list', data }), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });
}

function authData() {
  return {
    access_token: ACCESS,
    refresh_token: REFRESH,
    expires_in: 3600,
    token_type: 'Bearer',
    user: { id: 9, email: EMAIL, username: 'tester', role: 'user', balance: 5 },
  };
}

function keysEnvelope(items) {
  return envelope({ items, total: items.length, page: 1, page_size: 100, pages: 1 });
}

function mockFetch(handler) {
  const original = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (input, init = {}) => {
    calls.push({ input, init, url: input instanceof Request ? input.url : String(input) });
    return handler(input, init, calls);
  };
  return {
    calls,
    restore() { globalThis.fetch = original; },
  };
}

test('icon and site-name helpers validate image formats, HTML links/titles and block unsafe hosts', () => {
  assert.equal(detectImageMime(PNG_BYTES), 'image/png');
  assert.equal(detectImageMime(new TextEncoder().encode(SVG_TEXT)), 'image/svg+xml');
  assert.equal(detectImageMime(new TextEncoder().encode('<!doctype html><html><body><svg></svg></body></html>')), '');
  assert.equal(validateIconValue('https://cdn.example.com/logo.png'), 'https://cdn.example.com/logo.png');
  assert.equal(validateIconValue('http://cdn.example.com/logo.png'), '');
  assert.equal(validateIconValue('https://127.0.0.1/logo.png'), '');
  assert.equal(validateIconValue('https://192.168.1.1/logo.png'), '');
  assert.equal(validateIconValue('data:image/png;base64,iVBOR'), 'data:image/png;base64,iVBOR');

  assert.equal(cleanSiteName('  RelayCore &amp; Co  '), 'RelayCore & Co');
  assert.equal(cleanSiteName('Sub2API'), '');
  assert.equal(cleanSiteName('Sub2 API'), '');
  assert.equal(cleanSiteName('https://relaycore.cn'), '');
  assert.equal(parsePageTitle('<html><head><title>WYZ &amp; Pro</title></head><body></body></html>'), 'WYZ & Pro');
  assert.equal(parsePageTitle('<html><head><title>Sub2API</title></head></html>'), '');

  const parsed = parsePageIcons(
    `<html><head>
      <link rel="icon" href="/favicon.png">
      <link rel="apple-touch-icon" href="/touch.png">
      <link rel="icon" type="image/svg+xml" href="/brand.svg">
    </head><body></body></html>`,
    `${SITE}/`,
  );
  assert.deepEqual(parsed, [`${SITE}/brand.svg`, `${SITE}/touch.png`, `${SITE}/favicon.png`]);
});

test('discoverSiteIcon resolves site_logo/site_name, falls back to HTML link/title and favicon.ico', async () => {
  // 1. Public settings provides both site_name and site_logo (no extra HTML request needed)
  let htmlFetched = false;
  const fromSettings = await discoverSiteIcon(SITE, {
    fetchImpl: async (url) => {
      if (url === `${SITE}/api/v1/settings/public`) {
        return envelope({ site_name: 'RelayCore', site_logo: '/assets/logo.png' });
      }
      if (url === `${SITE}/assets/logo.png`) {
        return new Response(PNG_BYTES, { status: 200, headers: { 'content-type': 'image/png' } });
      }
      if (url === `${SITE}/`) htmlFetched = true;
      return new Response('not found', { status: 404 });
    },
  });
  assert.equal(fromSettings.siteName, 'RelayCore');
  assert.ok(fromSettings.icon.startsWith('data:image/png;base64,'));
  assert.equal(htmlFetched, false);

  // 2. Settings returns generic Sub2API name and no logo -> falls back to HTML <title> + SVG <link>
  const fromHtml = await discoverSiteIcon(SITE, {
    fetchImpl: async (url) => {
      if (url === `${SITE}/api/v1/settings/public`) return envelope({ site_name: 'Sub2API', site_logo: '' });
      if (url === `${SITE}/`) {
        return new Response('<html><head><title>RelayCore AI</title><link rel="icon" href="/icon.svg"></head></html>', {
          status: 200,
          headers: { 'content-type': 'text/html' },
        });
      }
      if (url === `${SITE}/icon.svg`) {
        return new Response(SVG_TEXT, { status: 200, headers: { 'content-type': 'image/svg+xml' } });
      }
      return new Response('404', { status: 404 });
    },
  });
  assert.equal(fromHtml.siteName, 'RelayCore AI');
  assert.ok(fromHtml.icon.startsWith('data:image/svg+xml;base64,'));

  // 3. Fallback to /favicon.ico and reject HTML SPA fallback
  const fromFavicon = await discoverSiteIcon(SITE, {
    fetchImpl: async (url) => {
      if (url === `${SITE}/favicon.ico`) {
        return new Response(PNG_BYTES, { status: 200, headers: { 'content-type': 'image/png' } });
      }
      return new Response('<html><head></head></html>', { status: 200, headers: { 'content-type': 'text/html' } });
    },
  });
  assert.ok(fromFavicon.icon.startsWith('data:image/png;base64,'));
  assert.equal(fromFavicon.siteName, '');

  // 4. Blocks private/local logo URLs
  const blocked = await discoverSiteIcon(SITE, {
    fetchImpl: async (url) => {
      if (url === `${SITE}/api/v1/settings/public`) {
        return envelope({ site_logo: 'https://127.0.0.1/secret.png' });
      }
      return new Response('not found', { status: 404 });
    },
  });
  assert.equal(blocked.icon, '');
});

test('authorize and provider.models auto-fetch site icon and display site name in account label', async () => {
  pluginInternals.clearSiteMetaCache();
  const saves = [];
  const hooks = await pluginModule.default({
    magpie: {},
    client: { auth: { set: async (req) => { saves.push(req); } } },
  });
  const q = mockFetch(async (input) => {
    const url = input instanceof Request ? input.url : String(input);
    if (url === `${SITE}/api/v1/auth/login`) return envelope(authData());
    if (url.startsWith(`${SITE}/api/v1/keys`)) {
      return keysEnvelope([{
        id: 11, key: KEY_OPENAI, name: 'k', status: 'active', quota: 0, quota_used: 0, expires_at: null,
        group: { id: 1, name: 'OpenAI', platform: 'openai' },
      }]);
    }
    if (url === `${SITE}/api/v1/settings/public`) {
      return envelope({ site_name: 'RelayCore', site_logo: '/logo.png' });
    }
    if (url === `${SITE}/logo.png`) {
      return new Response(PNG_BYTES, { status: 200, headers: { 'content-type': 'image/png' } });
    }
    if (url === `${SITE}/v1/models`) return list([{ id: 'gpt-image-2' }]);
    return new Response('not found', { status: 404 });
  });

  try {
    assert.equal(hooks.auth.icon, undefined);
    const result = await hooks.auth.methods[0].authorize({
      site: SITE, email: EMAIL, password: PASSWORD, protocol: 'auto',
    }, {});
    assert.equal(result.type, 'success');
    assert.ok(result.metadata.siteIcon.startsWith('data:image/png;base64,'));
    assert.equal(result.metadata.siteName, 'RelayCore');
    assert.equal(result.metadata.loginEmail, EMAIL);
    assert.equal(result.metadata.email, `${EMAIL} · RelayCore · ${SITE}`);
    assert.equal(hooks.auth.icon, result.metadata.siteIcon);

    // Fresh instance with already-saved siteIcon & siteName makes zero extra icon fetches or auth writes
    const saves2 = [];
    const hooks2 = await pluginModule.default({
      magpie: {},
      client: { auth: { set: async (req) => { saves2.push(req); } } },
    });
    const beforeCalls = q.calls.length;
    await hooks2.provider.models({}, {
      auth: {
        type: 'api',
        key: KEY_OPENAI,
        metadata: {
          site: SITE,
          email: result.metadata.email,
          loginEmail: EMAIL,
          siteIcon: result.metadata.siteIcon,
          siteName: 'RelayCore',
        },
      },
    });
    assert.equal(hooks2.auth.icon, result.metadata.siteIcon);
    assert.equal(q.calls.length - beforeCalls, 1);
    assert.equal(saves2.length, 0);

    // Existing account without siteIcon/siteName is upgraded once on provider.models
    pluginInternals.clearSiteMetaCache();
    const upgradeSaves = [];
    const hooks3 = await pluginModule.default({
      magpie: {},
      client: { auth: { set: async (req) => { upgradeSaves.push(req); } } },
    });
    await hooks3.provider.models({}, {
      auth: {
        type: 'api',
        key: KEY_OPENAI,
        metadata: {
          site: SITE,
          email: `${EMAIL} · ${SITE}`,
          loginEmail: EMAIL,
        },
      },
    });
    assert.equal(hooks3.auth.icon, result.metadata.siteIcon);
    assert.equal(upgradeSaves.length, 1);
    assert.equal(upgradeSaves[0].path.id, 'sub2api');
    assert.equal(upgradeSaves[0].body.metadata.siteName, 'RelayCore');
    assert.equal(upgradeSaves[0].body.metadata.siteIcon, result.metadata.siteIcon);
    assert.equal(upgradeSaves[0].body.metadata.email, `${EMAIL} · RelayCore · ${SITE}`);
    assert.equal(upgradeSaves[0].body.metadata.loginEmail, EMAIL);

    // autoIcon: false disables site metadata discovery
    pluginInternals.clearSiteMetaCache();
    const hooksOff = await pluginModule.default({ magpie: {} }, { autoIcon: false });
    const beforeOff = q.calls.length;
    const offRes = await hooksOff.auth.methods[0].authorize({
      site: SITE, email: EMAIL, password: PASSWORD, protocol: 'auto',
    }, {});
    assert.equal(offRes.type, 'success');
    assert.equal(offRes.metadata.email, `${EMAIL} · ${SITE}`);
    assert.equal(offRes.metadata.siteIcon, undefined);
    assert.equal(offRes.metadata.siteName, undefined);
    assert.equal(hooksOff.auth.icon, undefined);
    assert.equal(q.calls.length - beforeOff, 2);
  } finally {
    q.restore();
  }
});

test('boot uses local disk/auth cache without blocking network fetches and refreshes icons in background', async (t) => {
  pluginInternals.clearSiteMetaCache();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sub2api-meta-cache-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  const cachedIcon = `data:image/png;base64,${Buffer.from(PNG_BYTES).toString('base64')}`;
  // Seed plugin-auth.json as if the user already logged in before a plugin update / host restart
  fs.writeFileSync(path.join(dir, 'plugin-auth.json'), JSON.stringify({
    'sub2api-cached': {
      type: 'api',
      key: KEY_OPENAI,
      metadata: {
        site: 'https://cached-relay.example.test',
        siteName: 'Cached Relay',
        siteIcon: cachedIcon,
      },
    },
  }));

  let slowResolved = false;
  const q = mockFetch(async (input) => {
    const url = input instanceof Request ? input.url : String(input);
    if (url === 'https://slow-named.example.test/api/v1/settings/public') {
      await new Promise((r) => setTimeout(r, 120));
      slowResolved = true;
      return envelope({ site_name: 'Slow Named', site_logo: '/logo.png' });
    }
    if (url === 'https://slow-named.example.test/logo.png') {
      return new Response(PNG_BYTES, { status: 200, headers: { 'content-type': 'image/png' } });
    }
    throw new Error(`unexpected boot fetch: ${url}`);
  });

  try {
    const options = {
      sites: [
        { id: 'cached', site: 'https://cached-relay.example.test' },
        { id: 'slow', name: 'Fast Named Site', site: 'https://slow-named.example.test' },
      ],
    };
    const input = { magpie: {}, directory: dir };
    const started = Date.now();
    const slot0 = await pluginModule.default(input, options);
    const slot1 = await pluginModule.Sub2APISite1(input, options);
    const elapsed = Date.now() - started;

    // Neither cached site nor named site blocked plugin load
    assert.ok(elapsed < 100, `expected non-blocking boot, took ${elapsed}ms`);
    assert.equal(slowResolved, false);

    const cfg = { provider: {} };
    slot0.config(cfg);
    slot1.config(cfg);
    assert.equal(cfg.provider['sub2api-cached'].name, 'Cached Relay');
    assert.equal(slot0.auth.icon, cachedIcon);
    assert.equal(cfg.provider['sub2api-slow'].name, 'Fast Named Site');

    // Wait briefly for background icon refresh to settle and persist to sub2api-site-meta.json
    await new Promise((r) => setTimeout(r, 180));
    assert.equal(slowResolved, true);
    assert.equal(slot1.auth.icon, cachedIcon);
    const diskCache = JSON.parse(fs.readFileSync(path.join(dir, 'sub2api-site-meta.json'), 'utf8'));
    assert.equal(diskCache['https://slow-named.example.test'].siteName, 'Slow Named');
    assert.equal(diskCache['https://slow-named.example.test'].icon, cachedIcon);

    // After clearing in-memory cache (simulating Bun host restart), disk cache serves both sites with 0 network calls
    pluginInternals.clearSiteMetaCache();
    const callsBeforeRestart = q.calls.length;
    const restarted0 = await pluginModule.default(input, options);
    const restarted1 = await pluginModule.Sub2APISite1(input, options);
    assert.equal(restarted0.auth.icon, cachedIcon);
    assert.equal(restarted1.auth.icon, cachedIcon);
    assert.equal(q.calls.length, callsBeforeRestart);
  } finally {
    q.restore();
  }
});

test('validateIconValue allows fcdn/fd hostnames while rejecting IPv6 ULA and IPv4-mapped literals', () => {
  assert.equal(validateIconValue('https://fcdn.example.com/icon.png'), 'https://fcdn.example.com/icon.png');
  assert.equal(validateIconValue('https://fd.example.org/logo.svg'), 'https://fd.example.org/logo.svg');
  assert.equal(validateIconValue('https://[fc00::1]/icon.png'), '');
  assert.equal(validateIconValue('https://[fd12:3456::1]/icon.png'), '');
  assert.equal(validateIconValue('https://[::1]/icon.png'), '');
  assert.equal(validateIconValue('https://[::ffff:127.0.0.1]/icon.png'), '');
  assert.equal(validateIconValue('https://[::ffff:10.0.0.1]/icon.png'), '');
});

test('discoverSiteIcon resolves relative 3xx Location redirects against external CDN URL', async () => {
  const q = mockFetch(async (input) => {
    const url = input instanceof Request ? input.url : String(input);
    if (url === `${SITE}/api/v1/settings/public`) {
      return envelope({ site_name: 'CDN Test', site_logo: 'https://cdn.example.net/assets/logo' });
    }
    if (url === 'https://cdn.example.net/assets/logo') {
      return new Response(null, { status: 302, headers: { location: 'v2/badge.png' } });
    }
    if (url === 'https://cdn.example.net/assets/v2/badge.png') {
      return new Response(PNG_BYTES, { status: 200, headers: { 'content-type': 'image/png' } });
    }
    throw new Error(`unexpected fetch: ${url}`);
  });
  try {
    const meta = await discoverSiteIcon(SITE, { fetchImpl: q.fetchImpl });
    assert.ok(q.calls.some((call) => String(call.input) === 'https://cdn.example.net/assets/v2/badge.png'));
    assert.ok(meta.icon.startsWith('data:image/png;base64,'));
  } finally {
    q.restore();
  }
});
