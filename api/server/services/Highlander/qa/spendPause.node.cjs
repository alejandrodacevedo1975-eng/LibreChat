const test = require('node:test');
const assert = require('node:assert/strict');
const { spendPaused, spentUsd } = require('../spendPause');
const store = (blocked, rows = []) => () => ({
  spendControl: { spendBlocked: async () => ({ blocked }), listTransactions: async () => rows },
});
const today = new Date().toISOString().slice(0, 10);
const on = { HIGHLANDER_SPEND_GATE_ENABLED: 'true', HIGHLANDER_STAGING_AI_TEST: 'true' };
const budget = { ...on, HIGHLANDER_STAGING_AI_BUDGET_USD: '0.20' };

test('spend gate: off by flag, follows kill switch, fails closed', async () => {
  assert.equal(await spendPaused({}, store(true)), false);
  assert.equal(await spendPaused({ HIGHLANDER_SPEND_GATE_ENABLED: 'true' }, store(true)), true);
  assert.equal(await spendPaused({ HIGHLANDER_SPEND_GATE_ENABLED: 'true' }, store(false)), false);
  assert.equal(await spendPaused({ HIGHLANDER_SPEND_GATE_ENABLED: 'true' }, () => { throw new Error('db'); }), true);
});

test('prueba IA en staging: exige tope válido ≤ 0.20 USD', async () => {
  assert.equal(await spendPaused(on, store(false)), true);
  assert.equal(await spendPaused({ ...on, HIGHLANDER_STAGING_AI_BUDGET_USD: '0.5' }, store(false)), true);
  assert.equal(await spendPaused({ ...on, HIGHLANDER_STAGING_AI_BUDGET_USD: 'x' }, store(false)), true);
  assert.equal(await spendPaused(budget, store(false)), false);
});

test('prueba IA en staging: bloquea al alcanzar el tope y respeta la pausa', async () => {
  const under = [{ day: today, spentCredits: 100000, promptTokens: 1000, completionTokens: 1000 }];
  const over = [{ day: today, spentCredits: 200000, promptTokens: 0, completionTokens: 0 }];
  const byTokens = [{ day: today, spentCredits: 0, promptTokens: 0, completionTokens: 210000 }];
  assert.equal(await spendPaused(budget, store(false, under)), false);
  assert.equal(await spendPaused(budget, store(false, over)), true);
  assert.equal(await spendPaused(budget, store(false, byTokens)), true);
  assert.equal(await spendPaused(budget, store(true, under)), true);
  assert.equal(await spendPaused(budget, store(false, null)), true);
  const noGate = { HIGHLANDER_STAGING_AI_TEST: 'true', HIGHLANDER_STAGING_AI_BUDGET_USD: '0.20' };
  assert.equal(await spendPaused(noGate, store(false, over)), true);
});

test('gasto: ignora días anteriores y toma el mayor estimado', () => {
  const rows = [
    { day: '2000-01-01', spentCredits: 9e9 },
    { day: today, spentCredits: 1000, promptTokens: 4e5, completionTokens: 0 },
  ];
  assert.ok(Math.abs(spentUsd(rows, today) - 0.2) < 1e-9);
});
