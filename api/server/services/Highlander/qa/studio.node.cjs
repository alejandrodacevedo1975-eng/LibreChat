// STUDIO — prueba real local sin IA, con proveedores SIMULADOS (fetch falso). Ninguna llamada real.
// Ejecutar: node --test api/server/services/Highlander/qa/studio.node.cjs
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const demoImage = require('../demoImage');
const demoVideo = require('../demoVideo');
const autonomy = '../../../../../packages/api/src/highlander/autonomy';
const { createStudioQuota, parseCredits, studioCosts } = require(autonomy + '/studioQuota.mts');
const {
  validateTextRequest, buildTextPrompt, shapeText, createOpenAICompatibleTextProvider,
} = require(autonomy + '/studioText.mts');
const { createStudioService, detectImageMime } = require(autonomy + '/studioService.mts');

const id = '1234567890abcdef12345678';
const stranger = 'abcdefabcdefabcdefabcdef';
const env = {
  HIGHLANDER_DEMO_IMAGE_ENABLED: 'true', HIGHLANDER_DEMO_VIDEO_ENABLED: 'true', RAILWAY_VOLUME_MOUNT_PATH: '/data',
  HIGHLANDER_DEMO_IMAGE_KEY: 'test-only', OPENROUTER_KEY: 'test-only', HIGHLANDER_DEMO_USER_IDS: id,
};
const req = (user = id, tenant = 't') => ({ user: { id: user, tenantId: tenant }, body: {} });
const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const mp4 = Buffer.from([0, 0, 0, 12, 102, 116, 121, 112, 105, 115, 111, 109]);

async function tempDir(t, prefix) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), prefix));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  return dir;
}

function build(t, root, overrides = {}) {
  const calls = { image: 0, video: 0, text: 0 };
  const imageFetch = async (url, opts) => {
    calls.image++;
    assert.equal(url, 'https://openrouter.ai/api/v1/images');
    assert.equal(opts.redirect, 'error');
    return new Response(JSON.stringify({ data: [{ b64_json: png }] }));
  };
  const videoFetch = async (url, opts) => {
    if (opts.method === 'POST') { calls.video++; return new Response(JSON.stringify({ id: 'job-1', status: 'pending' })); }
    if (url.endsWith('/content?index=0')) return new Response(mp4);
    return new Response(JSON.stringify({ id: 'job-1', status: 'completed' }));
  };
  let imageSlots = overrides.imageSlots ?? 10;
  const videoDir = path.join(root, 'videos');
  const service = createStudioService({
    enabled: true, textEnabled: true, users: new Set([id, stranger]),
    quota: createStudioQuota({ root, dailyCredits: overrides.daily ?? 30, globalDailyCredits: overrides.global ?? 100 }),
    textProvider: overrides.textProvider ?? (async ({ system, user, maxTokens }) => {
      calls.text++;
      assert.match(system, /HIGHLANDER Historias/);
      assert.ok(maxTokens <= 2400);
      return { text: 'Título: La mesa del abuelo\n\nEra una noche de dominó... ' + user.length };
    }),
    image: {
      available: (r) => demoImage.isStudioImageAvailable(r, env),
      admit: (r, prompt) => demoImage.admitStudio(r, prompt, env),
      generate: ({ req: r, prompt }) => demoImage.generateDemoImage({
        req: r, prompt, env, fetchImpl: imageFetch, reserve: async () => imageSlots-- > 0, chargeOp: async () => ({ allowed: true, charged: 1 }),
      }),
    },
    video: {
      available: (r) => demoVideo.isStudioVideoAvailable(r, env),
      admit: (r, prompt) => demoVideo.admitStudio(r, prompt, env),
      submit: ({ req: r, prompt }) => demoVideo.submitDemoVideo({ req: r, prompt, env, dir: videoDir, fetchImpl: videoFetch, chargeOp: async () => ({ allowed: true, charged: 1 }) }),
      get: ({ req: r, id: job }) => demoVideo.getDemoVideo({ req: r, id: job, env, dir: videoDir, fetchImpl: videoFetch }),
    },
    ...overrides.service,
  });
  return { service, calls };
}

