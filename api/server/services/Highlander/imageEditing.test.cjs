const assert = require('node:assert/strict');
const { test, mock } = require('node:test');
const {
  EDITOR_MODEL,
  EDITOR_MODELS,
  getEditorModel,
  MAX_IMAGE_BYTES,
  configureImageEditing,
  hasImageEditing,
  requestImageEdit,
} = require('./imageEditing');

const spec = 'highlander-general';
const endpoint = 'HIGHLANDER';
const config = { modelSpecs: { list: [{ name: spec, preset: { endpoint } }] } };
const active = { HIGHLANDER_IMAGE_EDITING: 'true', OPENROUTER_KEY: 'test' };
const reference = { mimeType: 'image/png', data: 'AQID' };
const image = 'data:image/png;base64,AQID';

test('only the configured Images preset is enabled and only with explicit opt-in and a key', () => {
  for (const [ep, mode, app, env] of [
    ['groq', spec, config, active],
    [endpoint, 'highlander-pro', config, active],
    [endpoint, spec, {}, active],
    [endpoint, spec, config, {}],
    [endpoint, spec, config, { ...active, OPENROUTER_KEY: ' ' }],
  ]) {
    const req = { body: { files: [{ type: 'image/jpeg' }] } };
    assert.equal(configureImageEditing(req, ep, mode, app, env), false);
    assert.equal(hasImageEditing(req), false);
  }
  const pdf = { config, body: { files: [{ type: 'application/pdf' }] } };
  assert.equal(configureImageEditing(pdf, endpoint, spec, config, active), false);
  const req = { config, body: { files: [{ type: 'image/jpeg' }] } };
  assert.equal(configureImageEditing(req, endpoint, spec, undefined, active), true);
  assert.equal(hasImageEditing(req), true);
  assert.equal(hasImageEditing({ ...req }), false);
});

test('requests a real image edit with original pixels, accepts the binary image response', async () => {
  const stub = mock.fn(async (url, options) => {
    assert.equal(url, 'https://openrouter.ai/api/v1/images');
    assert.equal(options.headers.Authorization, 'Bearer test');
    assert.equal(options.redirect, 'error');
    assert.deepEqual(JSON.parse(options.body), {
      model: EDITOR_MODEL,
      prompt: 'Cambiar solo la ropa.',
      n: 1,
      input_references: [{ type: 'image_url', image_url: { url: image } }],
    });
    return Response.json({
      data: [{ b64_json: 'AQID' }],
      usage: { prompt_tokens: 4, completion_tokens: 9 },
    });
  });
  assert.deepEqual(
    await requestImageEdit({
      key: 'test',
      prompt: 'Cambiar solo la ropa.',
      reference,
      fetchImpl: stub,
      env: {},
    }),
    { data: 'AQID', usage: { prompt_tokens: 4, completion_tokens: 9 }, model: EDITOR_MODEL },
  );
  assert.equal(stub.mock.callCount(), 1);
});

test('missing, invalid or oversized originals do not call the paid provider', async () => {
  const stub = mock.fn();
  for (const ref of [
    undefined,
    { ...reference, mimeType: 'text/html' },
    { ...reference, data: 'a'.repeat(MAX_IMAGE_BYTES * 2) },
  ]) {
    await assert.rejects(
      requestImageEdit({ reference: ref, fetchImpl: stub }),
      /invalid_reference/,
    );
  }
  assert.equal(stub.mock.callCount(), 0);
});

test('text-only and remote image responses are not accepted, and 402 does not retry', async () => {
  for (const message of [
    { content: 'Photo description' },
    { images: [{ image_url: { url: 'https://example.com/image.png' } }] },
  ]) {
    await assert.rejects(
      requestImageEdit({
        reference,
        fetchImpl: async () => Response.json({ data: [message] }),
      }),
      /missing_image/,
    );
  }
  const stub = mock.fn(async () => new Response('private provider error', { status: 402 }));
  await assert.rejects(requestImageEdit({ reference, fetchImpl: stub }), /provider_402/);
  assert.equal(stub.mock.callCount(), 1);
});

