import test from 'node:test';
import assert from 'node:assert/strict';
import * as pluginModule from '../index.mjs';
import { catalogFromSources, formatRateMultiplier } from '../models.mjs';

const SITE = 'https://rates.example.test';
const EMAIL = 'user@example.test';
const KEY_PRO = 'sk-synthetic-pro-group-key';
const KEY_ULTRA = 'sk-synthetic-ultra-group-key';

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
  const calls = [];
  globalThis.fetch = async (input, init = {}) => {
    const url = input instanceof Request ? input.url : String(input);
    calls.push({ url, init });
    return handler(url, init);
  };
  return { calls, restore() { globalThis.fetch = original; } };
}

test('formatRateMultiplier formats finite non-negative multipliers cleanly', () => {
  assert.equal(formatRateMultiplier(0), '0x');
  assert.equal(formatRateMultiplier(0.5), '0.5x');
  assert.equal(formatRateMultiplier(1), '1x');
  assert.equal(formatRateMultiplier(1.25), '1.25x');
  assert.equal(formatRateMultiplier(0.1 + 0.2), '0.3x');
  assert.equal(formatRateMultiplier('2.5'), '2.5x');
  assert.equal(formatRateMultiplier(-1), '');
  assert.equal(formatRateMultiplier(undefined), '');
  assert.equal(formatRateMultiplier('not-a-number'), '');
});

test('catalogFromSources appends group and per-model rate multipliers to display names', () => {
  const { models } = catalogFromSources([
    {
      npm: '@ai-sdk/openai',
      keyId: 3762,
      groupId: 103,
      groupName: 'ChatGPT-Pro【企业】',
      rateMultiplier: 0.5,
      items: [
        { id: 'gpt-6.2-astra', name: 'gpt-6.2-astra' },
        { id: 'gpt-6-luna', name: 'gpt-6-luna' },
        { id: 'gpt-custom-rate', name: 'gpt-custom-rate', rate_multiplier: 0.2 },
      ],
    },
    {
      npm: '@ai-sdk/openai',
      keyId: 3763,
      groupId: 104,
      groupName: 'ChatGPT-UltraFast【企业】',
      rateMultiplier: 1.5,
      items: [
        { id: 'gpt-6.2-astra', name: 'gpt-6.2-astra' },
      ],
    },
    {
      npm: '@ai-sdk/openai-compatible',
      keyId: 3766,
      groupId: 105,
      groupName: 'Plain',
      items: [
        { id: 'plain-model', name: 'plain-model' },
      ],
    },
  ], { apiUrl: `${SITE}/v1` });

  assert.equal(models['g103:k3762/gpt-6.2-astra'].name, 'gpt-6.2-astra · 分组 ChatGPT-Pro【企业】 · 0.5x');
  assert.equal(models['g104:k3763/gpt-6.2-astra'].name, 'gpt-6.2-astra · 分组 ChatGPT-UltraFast【企业】 · 1.5x');
  assert.equal(models['gpt-6-luna'].name, 'gpt-6-luna · 0.5x');
  assert.equal(models['gpt-custom-rate'].name, 'gpt-custom-rate · 0.2x');
  assert.equal(models['plain-model'].name, 'plain-model');
});

