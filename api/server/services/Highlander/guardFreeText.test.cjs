'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { CANDIDATES, QUOTA_SCOPE, REVIEW_TTL_MS, buildFreeCatalog } = require('./guardFreeCatalog');
const { createFreeText } = require('./guardFreeText');
const model = CANDIDATES[0].model;
const review = { model, enabled: true, commercialUseApproved: true, privacyApproved: true,
  freeCredentialIsolated: true, noPaidFallback: true, outputIncludesReasoning: true,
  providerPriceZeroVerified: true, inputRate: 0, outputRate: 0, extraRate: 0,
  provider: 'test-provider', responseProvider: 'Test Provider', reviewedAt: 1 };
test('candidate models are disabled by default; all approved models share quota scope', () => {
  assert.equal(buildFreeCatalog([], 5).size, 0);
  const all = buildFreeCatalog(CANDIDATES.map(c => ({ ...review, model: c.model })), 5);
  assert.equal(all.size, CANDIDATES.length);
  assert.ok([...all.values()].every(x => x.quotaScope === QUOTA_SCOPE));
});
test('reject unknown, paid, stale, duplicate or unapproved model reviews', () => {
  for (const patch of [{ model: 'openrouter/free' }, { model: 'openai/paid' },
    { inputRate: 1 }, { extraRate: undefined }, { privacyApproved: false },
    { commercialUseApproved: false }, { outputIncludesReasoning: false },
    { providerPriceZeroVerified: false }, { reviewedAt: 6 }]) {
    assert.throws(() => buildFreeCatalog([{ ...review, ...patch }], 5), /free_review_rejected/);
  }
  assert.throws(() => buildFreeCatalog([review], REVIEW_TTL_MS + 1), /free_review_rejected/);
  assert.throws(() => buildFreeCatalog([review, review], 5), /free_review_rejected/);
});
function fixture(overrides = {}, responsePatch = {}) {
  const calls = [];
  const run = createFreeText({
    quota: { admit: async v => { calls.push(['admit', v]); return {
      id: v.id, outputLimit: v.request.outputLimit, windowEnd: v.request.windowEnd,
    }; } },
    loadAccount: async id => ({ id, verified: true, plan: 'free' }),
    loadReviews: async () => [review],
    countInputTokens: async () => 100,
    checkLiveRoute: async () => true,
    loadBuckets: async () => ['provider:' + QUOTA_SCOPE + ':minute:0','provider:' + QUOTA_SCOPE + ':day:0'],
    auditOutcome: async v => { calls.push(['audit',v]); },
    env: { HIGHLANDER_FREE_ENABLED: 'true', HIGHLANDER_FREE_OPENROUTER_KEY: 'test-free' },
    now: () => 5, newId: () => 'admission_0000001',
    fetchImpl: async (url, req) => {
      calls.push(['fetch', { url, body: JSON.parse(req.body) }]);
      return { ok: true, json: async () => ({
        id: 'gen-1', model, provider: 'Test Provider',
        usage: { cost: 0, prompt_tokens: 90, completion_tokens: 20 },
        choices: [{ message: { content: 'Hola' } }], ...responsePatch,
      }) };
    }, ...overrides,
  });
  return { calls, run: (patch = {}) => run({ userId: 'u', model,
    messages: [{ role: 'user', content: 'Hola' }], ...patch }) };
}
test('admit first, call exactly one free model and verify zero cost', async () => {
  const f = fixture();
  assert.equal((await f.run()).text, 'Hola');
  assert.deepEqual(f.calls.map(x => x[0]), ['admit','fetch','audit']);
  const body = f.calls[1][1].body;
  assert.equal(body.model, model);
  assert.equal(body.max_completion_tokens, 300);
  assert.equal(body.provider.allow_fallbacks, false);
  assert.deepEqual(body.provider.max_price, { prompt: 0, completion: 0 });
  assert.equal(body.tools, undefined);
  assert.equal(body.models, undefined);
  assert.equal(f.calls[2][1].status, 'verified_zero');
});
test('disabled and reused paid credential do not call provider', async () => {
  for (const env of [{}, { HIGHLANDER_FREE_ENABLED: 'true', HIGHLANDER_FREE_OPENROUTER_KEY: 'same', OPENROUTER_KEY: 'same' }]) {
    const f = fixture({ env });
    await assert.rejects(f.run());
    assert.equal(f.calls.length, 0);
  }
});
test('unverified identity, absent approval, or price change stops before quota and provider', async () => {
  for (const patch of [{ loadAccount: async () => ({ id: 'other', verified: true, plan: 'free' }) },
    { loadReviews: async () => [] }, { checkLiveRoute: async () => false },
    { countInputTokens: async () => 1501 }]) {
    const f = fixture(patch);
    await assert.rejects(f.run());
    assert.equal(f.calls.length, 0);
  }
});
test('requires shared minute/day quota and refuses exhausted quota', async () => {
  let attempted = false;
  const f = fixture({ quota: { admit: async () => { throw Error('free_quota_exhausted'); } },
    fetchImpl: async () => { attempted = true; } });
  await assert.rejects(f.run(), /free_quota_exhausted/);
  assert.equal(attempted, false);
  const g = fixture({ loadBuckets: async () => ['provider:' + QUOTA_SCOPE + ':day:0'] });
  await assert.rejects(g.run(), /provider_quota_unknown/);
  assert.equal(g.calls.length, 0);
});
test('unexpected charge, unknown cost, mismatch and excess tokens quarantine route', async () => {
  for (const patch of [{ usage: { cost: 0.001, prompt_tokens: 90, completion_tokens: 20 } },
    { usage: undefined }, { model: 'openai/paid' }, { provider: 'Other' },
    { usage: { cost: 0, prompt_tokens: 100, completion_tokens: 301 } }]) {
    const f = fixture({}, patch);
    await assert.rejects(f.run(), /free_usage_unverified/);
    assert.equal(f.calls[2][1].quarantine, true);
  }
});
test('network failure does not retry or restore quota', async () => {
  let attempts = 0;
  const f = fixture({ fetchImpl: async () => { attempts++; throw Error('timeout'); } });
  await assert.rejects(f.run(), /free_provider_unavailable/);
  assert.equal(attempts, 1);
  assert.deepEqual(f.calls.map(x => x[0]), ['admit','audit']);
  assert.equal(f.calls[1][1].quarantine, true);
});
test('paid model request and image attachments are refused', async () => {
  const f = fixture();
  await assert.rejects(f.run({ model: 'openai/paid' }), /invalid_free_request/);
  await assert.rejects(f.run({ messages: [{ role: 'user', content: [] }] }), /free_text_only/);
  assert.equal(f.calls.length, 0);
});
