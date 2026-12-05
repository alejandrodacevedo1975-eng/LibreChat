'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { WINDOW_MS, PILOT, planFreeRequest, createFreeQuota } = require('./guardFree');
const entry = {
  enabled: true, zeroCostVerified: true, commercialUseApproved: true,
  privacyApproved: true, freeCredentialIsolated: true, noPaidFallback: true,
  inputRate: 0, outputRate: 0, extraRate: 0, expiresAt: 2 * WINDOW_MS,
  quotaScope: 'test-org',
};
const model = 'example/fixed:free';
function plan(overrides = {}) {
  return planFreeRequest({
    account: { id: 'u', verified: true, plan: 'free' },
    catalog: new Map([[model, entry]]), model, inputTokens: 1000, now: 5,
    ...overrides,
  });
}
test('free plan allows bounded input and reserves all output', () => {
  const r = plan();
  assert.equal(r.reserveTokens, 1300);
  assert.equal(r.outputLimit, 300);
  assert.equal(r.messagesPerWindow, 3);
  assert.equal(r.windowEnd, WINDOW_MS);
  assert.equal(plan({ now: WINDOW_MS }).windowStart, WINDOW_MS);
});
test('rejects unverified accounts, oversized input and unapproved models', () => {
  assert.throws(() => plan({ account: { id: 'u', verified: false, plan: 'free' } }), /free_account_required/);
  assert.throws(() => plan({ inputTokens: 1501 }), /invalid_input_tokens/);
  assert.throws(() => plan({ model: 'unknown' }), /free_model_not_verified/);
});
test('rejects any paid, unknown, expired or not independently approved route', () => {
  for (const patch of [{ inputRate: 1 }, { extraRate: undefined }, { outputRate: 1 },
    { freeCredentialIsolated: false }, { noPaidFallback: false }, { expiresAt: 5 },
    { commercialUseApproved: false }, { privacyApproved: false }, { enabled: false }]) {
    assert.throws(() => plan({ catalog: new Map([[model, { ...entry, ...patch }]]) }), /free_model_not_verified/);
  }
  assert.throws(() => plan({ model: 'openrouter/free', catalog: new Map([['openrouter/free', entry]]) }), /free_model_not_verified/);
});
function fixture(requests = 10, tokens = 20000) {
  const state = { buckets: new Map(), admissions: new Map() };
  const provider = 'provider:test-org:day';
  state.buckets.set(provider, { active: true, startsAt: 0, endsAt: 2 * WINDOW_MS,
    remainingRequests: requests, remainingTokens: tokens });
  let queue = Promise.resolve();
  const clone = () => ({
    buckets: new Map([...state.buckets].map(([k,v]) => [k,{ ...v }])),
    admissions: new Map([...state.admissions].map(([k,v]) => [k,{ ...v }])),
  });
  const client = { startSession: () => ({
    withTransaction(fn) {
      const job = queue.then(async () => {
        const backup = clone();
        try { return await fn(); } catch (e) { Object.assign(state, backup); throw e; }
      });
      queue = job.catch(() => {});
      return job;
    },
    async endSession() {},
  }) };
  const buckets = { async updateOne(filter, update, options) {
    let d = state.buckets.get(filter._id);
    if (options.upsert) {
      if (!d) state.buckets.set(filter._id, { ...update.$setOnInsert });
      return { modifiedCount: 0 };
    }
    if (!d || d.active !== true || d.startsAt > filter.startsAt.$lte ||
      d.endsAt <= filter.endsAt.$gt || d.remainingRequests < filter.remainingRequests.$gte ||
      d.remainingTokens < filter.remainingTokens.$gte) return { modifiedCount: 0 };
    for (const [k,v] of Object.entries(update.$inc)) d[k] += v;
    return { modifiedCount: 1 };
  } };
  const admissions = {
    async findOne(filter) { return state.admissions.get(filter._id); },
    async insertOne(doc) {
      if (state.admissions.has(doc._id)) throw new Error('duplicate');
      state.admissions.set(doc._id, doc);
    },
  };
  const quota = createFreeQuota({ client, buckets, admissions });
  let counter = 0;
  const admit = (overrides = {}) => quota.admit({ request: plan(), providerBuckets: [provider],
    id: 'admission_' + String(++counter).padStart(8, '0'), now: 5, ...overrides });
  return { state, provider, admit };
}
test('three requests per user per window, then deny', async () => {
  const f = fixture();
  await f.admit(); await f.admit(); await f.admit();
  await assert.rejects(f.admit(), /free_quota_exhausted/);
  assert.equal(f.state.buckets.get(f.provider).remainingRequests, 7);
  assert.equal(f.state.admissions.size, 3);
});
test('global request limit shared between accounts and concurrent calls', async () => {
  const f = fixture(1);
  const other = plan({ account: { id: 'v', verified: true, plan: 'free' } });
  const results = await Promise.allSettled([f.admit(), f.admit({ request: other })]);
  assert.equal(results.filter(x => x.status === 'fulfilled').length, 1);
  assert.equal(f.state.buckets.get(f.provider).remainingRequests, 0);
});
test('provider tokens may exhaust before request count', async () => {
  const f = fixture(10, 1299);
  await assert.rejects(f.admit(), /free_quota_exhausted/);
  assert.equal(f.state.admissions.size, 0);
  assert.equal(f.state.buckets.get(f.provider).remainingTokens, 1299);
});
test('missing provider quota and duplicates fail closed', async () => {
  const f = fixture();
  await assert.rejects(f.admit({ providerBuckets: [] }), /provider_quota_unknown/);
  await assert.rejects(f.admit({ providerBuckets: ['provider:other:day'] }), /provider_quota_unknown/);
  const id = 'admission_duplicate';
  await f.admit({ id });
  await assert.rejects(f.admit({ id }), /duplicate_admission/);
  assert.equal(f.state.admissions.size, 1);
});
test('user window renewal never resets provider quota', async () => {
  const f = fixture(1);
  await f.admit();
  await assert.rejects(f.admit({ request: plan({ now: WINDOW_MS }), now: WINDOW_MS }), /free_quota_exhausted/);
  assert.equal(f.state.buckets.get(f.provider).remainingRequests, 0);
});
test('rejects stale admission and tampered reserve', async () => {
  const f = fixture();
  await assert.rejects(f.admit({ now: WINDOW_MS }), /invalid_or_expired_admission/);
  await assert.rejects(f.admit({ request: { ...plan(), reserveTokens: 1 } }), /invalid_or_expired_admission/);
  assert.equal(f.state.admissions.size, 0);
});
