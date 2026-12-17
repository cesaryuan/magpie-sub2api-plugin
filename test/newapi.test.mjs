import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import * as pluginModule from '../index.mjs';
import {
  checkinOnce, createApiKey, deleteApiKey, isNewApiAuth, loginWithNewApiToken,
  parseNewApiTokenInput, readAvailableGroups, readKeyList, readSiteRechargeRate, usageOnce,
} from '../internal.mjs';
import { discoverSiteIcon, cleanSiteName } from '../icon.mjs';
import { resolveKeysPageUrl } from '../native-settings.mjs';
import { createAccountSettings } from '../settings-accounts.mjs';

const SITE = 'https://newapi-relay.example.test';
const PAT = 'nap_syntheticAccessToken1234567890abcdef';
const RAW_KEY_GPT = 'ntREsyntheticGptKey1234567890abcdefghij';
const RAW_KEY_CLAUDE = 'clAUdesyntheticKey1234567890abcdefghijk';
const RAW_KEY_MIX = 'miXedsyntheticKey1234567890abcdefghijkl';

function ok(data, extra = {}) {
  return new Response(JSON.stringify({ success: true, message: '', data, ...extra }), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });
}

function fail(message, status = 200) {
  return new Response(JSON.stringify({ success: false, message }), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function modelList(items) {
  return new Response(JSON.stringify({ object: 'list', data: items }), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });
}

function mockFetch(handler) {
  const original = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (input, init = {}) => {
    const url = input instanceof Request ? input.url : String(input);
    calls.push({ url, init, input });
    return handler(url, init, calls);
  };
  return {
    calls,
    restore() { globalThis.fetch = original; },
  };
}

test('parseNewApiTokenInput accepts raw nap_ tokens, Bearer prefix, quotes, and JSON with optional user_id', () => {
  assert.deepEqual(parseNewApiTokenInput(PAT), { accessToken: PAT });
  assert.deepEqual(parseNewApiTokenInput(`'Bearer ${PAT}'`), { accessToken: PAT });
  assert.deepEqual(parseNewApiTokenInput(`Authorization: Bearer ${PAT}`, '2069'), { accessToken: PAT, userId: 2069 });
  assert.deepEqual(parseNewApiTokenInput(JSON.stringify({ access_token: PAT, user_id: 42 })), { accessToken: PAT, userId: 42 });
  assert.deepEqual(parseNewApiTokenInput({ token: PAT, userId: '7' }), { accessToken: PAT, userId: 7 });

  for (const bad of ['', '   ', 'null', 'undefined', 'has spaces', '{}', '{"foo":"bar"}']) {
    assert.throws(() => parseNewApiTokenInput(bad), (err) => {
      assert.equal(err.code, 'invalid_input');
      return true;
    });
  }
  assert.throws(() => parseNewApiTokenInput(PAT, 'not-a-number'), (err) => err.code === 'invalid_input');
  assert.throws(() => parseNewApiTokenInput(PAT, '0'), (err) => err.code === 'invalid_input');
});

test('loginWithNewApiToken authenticates via /api/user/self, reads quota_per_unit, and surfaces user_id_required', async () => {
  const q1 = mockFetch((url, init) => {
    if (url === `${SITE}/api/user/self`) {
      assert.equal(init.headers.authorization, `Bearer ${PAT}`);
      return ok({ id: 2069, username: 'alice', display_name: 'Alice', email: 'alice@example.test', quota: 10_000_000 });
    }
    if (url === `${SITE}/api/status`) {
      return ok({ system_name: 'Golden Mountain', quota_per_unit: 500_000 });
    }
    throw new Error(`unexpected ${url}`);
  });
  try {
    const auth = await loginWithNewApiToken(`${SITE}/`, PAT, { fetchImpl: globalThis.fetch });
    assert.equal(isNewApiAuth(auth), true);
    assert.equal(auth.metadata.site, SITE);
    assert.equal(auth.metadata.siteType, 'newapi');
    assert.equal(auth.metadata.userId, 2069);
    assert.equal(auth.metadata.email, 'alice@example.test');
    assert.equal(auth.metadata.username, 'alice');
    assert.equal(auth.metadata.accessToken, PAT);
    assert.equal(auth.metadata.quotaPerUnit, 500_000);
  } finally {
    q1.restore();
  }

  // Legacy site requiring New-Api-User header
  const q2 = mockFetch(() => fail('New-Api-User header is required', 401));
  try {
    await assert.rejects(
      loginWithNewApiToken(SITE, 'legacy32characcesstoken000000000', { fetchImpl: globalThis.fetch }),
      (err) => err.code === 'user_id_required',
    );
  } finally {
    q2.restore();
  }

  // Non-New-API site returning 404
  const q3 = mockFetch(() => new Response('Not Found', { status: 404 }));
  try {
    await assert.rejects(
      loginWithNewApiToken(SITE, PAT, { fetchImpl: globalThis.fetch }),
      (err) => err.code === 'unsupported',
    );
  } finally {
    q3.restore();
  }
});

test('readKeyList reveals masked active New API keys, skips disabled keys, normalizes sk- prefix, and supports CJK groups', async () => {
  const auth = {
    type: 'api',
    key: '',
    metadata: { site: SITE, siteType: 'newapi', userId: 2069, accessToken: PAT, quotaPerUnit: 500_000 },
  };
  const revealedIds = [];
  const q = mockFetch((url, init) => {
    const parsed = new URL(url);
    assert.equal(init.headers.authorization, `Bearer ${PAT}`);
    assert.equal(init.headers['new-api-user'], '2069');
    if (parsed.pathname === '/api/token/' && parsed.searchParams.get('p') === '0') {
      return ok({
        page: 1,
        page_size: 2,
        total: 3,
        items: [
          { id: 101, name: 'disabled-key', key: 'disa**********1111', status: 2, group: 'cc-max', unlimited_quota: true, remain_quota: 0, expired_time: -1 },
          { id: 202, name: 'gpt-key', key: 'ntRE**********vVy3', status: 1, group: 'gptplus', unlimited_quota: true, remain_quota: -5000, expired_time: -1 },
        ],
      });
    }
    if (parsed.pathname === '/api/token/' && parsed.searchParams.get('p') === '2') {
      return ok({
        page: 2,
        page_size: 2,
        total: 3,
        items: [
          { id: 303, name: 'img-key', key: 'miXe**********2222', status: 1, group: '生图', unlimited_quota: false, remain_quota: 2_500_000, expired_time: -1 },
        ],
      });
    }
    if (parsed.pathname === '/api/token/202/key' && init.method === 'POST') {
      revealedIds.push(202);
      return ok({ key: RAW_KEY_GPT });
    }
    if (parsed.pathname === '/api/token/303/key' && init.method === 'POST') {
      revealedIds.push(303);
      return ok({ key: `sk-${RAW_KEY_MIX}` });
    }
    throw new Error(`unexpected ${init.method} ${url}`);
  });
  try {
    const res = await readKeyList(auth, { fetchImpl: globalThis.fetch });
    assert.equal(res.valid, true);
    assert.equal(res.total, 3);
    assert.deepEqual(revealedIds.sort(), [202, 303]); // disabled token 101 was NOT revealed
    const usable = res.keys.filter((k) => k.usable);
    assert.equal(usable.length, 2);
    assert.equal(usable[0].id, 202);
    assert.equal(usable[0].key, `sk-${RAW_KEY_GPT}`);
    assert.equal(usable[0].unlimited, true);
    assert.equal(usable[0].groupId, 'gptplus');
    assert.equal(usable[1].id, 303);
    assert.equal(usable[1].key, `sk-${RAW_KEY_MIX}`);
    assert.equal(usable[1].unlimited, false);
    assert.equal(usable[1].remaining, 5);
    assert.equal(usable[1].groupId, '生图');
    assert.equal(usable[1].groupName, '生图');
  } finally {
    q.restore();
  }
});

test('readAvailableGroups infers group ratios and endpoint protocols from New API groups and pricing', async () => {
  const auth = {
    type: 'api',
    key: '',
    metadata: { site: SITE, siteType: 'newapi', userId: 2069, accessToken: PAT },
  };
  const q = mockFetch((url) => {
    if (url === `${SITE}/api/user/self/groups`) {
      return ok({
        gptplus: { desc: 'GPT Plus', ratio: 0.07 },
        'cc-max': { desc: 'Claude', ratio: 1.3 },
        gemini4: { desc: 'Gemini', ratio: 0.6 },
        '生图': { desc: 'Images', ratio: 1 },
        deepseek: { desc: 'DeepSeek', ratio: 0.4 },
      });
    }
    if (url === `${SITE}/api/pricing`) {
      return ok([
        { model_name: 'gpt-5.6-terra', enable_groups: ['gptplus'], supported_endpoint_types: ['openai', 'openai-response', 'anthropic', 'gemini'] },
        { model_name: 'claude-opus-4-6', enable_groups: ['cc-max'], supported_endpoint_types: ['anthropic', 'openai'] },
        { model_name: 'gemini-4-neon', enable_groups: ['gemini4'], supported_endpoint_types: ['gemini', 'openai'] },
        { model_name: 'gpt-image-2.5', enable_groups: ['生图'], supported_endpoint_types: ['image-generation', 'openai'] },
        { model_name: 'gemini-3.1-flash-image', enable_groups: ['生图'], supported_endpoint_types: ['gemini', 'openai'] },
        { model_name: 'deepseek-v4-pro', enable_groups: ['deepseek'], supported_endpoint_types: ['openai'] },
      ]);
    }
    throw new Error(`unexpected ${url}`);
  });
  try {
    const { groups } = await readAvailableGroups(auth, { fetchImpl: globalThis.fetch });
    const byId = new Map(groups.map((g) => [g.id, g]));
    assert.deepEqual(byId.get('gptplus'), { id: 'gptplus', name: 'gptplus', rateMultiplier: 0.07, platform: 'openai', protocols: ['responses', 'chat'] });
    assert.deepEqual(byId.get('cc-max'), { id: 'cc-max', name: 'cc-max', rateMultiplier: 1.3, platform: 'anthropic', protocols: ['anthropic'] });
    assert.deepEqual(byId.get('gemini4'), { id: 'gemini4', name: 'gemini4', rateMultiplier: 0.6, platform: 'gemini', protocols: ['gemini'] });
    assert.deepEqual(byId.get('deepseek'), { id: 'deepseek', name: 'deepseek', rateMultiplier: 0.4, platform: 'openai-compatible', protocols: ['chat'] });
    assert.equal(byId.get('生图').platform, 'newapi');
    assert.deepEqual(byId.get('生图').protocols.slice().sort(), ['chat', 'gemini']);
  } finally {
    q.restore();
  }
});

test('usageOnce, checkinOnce, createApiKey, deleteApiKey, and readSiteRechargeRate support New API', async () => {
  const auth = {
    type: 'api',
    key: '',
    metadata: { site: SITE, siteType: 'newapi', userId: 2069, accessToken: PAT, quotaPerUnit: 500_000, loginEmail: 'alice@example.test' },
  };
  let checkinMode = 'disabled';
  const q = mockFetch((url, init) => {
    if (url === `${SITE}/api/user/self`) {
      return ok({ id: 2069, username: 'alice', email: 'alice@example.test', quota: 16_264_233 });
    }
    if (url === `${SITE}/api/user/checkin` && (!init.method || init.method === 'GET')) {
      if (checkinMode === 'disabled') return fail('Check-in feature is not enabled');
      if (checkinMode === 'done') return ok({ stats: { checked_in_today: true } });
      return ok({ stats: { checked_in_today: false } });
    }
    if (url === `${SITE}/api/user/checkin` && init.method === 'POST') {
      return ok({ quota_awarded: 250_000 });
    }
    if (url === `${SITE}/api/token/` && init.method === 'POST') {
      const body = JSON.parse(init.body);
      assert.equal(body.name, 'magpie-key');
      assert.equal(body.group, 'gptplus');
      assert.equal(body.unlimited_quota, true);
      assert.equal(body.expired_time, -1);
      return ok(null);
    }
    if (url === `${SITE}/api/token/202` && init.method === 'DELETE') {
      return ok(null);
    }
    throw new Error(`unexpected ${init.method} ${url}`);
  });
  try {
    const usage = await usageOnce(auth, { fetchImpl: globalThis.fetch });
    assert.deepEqual(usage, { user: 'alice', balance: '$32.53', windows: [] });

    checkinMode = 'disabled';
    assert.equal((await checkinOnce(auth, { fetchImpl: globalThis.fetch })).outcome, 'ineligible');
    checkinMode = 'done';
    assert.equal((await checkinOnce(auth, { fetchImpl: globalThis.fetch })).outcome, 'done');
    checkinMode = 'claim';
    const claimed = await checkinOnce(auth, { fetchImpl: globalThis.fetch });
    assert.equal(claimed.outcome, 'claimed');
    assert.equal(claimed.credit, 0.5);

    await createApiKey(auth, { name: 'magpie-key', groupId: 'gptplus' }, { fetchImpl: globalThis.fetch });
    await deleteApiKey(auth, 202, { fetchImpl: globalThis.fetch });

    const recharge = await readSiteRechargeRate(auth, { fetchImpl: globalThis.fetch });
    assert.equal(recharge.ok, false);
    assert.equal(recharge.reason, 'unsupported');
  } finally {
    q.restore();
  }
});

test('discoverSiteIcon falls back to New API /api/status and ignores generic New API title', async () => {
  assert.equal(cleanSiteName('New API'), '');
  assert.equal(cleanSiteName('One API'), '');
  const found = await discoverSiteIcon(SITE, {
    fetchImpl: async (url) => {
      if (url === `${SITE}/api/v1/settings/public`) return new Response('not found', { status: 404 });
      if (url === `${SITE}/api/status`) return ok({ system_name: '日照金山', logo: '' });
      if (url === `${SITE}/`) return new Response('<html><head><title>New API</title></head></html>', { status: 200, headers: { 'content-type': 'text/html' } });
      return new Response('not found', { status: 404 });
    },
  });
  assert.equal(found.siteName, '日照金山');
});

test('plugin mode and native group mode work end-to-end with New API access token', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'newapi-e2e-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const authPath = path.join(dir, 'plugin-auth.json');
  const writeAuth = (id, body) => {
    const current = fs.existsSync(authPath) ? JSON.parse(fs.readFileSync(authPath, 'utf8')) : {};
    if (body) current[id] = body;
    else delete current[id];
    fs.writeFileSync(authPath, JSON.stringify(current, null, 2));
  };

  const q = mockFetch((url, init) => {
    const pathname = new URL(url).pathname;
    if (pathname === '/api/v1/settings/public') return new Response('not found', { status: 404 });
    if (pathname === '/api/status') return ok({ system_name: 'Codex Relay', quota_per_unit: 500_000, logo: '' });
    if (pathname === '/api/user/self') return ok({ id: 2069, username: 'cesar', email: 'cesar@example.test', quota: 16_264_233 });
    if (pathname === '/api/token/') {
      return ok({
        page: 1,
        page_size: 100,
        total: 2,
        items: [
          { id: 2283, name: 'axon-plus', key: 'ntRE**********vVy3', status: 1, group: 'gptplus', unlimited_quota: true, remain_quota: 0, expired_time: -1 },
          { id: 2284, name: 'claude-key', key: 'clAU**********abcd', status: 1, group: 'cc-max', unlimited_quota: true, remain_quota: 0, expired_time: -1 },
        ],
      });
    }
    if (pathname === '/api/token/2283/key' && init.method === 'POST') return ok({ key: RAW_KEY_GPT });
    if (pathname === '/api/token/2284/key' && init.method === 'POST') return ok({ key: RAW_KEY_CLAUDE });
    if (pathname === '/api/user/self/groups') {
      return ok({
        gptplus: { desc: 'GPT Plus', ratio: 0.07 },
        'cc-max': { desc: 'Claude', ratio: 1.3 },
      });
    }
    if (pathname === '/api/pricing') {
      return ok([
        { model_name: 'gpt-5.6-terra', enable_groups: ['gptplus'], supported_endpoint_types: ['openai', 'openai-response'] },
        { model_name: 'claude-opus-4-6', enable_groups: ['cc-max'], supported_endpoint_types: ['anthropic', 'openai'] },
      ]);
    }
    if (pathname === '/v1/models') {
      const authHeader = init.headers?.authorization;
      if (authHeader === `Bearer sk-${RAW_KEY_GPT}`) {
        return modelList([{ id: 'gpt-5.6-terra', supported_endpoint_types: ['openai', 'openai-response'] }]);
      }
      if (authHeader === `Bearer sk-${RAW_KEY_CLAUDE}`) {
        return modelList([{ id: 'claude-opus-4-6', supported_endpoint_types: ['anthropic', 'openai'] }]);
      }
      return modelList([]);
    }
    if (pathname === '/v1/responses') return new Response('gpt-responses-ok', { status: 200 });
    if (pathname === '/v1/messages') return new Response('claude-messages-ok', { status: 200 });
    return new Response('not found', { status: 404 });
  });

  try {
    // 1. Plugin mode login via method[2]
    const hooks = await pluginModule.default({ magpie: true });
    assert.equal(hooks.auth.methods.length, 3);
    const newApiMethod = hooks.auth.methods[2];
    const authRes = await newApiMethod.authorize({ site: SITE, token: PAT, operation: 'use', protocol: 'auto' });
    assert.equal(authRes.type, 'success');
    assert.equal(authRes.metadata.siteType, 'newapi');
    assert.equal(authRes.metadata.siteName, 'Codex Relay');
    assert.equal(authRes.metadata.apiKeys.length, 2);

    const savedAuth = { type: 'api', key: authRes.key, metadata: authRes.metadata };
    const models = await hooks.provider.models({}, { auth: savedAuth });
    assert.equal(models['gpt-5.6-terra'].api.npm, '@ai-sdk/openai');
    assert.equal(models['gpt-5.6-terra'].name, 'gpt-5.6-terra · 0.07x');
    assert.equal(models['claude-opus-4-6'].api.npm, '@ai-sdk/anthropic');
    assert.equal(models['claude-opus-4-6'].name, 'claude-opus-4-6 · 1.3x');

    // Plugin loader routes each model to its group's key and protocol
    const loader = await hooks.auth.loader(async () => savedAuth);
    const rGpt = await loader.fetch(`${SITE}/v1/responses`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ model: models['gpt-5.6-terra'].api.id, input: 'hi' }),
    });
    assert.equal(await rGpt.text(), 'gpt-responses-ok');
    const rClaude = await loader.fetch(`${SITE}/v1/messages`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ model: models['claude-opus-4-6'].api.id, messages: [] }),
    });
    assert.equal(await rClaude.text(), 'claude-messages-ok');

    // 2. Native group mode via createAccountSettings
    const { _internal } = pluginModule;
    const settings = createAccountSettings({
      input: {
        directory: dir,
        client: {
          auth: {
            async set({ path: { id }, body }) { writeAuth(id, body); },
            async remove({ path: { id } }) { writeAuth(id, null); },
          },
        },
      },
      slots: [{ id: 'sub2api', name: 'Sub2API', site: '', explicitName: false }],
      readKeys: async (auth) => {
        const list = await readKeyList(auth);
        const groups = await readAvailableGroups(list.auth);
        const byGroup = new Map(groups.groups.map((g) => [String(g.id), g]));
        for (const k of list.keys) {
          const g = byGroup.get(String(k.groupId));
          if (g) {
            if (g.rateMultiplier !== undefined) k.rateMultiplier = g.rateMultiplier;
            if (g.platform) k.platform = g.platform;
            if (g.protocols) k.protocols = g.protocols;
          }
        }
        const usable = list.keys.filter((k) => k.usable);
        return { keys: usable, auth: list.auth, selected: usable[0] };
      },
      readUsage: (auth, opts) => usageOnce(auth, opts),
      readRechargeRate: (target, opts) => readSiteRechargeRate(target, opts),
      makePluginAuth: (auth, keys, selected) => ({ type: 'api', key: selected.key, metadata: auth.metadata }),
      nativeProtocol: _internal.nativeProtocol,
      nativeProtocols: _internal.nativeProtocols,
      extractRawEmail: (auth) => auth?.metadata?.loginEmail || auth?.metadata?.email || '',
      formatAccountLabel: _internal.formatAccountLabel,
      fetchNativeModels: _internal.fetchNativeModels,
      siteMeta: (site, opts) => discoverSiteIcon(site, opts),
    });

    const plan = await settings.prepare({
      account: '',
      slot: '',
      site: SITE,
      method: 'newapi',
      token: PAT,
      mode: 'group',
    });
    assert.equal(plan.changes.created.length, 2);
    await settings.apply(plan);

    const providers = JSON.parse(fs.readFileSync(path.join(dir, 'providers.json'), 'utf8')).providers;
    const gptCard = providers.find((p) => p.key === `sk-${RAW_KEY_GPT}`);
    const claudeCard = providers.find((p) => p.key === `sk-${RAW_KEY_CLAUDE}`);
    assert.ok(gptCard);
    assert.equal(gptCard.baseAPI, 'responses');
    assert.equal(gptCard.responses, `${SITE}/v1`);
    assert.equal(gptCard.chat, `${SITE}/v1`);
    assert.equal(gptCard.priceRate, 0.07);
    assert.equal(gptCard.balanceURL, `${SITE}/api/user/self`);
    assert.equal(gptCard.balanceToken, PAT);
    assert.equal(gptCard.balancePath, undefined);
    assert.equal(gptCard.headers, undefined);
    assert.ok(claudeCard);
    assert.equal(claudeCard.baseAPI, 'anthropic');
    assert.equal(claudeCard.anthropic, SITE);
    assert.equal(claudeCard.priceRate, 1.3);
    assert.equal(claudeCard.balanceURL, `${SITE}/api/user/self`);
    assert.equal(claudeCard.balanceToken, PAT);

    const listed = settings.list();
    assert.equal(listed.accounts.length, 1);
    assert.equal(listed.accounts[0].authMethod, 'newapi');
    assert.equal(listed.accounts[0].siteType, 'newapi');
    assert.equal(listed.accounts[0].userId, 2069);

    const bal = await settings.balances({ account: listed.accounts[0].id, force: true });
    assert.equal(bal.balances[listed.accounts[0].id].balance, '$32.53');

    // Reauth with a rotated New API token updates balanceToken on existing native cards
    const NEW_PAT = 'nap_rotatedAccessToken9876543210fedcba';
    const reauthed = await settings.reauth({ account: listed.accounts[0].id, method: 'newapi', token: NEW_PAT });
    assert.equal(reauthed.ok, true);
    assert.equal(reauthed.authMethod, 'newapi');
    const updatedProviders = JSON.parse(fs.readFileSync(path.join(dir, 'providers.json'), 'utf8')).providers;
    assert.equal(updatedProviders.find((p) => p.key === `sk-${RAW_KEY_GPT}`).balanceToken, NEW_PAT);
    assert.equal(updatedProviders.find((p) => p.key === `sk-${RAW_KEY_CLAUDE}`).balanceToken, NEW_PAT);
  } finally {
    q.restore();
  }
});

