'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createPremiumText } = require('./guardPremium');

function fixture(overrides = {}) {
  const calls = [];
  const model = 'openai/example-fixed';
  const entry = {
    enabled: true, boundedTextOnly: true, inputLimit: 10000, outputLimit: 4000,
    inputRate: 8000000, outputRate: 40000000, feeBps: 550,
    provider: 'openai', expiresAt: 100, priceVerified: true, outputIncludesReasoning: true,
  };
  const ledger = {
    reserve: async (v) => { calls.push(['reserve', v]); },
    recordGeneration: async (v) => { calls.push(['generation', v]); },
    settle: async (v) => { calls.push(['settle', v]); return { excessMicros: 0 }; },
  };
  const run = createPremiumText({
    ledger, catalog: new Map([[model, entry]]),
    loadEntitlement: async () => ({
      active: true, allowedModels: [model], startsAt: 0, endsAt: 100, period: 'p',
    }),
    countInputTokens: async () => 1000,
    env: { HIGHLANDER_PREMIUM_ENABLED: 'true', HIGHLANDER_PREMIUM_OPENROUTER_KEY: 'test-only' },
    now: () => 5, newId: () => 'reservation_00001',
    fetchImpl: async (url, request) => {
      calls.push(['fetch', { url, body: JSON.parse(request.body) }]);
      return { ok: true, json: async () => ({
        id: 'gen-test', model, usage: { cost: 0.1 }, choices: [{ message: { content: 'OK' } }],
      }) };
    },
    ...overrides,
  });
  return { calls, execute: (extra = {}) => run({ userId: 'u', model,
    messages: [{ role: 'user', content: 'Hola' }], ...extra }) };
}
test('reserve before request, record provider id, settle charged cost with funding fee', async () => {
  const f = fixture();
  const result = await f.execute();
  assert.equal(result.text, 'OK');
  assert.deepEqual(f.calls.map(x => x[0]), ['reserve','fetch','generation','settle']);
  assert.equal(f.calls[0][1].amountMicros, 253200);
  assert.equal(result.actualMicros, 105500);
  const body = f.calls[1][1].body;
  assert.equal(body.provider.allow_fallbacks, false);
  assert.equal(body.provider.require_parameters, true);
  assert.equal(body.provider.max_price.prompt, 8);
  assert.equal(body.max_completion_tokens, 4000);
  assert.equal(body.tools, undefined);
});
test('disabled or absent key cannot spend', async () => {
  const f = fixture({ env: {} });
  await assert.rejects(f.execute(), /premium_disabled/);
  assert.equal(f.calls.length, 0);
});
test('expired or missing entitlement cannot spend', async () => {
  const f = fixture({ loadEntitlement: async () => null });
  await assert.rejects(f.execute(), /premium_not_authorized/);
  assert.equal(f.calls.length, 0);
});
test('non-text input and unknown model rejected', async () => {
  const f = fixture();
  await assert.rejects(f.execute({ messages: [{ role: 'user', content: [] }] }), /text_only/);
  await assert.rejects(f.execute({ model: 'openrouter/auto' }), /premium_not_authorized/);
  assert.equal(f.calls.length, 0);
});
test('over-limit input rejected before reservation', async () => {
  const f = fixture({ countInputTokens: async () => 10001 });
  await assert.rejects(f.execute(), /invalid_input_tokens/);
  assert.equal(f.calls.length, 0);
});
test('insufficient balance stops provider call', async () => {
  let attempted = false;
  const f = fixture({
    ledger: { reserve: async () => { throw new Error('budget_unavailable'); } },
    fetchImpl: async () => { attempted = true; },
  });
  await assert.rejects(f.execute(), /budget_unavailable/);
  assert.equal(attempted, false);
});
test('missing billing evidence retains reservation and provider reference', async () => {
  const f = fixture({ fetchImpl: async () => ({ ok: true, json: async () => ({
    id: 'gen-test', model: 'openai/example-fixed', choices: [{ message: { content: 'OK' } }],
  }) }) });
  await assert.rejects(f.execute(), /premium_usage_unverified/);
  assert.deepEqual(f.calls.map(x => x[0]), ['reserve','generation']);
});
test('timeout keeps reserved funds and does not retry', async () => {
  let attempts = 0;
  const f = fixture({ fetchImpl: async () => { attempts++; throw new Error('timeout'); } });
  await assert.rejects(f.execute(), /timeout/);
  assert.equal(attempts, 1);
  assert.deepEqual(f.calls.map(x => x[0]), ['reserve']);
});
test('model mismatch does not release hold', async () => {
  const f = fixture({ fetchImpl: async () => ({ ok: true, json: async () => ({
    id: 'gen-test', model: 'openai/other', usage: { cost: 0.01 },
  }) }) });
  await assert.rejects(f.execute(), /premium_usage_unverified/);
  assert.deepEqual(f.calls.map(x => x[0]), ['reserve','generation']);
});