test('[SIMULADO] créditos diarios por usuario y bolsa global, atómicos y liberables solo antes de llamar', async (t) => {
  const root = await tempDir(t, 'studio-quota-');
  assert.equal(parseCredits(undefined), 0, 'apagado por defecto');
  assert.equal(parseCredits('-3'), 0);
  assert.equal(parseCredits('5000'), 1000);
  assert.equal(createStudioQuota({ root: null, dailyCredits: 10, globalDailyCredits: 10 }).usable, false);
  assert.equal(createStudioQuota({ root, dailyCredits: 0, globalDailyCredits: 10 }).usable, false);
  const quota = createStudioQuota({ root, dailyCredits: 6, globalDailyCredits: 8 });
  const claims = await Promise.all(Array.from({ length: 10 }, () => quota.claim('u1', null, 'text_short')));
  assert.equal(claims.filter(Boolean).length, 6);
  assert.equal(await quota.remaining('u1', null), 0);
  assert.equal(await quota.remaining('u1', 'otro-tenant'), 2, 'el tenant separa cuentas; la bolsa global limita');
  assert.ok(await quota.claim('u2', null, 'text_medium'));
  assert.equal(await quota.claim('u3', null, 'text_short'), null, 'bolsa global agotada');
  await claims.find(Boolean)();
  assert.equal(await quota.remaining('u1', null), 1);
  assert.equal(await quota.claim('u1', null, 'video'), null, 'costo mayor al cupo diario');
});

test('[SIMULADO] historias, novelas y guiones: validación, tope de longitud y salida acotada', async () => {
  assert.equal(validateTextRequest({ kind: 'poema', premise: 'Una mesa' }), null);
  assert.equal(validateTextRequest({ kind: 'historia', premise: 'x'.repeat(1001) }), null);
  assert.equal(validateTextRequest({ kind: 'guion', premise: 'Un torneo', length: 'enorme' }), null);
  const request = validateTextRequest({ kind: 'guion', premise: '  Un torneo de dominó en Barranquilla  ' });
  assert.deepEqual(request, { kind: 'guion', premise: 'Un torneo de dominó en Barranquilla', length: 'corta' });
  const prompt = buildTextPrompt(request);
  assert.equal(prompt.maxTokens, 700);
  assert.match(prompt.system, /español/);
  assert.match(prompt.user, /guion/);
  const shaped = shapeText('**Título: El torneo**\n\nESC. 1 — INT. CASA — NOCHE' + 'a'.repeat(20000));
  assert.equal(shaped.title, 'El torneo');
  assert.ok(shaped.body.length <= 16000);
});

test('[SIMULADO] proveedor de texto: una sola llamada HTTPS, sin reintentos, respuesta acotada', async () => {
  assert.throws(() => createOpenAICompatibleTextProvider({ baseUrl: 'http://x.invalid', apiKey: 'k', model: 'm' }), /https/);
  assert.throws(() => createOpenAICompatibleTextProvider({ baseUrl: 'https://x.invalid', apiKey: '', model: 'm' }), /configured/);
  let calls = 0;
  const provider = createOpenAICompatibleTextProvider({
    baseUrl: 'https://simulado.invalid/v1/', apiKey: 'clave-de-prueba', model: 'modelo-economico-simulado',
    fetchImpl: async (url, opts) => {
      calls++;
      assert.equal(String(url), 'https://simulado.invalid/v1/chat/completions');
      assert.equal(opts.redirect, 'error');
      const body = JSON.parse(opts.body);
      assert.equal(body.max_tokens, 2400, 'tope duro de tokens');
      assert.equal(body.stream, false);
      return new Response(JSON.stringify({ choices: [{ message: { content: 'Título: X\n\nTexto' } }] }));
    },
  });
  assert.equal((await provider({ system: 's', user: 'u', maxTokens: 99999 })).text, 'Título: X\n\nTexto');
  const failing = createOpenAICompatibleTextProvider({
    baseUrl: 'https://simulado.invalid/v1', apiKey: 'k', model: 'm',
    fetchImpl: async () => { calls++; return new Response('no', { status: 500 }); },
  });
  await assert.rejects(failing({ system: 's', user: 'u', maxTokens: 10 }), /studio_text_provider_500/);
  const huge = createOpenAICompatibleTextProvider({
    baseUrl: 'https://simulado.invalid/v1', apiKey: 'k', model: 'm',
    fetchImpl: async () => new Response('x'.repeat(300 * 1024)),
  });
  await assert.rejects(huge({ system: 's', user: 'u', maxTokens: 10 }), /oversize/);
  assert.equal(calls, 2);
});

