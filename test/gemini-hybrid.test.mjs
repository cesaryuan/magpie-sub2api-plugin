import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as pluginModule from '../index.mjs';
import { _internal as pluginInternals } from '../index.mjs';
import { applyNativeProviders, planNativeProviders } from '../native-providers.mjs';
import { createAccountSettings } from '../settings-accounts.mjs';

const SITE = 'https://relay.example.test';
const KEY_ANTHROPIC = 'sk-synthetic-anthropic-key';
const KEY_OPENAI = 'sk-synthetic-openai-key';
const KEY_GEMINI = 'sk-synthetic-gemini-key';
const KEY_ANTIGRAVITY = 'sk-synthetic-antigravity-key';
const KEY_GENERIC = 'sk-synthetic-generic-key';

function mockFetch(...queue) {
  const original = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (input, init = {}) => {
    calls.push({ input, init, url: input instanceof Request ? input.url : String(input) });
    if (!queue.length) throw new Error(`unexpected fetch: ${input instanceof Request ? input.url : input}`);
    const next = queue.shift();
    if (typeof next === 'function') return next(input, init, calls);
    if (next instanceof Error) throw next;
    return next;
  };
  return {
    calls,
    restore() { globalThis.fetch = original; },
  };
}

function modelList(items) {
  return new Response(JSON.stringify({ object: 'list', data: items }), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });
}

test('Gemini discovery follows opaque cursors and rejects incomplete catalogs', async (t) => {
  const auth = { type: 'api', key: KEY_GEMINI, metadata: { site: SITE, apiPlatform: 'gemini' } };
  const hooks = await pluginModule.default({}, { autoIcon: false });
  const cursor = 'next+/=&?';
  let repeat = false;
  t.mock.method(globalThis, 'fetch', async (input, init) => {
    const url = new URL(input);
    if (url.pathname === '/v1/models') return Response.json({}, { status: 404 });
    assert.equal(init.headers['x-goog-api-key'], KEY_GEMINI);
    if (!url.search) return Response.json({ models: [{ name: 'models/gemini-first' }], nextPageToken: cursor });
    assert.equal(url.searchParams.get('pageToken'), cursor);
    return Response.json({ models: [{ name: 'models/gemini-second' }], ...(repeat ? { nextPageToken: cursor } : {}) });
  });
  assert.deepEqual(Object.keys(await hooks.provider.models({}, { auth })), ['gemini-first', 'gemini-second']);
  repeat = true;
  await assert.rejects(hooks.provider.models({}, { auth }), /返回格式无效/);
});

