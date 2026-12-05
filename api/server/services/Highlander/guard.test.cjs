'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { quoteText, authorizeText } = require('./guardBudget');
const { createGuardLedger } = require('./guardLedger');

const entry = { enabled: true, boundedTextOnly: true, inputLimit: 10000,
  outputLimit: 4000, inputRate: 8000000, outputRate: 40000000, feeBps: 550 };
const entitlement = { active: true, allowedModels: ['approved-model'], startsAt: 0, endsAt: 100 };
const catalog = new Map([['approved-model', entry]]);

test('quotes integer microdollars including fee and rounds up', () => {
  assert.equal(quoteText(entry), 253200);
  assert.equal(quoteText({ inputLimit: 1, outputLimit: 1, inputRate: 1, outputRate: 0 }), 1);
});
test('rejects invalid and unbounded prices', () => {
  for (const inputRate of [-1, NaN, Infinity, 0.5]) {
    assert.throws(() => quoteText({ ...entry, inputRate }));
  }
  assert.throws(() => quoteText({ ...entry, outputLimit: 0 }));
});
test('uses trusted model entitlement and active period', () => {
  assert.equal(authorizeText({ entitlement, catalog, model: 'approved-model', now: 5 }).reservationMicros, 253200);
  assert.throws(() => authorizeText({ entitlement, catalog, model: 'unknown', now: 5 }));
  assert.throws(() => authorizeText({ entitlement, catalog, model: 'approved-model', now: 100 }));
  assert.throws(() => authorizeText({ entitlement: null, catalog, model: 'approved-model', now: 5 }));
  assert.throws(() => authorizeText({ entitlement, catalog: new Map([['approved-model', { ...entry, enabled: false }]]), model: 'approved-model', now: 5 }));
});

function fixture(global = 100, user = 100) {
  const state = { budgets: new Map(), reservations: new Map() };
  for (const [id, availableMicros] of [['global:p', global], ['user:u:p', user], ['user:v:p', user]]) {
    state.budgets.set(id, { _id: id, active: true, startsAt: 0, endsAt: 100,
      availableMicros, heldMicros: 0, spentMicros: 0 });
  }
  let queue = Promise.resolve();
  const matches = (doc, filter) => doc && Object.entries(filter).every(([key, value]) => {
    if (value && typeof value === 'object') {
      return Object.entries(value).every(([op, arg]) =>
        op === '$gte' ? doc[key] >= arg : op === '$lte' ? doc[key] <= arg :
        op === '$gt' ? doc[key] > arg : false);
    }
    return doc[key] === value;
  });
  const collection = (name) => ({
    async findOne(filter) {
      const doc = state[name].get(filter._id);
      return matches(doc, filter) ? { ...doc } : null;
    },
    async updateOne(filter, update) {
      const doc = state[name].get(filter._id);
      if (!matches(doc, filter)) return { modifiedCount: 0 };
      for (const [key, amount] of Object.entries(update.$inc ?? {})) doc[key] += amount;
      Object.assign(doc, update.$set ?? {});
      return { modifiedCount: 1 };
    },
    async insertOne(doc) {
      if (state[name].has(doc._id)) throw new Error('duplicate');
      state[name].set(doc._id, { ...doc });
    },
  });
  const client = { startSession: () => ({
    withTransaction(fn) {
      const operation = queue.then(async () => {
        const backup = structuredClone(state);
        try { return await fn(); }
        catch (error) {
          state.budgets = backup.budgets;
          state.reservations = backup.reservations;
          throw error;
        }
      });
      queue = operation.catch(() => {});
      return operation;
    },
    async endSession() {},
  }) };
  const ledger = createGuardLedger({ client, budgets: collection('budgets'), reservations: collection('reservations') });
  const reserve = (overrides = {}) => ledger.reserve({ id: 'reservation_00001', userId: 'u', period: 'p',
    model: 'approved-model', amountMicros: 60, now: 5, ...overrides });
  const settle = (overrides = {}) => ledger.settle({ id: 'reservation_00001', userId: 'u', period: 'p',
    actualMicros: 20, now: 6, ...overrides });
  return { state, reserve, settle };
}

test('holds user and global funds before spending', async () => {
  const f = fixture();
  await f.reserve();
  for (const key of ['global:p', 'user:u:p']) {
    assert.equal(f.state.budgets.get(key).availableMicros, 40);
    assert.equal(f.state.budgets.get(key).heldMicros, 60);
  }
});
test('failed user debit rolls back global debit', async () => {
  const f = fixture(100, 10);
  await assert.rejects(f.reserve(), /budget_unavailable/);
  assert.equal(f.state.budgets.get('global:p').availableMicros, 100);
  assert.equal(f.state.reservations.size, 0);
});
test('parallel requests cannot exceed simulated global budget', async () => {
  const f = fixture();
  const results = await Promise.allSettled([f.reserve(), f.reserve({ id: 'reservation_00002', userId: 'v' })]);
  assert.equal(results.filter(x => x.status === 'fulfilled').length, 1);
  assert.equal(f.state.budgets.get('global:p').availableMicros, 40);
});
test('parallel requests cannot exceed simulated user budget', async () => {
  const f = fixture(1000, 100);
  const results = await Promise.allSettled([f.reserve(), f.reserve({ id: 'reservation_00002' })]);
  assert.equal(results.filter(x => x.status === 'fulfilled').length, 1);
  assert.equal(f.state.budgets.get('user:u:p').availableMicros, 40);
});
test('duplicate reservation cannot authorize another request', async () => {
  const f = fixture(1000, 1000);
  await f.reserve();
  await assert.rejects(f.reserve(), /duplicate_reservation/);
  assert.equal(f.state.budgets.get('user:u:p').heldMicros, 60);
});
test('settlement releases unused amount, replay is idempotent', async () => {
  const f = fixture();
  await f.reserve();
  await f.settle();
  assert.equal((await f.settle()).replay, true);
  const budget = f.state.budgets.get('user:u:p');
  assert.equal(budget.availableMicros, 80);
  assert.equal(budget.heldMicros, 0);
  assert.equal(budget.spentMicros, 20);
  await assert.rejects(f.settle({ actualMicros: 21 }), /settlement_conflict/);
});
test('cross-user settlement is denied', async () => {
  const f = fixture();
  await f.reserve();
  await assert.rejects(f.settle({ userId: 'v' }), /reservation_not_found/);
});
test('unexpected cost freezes budgets and records overrun', async () => {
  const f = fixture();
  await f.reserve();
  await f.settle({ actualMicros: 110 });
  assert.equal(f.state.budgets.get('global:p').active, false);
  assert.equal(f.state.budgets.get('global:p').availableMicros, -10);
  await assert.rejects(f.reserve({ id: 'reservation_00002' }), /budget_unavailable/);
});
test('missing actual usage does not release reserved funds', async () => {
  const f = fixture();
  await f.reserve();
  await assert.rejects(f.settle({ actualMicros: undefined }));
  assert.equal(f.state.budgets.get('global:p').heldMicros, 60);
});
test('expired budgets reject reservations', async () => {
  const f = fixture();
  await assert.rejects(f.reserve({ now: 100 }), /budget_unavailable/);
});
