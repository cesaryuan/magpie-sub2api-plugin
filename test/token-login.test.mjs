import test from 'node:test';
import assert from 'node:assert/strict';
import * as pluginModule from '../index.mjs';
import { login, loginWithToken, parseBrowserTokenInput } from '../internal.mjs';

const SITE = 'https://turnstile-relay.example.test';
const EMAIL = 'user@example.test';
const USERNAME = 'demo-user';
const KEY_ONE = 'sk-synthetic-group-one-key';
const KEY_TWO = 'sk-synthetic-group-two-key';

function makeJwt(expSeconds) {
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const payload = Buffer.from(JSON.stringify({ sub: 7, exp: expSeconds })).toString('base64url');
  return `${header}.${payload}.synthetic-sig`;
}

function envelope(data, status = 200) {
  return new Response(JSON.stringify({ code: 0, data }), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function rejection(status, body) {
  return new Response(JSON.stringify(body), {
    status,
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

test('parseBrowserTokenInput requires both auth_token and refresh_token and strips wrapping console quotes', () => {
  const jwt = makeJwt(Math.floor(Date.now() / 1000) + 3600);
  const jsonPair = JSON.stringify({ auth_token: jwt, refresh_token: 'rt-synthetic-1' });

  // Plain JSON
  assert.deepEqual(parseBrowserTokenInput(jsonPair), {
    accessToken: jwt,
    refreshToken: 'rt-synthetic-1',
    singleToken: false,
  });
  // Single-quoted string output directly copied from browser DevTools console
  assert.deepEqual(parseBrowserTokenInput(`'${jsonPair}'`), {
    accessToken: jwt,
    refreshToken: 'rt-synthetic-1',
    singleToken: false,
  });
  // Double-quoted JSON string literal and single-quoted escaped JSON
  assert.deepEqual(parseBrowserTokenInput(JSON.stringify(jsonPair)), {
    accessToken: jwt,
    refreshToken: 'rt-synthetic-1',
    singleToken: false,
  });
  assert.deepEqual(parseBrowserTokenInput(`'${jsonPair.replace(/"/g, '\\"')}'`), {
    accessToken: jwt,
    refreshToken: 'rt-synthetic-1',
    singleToken: false,
  });
  // Smart quotes
  assert.deepEqual(parseBrowserTokenInput(`\u2018${jsonPair}\u2019`), {
    accessToken: jwt,
    refreshToken: 'rt-synthetic-1',
    singleToken: false,
  });

  const fullEnvelope = JSON.stringify({ code: 0, message: 'success', data: { access_token: jwt, refresh_token: 'rt-synthetic-2' } });
  assert.deepEqual(parseBrowserTokenInput(fullEnvelope), {
    accessToken: jwt,
    refreshToken: 'rt-synthetic-2',
    singleToken: false,
  });

  // Single auth_token (bare, quoted, Bearer, or JSON missing refresh_token) and missing auth_token must be rejected
  for (const bad of [
    '',
    '   ',
    'null',
    "'null'",
    'undefined',
    'has spaces inside',
    '{}',
    '{"foo":"bar"}',
    jwt,
    `'${jwt}'`,
    `Authorization: Bearer ${jwt}`,
    `Bearer "${jwt}"`,
    JSON.stringify({ auth_token: jwt }),
    `'${JSON.stringify({ auth_token: jwt, refresh_token: null })}'`,
    JSON.stringify({ refresh_token: 'rt-only' }),
  ]) {
    assert.throws(() => parseBrowserTokenInput(bad), (err) => {
      assert.equal(err.code, 'invalid_input');
      if (bad.trim()) assert.ok(!err.message.includes(bad.trim()));
      return true;
    });
  }
});

test('login classifies Turnstile and login-agreement 400 rejections clearly', async () => {
  const q1 = mockFetch(() => rejection(400, { code: 400, message: 'Turnstile verification required' }));
  try {
    await assert.rejects(login(SITE, EMAIL, 'secret-pass', { fetchImpl: globalThis.fetch }), (err) => {
      assert.equal(err.code, 'captcha_required');
      assert.match(err.message, /Turnstile/i);
      return true;
    });
  } finally {
    q1.restore();
  }

  const q2 = mockFetch(() => rejection(400, { code: 400, reason: 'LOGIN_AGREEMENT_REQUIRED', message: 'Please accept terms' }));
  try {
    await assert.rejects(login(SITE, EMAIL, 'secret-pass', { fetchImpl: globalThis.fetch }), (err) => {
      assert.equal(err.code, 'agreement_required');
      assert.match(err.message, /agreement/i);
      return true;
    });
  } finally {
    q2.restore();
  }
});

test('loginWithToken authenticates via /auth/me, extracts JWT expiry, and refreshes on 401 with refresh_token', async () => {
  const exp = Math.floor(Date.now() / 1000) + 7200;
  const jwt = makeJwt(exp);
  const consoleOutput = `'${JSON.stringify({ auth_token: jwt, refresh_token: 'rt-initial' })}'`;

  const q1 = mockFetch((url, init) => {
    assert.equal(url, `${SITE}/api/v1/auth/me`);
    assert.equal(init.headers.authorization, `Bearer ${jwt}`);
    return envelope({ id: 7, email: EMAIL, username: USERNAME, balance: 12.5 });
  });
  try {
    const auth = await loginWithToken(`${SITE}/`, consoleOutput, { fetchImpl: globalThis.fetch });
    assert.equal(auth.type, 'api');
    assert.equal(auth.metadata.site, SITE);
    assert.equal(auth.metadata.email, EMAIL);
    assert.equal(auth.metadata.username, USERNAME);
    assert.equal(auth.metadata.accessToken, jwt);
    assert.equal(auth.metadata.expiresAt, exp * 1000);
    assert.equal(auth.metadata.password, undefined);
    assert.equal(auth.metadata.refreshToken, 'rt-initial');
  } finally {
    q1.restore();
  }

  // Expired auth_token with valid refresh_token: /auth/me 401 -> /auth/refresh -> /auth/me 200
  const freshJwt = makeJwt(exp + 3600);
  const expiredPayload = `'${JSON.stringify({ auth_token: 'expired-jwt', refresh_token: 'rt-valid-token' })}'`;
  const q2 = mockFetch((url, init) => {
    if (url.endsWith('/api/v1/auth/me') && init.headers.authorization === 'Bearer expired-jwt') {
      return rejection(401, { code: 401, message: 'UNAUTHORIZED' });
    }
    if (url.endsWith('/api/v1/auth/refresh')) {
      assert.deepEqual(JSON.parse(init.body), { refresh_token: 'rt-valid-token' });
      return envelope({ access_token: freshJwt, refresh_token: 'rt-rotated-token', expires_in: 3600 });
    }
    if (url.endsWith('/api/v1/auth/me') && init.headers.authorization === `Bearer ${freshJwt}`) {
      return envelope({ id: 9, email: EMAIL, username: USERNAME, balance: 3 });
    }
    throw new Error(`unexpected ${url}`);
  });
  try {
    const auth = await loginWithToken(SITE, expiredPayload, { fetchImpl: globalThis.fetch });
    assert.equal(auth.metadata.accessToken, freshJwt);
    assert.equal(auth.metadata.refreshToken, 'rt-rotated-token');
    assert.equal(auth.metadata.email, EMAIL);
  } finally {
    q2.restore();
  }
});

test('browser token auth method pulls all multi-group keys and keeps cached keys if token later expires', async () => {
  const jwt = makeJwt(Math.floor(Date.now() / 1000) + 3600);
  const tokenJson = `'${JSON.stringify({ auth_token: jwt, refresh_token: 'rt-keep' })}'`;
  const hooks = await pluginModule.default({ magpie: true });
  assert.equal(hooks.auth.methods.length, 2);
  const method = hooks.auth.methods[1];
  assert.equal(method.type, 'api');
  assert.equal(method.keyless, true);
  assert.deepEqual(method.prompts.map((p) => p.key), ['site', 'token', 'operation', 'protocol']);

  assert.equal((await method.ask({})).key, 'site');
  assert.equal((await method.ask({ site: SITE })).key, 'token');
  assert.equal((await method.ask({ site: SITE, token: tokenJson })).key, 'operation');
  assert.equal((await method.ask({ site: SITE, token: tokenJson, operation: 'use' })).key, 'protocol');
  assert.equal(await method.ask({ site: SITE, token: tokenJson, operation: 'use', protocol: 'auto' }), null);

  let failPanel = false;
  const q = mockFetch((url, init) => {
    if (url.endsWith('/api/v1/auth/me')) {
      if (failPanel) return rejection(401, { code: 401, message: 'TOKEN_EXPIRED' });
      return envelope({ id: 7, email: EMAIL, username: USERNAME, balance: 6 });
    }
    if (url.includes('/api/v1/keys')) {
      if (failPanel) return rejection(401, { code: 401, message: 'TOKEN_EXPIRED' });
      return envelope({
        items: [
          { id: 101, key: KEY_ONE, name: 'claude-key', status: 'active', quota: 0, quota_used: 0, group_id: 1, group: { id: 1, name: 'Claude', platform: 'anthropic' } },
          { id: 102, key: KEY_TWO, name: 'openai-key', status: 'active', quota: 0, quota_used: 0, group_id: 2, group: { id: 2, name: 'OpenAI', platform: 'openai' } },
        ],
        total: 2,
        page: 1,
        page_size: 100,
        pages: 1,
      });
    }
    if (url.endsWith('/v1/models')) {
      const auth = init.headers?.authorization;
      const items = auth === `Bearer ${KEY_ONE}`
        ? [{ id: 'claude-sonnet-4-5', name: 'Claude Sonnet 4.5' }]
        : [{ id: 'gpt-5.4', name: 'GPT-5.4' }, { id: 'gemini-3.1-flash-image', name: 'gemini-3.1-flash-image' }];
      return new Response(JSON.stringify({ object: 'list', data: items }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }
    if (url.endsWith('/api/v1/settings/public')) {
      return envelope({ site_name: 'CodeKey', site_logo: '' });
    }
    if (url === `${SITE}/` || url.endsWith('/favicon.ico')) {
      return new Response('', { status: 404 });
    }
    throw new Error(`unexpected ${url}`);
  });

  try {
    const res = await method.authorize({
      site: SITE,
      token: tokenJson,
      operation: 'use',
      protocol: 'auto',
    });
    assert.equal(res.type, 'success');
    assert.equal(res.key, KEY_ONE);
    assert.equal(res.metadata.apiKeys.length, 2);
    assert.equal(res.metadata.siteName, 'CodeKey');
    assert.equal(res.metadata.email, `${EMAIL} · CodeKey · ${SITE}`);
    assert.equal(res.metadata.refreshToken, 'rt-keep');
    assert.equal(res.metadata.password, undefined);

    // Even if panel token later expires (and no refresh token is stored), cached API keys still discover models!
    failPanel = true;
    const savedAuth = {
      type: 'api',
      key: res.key,
      metadata: { ...res.metadata, refreshToken: undefined, expiresAt: Date.now() - 1000 },
    };
    const models = await hooks.provider.models({}, { auth: savedAuth });
    assert.ok(models['claude-sonnet-4-5']);
    assert.ok(models['gpt-5.4']);
    assert.ok(models['gemini-3.1-flash-image']);
    assert.deepEqual(models['gemini-3.1-flash-image'].capabilities.output, { text: false, image: true });
  } finally {
    q.restore();
  }
});

test('browser token console snippets export valid JSON, clear local login state, and log a reassurance notice', async () => {
  const fs = await import('node:fs');
  const vm = await import('node:vm');
  const appSource = fs.readFileSync(new URL('../ui/app.js', import.meta.url), 'utf8');
  const snippets = [...appSource.matchAll(/tokenSnippet:\s*"((?:[^"\\]|\\.)*)"/g)]
    .map((match) => JSON.parse(`"${match[1]}"`));
  assert.equal(snippets.length, 2, 'expected zh and en tokenSnippet entries in ui/app.js');

  const jwt = makeJwt(Math.floor(Date.now() / 1000) + 3600);
  const runSnippet = (snippet, initialEntries) => {
    const store = new Map(Object.entries(initialEntries));
    const logs = { info: [], warn: [] };
    const ctx = vm.createContext({
      localStorage: {
        getItem: (k) => (store.has(k) ? store.get(k) : null),
        removeItem: (k) => { store.delete(k); },
      },
      console: {
        info: (...args) => logs.info.push(args.join(' ')),
        warn: (...args) => logs.warn.push(args.join(' ')),
      },
    });
    const output = vm.runInContext(snippet, ctx);
    return { output, store, logs };
  };

  for (const snippet of snippets) {
    // Signed-in state: returns parseable JSON, clears only auth keys, logs info notice
    const ok = runSnippet(snippet, {
      auth_token: jwt,
      refresh_token: 'rt_demo_123456',
      token_expires_at: String(Date.now() + 3_600_000),
      auth_user: JSON.stringify({ id: 1 }),
      theme: 'dark',
    });
    assert.equal(typeof ok.output, 'string');
    const parsed = parseBrowserTokenInput(ok.output);
    assert.equal(parsed.accessToken, jwt);
    assert.equal(parsed.refreshToken, 'rt_demo_123456');
    assert.equal(ok.store.has('auth_token'), false);
    assert.equal(ok.store.has('refresh_token'), false);
    assert.equal(ok.store.has('token_expires_at'), false);
    assert.equal(ok.store.has('auth_user'), false);
    assert.equal(ok.store.get('theme'), 'dark');
    assert.equal(ok.logs.info.length, 1);
    assert.equal(ok.logs.warn.length, 0);

    // Missing tokens: warns without clearing anything
    const missing = runSnippet(snippet, { auth_token: jwt, theme: 'dark' });
    assert.equal(missing.output, undefined);
    assert.equal(missing.store.get('auth_token'), jwt);
    assert.equal(missing.store.get('theme'), 'dark');
    assert.equal(missing.logs.warn.length, 1);
    assert.equal(missing.logs.info.length, 0);
  }
});
