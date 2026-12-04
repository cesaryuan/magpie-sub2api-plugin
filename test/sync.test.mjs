import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import pluginModule from '../index.mjs';
import { savedKeyRecords } from '../internal.mjs';

const ID = 'sub2api';
const SITE = 'https://sync.example.test';
const EMAIL = 'sync@example.test';
const ACCESS = 'synthetic-access-token';
const REFRESH = 'synthetic-refresh-token';
const NEW_ACCESS = 'synthetic-access-token-new';
const NEW_REFRESH = 'synthetic-refresh-token-new';
const MODEL_KEY = 'sk-synthetic-sync-one';
const MODEL_KEY_TWO = 'sk-synthetic-sync-two';
const FUTURE = Date.now() + 3_600_000;
const PAST = Date.now() - 1_000;

function envelope(data, status = 200) {
  return new Response(JSON.stringify({ code: status >= 200 && status < 300 ? 0 : 1, data }), {
    status,
    headers: { 'content-type': 'application/json' }
  });
}

function rejection(status, payload) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'content-type': 'application/json' }
  });
}

function list(data) {
  return new Response(JSON.stringify({ object: 'list', data }), {
    status: 200,
    headers: { 'content-type': 'application/json' }
  });
}

function keysPage(items) {
  return envelope({ items, total: items.length, page: 1, page_size: 100, pages: 1 });
}

function keyItem(overrides = {}) {
  return {
    id: 11,
    key: MODEL_KEY,
    name: 'Synthetic sync key',
    status: 'active',
    quota: 0,
    quota_used: 0,
    expires_at: null,
    group: { id: 1, name: 'Group One', platform: 'anthropic' },
    ...overrides
  };
}

function panelAuth(overrides = {}, metadata = {}) {
  return {
    type: 'api',
    key: '',
    metadata: {
      site: SITE,
      email: EMAIL,
      loginEmail: EMAIL,
      accessToken: ACCESS,
      refreshToken: REFRESH,
      expiresAt: FUTURE,
      protocol: 'auto',
      ...metadata
    },
    ...overrides
  };
}

function mockFetch(...items) {
  const original = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (input, init = {}) => {
    calls.push({ input, init });
    if (!items.length) throw new Error('unexpected fetch');
    const item = items.shift();
    if (item instanceof Error) throw item;
    if (typeof item === 'function') return item(input, init);
    return item;
  };
  return {
    calls,
    restore() { globalThis.fetch = original; }
  };
}

async function hooks() {
  const saves = [];
  const value = await pluginModule({
    client: { auth: { set: async (request) => { saves.push(request); } } }
  });
  return { value, saves };
}

