import test from 'node:test';
import assert from 'node:assert/strict';
import * as pluginModule from '../index.mjs';

const SITE_A = 'https://codekey.example.test';
const SITE_B = 'https://wishtoapp.example.test';
const EMAIL = 'user@example.test';
const KEY_A = 'sk-synthetic-site-a-key';
const KEY_B = 'sk-synthetic-site-b-key';

function makeJwt() {
  const h = Buffer.from(JSON.stringify({ alg: 'HS256' })).toString('base64url');
  const p = Buffer.from(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 3600 })).toString('base64url');
  return `${h}.${p}.sig`;
}

function envelope(data) {
  return new Response(JSON.stringify({ code: 0, data }), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });
}

function mockFetch(handler) {
  const original = globalThis.fetch;
  globalThis.fetch = async (input, init = {}) => handler(input instanceof Request ? input.url : String(input), init);
  return { restore() { globalThis.fetch = original; } };
}

test('resolveProviderSlots supports flat parallel sites array, default sub2api reuse, deduplication, and legacy top-level overrides', () => {
  const { resolveProviderSlots } = pluginModule._internal;
  const flat = resolveProviderSlots({
    sites: [
      { id: 'sub2api', name: 'RelayCore', site: 'https://relaycore.example.test/' },
      { id: 'CodeKey!!', name: 'CodeKey', site: `${SITE_A}/` },
      { id: 'codekey', name: 'CodeKey Backup', site: SITE_B },
      { name: '只有名字' },
      { site: 'https://only-host.example.test' },
      {},
    ],
  });
  assert.equal(flat.length, 5);
  assert.equal(flat[0].id, 'sub2api');
  assert.equal(flat[0].name, 'RelayCore');
  assert.equal(flat[0].site, 'https://relaycore.example.test');
  assert.equal(flat[1].id, 'sub2api-codekey');
  assert.equal(flat[1].name, 'CodeKey');
  assert.equal(flat[1].site, SITE_A);
  assert.equal(flat[2].id, 'sub2api-codekey-2');
  assert.equal(flat[2].name, 'CodeKey Backup');
  assert.equal(flat[3].id, 'sub2api-site-4');
  assert.equal(flat[3].name, '只有名字');
  assert.equal(flat[3].site, '');
  assert.equal(flat[4].id, 'sub2api-only-host-example-test');
  assert.equal(flat[4].name, 'only-host.example.test');

  // When every site has its own custom id, no extra ghost 'sub2api' provider is added
  const allCustom = resolveProviderSlots({
    sites: [
      { id: 'relaycore', name: 'RelayCore', site: 'https://relaycore.example.test' },
      { id: 'codekey', name: 'CodeKey', site: SITE_A },
    ],
  });
  assert.deepEqual(allCustom.map((s) => s.id), ['sub2api-relaycore', 'sub2api-codekey']);

  // Empty or invalid sites falls back to default sub2api
  const fallback = resolveProviderSlots({ sites: [{}] });
  assert.deepEqual(fallback.map((s) => s.id), ['sub2api']);
});