test('protocolNpm and nativeProtocols support gemini, antigravity hybrid routing, explicit overrides, and safe unknown fallback', () => {
  const { protocolNpm, nativeProtocol, nativeProtocols } = pluginInternals;

  // Gemini / Google platform
  assert.equal(protocolNpm('auto', 'gemini'), '@ai-sdk/google');
  assert.equal(protocolNpm('auto', 'google'), '@ai-sdk/google');
  assert.equal(protocolNpm('auto', 'Gemini-Pro'), '@ai-sdk/google');
  assert.equal(protocolNpm('gemini', 'anthropic'), '@ai-sdk/google');

  // Antigravity hybrid platform routes by model family in auto mode
  assert.equal(protocolNpm('auto', 'antigravity', 'claude-sonnet-4-5'), '@ai-sdk/anthropic');
  assert.equal(protocolNpm('auto', 'antigravity', 'anthropic/claude-opus-4-6'), '@ai-sdk/anthropic');
  assert.equal(protocolNpm('auto', 'antigravity', 'gemini-2.5-pro'), '@ai-sdk/google');
  assert.equal(protocolNpm('auto', 'antigravity', 'google/gemini-3-flash'), '@ai-sdk/google');
  assert.equal(protocolNpm('auto', 'antigravity', 'gpt-4o'), '@ai-sdk/openai-compatible');
  assert.equal(protocolNpm('auto', 'antigravity'), '@ai-sdk/openai-compatible');

  // Explicit protocol override always wins over hybrid platform
  assert.equal(protocolNpm('chat', 'antigravity', 'claude-sonnet-4-5'), '@ai-sdk/openai-compatible');
  assert.equal(protocolNpm('messages', 'antigravity', 'gemini-2.5-pro'), '@ai-sdk/anthropic');
  assert.equal(protocolNpm('gemini', 'antigravity', 'claude-sonnet-4-5'), '@ai-sdk/google');

  // Unknown or empty platform never guesses by model name
  assert.equal(protocolNpm('auto', '', 'claude-sonnet-4-5'), '@ai-sdk/openai-compatible');
  assert.equal(protocolNpm('auto', '', 'gemini-2.5-pro'), '@ai-sdk/openai-compatible');
  assert.equal(protocolNpm('auto', 'custom-aggregator', 'claude-sonnet-4-5'), '@ai-sdk/openai-compatible');
  assert.equal(protocolNpm('auto', 'custom-aggregator', 'gemini-2.5-pro'), '@ai-sdk/openai-compatible');

  // Native protocols mapping
  const autoAuth = { metadata: { protocol: 'auto' } };
  assert.deepEqual(nativeProtocols(autoAuth, { platform: 'gemini' }), ['gemini']);
  assert.equal(nativeProtocol(autoAuth, { platform: 'gemini' }), 'gemini');
  assert.deepEqual(nativeProtocols(autoAuth, { platform: 'antigravity' }), ['anthropic', 'gemini']);
  assert.equal(nativeProtocol(autoAuth, { platform: 'antigravity' }), 'anthropic');
  assert.deepEqual(nativeProtocols(autoAuth, { platform: '' }), ['chat']);
  assert.deepEqual(nativeProtocols({ metadata: { protocol: 'gemini' } }, { platform: 'antigravity' }), ['gemini']);
  assert.deepEqual(nativeProtocols({ metadata: { protocol: 'chat' } }, { platform: 'antigravity' }), ['chat']);
});

test('Gemini URL helpers detect, decode, encode, and reject traversal safely', () => {
  const { protocolFromUrl, parseGeminiUrl, encodeGeminiModelPath } = pluginInternals;

  assert.equal(protocolFromUrl(`${SITE}/v1/models/gemini-2.5-pro:streamGenerateContent?alt=sse`), '@ai-sdk/google');
  assert.equal(protocolFromUrl(`${SITE}/v1beta/models/gemini-2.5-pro:generateContent`), '@ai-sdk/google');
  assert.equal(protocolFromUrl(`${SITE}/tenant/v1beta/models/g3%3Ak33/gemini-2.5-pro:countTokens`), '@ai-sdk/google');

  assert.deepEqual(parseGeminiUrl(`${SITE}/v1/models/g3%3Ak33/gemini-2.5-pro:streamGenerateContent?alt=sse`), {
    prefix: '/v1',
    modelId: 'g3:k33/gemini-2.5-pro',
    action: 'streamGenerateContent',
  });
  assert.deepEqual(parseGeminiUrl(`${SITE}/v1beta/models/g3%3Ak33/google/gemini-2.5-pro:generateContent`), {
    prefix: '/v1beta',
    modelId: 'g3:k33/google/gemini-2.5-pro',
    action: 'generateContent',
  });
  assert.deepEqual(parseGeminiUrl(`${SITE}/v1/models/gemini-2.5-pro%40sub2api%3Ag3%3Ak33:generateContent`), {
    prefix: '/v1',
    modelId: 'gemini-2.5-pro@sub2api:g3:k33',
    action: 'generateContent',
  });

  // Path traversal / invalid segments rejected
  assert.equal(parseGeminiUrl(`${SITE}/v1/models/..%2Fsecret:generateContent`), null);
  assert.equal(parseGeminiUrl(`${SITE}/v1/models/g3/../secret:generateContent`), null);
  assert.equal(parseGeminiUrl(`${SITE}/v1/models/a%2Fb:generateContent`), null);
  assert.equal(encodeGeminiModelPath('models/gemini-2.5-pro'), 'gemini-2.5-pro');
  assert.equal(encodeGeminiModelPath('google/gemini-2.5-pro'), 'google/gemini-2.5-pro');
  assert.equal(encodeGeminiModelPath('../secret'), null);
});

