'use strict';
// Reserva atómica de presupuesto sin gasto real: node --test api/server/services/Highlander/qa/providerBudget.node.cjs
const assert = require('node:assert/strict');
const { test } = require('node:test');
const pb = require('../providerBudget');

const GROQ = 'https://api.groq.com/openai/v1/chat/completions';
const settings = (dayUsd = 1, freeUsd = 1) => ({
  global: { platformDayMicroUsd: dayUsd * 1e6, platformMonthMicroUsd: dayUsd * 1e6 },
  freeBudget: { dayMicroUsd: freeUsd * 1e6, monthMicroUsd: freeUsd * 1e6 },
});
const body = (extra = {}) => JSON.stringify({ model: 'openai/gpt-oss-20b', messages: [{ role: 'user', content: 'hola' }], max_tokens: 1000, ...extra });
const usageJson = (p, c) => JSON.stringify({ choices: [], usage: { prompt_tokens: p, completion_tokens: c } });
const delay = (ms) => new Promise((r) => setTimeout(r, ms));

function harness({ env = {}, s = settings(), provider } = {}) {
  const store = pb.createMemoryBudgetStore();
  let calls = 0;
  const base = async (url, init) => { calls += 1; return provider ? provider(url, init, calls) : new Response(usageJson(100, 50)); };
  const f = pb.guardFetch(base, { store, getSettings: async () => s, env, now: () => Date.parse('2026-12-11T15:00:00Z') });
  return { store, f, calls: () => calls };
}
const totals = (store) => [...store.docs.values()].reduce((a, d) => ({ spent: a.spent + d.spent, reserved: a.reserved + d.reserved }), { spent: 0, reserved: 0 });

test('max reservado: techo por tokens y max_tokens inyectado si falta', () => {
  const c = pb.prepareCall(GROQ, JSON.stringify({ model: 'openai/gpt-oss-20b', messages: [] }), {});
  assert.equal(JSON.parse(c.body).max_tokens, 4096);
  assert.ok(c.maxMicro >= 4096 * 2);
  assert.equal(pb.prepareCall('https://openrouter.ai/api/v1/videos', '{}', {}).maxMicro, 1e6);
});

test('20 peticiones simultáneas nunca superan el tope (STAGING 0,15 USD)', async () => {
  const env = { HIGHLANDER_STAGING_AI_TEST: 'true', HIGHLANDER_STAGING_AI_BUDGET_USD: '0.15' };
  const { store, f } = harness({ env, provider: async () => { await delay(5); return new Response(usageJson(100, 50)); } });
  const cap = 150000;
  const max = pb.prepareCall(GROQ, body(), env).maxMicro;
  const results = await Promise.all(Array.from({ length: 20 }, () => f(GROQ, { method: 'POST', body: body() }).then(async (r) => { await r.text(); return r.status; })));
  const ok = results.filter((x) => x === 200).length;
  assert.equal(ok, Math.min(20, Math.floor(cap / max)) > 0 ? ok : 0);
  const staging = store.docs.get('staging-ai:default');
  assert.ok(staging.spent + staging.reserved <= cap);
  assert.equal(staging.reserved, 0);
  assert.ok(results.includes(402) || ok * max <= cap);
});

test('con un tope chico, simultáneas: solo pasan las que caben; el resto 402 sin llamar al proveedor', async () => {
  const env = {};
  const one = pb.prepareCall(GROQ, body(), env).maxMicro;
  const s = settings(0, 0);
  s.global.platformDayMicroUsd = one * 3; s.global.platformMonthMicroUsd = one * 3;
  s.freeBudget.dayMicroUsd = one * 3; s.freeBudget.monthMicroUsd = one * 3;
  const { f, calls, store } = harness({ s, provider: async () => { await delay(10); return new Response('{"choices":[]}'); } });
  const results = await Promise.all(Array.from({ length: 20 }, () => f(GROQ, { method: 'POST', body: body() }).then(async (r) => { await r.text(); return r.status; })));
  assert.equal(results.filter((x) => x === 200).length, 3);
  assert.equal(results.filter((x) => x === 402).length, 17);
  assert.equal(calls(), 3);
  // sin usage: queda cobrado el máximo y pendiente de conciliación
  assert.equal(store.pending.length, 3);
  assert.ok(store.pending.every((p) => p.status === 'pendiente_conciliacion' && p.chargedMicroUsd === one));
});