test('native sync actions update a renamed group card, keep user edits, and clear vanished keys', async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'sub2api-native-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const plugin = await pluginModule({ directory, magpie: { cardActions: true } });
  const auth = panelAuth({}, { site: SITE + '/relay' });
  const getAuth = async () => auth;
  const other = keyItem({ id: 22, key: MODEL_KEY_TWO, group: { id: 2, name: 'Group Two', platform: 'openai' } });
  const mocked = mockFetch(
    envelope({ email: EMAIL, balance: 2.5 }),
    keysPage([keyItem(), other]), envelope([]),
    keysPage([keyItem({ group: { id: 1, name: 'Renamed Group', platform: 'anthropic' } })]), envelope([]),
    keysPage([keyItem({ key: 'masked***' })]),
    keysPage([]),
  );
  t.after(mocked.restore);

  const usage = await plugin.auth.usage(getAuth);
  const groupAction = usage.actions[0].id;
  assert.equal(usage.balance, '$2.50');
  assert.ok(usage.user.includes('/relay'));
  assert.ok(usage.actions[0].confirm);

  const file = path.join(directory, 'providers.json');
  const existing = { id: 'unrelated', name: 'Unrelated provider', chat: 'https://other.example/v1', key: 'sk-other' };
  fs.writeFileSync(file, JSON.stringify({ providers: [existing], search: 'unrelated' }));

  const imported = await plugin.auth.action(getAuth, undefined, { id: groupAction });
  assert.match(imported.message, /新增 2 个/);
  const data = JSON.parse(fs.readFileSync(file, 'utf8'));
  const first = data.providers.find((provider) => provider.key === MODEL_KEY);
  const second = data.providers.find((provider) => provider.key === MODEL_KEY_TWO);
  assert.equal(first.anthropic, SITE + '/relay');
  assert.equal(second.responses, SITE + '/relay/v1');
  assert.equal(first.balanceURL, SITE + '/relay/' + ['v1', 'usage'].join('/'));
  assert.equal(first.balancePath, '$remaining');
  assert.ok(!JSON.stringify(data).includes(ACCESS));
  first.was = [first.id];
  first.id = 'my-relay';
  first.name = 'My relay';
  first.routing = 'rotate';
  first.keyWeight = 3;
  fs.writeFileSync(file, JSON.stringify(data));

  await plugin.auth.action(getAuth, undefined, { id: groupAction });
  const updated = fs.readFileSync(file, 'utf8');
  const next = JSON.parse(updated);
  assert.equal(next.providers.length, 3);
  assert.deepEqual(next.providers[0], existing);
  assert.equal(next.search, 'unrelated');
  const edited = next.providers.find((provider) => provider.id === 'my-relay');
  assert.equal(edited.name, 'My relay');
  assert.equal(edited.routing, 'rotate');
  assert.equal(edited.keyWeight, 3);
  assert.equal(next.providers.find((provider) => provider.id === second.id).key, '');

  await assert.rejects(plugin.auth.action(getAuth, undefined, { id: groupAction }), /无法读取完整/);
  assert.equal(fs.readFileSync(file, 'utf8'), updated);

  await plugin.auth.action(getAuth, undefined, { id: groupAction });
  const emptied = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.equal(emptied.providers.find((provider) => provider.id === 'my-relay').key, '');
});

test('site sync separates same-email accounts on different relays and tags mixed protocol keys', async (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'sub2api-native-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const plugin = await pluginModule({ directory, magpie: { cardActions: true } });
  const secondSite = 'https://second-relay.example.test';
  const other = keyItem({ id: 22, key: MODEL_KEY_TWO, group: { id: 2, name: 'Group Two', platform: 'openai' } });
  const mocked = mockFetch(
    envelope({ email: EMAIL, balance: 4 }),
    envelope({ email: EMAIL, balance: 7 }),
    keysPage([keyItem(), other]), envelope([]),
    keysPage([other]), envelope([]),
  );
  t.after(mocked.restore);
  const first = async () => panelAuth();
  const second = async () => panelAuth({}, { site: secondSite });
  const firstUsage = await plugin.auth.usage(first);
  const secondUsage = await plugin.auth.usage(second);
  assert.notEqual(firstUsage.user, secondUsage.user);
  const siteAction = firstUsage.actions[1].id;
  await plugin.auth.action(first, undefined, { id: siteAction });
  await plugin.auth.action(second, undefined, { id: siteAction });

  const { providers } = JSON.parse(fs.readFileSync(path.join(directory, 'providers.json'), 'utf8'));
  assert.equal(providers.length, 2);
  const relay = providers.find((provider) => provider.website === SITE);
  assert.equal(relay.keyProtocol, 'anthropic');
  assert.equal(relay.keys[0].protocol, 'responses');
  assert.equal(relay.keys[0].key, MODEL_KEY_TWO);
  const secondRelay = providers.find((provider) => provider.website === secondSite);
  assert.equal(secondRelay.key, MODEL_KEY_TWO);
  assert.equal(secondRelay.anthropic, undefined);
});

