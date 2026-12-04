import test from 'node:test';
import assert from 'node:assert/strict';
import * as pluginModule from '../index.mjs';

const SITE = 'https://models-error.example.test';
const KEY_A = 'sk-synthetic-models-key-a';
const KEY_B = 'sk-synthetic-models-key-b';

function mockFetch(handler) {
  const original = globalThis.fetch;
  globalThis.fetch = async (input, init = {}) => handler(input instanceof Request ? input.url : String(input), init);
  return { restore() { globalThis.fetch = original; } };
}

test('provider.models surfaces insufficient balance with HTTP 403 / 429 statuses without leaking raw secrets', async () => {
  const hooks = await pluginModule.default({});
  const auth = {
    type: 'api',
    key: KEY_A,
    metadata: {
      site: SITE,
      apiKeys: [
        { id: 1, key: KEY_A, platform: 'deepseek', groupId: 1, groupName: 'DeepSeek', unlimited: true, remaining: 0, active: true },
        { id: 2, key: KEY_B, platform: 'openai', groupId: 2, groupName: 'OpenAI', unlimited: true, remaining: 0 },
      ],
    },
  };

  const q = mockFetch((_url, init) => {
    const bearer = init.headers?.authorization;
    if (bearer === `Bearer ${KEY_A}`) {
      return new Response(JSON.stringify({ code: 403, message: 'Insufficient account balance SECRET_LEAK_A' }), {
        status: 403,
        headers: { 'content-type': 'application/json' },
      });
    }
    return new Response(JSON.stringify({ error: { message: 'Insufficient account balance SECRET_LEAK_B', type: 'insufficient_quota' } }), {
      status: 429,
      headers: { 'content-type': 'application/json' },
    });
  });

  try {
    await assert.rejects(hooks.provider.models({}, { auth }), (error) => {
      assert.equal(error.message, 'Sub2API 模型列表读取失败：账户余额不足（HTTP 403 / 429）');
      assert.ok(!error.message.includes('SECRET_LEAK'));
      assert.ok(!error.message.includes(KEY_A));
      assert.ok(!error.message.includes(KEY_B));
      return true;
    });
  } finally {
    q.restore();
  }
});

test('provider.models surfaces 401, 403, 429, 404, 500 and still succeeds if another key works', async () => {
  const hooks = await pluginModule.default({});
  const singleAuth = { type: 'api', key: KEY_A, metadata: { site: SITE } };

  const cases = [
    [401, { code: 401, message: 'Unauthorized' }, /API Key 无效或已过期（HTTP 401）/],
    [403, { code: 403, message: 'Forbidden' }, /访问被拒绝（HTTP 403）/],
    [429, { code: 429, message: 'Rate limit exceeded' }, /请求受限或触发限流（HTTP 429）/],
    [404, { code: 404, message: 'Not Found' }, /站点不支持 \/v1\/models（HTTP 404）/],
    [502, { code: 502, message: 'Bad Gateway' }, /服务端错误（HTTP 502）/],
  ];

  for (const [status, body, pattern] of cases) {
    const q = mockFetch(() => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }));
    try {
      await assert.rejects(hooks.provider.models({}, { auth: singleAuth }), (error) => {
        assert.match(error.message, pattern);
        assert.ok(!error.message.includes(KEY_A));
        return true;
      });
    } finally {
      q.restore();
    }
  }

  // Partial success: key A fails with 403, key B returns models -> succeeds
  const multiAuth = {
    type: 'api',
    key: KEY_A,
    metadata: {
      site: SITE,
      apiKeys: [
        { id: 1, key: KEY_A, platform: 'deepseek', groupId: 1, unlimited: true, remaining: 0, active: true },
        { id: 2, key: KEY_B, platform: 'openai', groupId: 2, unlimited: true, remaining: 0 },
      ],
    },
  };
  const qPartial = mockFetch((_url, init) => {
    if (init.headers?.authorization === `Bearer ${KEY_A}`) {
      return new Response(JSON.stringify({ code: 403, message: 'Insufficient account balance' }), {
        status: 403,
        headers: { 'content-type': 'application/json' },
      });
    }
    return new Response(JSON.stringify({ object: 'list', data: [{ id: 'gpt-5.4', name: 'GPT-5.4' }] }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  });
  try {
    const models = await hooks.provider.models({}, { auth: multiAuth });
    assert.ok(models['gpt-5.4']);
  } finally {
    qPartial.restore();
  }
});