test('plugin mode discovers Gemini models with /v1beta + @ai-sdk/google and rewrites Magpie /v1 requests to /v1beta with x-goog-api-key', async () => {
  const hooks = await pluginModule.default({});
  const auth = {
    type: 'api',
    key: KEY_GEMINI,
    metadata: {
      site: `${SITE}/tenant`,
      protocol: 'auto',
      apiKeyId: 33,
      apiKeys: [
        { id: 33, key: KEY_GEMINI, platform: 'gemini', groupId: 3, groupName: 'Gemini Native', unlimited: true, remaining: 0, active: true },
      ],
    },
  };

  const q = mockFetch(
    modelList([
      { id: 'gemini-2.5-pro', name: 'Gemini 2.5 Pro' },
      { id: 'gemini-3.1-flash-image', name: 'Gemini Image' },
    ]),
    new Response('data: {"candidates":[]}\n\n', { status: 200, headers: { 'content-type': 'text/event-stream' } }),
    new Response(JSON.stringify({ data: [{ b64_json: 'ok' }] }), { status: 200, headers: { 'content-type': 'application/json' } }),
  );
  try {
    const models = await hooks.provider.models({}, { auth });
    assert.equal(models['gemini-2.5-pro'].api.npm, '@ai-sdk/google');
    assert.equal(models['gemini-2.5-pro'].api.url, `${SITE}/tenant/v1beta`);
    assert.equal(models['gemini-2.5-pro'].api.id, 'g3:k33/gemini-2.5-pro');

    // Gemini generateContent image model keeps @ai-sdk/google + /v1beta for Magpie pluginDrawsGemini
    assert.equal(models['gemini-3.1-flash-image'].api.npm, '@ai-sdk/google');
    assert.equal(models['gemini-3.1-flash-image'].api.url, `${SITE}/tenant/v1beta`);
    assert.deepEqual(models['gemini-3.1-flash-image'].capabilities.output, { text: false, image: true });

    const loader = await hooks.auth.loader(async () => auth);

    // Magpie's pluginFetch sends under loader.baseURL (/v1) with GeminiModelPath-encoded namespaced id
    const payload = JSON.stringify({ contents: [{ role: 'user', parts: [{ text: 'hi' }] }] });
    const res = await loader.fetch(`${SITE}/tenant/v1/models/g3%3Ak33/gemini-2.5-pro:streamGenerateContent?alt=sse`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer wrong' },
      body: payload,
    });
    assert.equal(res.status, 200);
    const sent = q.calls[1].input;
    assert.equal(sent.url, `${SITE}/tenant/v1beta/models/gemini-2.5-pro:streamGenerateContent?alt=sse`);
    assert.equal(sent.headers.get('x-goog-api-key'), KEY_GEMINI);
    assert.equal(sent.headers.get('authorization'), null);
    assert.equal(await sent.text(), payload);

    // Gemini image model draws via Magpie drawCodeAssist on :streamGenerateContent?alt=sse with x-goog-api-key
    const drawPayload = JSON.stringify({
      contents: [{ role: 'user', parts: [{ text: 'cat' }] }],
      generationConfig: { responseModalities: ['TEXT', 'IMAGE'] },
    });
    const imgRes = await loader.fetch(`${SITE}/tenant/v1/models/g3%3Ak33/gemini-3.1-flash-image:streamGenerateContent?alt=sse`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: drawPayload,
    });
    assert.equal(imgRes.status, 200);
    assert.equal(q.calls[2].input.url, `${SITE}/tenant/v1beta/models/gemini-3.1-flash-image:streamGenerateContent?alt=sse`);
    assert.equal(q.calls[2].input.headers.get('x-goog-api-key'), KEY_GEMINI);
    assert.equal(q.calls[2].input.headers.get('authorization'), null);
    assert.equal(await q.calls[2].input.text(), drawPayload);

    // Site prefix and protocol mismatch guards remain enforced
    const wrongPrefix = await loader.fetch(`${SITE}/v1beta/models/gemini-2.5-pro:generateContent`, {
      method: 'POST',
      body: payload,
    });
    assert.equal(wrongPrefix.status, 403);

    const wrongProto = await loader.fetch(`${SITE}/tenant/v1/messages`, {
      method: 'POST',
      body: JSON.stringify({ model: 'g3:k33/gemini-2.5-pro', messages: [] }),
    });
    assert.equal(wrongProto.status, 404);
  } finally { q.restore(); }
});