test('legacy auth without panel login uses its stored key and never reads the key list', async () => {
  const { value, saves } = await hooks();
  const auth = {
    type: 'api',
    key: MODEL_KEY,
    metadata: { site: `${SITE}/legacy`, email: EMAIL, protocol: 'auto' }
  };
  const q = mockFetch(list([{ id: 'legacy-model', name: 'Legacy Model' }]));
  try {
    const models = await value.provider.models({}, { auth });
    assert.deepEqual(Object.keys(models), ['legacy-model']);
    assert.equal(q.calls.length, 1);
    assert.equal(String(q.calls[0].input), `${SITE}/legacy/v1/models`);
    assert.equal(q.calls[0].init.headers.authorization, `Bearer ${MODEL_KEY}`);
    assert.equal(saves.length, 0);
  } finally { q.restore(); }
});

test('panel auth without a key snapshot migrates and preserves the signed-in key', async () => {
  const { value, saves } = await hooks();
  const auth = panelAuth({ key: MODEL_KEY }, { site: `${SITE}/migrate` });
  const q = mockFetch(
    keysPage([keyItem({ id: 11, key: MODEL_KEY })]),
    list([{ id: 'claude-migrated', name: 'Claude Migrated' }])
  );
  try {
    const models = await value.provider.models({}, { auth });
    assert.equal(models['claude-migrated'].api.id, 'g1:k11/claude-migrated');
    assert.equal(saves.length, 1);
    const saved = saves[0];
    assert.deepEqual(saved.path, { id: ID });
    assert.equal(saved.body.key, MODEL_KEY);
    assert.equal(saved.body.metadata.accessToken, ACCESS);
    assert.equal(saved.body.metadata.apiKeyId, 11);
    assert.equal(saved.body.metadata.apiPlatform, 'anthropic');
    assert.deepEqual(saved.body.metadata.apiKeys.map((key) => key.id), [11]);
    assert.equal(saved.body.metadata.apiKeys[0].active, true);
    assert.equal(String(q.calls[0].input), `${SITE}/migrate/api/v1/keys?page=1&page_size=100`);
    assert.equal(String(q.calls[1].input), `${SITE}/migrate/v1/models`);
  } finally { q.restore(); }
});

test('additions sync new usable keys, keep the explicit active key and invalidate stale routes', async () => {
  const { value, saves } = await hooks();
  const oldKeys = savedKeyRecords([{
    id: 11, key: MODEL_KEY, platform: 'anthropic', groupId: 1, groupName: 'Group One',
    unlimited: false, remaining: 10
  }], 11);
  const auth = panelAuth({ key: MODEL_KEY }, {
    site: `${SITE}/add`,
    apiKeyId: 11,
    apiPlatform: 'anthropic',
    apiKeys: oldKeys,
    modelRoutes: { 'g1:k11/old-model': { id: 'old-model', npm: '@ai-sdk/anthropic', keys: ['11'] } }
  });
  const q = mockFetch(
    keysPage([
      keyItem({ id: 11, key: MODEL_KEY, quota: 100, quota_used: 90 }),
      keyItem({ id: 12, key: MODEL_KEY_TWO, group: { id: 2, name: 'Group Two', platform: 'openai' } })
    ]),
    list([{ id: 'shared-model', name: 'Shared Model' }]),
    list([{ id: 'shared-model', name: 'Shared Model' }])
  );
  try {
    const models = await value.provider.models({}, { auth });
    assert.deepEqual(Object.keys(models).sort(), [
      'g1:k11/shared-model', 'g2:k12/shared-model'
    ]);
    assert.equal(saves.length, 1);
    const body = saves[0].body;
    assert.equal(body.key, MODEL_KEY);
    assert.equal(body.metadata.apiKeyId, 11);
    assert.equal(body.metadata.apiPlatform, 'anthropic');
    assert.deepEqual(body.metadata.apiKeys.map((key) => key.id), [11, 12]);
    assert.equal(body.metadata.modelRoutes, undefined);
    assert.ok(!JSON.stringify(body.metadata).includes('g1:k11/old-model'));

    const loader = await value.auth.loader(async () => body);
    const upstream = mockFetch(new Response('messages-ok'), new Response('responses-ok'));
    try {
      const messages = await loader.fetch(new Request(`${SITE}/add/v1/messages`, {
        method: 'POST',
        body: JSON.stringify({ model: 'g1:k11/shared-model', messages: [] })
      }));
      assert.equal(await messages.text(), 'messages-ok');
      const responses = await loader.fetch(new Request(`${SITE}/add/v1/responses`, {
        method: 'POST',
        body: JSON.stringify({ model: 'g2:k12/shared-model', input: 'x' })
      }));
      assert.equal(await responses.text(), 'responses-ok');
      assert.equal(upstream.calls[0].input.headers.get('authorization'), `Bearer ${MODEL_KEY}`);
      assert.equal(upstream.calls[1].input.headers.get('authorization'), `Bearer ${MODEL_KEY_TWO}`);
      assert.deepEqual(JSON.parse(await upstream.calls[0].input.text()), { model: 'shared-model', messages: [] });
      assert.deepEqual(JSON.parse(await upstream.calls[1].input.text()), { model: 'shared-model', input: 'x' });
    } finally { upstream.restore(); }
  } finally { q.restore(); }
});

