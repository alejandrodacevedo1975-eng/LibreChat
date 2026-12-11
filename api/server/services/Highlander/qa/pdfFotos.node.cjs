'use strict';
/**
 * HIGHLANDER PDF-FOTOS — pruebas puras (node --test), «real local sin IA».
 * Sin dependencias npm ni llamadas de red: solo lógica de decisión.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const router = require(path.join(__dirname, '..', 'coreRouter.js'));
const docs = require(path.join(__dirname, '..', '..', 'Files', 'highlanderDocuments.js'));

const specs = [
  { name: 'highlander-fast', preset: { endpoint: 'groq', model: 'openai/gpt-oss-20b' } },
  { name: 'highlander-pro', preset: { endpoint: 'groq', model: 'openai/gpt-oss-120b' } },
  { name: 'highlander-general', preset: { endpoint: 'HIGHLANDER', model: 'openrouter/free' } },
];
const config = { modelSpecs: { list: specs } };
const VISUAL = { spec: 'highlander-general', endpoint: 'HIGHLANDER', model: 'openrouter/free' };
const base = {
  endpoint: 'groq',
  spec: 'highlander-fast',
  model: 'openai/gpt-oss-20b',
  conversationId: 'new',
};
const off = {}; // HIGHLANDER_CORE_ENABLED apagado (modo por defecto)

test('foto en chat nuevo, modo Rápido, CORE apagado → motor visual', () => {
  const body = { ...base, files: [{ type: 'image/jpeg' }] };
  assert.equal(router.chooseHighlanderRoute(body, config, off), null);
  assert.deepEqual(router.chooseVisionFallback(body, config, off), VISUAL);
});

test('foto en modo Pro explícito → motor visual', () => {
  const body = { ...base, spec: 'highlander-pro', model: 'openai/gpt-oss-120b', files: [{ type: 'IMAGE/PNG' }] };
  assert.deepEqual(router.chooseVisionFallback(body, config, off), VISUAL);
});

test('foto con regeneración, edición o herramientas también va al visual', () => {
  for (const extra of [{ isRegenerate: true }, { isEdited: true }, { ephemeralAgent: { web_search: true } }]) {
    const body = { ...base, ...extra, files: [{ type: 'image/webp' }] };
    assert.deepEqual(router.chooseVisionFallback(body, config, off), VISUAL, JSON.stringify(extra));
  }
});

test('texto o PDF sin imágenes no cambia de motor', () => {
  assert.equal(router.chooseVisionFallback({ ...base, text: 'hola' }, config, off), null);
  assert.equal(
    router.chooseVisionFallback({ ...base, files: [{ type: 'text/plain' }] }, config, off),
    null,
  );
  assert.equal(
    router.chooseVisionFallback({ ...base, files: [{ type: 'application/pdf' }] }, config, off),
    null,
  );
});

test('seguimiento con fotos anteriores en el historial → visual; sin fotos → igual', () => {
  const body = { ...base, conversationId: 'c1', text: '¿y el color?' };
  assert.equal(router.needsVisionHistory(body, config, off), true);
  const withImg = [{ files: [{ type: 'image/jpeg' }] }, { content: [{ type: 'text' }] }];
  const textOnly = [{ files: [{ type: 'text/plain' }] }, { content: [{ type: 'text' }] }];
  assert.deepEqual(router.chooseVisionFallback(body, config, off, withImg), VISUAL);
  assert.equal(router.chooseVisionFallback(body, config, off, textOnly), null);
  assert.equal(router.chooseVisionFallback(body, config, off, undefined), null);
});

test('resendFiles=false: el historial no fuerza el cambio', () => {
  const body = { ...base, conversationId: 'c1', resendFiles: false };
  assert.equal(router.needsVisionHistory(body, config, off), false);
  assert.equal(
    router.chooseVisionFallback(body, config, off, [{ files: [{ type: 'image/png' }] }]),
    null,
  );
});

test('chat nuevo o con foto actual no consulta historial', () => {
  assert.equal(router.needsVisionHistory({ ...base }, config, off), false);
  assert.equal(
    router.needsVisionHistory({ ...base, conversationId: 'c1', files: [{ type: 'image/png' }] }, config, off),
    false,
  );
});

test('no actúa fuera del motor de texto ni con specs ajenos', () => {
  const img = [{ type: 'image/png' }];
  assert.equal(router.chooseVisionFallback({ ...VISUAL, files: img }, config, off), null);
  assert.equal(router.chooseVisionFallback({ ...base, endpoint: 'agents', files: img }, config, off), null);
  assert.equal(router.chooseVisionFallback({ ...base, spec: 'otro', files: img }, config, off), null);
  assert.equal(router.chooseVisionFallback({ ...base, files: 'x' }, config, off), null);
  assert.equal(router.chooseVisionFallback(null, config, off), null);
});

test('se puede desactivar y exige que el modo visual esté configurado igual', () => {
  const body = { ...base, files: [{ type: 'image/png' }] };
  assert.equal(router.chooseVisionFallback(body, config, { HIGHLANDER_VISION_FALLBACK: 'false' }), null);
  assert.equal(router.chooseVisionFallback(body, { modelSpecs: { list: specs.slice(0, 2) } }, off), null);
  const changed = [specs[0], specs[1], { ...specs[2], preset: { endpoint: 'HIGHLANDER', model: 'x' } }];
  assert.equal(router.chooseVisionFallback(body, { modelSpecs: { list: changed } }, off), null);
});

test('con CORE encendido sigue igual: CORE decide primero y elige visual', () => {
  const body = { ...base, files: [{ type: 'image/jpeg' }] };
  assert.deepEqual(router.chooseHighlanderRoute(body, config, { HIGHLANDER_CORE_ENABLED: 'true' }), VISUAL);
});

test('el enrutador no modifica la petición', () => {
  const body = Object.freeze({ ...base, files: Object.freeze([Object.freeze({ type: 'image/png' })]) });
  router.chooseVisionFallback(body, config, off);
  assert.equal(body.endpoint, 'groq');
});

// ---------- PDF: decisión de extracción de texto ----------
const pdfMeta = { message_file: 'true', endpoint: 'groq', file_id: 'f1' };

test('PDF adjunto en modo Rápido o Imágenes → extracción de texto en servidor', () => {
  assert.equal(docs.shouldExtractDocumentText({ metadata: pdfMeta, mimetype: 'application/pdf', env: {} }), true);
  assert.equal(
    docs.shouldExtractDocumentText({ metadata: { ...pdfMeta, endpoint: 'HIGHLANDER' }, mimetype: 'application/pdf', env: {} }),
    true,
  );
  assert.equal(
    docs.shouldExtractDocumentText({
      metadata: { ...pdfMeta, message_file: true },
      mimetype: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      env: {},
    }),
    true,
  );
});

test('no intercepta recursos de agentes, otros endpoints, imágenes ni si se desactiva', () => {
  const pdf = 'application/pdf';
  const no = (metadata, mimetype = pdf, env = {}) =>
    assert.equal(docs.shouldExtractDocumentText({ metadata, mimetype, env }), false);
  no({ ...pdfMeta, tool_resource: 'file_search' });
  no({ ...pdfMeta, agent_id: 'agent_1' });
  no({ ...pdfMeta, message_file: undefined });
  no({ ...pdfMeta, endpoint: 'openAI' });
  no(pdfMeta, 'image/jpeg');
  no(pdfMeta, 'text/plain');
  no(pdfMeta, pdf, { HIGHLANDER_DOC_TEXT_EXTRACTION: 'false' });
  no(null);
  assert.equal(
    docs.shouldExtractDocumentText({ metadata: { ...pdfMeta, endpoint: 'otro' }, mimetype: pdf, env: { HIGHLANDER_DOC_TEXT_ENDPOINTS: 'otro, groq' } }),
    true,
  );
});

test('límites por defecto y acotados', () => {
  assert.deepEqual(docs.getDocumentLimits({}), { maxMB: 10, maxBytes: 10 * 1024 * 1024, maxPages: 30, maxChars: 60000 });
  const l = docs.getDocumentLimits({ HIGHLANDER_DOC_MAX_MB: '99', HIGHLANDER_DOC_MAX_PAGES: '0', HIGHLANDER_DOC_MAX_CHARS: 'abc' });
  assert.equal(l.maxMB, 15);
  assert.equal(l.maxPages, 1);
  assert.equal(l.maxChars, 60000);
});

test('tamaño: rechaza con mensaje en español', () => {
  const limits = docs.getDocumentLimits({});
  assert.equal(docs.checkDocumentSize(1024, limits), null);
  const msg = docs.checkDocumentSize(limits.maxBytes + 1, limits);
  assert.match(msg, /supera el tamaño máximo permitido \(10 MB\)/);
});

test('texto largo se recorta con nota', () => {
  assert.deepEqual(docs.limitExtractedText('abc', 10), { text: 'abc', truncated: false });
  const r = docs.limitExtractedText('x'.repeat(5000), 2000);
  assert.equal(r.truncated, true);
  assert.ok(r.text.startsWith('x'.repeat(2000)));
  assert.match(r.text, /se recortó/);
  assert.deepEqual(docs.limitExtractedText(undefined, 10), { text: '', truncated: false });
});

test('errores del lector → mensajes en español sin nombres de modelos', () => {
  const cases = [
    ['No text found in document', /escaneado/],
    ['Unable to extract text from "a.pdf". The document may be image-based', /escaneado/],
    ['Invalid PDF structure', /dañado o protegido/],
    ['PasswordException: No password given', /contraseña/],
    ['File "a.pdf" exceeds the 15MB document parser limit (20MB).', /tamaño máximo/],
    ['Unsupported file type in document parser: x', /no se puede leer/],
    ['boom', /No pudimos procesar/],
  ];
  const banned = /groq|openrouter|gpt|llama|mistral|openai|pdfjs/i;
  for (const [err, re] of cases) {
    const msg = docs.documentErrorMessage(new Error(err));
    assert.match(msg, re, err);
    assert.doesNotMatch(msg, banned, err);
  }
  for (const value of Object.values(docs.MESSAGES)) {
    const text = typeof value === 'function' ? value(10) : value;
    assert.doesNotMatch(text, banned);
  }
});