test('plugin mode splits antigravity hybrid group by model family, handles cross-group Gemini collisions, and keeps unknown platform on chat', async () => {
  const hooks = await pluginModule.default({});
  const auth = {
    type: 'api',
    key: KEY_ANTIGRAVITY,
    metadata: {
      site: SITE,
      protocol: 'auto',
      apiKeyId: 44,
      apiKeys: [
        { id: 11, key: KEY_ANTHROPIC, platform: 'anthropic', groupId: 1, groupName: 'Claude Direct', unlimited: true, remaining: 0 },
        { id: 33, key: KEY_GEMINI, platform: 'gemini', groupId: 3, groupName: 'Gemini Direct', unlimited: true, remaining: 0 },
        { id: 44, key: KEY_ANTIGRAVITY, platform: 'antigravity', groupId: 4, groupName: 'Antigravity', unlimited: true, remaining: 0, active: true },
        { id: 55, key: KEY_GENERIC, platform: '', groupId: 5, groupName: 'Generic Chat', unlimited: true, remaining: 0 },
      ],
    },
  };

  const listsByAuth = new Map([
    [`Bearer ${KEY_ANTHROPIC}`, [{ id: 'claude-sonnet-4-5', name: 'Claude Sonnet 4.5' }]],
    [`Bearer ${KEY_GEMINI}`, [{ id: 'gemini-2.5-pro', name: 'Gemini 2.5 Pro' }]],
    [`Bearer ${KEY_ANTIGRAVITY}`, [
      { id: 'claude-sonnet-4-5', name: 'Claude Sonnet 4.5' },
      { id: 'gemini-2.5-pro', name: 'Gemini 2.5 Pro' },
      { id: 'gemini-3.1-flash-image', name: 'Gemini Image' },
      { id: 'custom-mix', name: 'Custom Mix' },
    ]],
    [`Bearer ${KEY_GENERIC}`, [
      { id: 'claude-generic', name: 'Claude Generic' },
      { id: 'gemini-generic', name: 'Gemini Generic' },
    ]],
  ]);
  const listResponder = (input, init) => {
    const authHeader = input instanceof Request ? input.headers.get('authorization') : init?.headers?.authorization;
    return modelList(listsByAuth.get(authHeader) ?? []);
  };
  const q = mockFetch(
    listResponder,
    listResponder,
    listResponder,
    listResponder,
    new Response('ag-claude-ok'),
    new Response('ag-gemini-ok'),
    new Response('direct-gemini-ok'),
    new Response('generic-chat-ok'),
  );

  try {
    const models = await hooks.provider.models({}, { auth });

    // Colliding claude-sonnet-4-5 across group 1 (anthropic) and group 4 (antigravity)
    assert.equal(models['g1:k11/claude-sonnet-4-5'].api.npm, '@ai-sdk/anthropic');
    assert.equal(models['g1:k11/claude-sonnet-4-5'].api.url, `${SITE}/v1`);
    assert.equal(models['g4:k44/claude-sonnet-4-5'].api.npm, '@ai-sdk/anthropic');
    assert.equal(models['g4:k44/claude-sonnet-4-5'].api.url, `${SITE}/v1`);

    // Colliding gemini-2.5-pro across group 3 (gemini) and group 4 (antigravity)
    assert.equal(models['g3:k33/gemini-2.5-pro'].api.npm, '@ai-sdk/google');
    assert.equal(models['g3:k33/gemini-2.5-pro'].api.url, `${SITE}/v1beta`);
    assert.equal(models['g4:k44/gemini-2.5-pro'].api.npm, '@ai-sdk/google');
    assert.equal(models['g4:k44/gemini-2.5-pro'].api.url, `${SITE}/v1beta`);

    // Gemini image models in antigravity stay on @ai-sdk/google + /v1beta; non-Claude/Gemini stay on openai-compatible
    assert.equal(models['gemini-3.1-flash-image'].api.npm, '@ai-sdk/google');
    assert.equal(models['gemini-3.1-flash-image'].api.url, `${SITE}/v1beta`);
    assert.equal(models['custom-mix'].api.npm, '@ai-sdk/openai-compatible');
    assert.equal(models['custom-mix'].api.url, `${SITE}/v1`);

    // Unknown/empty platform keeps Claude & Gemini on Chat Completions (no blind guessing)
    assert.equal(models['claude-generic'].api.npm, '@ai-sdk/openai-compatible');
    assert.equal(models['claude-generic'].api.url, `${SITE}/v1`);
    assert.equal(models['gemini-generic'].api.npm, '@ai-sdk/openai-compatible');
    assert.equal(models['gemini-generic'].api.url, `${SITE}/v1`);

    const loader = await hooks.auth.loader(async () => auth);

    // 1. Antigravity Claude via /v1/messages
    const r1 = await loader.fetch(`${SITE}/v1/messages`, {
      method: 'POST',
      body: JSON.stringify({ model: 'g4:k44/claude-sonnet-4-5', messages: [] }),
    });
    assert.equal(await r1.text(), 'ag-claude-ok');
    assert.equal(q.calls[4].input.headers.get('authorization'), `Bearer ${KEY_ANTIGRAVITY}`);
    assert.deepEqual(JSON.parse(await q.calls[4].input.text()), { model: 'claude-sonnet-4-5', messages: [] });

    // 2. Antigravity Gemini via /v1/models/... (rewritten to /v1beta)
    const r2 = await loader.fetch(`${SITE}/v1/models/g4%3Ak44/gemini-2.5-pro:streamGenerateContent?alt=sse`, {
      method: 'POST',
      body: JSON.stringify({ contents: [] }),
    });
    assert.equal(await r2.text(), 'ag-gemini-ok');
    assert.equal(q.calls[5].input.url, `${SITE}/v1beta/models/gemini-2.5-pro:streamGenerateContent?alt=sse`);
    assert.equal(q.calls[5].input.headers.get('x-goog-api-key'), KEY_ANTIGRAVITY);
    assert.equal(q.calls[5].input.headers.get('authorization'), null);

    // 3. Direct Gemini group via /v1beta/models/...
    const r3 = await loader.fetch(`${SITE}/v1beta/models/g3%3Ak33/gemini-2.5-pro:generateContent`, {
      method: 'POST',
      body: JSON.stringify({ contents: [] }),
    });
    assert.equal(await r3.text(), 'direct-gemini-ok');
    assert.equal(q.calls[6].input.url, `${SITE}/v1beta/models/gemini-2.5-pro:generateContent`);
    assert.equal(q.calls[6].input.headers.get('x-goog-api-key'), KEY_GEMINI);

    // 4. Generic empty-platform group uses Chat Completions
    const r4 = await loader.fetch(`${SITE}/v1/chat/completions`, {
      method: 'POST',
      body: JSON.stringify({ model: 'g5:k55/claude-generic', messages: [] }),
    });
    assert.equal(await r4.text(), 'generic-chat-ok');
    assert.equal(q.calls[7].input.headers.get('authorization'), `Bearer ${KEY_GENERIC}`);

    // 5. Protocol mismatch on antigravity (Claude on /v1/responses, Gemini on /v1/messages) rejected
    const bad1 = await loader.fetch(`${SITE}/v1/responses`, {
      method: 'POST',
      body: JSON.stringify({ model: 'g4:k44/claude-sonnet-4-5', input: 'x' }),
    });
    assert.equal(bad1.status, 404);
    const bad2 = await loader.fetch(`${SITE}/v1/messages`, {
      method: 'POST',
      body: JSON.stringify({ model: 'g4:k44/gemini-2.5-pro', messages: [] }),
    });
    assert.equal(bad2.status, 404);
  } finally { q.restore(); }
});