test('removals sync the remaining usable key and replace an inactive explicit selection', async () => {
  const { value, saves } = await hooks();
  const oldKeys = savedKeyRecords([
    { id: 11, key: MODEL_KEY, platform: 'anthropic', groupId: 1, groupName: 'Group One', unlimited: true, remaining: 0 },
    { id: 12, key: MODEL_KEY_TWO, platform: 'openai', groupId: 2, groupName: 'Group Two', unlimited: true, remaining: 0 }
  ], 12);
  const auth = panelAuth({ key: MODEL_KEY_TWO }, {
    site: `${SITE}/remove`,
    apiKeyId: 12,
    apiPlatform: 'openai',
    apiKeys: oldKeys,
    modelRoutes: { 'g2:k12/gone': { id: 'gone', npm: '@ai-sdk/openai', keys: ['12'] } }
  });
  const q = mockFetch(
    keysPage([keyItem({ id: 11, key: MODEL_KEY })]),
    list([{ id: 'claude-only', name: 'Claude Only' }])
  );
  try {
    const models = await value.provider.models({}, { auth });
    assert.deepEqual(Object.keys(models), ['claude-only']);
    assert.equal(saves.length, 1);
    const body = saves[0].body;
    assert.equal(body.key, MODEL_KEY);
    assert.equal(body.metadata.apiKeyId, 11);
    assert.equal(body.metadata.apiPlatform, 'anthropic');
    assert.deepEqual(body.metadata.apiKeys.map((key) => key.id), [11]);
    assert.equal(body.metadata.modelRoutes, undefined);
  } finally { q.restore(); }
});

test('a successful empty key list clears keys, routes and model authorization', async () => {
  const { value, saves } = await hooks();
  const auth = panelAuth({ key: MODEL_KEY }, {
    site: `${SITE}/empty`,
    apiKeyId: 11,
    apiPlatform: 'anthropic',
    apiKeys: savedKeyRecords([{
      id: 11, key: MODEL_KEY, platform: 'anthropic', groupId: 1, groupName: 'Group One',
      unlimited: true, remaining: 0
    }], 11),
    modelRoutes: { 'g1:k11/claude-gone': { id: 'claude-gone', npm: '@ai-sdk/anthropic', keys: ['11'] } }
  });
  const q = mockFetch(keysPage([]));
  try {
    const models = await value.provider.models({}, { auth });
    assert.deepEqual(models, {});
    assert.equal(q.calls.length, 1);
    assert.equal(saves.length, 1);
    const body = saves[0].body;
    assert.equal(body.key, '');
    assert.deepEqual(body.metadata.apiKeys, []);
    assert.equal(body.metadata.apiKeyId, undefined);
    assert.equal(body.metadata.apiPlatform, undefined);
    assert.equal(body.metadata.modelRoutes, undefined);

    const loader = await value.auth.loader(async () => body);
    assert.equal(loader.apiKey, '');
    const response = await loader.fetch(`${SITE}/empty/v1/models`);
    assert.equal(response.status, 401);
    assert.equal(q.calls.length, 1);
  } finally { q.restore(); }
});

