'use strict';
// Sin gasto real: node --test api/server/services/Highlander/qa/bloqueoSinDescuento.node.cjs
// Un mensaje bloqueado ANTES del proveedor (presupuesto, tope, cupo) no descuenta NADA del saldo
// nativo de LibreChat (spendTokens). Si alguna llamada llegó al proveedor, sí se descuenta.
const assert = require('node:assert/strict');
const { test } = require('node:test');
const pb = require('../providerBudget');

const GROQ = 'https://api.groq.com/openai/v1/chat/completions';
const NOW = Date.parse('2026-12-11T18:00:00Z');
const settings = (usd) => ({
  global: { platformDayMicroUsd: usd * 1e6, platformMonthMicroUsd: usd * 1e6 },
  freeBudget: { dayMicroUsd: usd * 1e6, monthMicroUsd: usd * 1e6 },
});
const body = () => JSON.stringify({ model: 'openai/gpt-oss-20b', messages: [{ role: 'user', content: 'hola' }], max_tokens: 500 });
const usageJson = (p, c) => JSON.stringify({ choices: [], usage: { prompt_tokens: p, completion_tokens: c } });

/** db falso con el mismo contrato que ~/models: spendTokens descuenta del saldo. */
function fakeDb() {
  const db = {
    balance: 100000,
    calls: [],
    async spendTokens(tx, { promptTokens = 0, completionTokens = 0 }) {
      const cost = promptTokens * 0.17 + completionTokens * 0.36;
      db.balance -= cost;
      db.calls.push({ fn: 'spendTokens', tx, cost });
      return { cost };
    },
    async spendStructuredTokens(tx, usage) {
      db.calls.push({ fn: 'spendStructuredTokens', tx, usage });
      db.balance -= 1;
    },
  };
  return db;
}

function setup(s, { onProvider } = {}) {
  const db = fakeDb();
  assert.equal(pb.wrapSpendMethods(db), true);
  let providerCalls = 0;
  const base = async () => {
    providerCalls += 1;
    if (onProvider) return onProvider();
    return new Response(usageJson(270, 51));
  };
  const f = pb.guardFetch(base, { store: pb.createMemoryBudgetStore(), getSettings: async () => s, env: {}, now: () => NOW });
  /** Simula el flujo de LibreChat: llamada(s) al proveedor y luego el registro nativo de tokens. */
  async function message({ calls = 1, ctx = { plan: 'free', userId: 'u1' } } = {}) {
    return pb.runWithContext(ctx, async () => {
      const statuses = [];
      for (let i = 0; i < calls; i++) {
        const r = await f(GROQ, { method: 'POST', body: body() });
        await r.text();
        statuses.push(r.status);
      }
      // Lo que hace LibreChat al terminar (incluso con error): estimación de tokens del prompt.
      await db.spendTokens({ user: 'u1', model: 'openai/gpt-oss-20b' }, { promptTokens: 8, completionTokens: 4 });
      await db.spendStructuredTokens({ user: 'u1' }, { promptTokens: { input: 8 } });
      return statuses;
    });
  }
  return { db, message, providerCalls: () => providerCalls };
}

test('bloqueado por presupuesto 0 antes del proveedor → saldo nativo intacto (0 descontado)', async () => {
  const h = setup(settings(0));
  assert.deepEqual(await h.message(), [402]);
  assert.equal(h.providerCalls(), 0);
  assert.equal(h.db.balance, 100000);
  assert.equal(h.db.calls.length, 0);
});

test('bloqueado por cupo diario de mensajes (claimMessage false) → 0 descontado', async () => {
  const h = setup(settings(1));
  const ctx = { plan: 'free', userId: 'u1', claimMessage: async () => false };
  assert.deepEqual(await h.message({ ctx }), [402]);
  assert.equal(h.providerCalls(), 0);
  assert.equal(h.db.balance, 100000);
});

test('configuración inválida (sin ajustes) → bloqueado y 0 descontado', async () => {
  const h = setup(null);
  assert.deepEqual(await h.message(), [402]);
  assert.equal(h.db.balance, 100000);
});

test('mensaje que llega al proveedor → se descuenta como siempre', async () => {
  const h = setup(settings(1));
  assert.deepEqual(await h.message(), [200]);
  assert.equal(h.providerCalls(), 1);
  assert.ok(h.db.balance < 100000);
  assert.equal(h.db.calls.length, 2);
});

test('una llamada salió y un reintento posterior se bloqueó → se descuenta (hubo consumo real)', async () => {
  // Tope para 1 reserva: la primera llamada pasa (liquida ~64 µUSD) y la segunda ya no cabe.
  const cap = pb.prepareCall(GROQ, body(), {}).maxMicro + 30;
  const h = setup({ global: { platformDayMicroUsd: cap, platformMonthMicroUsd: cap },
    freeBudget: { dayMicroUsd: cap, monthMicroUsd: cap } });
  const st = await h.message({ calls: 2 });
  assert.equal(st[0], 200);
  assert.equal(st[1], 402);
  assert.ok(h.db.balance < 100000);
});

test('error de red al llamar al proveedor (la llamada salió) → no se perdona el descuento', async () => {
  const h = setup(settings(1), { onProvider: () => { throw new Error('ECONNRESET'); } });
  await assert.rejects(h.message());
  // El registro nativo ocurre en otro paso; aquí solo comprobamos que el contexto quedó como «llegó».
  const ctx = { plan: 'free', userId: 'u1' };
  await pb.runWithContext(ctx, async () => {
    const f = pb.guardFetch(async () => { throw new Error('x'); },
      { store: pb.createMemoryBudgetStore(), getSettings: async () => settings(1), env: {}, now: () => NOW });
    await assert.rejects(f(GROQ, { method: 'POST', body: body() }));
    assert.equal(pb.nativeSpendAllowed(), true);
  });
  assert.equal(ctx.providerReached, true);
});

test('fuera de un mensaje HIGHLANDER (sin contexto) el descuento nativo no cambia', async () => {
  const db = fakeDb();
  pb.wrapSpendMethods(db);
  await db.spendTokens({}, { promptTokens: 10, completionTokens: 0 });
  assert.ok(db.balance < 100000);
  assert.equal(pb.wrapSpendMethods(db), false); // idempotente: no envuelve dos veces
});