test('single-key antigravity account routes Claude and Gemini without cached modelRoutes', async () => {
  const hooks = await pluginModule.default({});
  const auth = {
    type: 'api',
    key: KEY_ANTIGRAVITY,
    metadata: {
      site: SITE,
      protocol: 'auto',
      apiKeyId: 44,
      apiKeys: [
        { id: 44, key: KEY_ANTIGRAVITY, platform: 'antigravity', groupId: 4, groupName: 'Antigravity', unlimited: true, remaining: 0, active: true },
      ],
    },
  };
  const loader = await hooks.auth.loader(async () => auth);
  const q = mockFetch(new Response('claude-ok'), new Response('gemini-ok'));
  try {
    const r1 = await loader.fetch(`${SITE}/v1/messages`, {
      method: 'POST',
      body: JSON.stringify({ model: 'claude-sonnet-4-5', messages: [] }),
    });
    assert.equal(await r1.text(), 'claude-ok');
    assert.equal(q.calls[0].input.headers.get('authorization'), `Bearer ${KEY_ANTIGRAVITY}`);

    const r2 = await loader.fetch(`${SITE}/v1/models/gemini-2.5-pro:streamGenerateContent?alt=sse`, {
      method: 'POST',
      body: JSON.stringify({ contents: [] }),
    });
    assert.equal(await r2.text(), 'gemini-ok');
    assert.equal(q.calls[1].input.url, `${SITE}/v1beta/models/gemini-2.5-pro:streamGenerateContent?alt=sse`);
    assert.equal(q.calls[1].input.headers.get('x-goog-api-key'), KEY_ANTIGRAVITY);
  } finally { q.restore(); }
});