test('masked model keys keep cached keys while an explicitly unusable list clears', async () => {
  const cached = savedKeyRecords([{
    id: 11, key: MODEL_KEY, platform: 'anthropic', groupId: 1, groupName: 'Group One',
    unlimited: true, remaining: 0
  }], 11);
  const masked = panelAuth({ key: MODEL_KEY }, {
    site: `${SITE}/masked`, apiKeyId: 11, apiPlatform: 'anthropic', apiKeys: cached
  });
  const { value: maskedValue, saves: maskedSaves } = await hooks();
  let q = mockFetch(
    keysPage([keyItem({ id: 11, key: 'sk-synthetic-****masked' })]),
    list([{ id: 'cached-model', name: 'Cached Model' }])
  );
  try {
    const models = await maskedValue.provider.models({}, { auth: masked });
    assert.deepEqual(Object.keys(models), ['cached-model']);
    assert.equal(maskedSaves.length, 0);
    assert.equal(q.calls.length, 2);
    assert.equal(q.calls[1].init.headers.authorization, `Bearer ${MODEL_KEY}`);
  } finally { q.restore(); }

  const explicit = panelAuth({ key: MODEL_KEY }, {
    site: `${SITE}/explicit-empty`, apiKeyId: 11, apiPlatform: 'anthropic', apiKeys: cached
  });
  const { value: explicitValue, saves: explicitSaves } = await hooks();
  q = mockFetch(keysPage([keyItem({ id: 11, key: MODEL_KEY, status: 'inactive' })]));
  try {
    const models = await explicitValue.provider.models({}, { auth: explicit });
    assert.deepEqual(models, {});
    assert.equal(explicitSaves.length, 1);
    assert.deepEqual(explicitSaves[0].body.metadata.apiKeys, []);
    assert.equal(explicitSaves[0].body.key, '');
  } finally { q.restore(); }
});

test('partial or invalid key lists retain the cached snapshot without auth writes', async () => {
  const cached = savedKeyRecords([{
    id: 11, key: MODEL_KEY, platform: 'anthropic', groupId: 1, groupName: 'Group One',
    unlimited: true, remaining: 0
  }], 11);

  const maskedAuth = panelAuth({ key: MODEL_KEY }, {
    site: `${SITE}/partial-masked`, apiKeyId: 11, apiPlatform: 'anthropic', apiKeys: cached
  });
  const { value, saves } = await hooks();
  let q = mockFetch(
    keysPage([
      keyItem({ id: 11, key: MODEL_KEY }),
      keyItem({ id: 12, key: 'sk-synthetic-****masked', group: { id: 2, name: 'Group Two', platform: 'openai' } })
    ]),
    list([{ id: 'cached-model', name: 'Cached Model' }])
  );
  try {
    const models = await value.provider.models({}, { auth: maskedAuth });
    assert.deepEqual(Object.keys(models), ['cached-model']);
    assert.equal(saves.length, 0);
    assert.equal(q.calls.length, 2);
    assert.equal(q.calls[1].init.headers.authorization, `Bearer ${MODEL_KEY}`);
  } finally { q.restore(); }

  const invalidAuth = panelAuth({ key: MODEL_KEY }, {
    site: `${SITE}/partial-invalid`, apiKeyId: 11, apiPlatform: 'anthropic', apiKeys: cached
  });
  q = mockFetch(
    keysPage([keyItem({ id: '../bad', key: MODEL_KEY })]),
    list([{ id: 'cached-model', name: 'Cached Model' }])
  );
  try {
    const models = await value.provider.models({}, { auth: invalidAuth });
    assert.deepEqual(Object.keys(models), ['cached-model']);
    assert.equal(saves.length, 0);
    assert.equal(q.calls.length, 2);
  } finally { q.restore(); }

  const duplicateAuth = panelAuth({ key: MODEL_KEY }, {
    site: `${SITE}/partial-duplicate`, apiKeyId: 11, apiPlatform: 'anthropic', apiKeys: cached
  });
  q = mockFetch(
    keysPage([keyItem({ id: 11, key: MODEL_KEY }), keyItem({ id: 11, key: MODEL_KEY_TWO })]),
    list([{ id: 'cached-model', name: 'Cached Model' }])
  );
  try {
    const models = await value.provider.models({}, { auth: duplicateAuth });
    assert.deepEqual(Object.keys(models), ['cached-model']);
    assert.equal(saves.length, 0);
    assert.equal(q.calls.length, 2);
  } finally { q.restore(); }
});