test('legacy non-nap_ New API tokens also populate New-Api-User header and custom quota_per_unit balancePath on native cards', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'newapi-legacy-bal-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const { planNativeProviders, applyNativeProviders } = await import('../native-providers.mjs');
  const legacyToken = 'legacy32characcesstoken000000000';
  const plan = planNativeProviders({
    configDir: dir,
    site: SITE,
    siteType: 'newapi',
    balanceToken: legacyToken,
    balanceUserId: 42,
    quotaPerUnit: 100_000,
    identity: 'alice@example.test',
    name: 'Legacy Relay',
    icon: '',
    keys: [{ id: 1, key: `sk-${RAW_KEY_GPT}`, name: 'k1', groupId: 'gptplus', groupName: 'gptplus', protocol: 'responses', protocols: ['responses', 'chat'] }],
    mode: 'group',
  });
  applyNativeProviders(dir, plan);
  const saved = JSON.parse(fs.readFileSync(path.join(dir, 'providers.json'), 'utf8')).providers[0];
  assert.equal(saved.balanceURL, `${SITE}/api/user/self`);
  assert.equal(saved.balanceToken, legacyToken);
  assert.equal(saved.balancePath, '$data.quota / 100000');
  assert.deepEqual(saved.headers, { 'New-Api-User': '42' });

  // Existing card that previously lacked balanceURL/balanceToken gets backfilled on sync
  delete saved.balanceURL;
  delete saved.balanceToken;
  delete saved.balancePath;
  delete saved.headers;
  fs.writeFileSync(path.join(dir, 'providers.json'), JSON.stringify({ providers: [saved] }, null, 2));
  const resync = planNativeProviders({
    configDir: dir,
    site: SITE,
    siteType: 'newapi',
    balanceToken: PAT,
    balanceUserId: 42,
    quotaPerUnit: 500_000,
    identity: 'alice@example.test',
    name: 'Legacy Relay',
    icon: '',
    keys: [{ id: 1, key: `sk-${RAW_KEY_GPT}`, name: 'k1', groupId: 'gptplus', groupName: 'gptplus', protocol: 'responses', protocols: ['responses', 'chat'] }],
    mode: 'group',
    knownCards: plan.nativeCards,
  });
  applyNativeProviders(dir, resync);
  const upgraded = JSON.parse(fs.readFileSync(path.join(dir, 'providers.json'), 'utf8')).providers[0];
  assert.equal(upgraded.balanceURL, `${SITE}/api/user/self`);
  assert.equal(upgraded.balanceToken, PAT);
  assert.equal(upgraded.balancePath, undefined);
  assert.equal(upgraded.headers, undefined);
});