test('the chat tool uses the attached file and returns an image artifact once per turn', async () => {
  const { readFileSync } = require('node:fs');
  const { join } = require('node:path');
  const vm = require('node:vm');
  const req = { user: { id: 'test-user' }, body: { files: [{ type: 'image/png' }] } };
  assert.equal(configureImageEditing(req, endpoint, spec, config, active), true);
  const editor = mock.fn(async ({ reference: ref }) => {
    assert.equal(ref.mimeType, 'image/png');
    assert.equal(ref.data, 'AQID');
    return { data: 'BAUG' };
  });
  const formatPng = (buffer) => ({ png: () => ({ toBuffer: async () => buffer }) });
  const quiet = { debug() {}, error() {} };
  const dependencies = {
    path: require('node:path'),
    sharp: formatPng,
    uuid: { v4: () => 'output-id' },
    undici: {},
    '@google/genai': {},
    '@librechat/data-schemas': { logger: quiet },
    '@librechat/agents/langchain/tools': { tool: (run) => run },
    'librechat-data-provider': {
      ContentTypes: { TEXT: 'text', IMAGE_URL: 'image_url' },
      EImageOutputType: { PNG: 'png' },
    },
    '@librechat/api': { geminiToolkit: { gemini_image_gen: {} } },
    '~/server/services/Files/strategies': {
      getStrategyFunctions: () => ({
        async *getDownloadStream(_request, filepath) {
          assert.equal(filepath, '/test/photo.png');
          yield Buffer.from([1, 2, 3]);
        },
      }),
    },
    '~/models': {},
    '~/server/services/Highlander/demoImage': require('./demoImage'),
    '~/server/services/Highlander/demoVideo': require('./demoVideo'),
    '~/server/services/Highlander/imageEditing': {
      ...require('./imageEditing'),
      requestImageEdit: editor,
    },
    // Daily quota is covered by qa/imageEditQuota.node.cjs; here a slot is always granted.
    '~/server/services/Highlander/imageEditQuota': { claimImageEditSlot: async () => true },
    '~/server/services/Highlander/spendPause': { spendPaused: async () => false },
    // Saldo único: con costo 0 (por defecto) no descuenta; cubierto en qa/unifiedCredits.node.cjs.
    '~/server/services/Highlander/unifiedCharge': { chargeUnified: async () => ({ allowed: true, charged: 0 }) },
  };
  const moduleStub = { exports: {} };
  vm.runInNewContext(
    readFileSync(
      join(__dirname, '../../../app/clients/tools/structured/GeminiImageGen.js'),
      'utf8',
    ),
    { require: (id) => dependencies[id], module: moduleStub, Buffer, process: { env: active } },
  );
  const run = moduleStub.exports({
    req,
    isAgent: true,
    fileStrategy: 'local',
    imageFiles: [
      { file_id: 'photo-id', filepath: '/test/photo.png', type: 'image/png', user: 'test-user' },
      { file_id: 'other-user-photo', filepath: '/test/other.png', type: 'image/png', user: 'other' },
    ],
  });
  const [, missing] = await run({ prompt: 'Edita la foto', image_ids: ['not-attached'] });
  assert.equal(missing.content.length, 0);
  const [, denied] = await run({ prompt: 'Edita otra foto', image_ids: ['other-user-photo'] });
  assert.equal(denied.content.length, 0);
  assert.equal(editor.mock.callCount(), 0);
  const [, edited] = await run({ prompt: 'Edita la foto', image_ids: ['photo-id'] });
  assert.equal(edited.file_ids[0], 'output-id');
  assert.equal(edited.content[0].image_url.url, 'data:image/png;base64,BAUG');
  await run({ prompt: 'Intenta de nuevo', image_ids: ['photo-id'] });
  assert.equal(editor.mock.callCount(), 1);
});

test('three server-selected tiers use the image API; invalid tier fails before billing', async () => {
  assert.equal(getEditorModel({}), EDITOR_MODELS.economic);
  for (const [tier, model] of Object.entries(EDITOR_MODELS)) {
    const stub = mock.fn(async (_url, options) => {
      assert.equal(JSON.parse(options.body).model, model);
      return Response.json({ data: [{ b64_json: 'AQID' }], usage: { cost: 0.05 } });
    });
    const result = await requestImageEdit({
      key: 'test', prompt: 'Editar ropa', reference,
      env: { HIGHLANDER_IMAGE_TIER: tier }, fetchImpl: stub,
    });
    assert.equal(result.model, model);
    assert.equal(result.usage.cost, 0.05);
    assert.equal(stub.mock.callCount(), 1);
  }
  const stub = mock.fn();
  for (const tier of ['constructor', 'unknown']) {
    await assert.rejects(requestImageEdit({
      reference, env: { HIGHLANDER_IMAGE_TIER: tier }, fetchImpl: stub,
    }), /invalid_editor_tier/);
  }
  assert.equal(stub.mock.callCount(), 0);
});