test('native mode configures antigravity with both anthropic and gemini endpoints without single-protocol key lock', async (t) => {
  const configDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sub2api-hybrid-native-'));
  t.after(() => fs.rmSync(configDir, { recursive: true, force: true }));
  const file = path.join(configDir, 'providers.json');

  const agKey = {
    id: 44, name: 'ag-main', key: KEY_ANTIGRAVITY, groupId: 4, groupName: 'Antigravity',
    platform: 'antigravity', protocol: 'anthropic', protocols: ['anthropic', 'gemini'],
  };
  const openaiKey = {
    id: 22, name: 'oai-main', key: KEY_OPENAI, groupId: 2, groupName: 'OpenAI',
    platform: 'openai', protocol: 'responses',
  };
  const geminiKey = {
    id: 33, name: 'gem-main', key: KEY_GEMINI, groupId: 3, groupName: 'Gemini',
    platform: 'gemini', protocol: 'gemini',
  };

  // Group mode: antigravity card has anthropic + gemini, NO chat, NO keyProtocol lock
  const groupPlan = planNativeProviders({
    configDir, site: SITE, identity: 'user@example.test', name: 'Relay',
    keys: [agKey, geminiKey], mode: 'group', slotId: 'sub2api-relay', slotPinned: true,
  });
  applyNativeProviders(configDir, groupPlan);
  const groupSaved = JSON.parse(fs.readFileSync(file, 'utf8')).providers;
  assert.equal(groupSaved.length, 2);

  const agCard = groupSaved.find((p) => p.key === KEY_ANTIGRAVITY);
  assert.equal(agCard.anthropic, SITE);
  assert.equal(agCard.gemini, `${SITE}/v1beta`);
  assert.equal(agCard.chat, undefined);
  assert.equal(agCard.responses, undefined);
  assert.equal(agCard.baseAPI, 'anthropic');
  assert.equal(agCard.keyProtocol, undefined);

  const gemCard = groupSaved.find((p) => p.key === KEY_GEMINI);
  assert.equal(gemCard.gemini, `${SITE}/v1beta`);
  assert.equal(gemCard.anthropic, undefined);
  assert.equal(gemCard.baseAPI, 'gemini');
  assert.equal(gemCard.keyProtocol, undefined);

  // Site (merged) mode: single-protocol openai key stays locked to responses while antigravity key stays unlocked
  const sitePlan = planNativeProviders({
    configDir, site: SITE, identity: 'user@example.test', name: 'Relay',
    keys: [agKey, openaiKey], mode: 'site', exclusive: true, slotId: 'sub2api-relay', slotPinned: true,
    knownCards: groupPlan.nativeCards,
  });
  applyNativeProviders(configDir, sitePlan);
  const siteSaved = JSON.parse(fs.readFileSync(file, 'utf8')).providers;
  assert.equal(siteSaved.length, 1);
  const merged = siteSaved[0];
  assert.equal(merged.anthropic, SITE);
  assert.equal(merged.gemini, `${SITE}/v1beta`);
  assert.equal(merged.responses, `${SITE}/v1`);
  assert.equal(merged.chat, undefined);
  assert.equal(merged.key, KEY_ANTIGRAVITY);
  assert.equal(merged.keyProtocol, undefined);
  assert.equal(merged.keys.length, 1);
  assert.equal(merged.keys[0].key, KEY_OPENAI);
  assert.equal(merged.keys[0].protocol, 'responses');
});