test('UI helpers and resolveKeysPageUrl handle New API tokens and /console/token URLs', () => {
  assert.equal(resolveKeysPageUrl(SITE), `${SITE}/keys`);
  assert.equal(resolveKeysPageUrl(SITE, 'newapi'), `${SITE}/console/token`);

  const code = fs.readFileSync(new URL('../ui/app.js', import.meta.url), 'utf8');
  const sandbox = { URL, URLSearchParams, console, setTimeout, clearTimeout };
  sandbox.globalThis = sandbox;
  vm.runInNewContext(code, sandbox);
  const ui = sandbox.__sub2apiSettingsHelpers;

  assert.equal(ui.validateNewApiTokenInput(PAT), true);
  assert.equal(ui.validateNewApiTokenInput(`Bearer ${PAT}`), true);
  assert.equal(ui.validateNewApiTokenInput(JSON.stringify({ access_token: PAT, user_id: 1 })), true);
  assert.equal(ui.validateNewApiTokenInput(''), false);
  assert.equal(ui.validateNewApiTokenInput('has spaces'), false);
  assert.equal(ui.validateNewApiTokenInput('{}'), false);
  assert.equal(ui.validateNewApiUserId(''), true);
  assert.equal(ui.validateNewApiUserId('2069'), true);
  assert.equal(ui.validateNewApiUserId('0'), false);
  assert.equal(ui.validateNewApiUserId('abc'), false);
  assert.equal(ui.siteKeysUrl(SITE), `${SITE}/keys`);
  assert.equal(ui.siteKeysUrl(SITE, 'newapi'), `${SITE}/console/token`);
});