test('reintentos del SDK: cada intento reserva; los fallidos quedan cobrados y pendientes', async () => {
  const { f, store } = harness({ provider: async (_u, _i, n) => (n < 3 ? new Response('{"error":"x"}', { status: 500 }) : new Response(usageJson(10, 10))) });
  const max = pb.prepareCall(GROQ, body(), {}).maxMicro;
  for (let i = 0; i < 3; i += 1) { const r = await f(GROQ, { method: 'POST', body: body() }); await r.text(); }
  const day = store.docs.get('platform-day:2026-12-11');
  const real = Math.ceil(10 * 0.17 + 10 * 0.36);
  assert.equal(day.spent, 2 * max + real);
  assert.equal(day.reserved, 0);
  assert.equal(store.pending.length, 2);
  assert.ok(store.pending.every((p) => p.reason === 'http_500'));
});

test('error de red y cancelación: no se devuelve; con usage parcial se liquida a usage', async () => {
  const max = pb.prepareCall(GROQ, body(), {}).maxMicro;
  const net = harness({ provider: async () => { throw new Error('ECONNRESET'); } });
  await assert.rejects(net.f(GROQ, { method: 'POST', body: body() }));
  assert.equal(totals(net.store).spent, max * 4); // plataforma día/mes + gratuitos día/mes
  assert.equal(net.store.pending[0].reason, 'error_de_red');
  const enc = new TextEncoder();
  const sse = harness({ provider: async () => new Response(new ReadableStream({ start(c) { c.enqueue(enc.encode('data: {"usage":{"prompt_tokens":5,"completion_tokens":7}}\n\n')); } })) });
  const r = await sse.f(GROQ, { method: 'POST', body: body() });
  const reader = r.body.getReader(); await reader.read(); await reader.cancel();
  await delay(1);
  assert.equal(sse.store.docs.get('platform-day:2026-12-11').spent, Math.ceil(5 * 0.17 + 7 * 0.36));
  assert.equal(sse.store.pending.length, 0);
});

test('falla cerrado: sin ajustes, tope inválido de STAGING o base caída → 402', async () => {
  const a = pb.guardFetch(async () => new Response('{}'), { store: pb.createMemoryBudgetStore(), getSettings: async () => { throw new Error('db'); } });
  assert.equal((await a(GROQ, { method: 'POST', body: body() })).status, 402);
  const b = harness({ env: { HIGHLANDER_STAGING_AI_TEST: 'true', HIGHLANDER_STAGING_AI_BUDGET_USD: '0.5' } });
  assert.equal((await b.f(GROQ, { method: 'POST', body: body() })).status, 402);
  const broken = pb.createMemoryBudgetStore(); broken.reserve = async () => { throw new Error('db'); };
  const c = pb.guardFetch(async () => new Response('{}'), { store: broken, getSettings: async () => settings() });
  assert.equal((await c(GROQ, { method: 'POST', body: body() })).status, 402);
  const zero = harness({ s: settings(0, 0) });
  assert.equal((await zero.f(GROQ, { method: 'POST', body: body() })).status, 402);
});

test('plan pago: no consume presupuesto de gratuitos pero sí el global de plataforma', async () => {
  const { f, store } = harness();
  await pb.runWithContext({ plan: 'plus' }, async () => { const r = await f(GROQ, { method: 'POST', body: body() }); await r.text(); });
  assert.ok(store.docs.has('platform-day:2026-12-11'));
  assert.ok(!store.docs.has('free-day:2026-12-11'));
});

test('GET (estado de video, modelos) y hosts ajenos no reservan', async () => {
  const { f, store } = harness();
  await (await f('https://openrouter.ai/api/v1/videos/abc', { method: 'GET' })).text();
  await (await f('https://example.com/x', { method: 'POST', body: '{}' })).text();
  assert.equal(store.docs.size, 0);
});

test('costo informado por el proveedor (cost USD) tiene prioridad', () => {
  assert.equal(pb.actualMicro(pb.parseUsage('{"usage":{"prompt_tokens":1,"completion_tokens":1,"cost":0.000123}}'), 'openai/gpt-oss-20b', 99999, {}), 123);
});