test('createAccountSettings wires nativeProtocols for antigravity end-to-end', async (t) => {
  const configDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sub2api-hybrid-acct-'));
  t.after(() => fs.rmSync(configDir, { recursive: true, force: true }));
  const authFile = path.join(configDir, 'plugin-auth.json');
  const providersFile = path.join(configDir, 'providers.json');
  fs.writeFileSync(authFile, JSON.stringify({
    sub2api: {
      type: 'api',
      key: KEY_ANTIGRAVITY,
      metadata: { site: SITE, loginEmail: 'user@example.test', protocol: 'auto' },
    },
  }));

  const settings = createAccountSettings({
    input: {
      directory: configDir,
      client: {
        auth: {
          async set({ path: { id }, body }) {
            const data = JSON.parse(fs.readFileSync(authFile, 'utf8'));
            fs.writeFileSync(authFile, JSON.stringify({ ...data, [id]: body }));
          },
          async remove({ path: { id } }) {
            const data = JSON.parse(fs.readFileSync(authFile, 'utf8'));
            delete data[id];
            fs.writeFileSync(authFile, JSON.stringify(data));
          },
        },
      },
    },
    slots: [{ id: 'sub2api', name: 'Sub2API', site: '' }],
    async readKeys(auth) {
      return {
        auth,
        keys: [
          { id: 44, name: 'ag', key: KEY_ANTIGRAVITY, groupId: 4, groupName: 'Antigravity', platform: 'antigravity', usable: true },
        ],
      };
    },
    nativeProtocol: pluginInternals.nativeProtocol,
    nativeProtocols: pluginInternals.nativeProtocols,
    extractRawEmail: (auth) => auth.metadata.loginEmail,
    formatAccountLabel: (email, site) => `${email} · ${site}`,
    credentialsChanged: () => false,
    credentialUpdate: (a) => a,
  });

  const account = settings.list().accounts[0];
  const prepared = await settings.prepare({ account: account.id, mode: 'group' });
  await settings.apply(prepared);

  const saved = JSON.parse(fs.readFileSync(providersFile, 'utf8')).providers;
  assert.equal(saved.length, 1);
  assert.equal(saved[0].anthropic, SITE);
  assert.equal(saved[0].gemini, `${SITE}/v1beta`);
  assert.equal(saved[0].chat, undefined);
  assert.equal(saved[0].keyProtocol, undefined);
});