test('authorize and provider.models read rate_multiplier from /keys and fall back to /groups/available in Magpie mode', async () => {
  const jwt = makeJwt();
  const hooks = await pluginModule.default({ magpie: true });

  // Case 1: /api/v1/keys already includes group.rate_multiplier (no extra /groups/available request)
  const q1 = mockFetch((url, init) => {
    if (url.endsWith('/api/v1/auth/me')) return envelope({ id: 1, email: EMAIL, balance: 10 });
    if (url.includes('/api/v1/keys')) {
      return envelope({
        items: [
          {
            id: 3762, key: KEY_PRO, name: 'pro', status: 'active', quota: 0, quota_used: 0,
            group_id: 103, group: { id: 103, name: 'ChatGPT-Pro', platform: 'openai', rate_multiplier: 0.5 },
          },
          {
            id: 3763, key: KEY_ULTRA, name: 'ultra', status: 'active', quota: 0, quota_used: 0,
            group_id: 104, group: { id: 104, name: 'ChatGPT-UltraFast', platform: 'openai', rate_multiplier: 2, effective_rate_multiplier: 1.5 },
          },
        ],
        total: 2, page: 1, page_size: 100, pages: 1,
      });
    }
    if (url.endsWith('/v1/models')) {
      const items = init.headers?.authorization === `Bearer ${KEY_PRO}`
        ? [{ id: 'gpt-6.2-astra' }, { id: 'gpt-6-luna' }]
        : [{ id: 'gpt-6.2-astra' }];
      return new Response(JSON.stringify({ object: 'list', data: items }), {
        status: 200, headers: { 'content-type': 'application/json' },
      });
    }
    if (url.endsWith('/api/v1/settings/public') || url === `${SITE}/` || url.endsWith('/favicon.ico')) {
      return new Response('', { status: 404 });
    }
    throw new Error(`unexpected ${url}`);
  });

  try {
    const tokenJson = `'${JSON.stringify({ auth_token: jwt, refresh_token: 'rt-rate' })}'`;
    const res = await hooks.auth.methods[1].authorize({ site: SITE, token: tokenJson, operation: 'use', protocol: 'auto' });
    assert.equal(res.type, 'success');
    assert.equal(res.metadata.apiKeys[0].rateMultiplier, 0.5);
    assert.equal(res.metadata.apiKeys[1].rateMultiplier, 1.5);
    assert.equal(q1.calls.some((c) => c.url.includes('/api/v1/groups/available')), false);

    const models = await hooks.provider.models({}, { auth: { type: 'api', key: res.key, metadata: res.metadata } });
    assert.equal(models['g103:k3762/gpt-6.2-astra'].name, 'gpt-6.2-astra · 分组 ChatGPT-Pro · 0.5x');
    assert.equal(models['g104:k3763/gpt-6.2-astra'].name, 'gpt-6.2-astra · 分组 ChatGPT-UltraFast · 1.5x');
    assert.equal(models['gpt-6-luna'].name, 'gpt-6-luna · 0.5x');
  } finally {
    q1.restore();
  }

  // Case 2: /api/v1/keys omits rate_multiplier -> enriches via /api/v1/groups/available
  const q2 = mockFetch((url) => {
    if (url.includes('/api/v1/keys')) {
      return envelope({
        items: [
          { id: 3762, key: KEY_PRO, name: 'pro', status: 'active', quota: 0, quota_used: 0, group_id: 103, group: { id: 103, name: 'ChatGPT-Pro', platform: 'openai' } },
        ],
        total: 1, page: 1, page_size: 100, pages: 1,
      });
    }
    if (url.endsWith('/api/v1/groups/available')) {
      return envelope([
        { id: 103, name: 'ChatGPT-Pro', platform: 'openai', rate_multiplier: 0.8 },
      ]);
    }
    if (url.endsWith('/v1/models')) {
      return new Response(JSON.stringify({ object: 'list', data: [{ id: 'gpt-6-luna' }] }), {
        status: 200, headers: { 'content-type': 'application/json' },
      });
    }
    if (url.endsWith('/api/v1/settings/public') || url === `${SITE}/` || url.endsWith('/favicon.ico')) {
      return new Response('', { status: 404 });
    }
    throw new Error(`unexpected ${url}`);
  });

  try {
    const auth = { type: 'api', key: KEY_PRO, metadata: { site: SITE, email: EMAIL, accessToken: jwt } };
    const models = await hooks.provider.models({}, { auth });
    assert.equal(q2.calls.some((c) => c.url.endsWith('/api/v1/groups/available')), true);
    assert.equal(models['gpt-6-luna'].name, 'gpt-6-luna · 0.8x');
  } finally {
    q2.restore();
  }
});