test('flat sites array creates independent named providers, auto-fetches omitted display names, and isolates auth persistence', async () => {
  pluginModule._internal.clearSiteMetaCache();
  const saves = [];
  const input = {
    magpie: true,
    client: { auth: { set: async (req) => { saves.push(req); } } },
  };
  const options = {
    sites: [
      { id: 'sub2api', name: '主站 A', site: 'https://primary.example.test' },
      { id: 'site-a', name: 'Site A', site: SITE_A, icon: 'https://site-a.example.test/logo.png' },
      { id: 'site-b', site: SITE_B },
    ],
  };

  const jwt = makeJwt();
  const q = mockFetch((url) => {
    if (url === 'https://primary.example.test/api/v1/settings/public') return envelope({ site_name: 'Primary', site_logo: '' });
    if (url === 'https://primary.example.test/' || url === 'https://primary.example.test/favicon.ico') return new Response('', { status: 404 });
    if (url === `${SITE_A}/api/v1/auth/me`) return envelope({ id: 1, email: EMAIL, balance: 5 });
    if (url.startsWith(`${SITE_A}/api/v1/keys`)) {
      return envelope({
        items: [{ id: 10, key: KEY_A, name: 'k1', status: 'active', quota: 0, quota_used: 0, group_id: 1, group: { id: 1, name: 'G1', platform: 'openai' } }],
        total: 1, page: 1, page_size: 100, pages: 1,
      });
    }
    if (url === `${SITE_A}/api/v1/settings/public`) return envelope({ site_name: 'Site A', site_logo: '' });
    if (url === `${SITE_A}/` || url === `${SITE_A}/favicon.ico`) return new Response('', { status: 404 });
    if (url === `${SITE_B}/api/v1/auth/me`) return envelope({ id: 2, email: EMAIL, balance: 8 });
    if (url.startsWith(`${SITE_B}/api/v1/keys`)) {
      return envelope({
        items: [{ id: 20, key: KEY_B, name: 'k2', status: 'active', quota: 0, quota_used: 0, group_id: 2, group: { id: 2, name: 'G2', platform: 'anthropic' } }],
        total: 1, page: 1, page_size: 100, pages: 1,
      });
    }
    if (url === `${SITE_B}/v1/models`) {
      return new Response(JSON.stringify({ object: 'list', data: [{ id: 'claude-sonnet-4-5', name: 'Claude Sonnet 4.5' }] }), {
        status: 200, headers: { 'content-type': 'application/json' },
      });
    }
    if (url === `${SITE_B}/api/v1/settings/public`) return envelope({ site_name: 'Auto Fetched Site B', site_logo: `${SITE_B}/brand.png` });
    if (url === `${SITE_B}/brand.png`) {
      return new Response(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), {
        status: 200, headers: { 'content-type': 'image/png' },
      });
    }
    throw new Error(`unexpected ${url}`);
  });

  try {
    const mainHooks = await pluginModule.default(input, options);
    const slot1 = await pluginModule.Sub2APISite1(input, options);
    const slot2 = await pluginModule.Sub2APISite2(input, options);
    const slot3 = await pluginModule.Sub2APISite3(input, options);

    assert.deepEqual(slot3, {});

    const cfg = { provider: {} };
    mainHooks.config(cfg);
    slot1.config(cfg);
    slot2.config(cfg);
    assert.equal(cfg.provider.sub2api.name, '主站 A');
    assert.equal(cfg.provider['sub2api-site-a'].name, 'Site A');
    // Omitted name on site-b is automatically fetched from /api/v1/settings/public at load time!
    assert.equal(cfg.provider['sub2api-site-b'].name, 'Auto Fetched Site B');
    assert.ok(slot2.auth.icon.startsWith('data:image/png;base64,'));

    assert.equal(slot1.auth.provider, 'sub2api-site-a');
    assert.equal(slot1.provider.id, 'sub2api-site-a');
    assert.equal(slot1.auth.icon, 'https://site-a.example.test/logo.png');
    assert.equal(slot2.auth.provider, 'sub2api-site-b');
    assert.equal(slot2.provider.id, 'sub2api-site-b');

    // Pinned site skips the 'site' prompt on both auth methods
    assert.deepEqual(slot1.auth.methods[0].prompts.map((p) => p.key), ['email', 'password', 'operation', 'protocol']);
    assert.deepEqual(slot1.auth.methods[1].prompts.map((p) => p.key), ['token', 'operation', 'protocol']);
    assert.equal((await slot1.auth.methods[1].ask({})).key, 'token');

    const tokenJson = `'${JSON.stringify({ auth_token: jwt, refresh_token: 'rt-multi' })}'`;
    const res1 = await slot1.auth.methods[1].authorize({ token: tokenJson, operation: 'use', protocol: 'auto' });
    assert.equal(res1.type, 'success');
    assert.equal(res1.key, KEY_A);
    assert.equal(res1.metadata.site, SITE_A);

    const res2 = await slot2.auth.methods[1].authorize({ token: tokenJson, operation: 'use', protocol: 'auto' });
    assert.equal(res2.type, 'success');
    assert.equal(res2.key, KEY_B);
    assert.equal(res2.metadata.site, SITE_B);
    assert.ok(slot2.auth.icon.startsWith('data:image/png;base64,'));

    // Sync writes back to slot2's own provider ID ('sub2api-site-b'), not 'sub2api'
    const staleAuth = {
      type: 'api',
      key: '',
      metadata: { site: SITE_B, email: EMAIL, accessToken: jwt, apiKeys: [] },
    };
    const models = await slot2.provider.models({}, { auth: staleAuth });
    assert.ok(models['claude-sonnet-4-5']);
    assert.ok(saves.some((s) => s.path?.id === 'sub2api-site-b'));
    assert.ok(saves.every((s) => s.path?.id !== 'sub2api'));
  } finally {
    q.restore();
  }
});

test('disabled sites omit plugin provider registration while keeping enabled sibling slots active', async () => {
  const { resolveProviderSlots } = pluginModule._internal;
  const options = {
    sites: [
      { id: 'sub2api', name: 'Disabled Primary', site: SITE_A, disabled: true },
      { id: 'site-b', name: 'Enabled Secondary', site: SITE_B },
      { id: 'site-c', name: 'Disabled Tertiary', site: 'https://site-c.example.test', disabled: true },
    ],
  };
  const slots = resolveProviderSlots(options);
  assert.equal(slots[0].disabled, true);
  assert.equal(slots[1].disabled, undefined);
  assert.equal(slots[2].disabled, true);

  const input = { magpie: false, client: { auth: { set: async () => {} } } };
  const mainHooks = await pluginModule.default(input, options);
  const slot1 = await pluginModule.Sub2APISite1(input, options);
  const slot2 = await pluginModule.Sub2APISite2(input, options);

  assert.deepEqual(mainHooks, {});
  assert.equal(slot1.provider.id, 'sub2api-site-b');
  assert.deepEqual(slot2, {});
});
