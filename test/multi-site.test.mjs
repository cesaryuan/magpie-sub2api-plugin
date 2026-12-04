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

test('normalizeSiteSlots sanitizes IDs, deduplicates collisions, and caps at 16 slots', () => {
  const { normalizeSiteSlots } = pluginModule._internal;
  const slots = normalizeSiteSlots({
    sites: [
      { id: 'CodeKey!!', name: 'CodeKey', site: `${SITE_A}/` },
      { id: 'codekey', name: 'CodeKey Backup', site: SITE_B },
      { name: '只有名字' },
      { site: 'https://only-host.example.test' },
      {},
    ],
  });
  assert.equal(slots.length, 4);
  assert.equal(slots[0].id, 'sub2api-codekey');
  assert.equal(slots[0].name, 'CodeKey');
  assert.equal(slots[0].site, SITE_A);
  assert.equal(slots[1].id, 'sub2api-codekey-2');
  assert.equal(slots[1].name, 'CodeKey Backup');
  assert.equal(slots[2].id, 'sub2api-site-3');
  assert.equal(slots[2].name, '只有名字');
  assert.equal(slots[2].site, '');
  assert.equal(slots[3].id, 'sub2api-only-host-example-test');
  assert.equal(slots[3].name, 'only-host.example.test');
});

test('options.name and options.sites create independent named providers with pinned sites and isolated auth persistence', async () => {
  const saves = [];
  const input = {
    magpie: true,
    client: { auth: { set: async (req) => { saves.push(req); } } },
  };
  const options = {
    name: '主站 RelayCore',
    sites: [
      { id: 'codekey', name: 'CodeKey', site: SITE_A, icon: 'https://codekey.example.test/logo.png' },
      { id: 'wishtoapp', name: '码愿 WishToApp', site: SITE_B },
    ],
  };

  const mainHooks = await pluginModule.default(input, options);
  const slot1 = await pluginModule.Sub2APISite1(input, options);
  const slot2 = await pluginModule.Sub2APISite2(input, options);
  const slot3 = await pluginModule.Sub2APISite3(input, options);

  assert.deepEqual(slot3, {});

  const cfg = { provider: {} };
  mainHooks.config(cfg);
  slot1.config(cfg);
  slot2.config(cfg);
  assert.equal(cfg.provider.sub2api.name, '主站 RelayCore');
  assert.equal(cfg.provider['sub2api-codekey'].name, 'CodeKey');
  assert.equal(cfg.provider['sub2api-wishtoapp'].name, '码愿 WishToApp');

  assert.equal(slot1.auth.provider, 'sub2api-codekey');
  assert.equal(slot1.provider.id, 'sub2api-codekey');
  assert.equal(slot1.auth.icon, 'https://codekey.example.test/logo.png');
  assert.equal(slot2.auth.provider, 'sub2api-wishtoapp');
  assert.equal(slot2.provider.id, 'sub2api-wishtoapp');

  // Pinned site skips the 'site' prompt on both auth methods
  assert.deepEqual(slot1.auth.methods[0].prompts.map((p) => p.key), ['email', 'password', 'operation', 'protocol']);
  assert.deepEqual(slot1.auth.methods[1].prompts.map((p) => p.key), ['token', 'operation', 'protocol']);
  assert.equal((await slot1.auth.methods[1].ask({})).key, 'token');

  const jwt = makeJwt();
  const q = mockFetch((url) => {
    if (url === `${SITE_A}/api/v1/auth/me`) return envelope({ id: 1, email: EMAIL, balance: 5 });
    if (url.startsWith(`${SITE_A}/api/v1/keys`)) {
      return envelope({
        items: [{ id: 10, key: KEY_A, name: 'k1', status: 'active', quota: 0, quota_used: 0, group_id: 1, group: { id: 1, name: 'G1', platform: 'openai' } }],
        total: 1, page: 1, page_size: 100, pages: 1,
      });
    }
    if (url === `${SITE_A}/api/v1/settings/public`) return envelope({ site_name: 'CodeKey', site_logo: '' });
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
    if (url === `${SITE_B}/api/v1/settings/public`) return envelope({ site_name: '码愿 WishToApp', site_logo: 'https://wishtoapp.example.test/brand.png' });
    if (url === 'https://wishtoapp.example.test/brand.png') {
      return new Response(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), {
        status: 200, headers: { 'content-type': 'image/png' },
      });
    }
    throw new Error(`unexpected ${url}`);
  });

  try {
    const res1 = await slot1.auth.methods[1].authorize({ token: jwt, operation: 'use', protocol: 'auto' });
    assert.equal(res1.type, 'success');
    assert.equal(res1.key, KEY_A);
    assert.equal(res1.metadata.site, SITE_A);

    const res2 = await slot2.auth.methods[1].authorize({ token: jwt, operation: 'use', protocol: 'auto' });
    assert.equal(res2.type, 'success');
    assert.equal(res2.key, KEY_B);
    assert.equal(res2.metadata.site, SITE_B);
    assert.ok(slot2.auth.icon.startsWith('data:image/png;base64,'));

    // Sync writes back to slot2's own provider ID ('sub2api-wishtoapp'), not 'sub2api'
    const staleAuth = {
      type: 'api',
      key: '',
      metadata: { site: SITE_B, email: EMAIL, accessToken: jwt, apiKeys: [] },
    };
    const models = await slot2.provider.models({}, { auth: staleAuth });
    assert.ok(models['claude-sonnet-4-5']);
    assert.ok(saves.some((s) => s.path?.id === 'sub2api-wishtoapp'));
    assert.ok(saves.every((s) => s.path?.id !== 'sub2api'));
  } finally {
    q.restore();
  }
});