test('a rotated refresh token is saved when the key list then fails', async () => {
  const { value, saves } = await hooks();
  const records = savedKeyRecords([{
    id: 11, key: MODEL_KEY, platform: 'anthropic', groupId: 1, groupName: 'Group One',
    unlimited: true, remaining: 0
  }], 11);
  const routes = { 'g1:k11/stable': { id: 'stable', npm: '@ai-sdk/anthropic', keys: ['11'] } };
  const auth = panelAuth({ key: MODEL_KEY }, {
    site: `${SITE}/rotate-fail`,
    apiKeyId: 11,
    apiPlatform: 'anthropic',
    apiKeys: records,
    modelRoutes: routes,
    expiresAt: PAST
  });
  const q = mockFetch(
    envelope({ access_token: NEW_ACCESS, refresh_token: NEW_REFRESH, expires_in: 3600, token_type: 'Bearer' }),
    rejection(500, { code: 1, message: 'keys unavailable' }),
    list([{ id: 'cached-model', name: 'Cached Model' }])
  );
  try {
    const models = await value.provider.models({}, { auth });
    assert.deepEqual(Object.keys(models), ['cached-model']);
    assert.equal(saves.length, 1);
    const body = saves[0].body;
    assert.equal(body.metadata.accessToken, NEW_ACCESS);
    assert.equal(body.metadata.refreshToken, NEW_REFRESH);
    assert.deepEqual(body.metadata.apiKeys.map((key) => key.id), [11]);
    assert.deepEqual(body.metadata.modelRoutes, routes);
    assert.equal(body.key, MODEL_KEY);
    assert.equal(q.calls.filter((call) => String(call.input).endsWith('/api/v1/auth/refresh')).length, 1);
    assert.equal(q.calls.filter((call) => String(call.input).includes('/api/v1/keys?')).length, 1);
  } finally { q.restore(); }
});

test('caps saved keys at 32 before discovery and keeps the active key inside that cap', async () => {
  const { value, saves } = await hooks();
  const items = Array.from({ length: 40 }, (_, index) => keyItem({
    id: index + 1,
    key: index === 39 ? 'sk-synthetic-cap-active' : `sk-synthetic-cap-${index + 1}`
  }));
  const auth = panelAuth({ key: 'sk-synthetic-cap-active' }, {
    site: `${SITE}/cap`,
    apiKeyId: 40,
    apiPlatform: 'anthropic',
    apiKeys: savedKeyRecords(items.slice(0, 32), 40)
  });
  const q = mockFetch(
    keysPage(items),
    ...Array.from({ length: 32 }, () => list([{ id: 'shared-model', name: 'Shared Model' }]))
  );
  try {
    const models = await value.provider.models({}, { auth });
    assert.equal(saves.length, 1);
    const body = saves[0].body;
    assert.equal(body.metadata.apiKeys.length, 32);
    assert.equal(body.metadata.apiKeys[0].id, 40);
    assert.ok(body.metadata.apiKeys.some((key) => key.id === 40));
    assert.equal(body.metadata.apiKeys.some((key) => key.id > 40), false);
    const modelCalls = q.calls.filter((call) => String(call.input).endsWith('/v1/models'));
    assert.equal(modelCalls.length, 32);
    const sent = modelCalls.map((call) => call.init.headers.authorization);
    assert.ok(sent.includes('Bearer sk-synthetic-cap-active'));
    assert.equal(sent.includes('Bearer sk-synthetic-cap-32'), false);
    assert.ok(Object.keys(models).length > 0);
  } finally { q.restore(); }
});

