'use strict';
// Sin gasto real: node --test api/server/services/Highlander/qa/mensajesYTarifas.node.cjs
// 1) Solo cuentan para el cupo diario los mensajes que LLEGAN al proveedor.
// 2) El descuento nativo de créditos usa las mismas tarifas que el presupuesto atómico.
const assert = require('node:assert/strict');
const { test } = require('node:test');
const pb = require('../providerBudget');
const { createCommercialLimits } = require('../commercialLimits');
const { createMemoryCommercialStore } = require('../commercialStore');

const U = '6b1c3dfa35bd94c5d7e73033';
const GROQ = 'https://api.groq.com/openai/v1/chat/completions';
const ENV = { HIGHLANDER_LIMIT_FREE_MESSAGES_DAY: '3' };
const NOW = Date.parse('2026-12-11T18:00:00Z');
const settings = (usd = 1) => ({
  global: { platformDayMicroUsd: usd * 1e6, platformMonthMicroUsd: usd * 1e6 },
  freeBudget: { dayMicroUsd: usd * 1e6, monthMicroUsd: usd * 1e6 },
});
const body = () => JSON.stringify({ model: 'openai/gpt-oss-20b', messages: [{ role: 'user', content: 'hola' }], max_tokens: 500 });
const usageJson = (p, c) => JSON.stringify({ choices: [], usage: { prompt_tokens: p, completion_tokens: c } });
const msgKey = () => JSON.stringify(['messages', U, '2026-12-11']);

function setup({ s = settings(), provider } = {}) {
  const store = createMemoryCommercialStore();
  const limits = createCommercialLimits({ store, env: ENV, now: () => NOW });
  const budget = pb.createMemoryBudgetStore();
  let calls = 0;
  const base = async () => { calls += 1; return provider ? provider() : new Response(usageJson(278, 41)); };
  const f = pb.guardFetch(base, { store: budget, getSettings: async () => s, env: {}, now: () => NOW });
  // Simula el middleware: verifica cupo sin contar y deja claimMessage en el contexto.
  async function send(n = 1) {
    const d = await limits.checkChat({ userId: U, text: 'hola', deferMessageClaim: true });
    if (!d.allowed) return { denied: d.reason };
    const ctx = { plan: d.plan, userId: U, claimMessage: d.claimMessage };
    const statuses = [];
    await pb.runWithContext(ctx, async () => {
      for (let i = 0; i < n; i++) { // n llamadas HTTP del mismo mensaje (reintentos/herramientas)
        const r = await f(GROQ, { method: 'POST', body: body() });
        await r.text();
        statuses.push(r.status);
      }
    });
    return { statuses };
  }
  return { store, limits, budget, send, calls: () => calls };
}

test('mensaje bloqueado por presupuesto (antes del proveedor) NO consume cupo', async () => {
  const h = setup({ s: settings(0) }); // presupuesto 0 = bloqueado
  for (let i = 0; i < 5; i++) assert.deepEqual((await h.send()).statuses, [402]);
  assert.equal(h.calls(), 0);
  assert.equal(await h.store.getDailyCounter(msgKey()), 0);
  assert.equal((await h.limits.summary(U)).usage.messages, 0);
});

test('mensajes que llegan al proveedor sí cuentan, una vez por mensaje aunque haya reintentos', async () => {
  const h = setup();
  assert.deepEqual((await h.send(3)).statuses, [200, 200, 200]); // 1 mensaje, 3 llamadas HTTP
  assert.equal(await h.store.getDailyCounter(msgKey()), 1);
  await h.send(); await h.send();
  assert.equal(await h.store.getDailyCounter(msgKey()), 3);
  const d = await h.send();
  assert.equal(d.denied, 'messages'); // 4.º mensaje con límite 3
  assert.equal(h.calls(), 5);
});

test('carrera: varios mensajes simultáneos con 1 cupo → solo 1 llega al proveedor, el resto 402 y reserva liberada', async () => {
  const h = setup({ provider: async () => { await new Promise((r) => setTimeout(r, 5)); return new Response(usageJson(100, 10)); } });
  await h.store.incrementDailyCounter(msgKey(), 3); await h.store.incrementDailyCounter(msgKey(), 3); // quedan 1
  const out = await Promise.all(Array.from({ length: 6 }, () => h.send()));
  const st = out.flatMap((o) => o.statuses ?? []);
  assert.equal(st.filter((x) => x === 200).length, 1);
  assert.equal(h.calls(), 1);
  assert.equal(await h.store.getDailyCounter(msgKey()), 3);
  const docs = [...h.budget.docs.values()];
  assert.ok(docs.every((d) => d.reserved === 0));
  assert.equal(h.budget.pending.length, 0); // liberadas sin llamar al proveedor: nada que conciliar
});

test('sin deferMessageClaim se mantiene el comportamiento previo (cuenta al verificar)', async () => {
  const store = createMemoryCommercialStore();
  const limits = createCommercialLimits({ store, env: ENV, now: () => NOW });
  await limits.checkChat({ userId: U });
  assert.equal(await store.getDailyCounter(msgKey()), 1);
});

test('tarifas nativas = tarifas del presupuesto (20b 0,17/0,36; 120b 0,33/0,71) y se conserva context', () => {
  const yaml = {
    'openai/gpt-oss-20b': { prompt: 0.05, completion: 0.2, context: 131072 },
    'openai/gpt-oss-120b': { prompt: 0.33, completion: 0.71, context: 131072 },
  };
  const cfg = pb.endpointTokenConfigFor(yaml, {});
  assert.deepEqual(cfg['openai/gpt-oss-20b'], { prompt: 0.17, completion: 0.36, context: 131072 });
  assert.deepEqual(cfg['openai/gpt-oss-120b'], { prompt: 0.33, completion: 0.71, context: 131072 });
  assert.equal(pb.endpointTokenConfigFor(undefined, {}), undefined); // endpoints sin tokenConfig: sin cambios
  // C1 real del 2026-12-11: 278 tokens de entrada + 41 de salida
  const native = 278 * cfg['openai/gpt-oss-20b'].prompt + 41 * cfg['openai/gpt-oss-20b'].completion; // tokenCredits
  const budget = pb.actualMicro({ prompt: 278, completion: 41 }, 'openai/gpt-oss-20b', 1e9, {});
  assert.equal(Math.ceil(native - 1e-9), budget); // 1 tokenCredit = 1 µUSD
  const extra = pb.endpointTokenConfigFor(yaml, { HIGHLANDER_PROVIDER_RATES: '{"openai/gpt-oss-20b":{"prompt":0.2,"completion":0.4}}' });
  assert.equal(extra['openai/gpt-oss-20b'].prompt, 0.2);
});