test('[SIMULADO] STUDIO apagado: no genera nada y no llama a ningún proveedor', async (t) => {
  const root = await tempDir(t, 'studio-off-');
  const { service, calls } = build(t, root, { service: { enabled: false } });
  assert.equal((await service.status(req())).enabled, false);
  assert.equal((await service.generateImage(req(), 'Una joya dorada')).status, 403);
  assert.equal((await service.generateVideo(req(), 'Una joya dorada')).status, 403);
  assert.equal((await service.generateText(req(), { kind: 'historia', premise: 'Una mesa' })).status, 403);
  const zero = build(t, root, { daily: 0 });
  assert.equal((await zero.service.generateText(req(), { kind: 'historia', premise: 'Una mesa' })).status, 403);
  assert.deepEqual(calls, { image: 0, video: 0, text: 0 });
});

test('[SIMULADO] imagen y video reales vía demoImage/demoVideo con créditos; sin nombres de modelo ni plantillas', async (t) => {
  const root = await tempDir(t, 'studio-on-');
  const { service, calls } = build(t, root, { daily: 30 });
  const status = await service.status(req());
  assert.equal(status.enabled, true);
  assert.equal(status.capabilities.video.audio, false);
  assert.equal(status.capabilities.video.seconds, 5);
  const serialized = JSON.stringify(status);
  for (const secret of [demoImage.MODEL, demoVideo.MODEL, 'openrouter', 'groq', 'flux', 'grok']) {
    assert.ok(!serialized.toLowerCase().includes(secret.toLowerCase()), 'no expone ' + secret);
  }

  const image = await service.generateImage(req(), 'Una mesa de dominó premium');
  assert.equal(image.status, 200);
  assert.equal(image.image.mime, 'image/png');
  assert.equal(image.image.label, 'HIGHLANDER Imagen');
  assert.ok(!JSON.stringify(image).includes(demoImage.MODEL));
  assert.equal(calls.image, 1);

  const video = await service.generateVideo(req(), 'Una mesa de dominó girando');
  assert.equal(video.status, 202);
  assert.equal(calls.video, 1);
  assert.equal((await service.videoStatus(req(stranger), video.video.id)).status, 404, 'otro usuario no ve el video');
  const done = await service.videoStatus(req(), video.video.id);
  assert.deepEqual(done.mp4, mp4);
  assert.equal(await (createStudioQuota({ root, dailyCredits: 30, globalDailyCredits: 100 })).remaining(id, 't'),
    30 - studioCosts.image - studioCosts.video);

  // Sin créditos suficientes no hay llamada; nunca se sustituye por una animación.
  const poor = build(t, await tempDir(t, 'studio-poor-'), { daily: 6 });
  assert.equal((await poor.service.generateVideo(req(), 'Otro video de prueba')).status, 429);
  assert.equal(poor.calls.video, 0);
  // Usuario fuera de la lista de la demo: imagen/video no disponibles aunque tenga STUDIO.
  assert.equal((await service.generateImage(req(stranger), 'Una joya dorada')).status, 403);
});

test('[SIMULADO] tope global de la demo agotado: devuelve los créditos porque no hubo llamada', async (t) => {
  const root = await tempDir(t, 'studio-limit-');
  const { service, calls } = build(t, root, { imageSlots: 0 });
  const result = await service.generateImage(req(), 'Una joya dorada');
  assert.deepEqual(result, { status: 429, error: 'cupo_global_agotado' });
  assert.equal(calls.image, 0);
  assert.equal((await service.status(req())).credits.remaining, 30);
});

test('[SIMULADO] texto: cobra según longitud, sin reembolso tras error del proveedor', async (t) => {
  const root = await tempDir(t, 'studio-text-');
  const { service, calls } = build(t, root);
  const story = await service.generateText(req(), { kind: 'novela', premise: 'Un carpintero de Cali', length: 'media' });
  assert.equal(story.status, 200);
  assert.equal(story.story.title, 'La mesa del abuelo');
  assert.equal(story.story.credits, 2);
  assert.equal(calls.text, 1);
  const broken = build(t, root, { textProvider: async () => { throw new Error('boom'); } });
  assert.equal((await broken.service.generateText(req(), { kind: 'historia', premise: 'Una mesa' })).status, 502);
  assert.equal((await service.status(req())).credits.remaining, 30 - 2 - 1);
  assert.equal(detectImageMime('AAAA'), null);
});