test('a confirmed key-list failure keeps cached usable keys without writing auth', async () => {
  const { value, saves } = await hooks();
  const auth = panelAuth({ key: MODEL_KEY }, {
    site: `${SITE}/failure`,
    apiKeyId: 11,
    apiPlatform: 'anthropic',
    apiKeys: savedKeyRecords([{
      id: 11, key: MODEL_KEY, platform: 'anthropic', groupId: 1, groupName: 'Group One',
      unlimited: true, remaining: 0
    }], 11)
  });
  const q = mockFetch(
    rejection(500, { code: 1, message: 'panel unavailable' }),
    list([{ id: 'cached-model', name: 'Cached Model' }])
  );
  try {
    const models = await value.provider.models({}, { auth });
    assert.deepEqual(Object.keys(models), ['cached-model']);
    assert.equal(saves.length, 0);
    assert.equal(q.calls.length, 2);
    assert.equal(String(q.calls[1].input), `${SITE}/failure/v1/models`);
    assert.equal(q.calls[1].init.headers.authorization, `Bearer ${MODEL_KEY}`);
  } finally { q.restore(); }
});

test('an unchanged authoritative key snapshot causes no auth write', async () => {
  const { value, saves } = await hooks();
  const records = savedKeyRecords([{
    id: 11, key: MODEL_KEY, platform: 'anthropic', groupId: 1, groupName: 'Group One',
    unlimited: true, remaining: 0
  }], 11);
  const auth = panelAuth({ key: MODEL_KEY }, {
    site: `${SITE}/unchanged`,
    apiKeyId: 11,
    apiPlatform: 'anthropic',
    apiKeys: records,
    modelRoutes: { 'g1:k11/stable': { id: 'stable', npm: '@ai-sdk/anthropic', keys: ['11'] } }
  });
  const q = mockFetch(
    keysPage([keyItem({ id: 11, key: MODEL_KEY, quota: 0, quota_used: 0 })]),
    list([{ id: 'stable-model', name: 'Stable Model' }])
  );
  try {
    const models = await value.provider.models({}, { auth });
    assert.deepEqual(Object.keys(models), ['stable-model']);
    assert.equal(saves.length, 0);
    assert.equal(q.calls.length, 2);
  } finally { q.restore(); }
});

test('refreshed credentials are saved without replacing an unchanged key snapshot', async () => {
  const { value, saves } = await hooks();
  const records = savedKeyRecords([{
    id: 11, key: MODEL_KEY, platform: 'anthropic', groupId: 1, groupName: 'Group One',
    unlimited: true, remaining: 0
  }], 11);
  const routes = { 'g1:k11/stable': { id: 'stable', npm: '@ai-sdk/anthropic', keys: ['11'] } };
  const auth = panelAuth({ key: MODEL_KEY }, {
    site: `${SITE}/refresh`,
    apiKeyId: 11,
    apiPlatform: 'anthropic',
    apiKeys: records,
    modelRoutes: routes,
    expiresAt: PAST
  });
  const q = mockFetch(
    envelope({ access_token: NEW_ACCESS, refresh_token: NEW_REFRESH, expires_in: 3600, token_type: 'Bearer' }),
    keysPage([keyItem({ id: 11, key: MODEL_KEY, quota: 0, quota_used: 0 })]),
    list([{ id: 'stable-model', name: 'Stable Model' }])
  );
  try {
    await value.provider.models({}, { auth });
    assert.equal(saves.length, 1);
    const body = saves[0].body;
    assert.equal(body.metadata.accessToken, NEW_ACCESS);
    assert.equal(body.metadata.refreshToken, NEW_REFRESH);
    assert.deepEqual(body.metadata.apiKeys.map((key) => key.id), [11]);
    assert.deepEqual(body.metadata.modelRoutes, routes);
    assert.equal(body.key, MODEL_KEY);
    assert.equal(q.calls.filter((call) => String(call.input).endsWith('/api/v1/auth/refresh')).length, 1);
  } finally { q.restore(); }
});

