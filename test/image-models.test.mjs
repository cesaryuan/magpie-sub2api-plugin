import test from 'node:test';
import assert from 'node:assert/strict';
import * as pluginModule from '../index.mjs';
import { _internal as pluginInternals } from '../index.mjs';
import { catalogFromSources, isImageOnlyModel } from '../models.mjs';

const SITE = 'https://relay.example.test';
const KEY_ANTHROPIC = 'sk-synthetic-anthropic-key';
const KEY_OPENAI = 'sk-synthetic-openai-key';
const PNG_BYTES = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52]);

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

test('isImageOnlyModel identifies OpenAI/Gemini/relay image models and excludes video or utility models', () => {
  for (const id of [
    'gpt-image-1', 'gpt-image-2', 'gpt-image-2.5-flare', 'gpt-image-2.6-sunburst',
    'chatgpt-image-latest', 'dall-e-3', 'imagen-4.0', 'flux-pro', 'seedream-3.0',
    'qwen-image-plus', 'cogview-4', 'sdxl-turbo', 'z-image', 'z-image-turbo',
    'gemini-3.1-flash-image', 'gemini-3.1-flash-image-2k', 'gemini-3.0-pro-image-4k',
    'gemini-3-pro-image-preview-az', 'gemini-nano-banana-2.1', 'gemini-nano-banana-2.1-az',
  ]) {
    assert.equal(isImageOnlyModel({ id }), true, `expected ${id} to be image-only`);
  }
  assert.equal(isImageOnlyModel({ id: 'jimeng-4.0', output_modalities: ['image'] }), true);
  assert.equal(isImageOnlyModel({ id: 'custom-draw', modalities: { output: ['image'] } }), true);
  assert.equal(isImageOnlyModel({ id: 'custom-type', type: 'image_generation' }), true);

  for (const item of [
    { id: 'gpt-5.4' },
    { id: 'claude-sonnet-4-5' },
    { id: 'gemini-2.5-pro' },
    { id: 'sora-2' },
    { id: 'grok-imagine-video' },
    { id: 'wanx2.1-t2v' },
    { id: 'wan2.5-i2v' },
    { id: 'text-embedding-image-v1' },
    { id: 'gemini-deep-research-image' },
    { id: 'custom-multimodal', modalities: { output: ['text', 'image'] } },
  ]) {
    assert.equal(isImageOnlyModel(item), false, `expected ${item.id} NOT to be image-only`);
  }
});

test('catalogFromSources marks image models as openai-compatible image-only so Magpie lists them under Image models', () => {
  const { models, routes } = catalogFromSources([
    {
      npm: '@ai-sdk/openai',
      keyId: 22,
      groupId: 2,
      groupName: 'OpenAI',
      items: [
        { id: 'gpt-5.4', name: 'GPT-5.4' },
        { id: 'gpt-image-2', name: 'gpt-image-2' },
        { id: 'gpt-image-2.5-flare', name: 'gpt-image-2.5-flare' },
        { id: 'jimeng-4.0', output_modalities: ['image'] },
      ],
    },
  ], { apiUrl: `${SITE}/v1` });

  assert.equal(models['gpt-5.4'].api.npm, '@ai-sdk/openai');
  assert.deepEqual(models['gpt-5.4'].capabilities.output, { text: true });
  assert.equal(models['gpt-5.4'].reasoning, true);

  for (const id of ['gpt-image-2', 'gpt-image-2.5-flare', 'jimeng-4.0']) {
    const m = models[id];
    assert.equal(m.api.npm, '@ai-sdk/openai-compatible', `${id} must use @ai-sdk/openai-compatible`);
    assert.deepEqual(m.capabilities.output, { text: false, image: true });
    assert.deepEqual(m.capabilities.input, { text: true, image: true });
    assert.equal(m.capabilities.toolcall, false);
    assert.equal(m.capabilities.reasoning, false);
    assert.equal(m.tool_call, false);
    assert.equal(m.reasoning, false);
    assert.equal(routes[`g2:k22/${id}`].npm, '@ai-sdk/openai-compatible');
    assert.equal(routes[`g2:k22/${id}`].imageOnly, true);
  }
});

