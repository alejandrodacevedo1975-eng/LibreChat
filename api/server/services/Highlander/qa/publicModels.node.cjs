// Prueba pura (node --test): /api/models no expone el catálogo real a usuarios no admin.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const {
  filterModelsForClient,
  publicSender,
} = require(path.join(__dirname, '..', 'publicModels.js'));

const appConfig = {
  modelSpecs: {
    list: [
      { name: 'highlander-fast', preset: { endpoint: 'groq', model: 'openai/gpt-oss-20b' } },
      { name: 'highlander-pro', preset: { endpoint: 'groq', model: 'openai/gpt-oss-120b' } },
      { name: 'highlander-general', preset: { endpoint: 'HIGHLANDER', model: 'openrouter/free' } },
    ],
  },
};
const raw = {
  openAI: ['gpt-5.4', 'gpt-4o', 'gpt-3.5-turbo'],
  google: ['gemini-3.5-flash', 'gemini-2.5-pro'],
  anthropic: ['claude-sonnet-4'],
  groq: ['openai/gpt-oss-20b', 'openai/gpt-oss-120b', 'llama-3.3-70b-versatile', 'qwen/qwen3-32b'],
  HIGHLANDER: ['openrouter/free', 'meta-llama/llama-4-scout'],
};
const env = {};

test('usuario normal: solo endpoints y modelos de los modos comerciales', () => {
  const out = filterModelsForClient(raw, appConfig, { role: 'USER' }, env);
  assert.deepEqual(Object.keys(out).sort(), ['HIGHLANDER', 'groq']);
  assert.deepEqual(out.groq, ['openai/gpt-oss-20b', 'openai/gpt-oss-120b']);
  assert.deepEqual(out.HIGHLANDER, ['openrouter/free']);
  const flat = JSON.stringify(out);
  for (const leaked of ['gpt-5.4', 'gemini', 'claude', 'llama', 'qwen', 'gpt-4o']) {
    assert.equal(flat.includes(leaked), false, `no debe aparecer ${leaked}`);
  }
});

test('sin sesión o rol desconocido: mismo filtro que usuario normal', () => {
  const out = filterModelsForClient(raw, appConfig, undefined, env);
  assert.deepEqual(Object.keys(out).sort(), ['HIGHLANDER', 'groq']);
});

test('admin: ve la lista completa', () => {
  assert.equal(filterModelsForClient(raw, appConfig, { role: 'ADMIN' }, env), raw);
});

test('proveedor sin listar el modelo: se conserva el del preset (el selector no se rompe)', () => {
  const out = filterModelsForClient({ openAI: ['gpt-4o'] }, appConfig, { role: 'USER' }, env);
  assert.deepEqual(out.groq, ['openai/gpt-oss-20b', 'openai/gpt-oss-120b']);
  assert.deepEqual(out.HIGHLANDER, ['openrouter/free']);
  assert.equal('openAI' in out, false);
});

test('sin modos comerciales: no se muestra nada (falla cerrado)', () => {
  assert.deepEqual(filterModelsForClient(raw, {}, { role: 'USER' }, env), {});
  assert.deepEqual(filterModelsForClient(null, appConfig, { role: 'USER' }, env), {});
});

test('desactivación explícita HIGHLANDER_PUBLIC_MODELS_FILTER=false', () => {
  const off = { HIGHLANDER_PUBLIC_MODELS_FILTER: 'false' };
  assert.equal(filterModelsForClient(raw, appConfig, { role: 'USER' }, off), raw);
  assert.equal(publicSender('GPT', off), 'GPT');
});

test('remitente público: nunca un nombre de proveedor', () => {
  const senders = ['GPT', 'GPT-4o', 'Claude', 'Gemini', 'Mistral', 'Deepseek', 'Kimi', 'groq', ''];
  for (const s of [...senders, undefined]) {
    assert.equal(publicSender(s, env), 'HIGHLANDER', String(s));
  }
  assert.equal(publicSender('HIGHLANDER Pro', env), 'HIGHLANDER Pro');
  assert.equal(publicSender('User', env), 'User');
});