test('two identical accounts at different sites sync separately and write scoped bodies', async () => {
  const { value, saves } = await hooks();
  const authOne = panelAuth({ key: MODEL_KEY }, { site: `${SITE}/one`, email: EMAIL });
  const authTwo = panelAuth({ key: MODEL_KEY_TWO }, { site: `${SITE}/two`, email: EMAIL });
  const q = mockFetch(
    keysPage([keyItem({ id: 11, key: MODEL_KEY })]),
    list([{ id: 'one-model' }]),
    keysPage([keyItem({ id: 21, key: MODEL_KEY_TWO })]),
    list([{ id: 'two-model' }])
  );
  try {
    const one = await value.provider.models({}, { auth: authOne });
    const two = await value.provider.models({}, { auth: authTwo });
    assert.deepEqual(Object.keys(one), ['one-model']);
    assert.deepEqual(Object.keys(two), ['two-model']);
    assert.equal(saves.length, 2);
    assert.equal(saves[0].body.metadata.site, `${SITE}/one`);
    assert.deepEqual(saves[0].body.metadata.apiKeys.map((key) => key.id), [11]);
    assert.equal(saves[0].body.key, MODEL_KEY);
    assert.equal(saves[1].body.metadata.site, `${SITE}/two`);
    assert.deepEqual(saves[1].body.metadata.apiKeys.map((key) => key.id), [21]);
    assert.equal(saves[1].body.key, MODEL_KEY_TWO);
    assert.equal(JSON.stringify(saves[0].body.metadata.apiKeys).includes(MODEL_KEY_TWO), false);
    assert.equal(JSON.stringify(saves[1].body.metadata.apiKeys).includes(MODEL_KEY), false);
  } finally { q.restore(); }
});

test('concurrent expired accounts share one renewal and one key snapshot write', async () => {
  const { value, saves } = await hooks();
  const records = savedKeyRecords([{
    id: 11, key: MODEL_KEY, platform: 'anthropic', groupId: 1, groupName: 'Group One',
    unlimited: true, remaining: 0
  }], 11);
  const auth = panelAuth({ key: MODEL_KEY }, {
    site: `${SITE}/concurrent`,
    apiKeyId: 11,
    apiPlatform: 'anthropic',
    apiKeys: records,
    expiresAt: PAST
  });
  const q = mockFetch(
    envelope({ access_token: NEW_ACCESS, refresh_token: NEW_REFRESH, expires_in: 3600, token_type: 'Bearer' }),
    keysPage([keyItem({ id: 11, key: MODEL_KEY })]),
    list([{ id: 'stable-model' }]),
    list([{ id: 'stable-model' }])
  );
  try {
    const [one, two] = await Promise.all([
      value.provider.models({}, { auth }),
      value.provider.models({}, { auth })
    ]);
    assert.deepEqual(Object.keys(one), ['stable-model']);
    assert.deepEqual(Object.keys(two), ['stable-model']);
    assert.equal(saves.length, 1);
    assert.equal(saves[0].body.metadata.accessToken, NEW_ACCESS);
    assert.equal(q.calls.filter((call) => String(call.input).endsWith('/api/v1/auth/refresh')).length, 1);
    assert.equal(q.calls.filter((call) => String(call.input).includes('/api/v1/keys?')).length, 1);
  } finally { q.restore(); }
});