test('loader routes /v1/images/generations JSON and /v1/images/edits multipart with binary PNG intact', async () => {
  const hooks = await pluginModule.default({});
  const auth = {
    type: 'api',
    key: KEY_ANTHROPIC,
    metadata: {
      site: SITE,
      protocol: 'auto',
      apiKeyId: 11,
      apiKeys: [
        { id: 11, key: KEY_ANTHROPIC, platform: 'anthropic', groupId: 1, groupName: 'Claude', unlimited: true, remaining: 0, active: true },
        { id: 22, key: KEY_OPENAI, platform: 'openai', groupId: 2, groupName: 'OpenAI', unlimited: true, remaining: 0 },
      ],
      modelRoutes: {
        'g2:k22/gpt-image-2': { id: 'gpt-image-2', npm: '@ai-sdk/openai-compatible', keys: ['22'], imageOnly: true },
        'g2:k22/gemini-3.1-flash-image': { id: 'gemini-3.1-flash-image', npm: '@ai-sdk/openai-compatible', keys: ['22'], imageOnly: true },
      },
    },
  };
  const loader = await hooks.auth.loader(async () => auth);

  const received = [];
  const q = mockFetch(async (req) => {
    const body = new Uint8Array(await req.clone().arrayBuffer());
    received.push({ url: req.url, auth: req.headers.get('authorization'), ct: req.headers.get('content-type'), body });
    return new Response(JSON.stringify({ data: [{ b64_json: 'ok' }] }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  });

  try {
    const genRes = await loader.fetch(new Request(`${SITE}/v1/images/generations`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ model: 'g2:k22/gpt-image-2', prompt: 'a magpie' }),
    }));
    assert.equal(genRes.status, 200);
    assert.equal(received[0].auth, `Bearer ${KEY_OPENAI}`);
    assert.deepEqual(JSON.parse(new TextDecoder().decode(received[0].body)), {
      model: 'gpt-image-2',
      prompt: 'a magpie',
    });

    const boundary = '----MagpieBoundary1234';
    const enc = new TextEncoder();
    const partModel = enc.encode(
      `--${boundary}\r\nContent-Disposition: form-data; name="model"\r\n\r\ng2:k22/gpt-image-2\r\n` +
      `--${boundary}\r\nContent-Disposition: form-data; name="prompt"\r\n\r\nmake it blue\r\n` +
      `--${boundary}\r\nContent-Disposition: form-data; name="image"; filename="image0.png"\r\nContent-Type: image/png\r\n\r\n`
    );
    const tail = enc.encode(`\r\n--${boundary}--\r\n`);
    const multipartBody = new Uint8Array(partModel.byteLength + PNG_BYTES.byteLength + tail.byteLength);
    multipartBody.set(partModel, 0);
    multipartBody.set(PNG_BYTES, partModel.byteLength);
    multipartBody.set(tail, partModel.byteLength + PNG_BYTES.byteLength);

    const editRes = await loader.fetch(new Request(`${SITE}/v1/images/edits`, {
      method: 'POST',
      headers: { 'content-type': `multipart/form-data; boundary=${boundary}` },
      body: multipartBody,
    }));
    assert.equal(editRes.status, 200);
    assert.equal(received[1].auth, `Bearer ${KEY_OPENAI}`);
    assert.equal(received[1].ct, `multipart/form-data; boundary=${boundary}`);
    const span = pluginInternals.findMultipartModelSpan(received[1].body, boundary);
    assert.equal(span?.value, 'gpt-image-2');
    const pngOffset = received[1].body.byteLength - tail.byteLength - PNG_BYTES.byteLength;
    assert.deepEqual(received[1].body.subarray(pngOffset, pngOffset + PNG_BYTES.byteLength), PNG_BYTES);

    const chatDrawRes = await loader.fetch(new Request(`${SITE}/v1/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ model: 'g2:k22/gemini-3.1-flash-image', modalities: ['image', 'text'], messages: [{ role: 'user', content: 'draw a magpie' }] }),
    }));
    assert.equal(chatDrawRes.status, 200);
    assert.equal(received[2].auth, `Bearer ${KEY_OPENAI}`);
    assert.equal(JSON.parse(new TextDecoder().decode(received[2].body)).model, 'gemini-3.1-flash-image');

    const coldAuth = { ...auth, metadata: { ...auth.metadata, modelRoutes: undefined } };
    const coldLoader = await hooks.auth.loader(async () => coldAuth);
    const coldRes = await coldLoader.fetch(new Request(`${SITE}/v1/images/generations`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ model: 'gpt-image-2', prompt: 'cold' }),
    }));
    assert.equal(coldRes.status, 200);
    assert.equal(received[3].auth, `Bearer ${KEY_OPENAI}`);
  } finally {
    q.restore();
  }
});
