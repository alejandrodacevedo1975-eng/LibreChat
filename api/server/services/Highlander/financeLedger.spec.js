const { createFinanceLedger } = require('./financeLedger');

// Test double serializes transactions and rolls back failures. It is NOT a production store.
function memoryStore() {
  let operations = new Map(), scopes = new Map(), queue = Promise.resolve();
  return {
    transaction(work) {
      const run = queue.then(async () => {
        const o = new Map(operations), s = new Map(scopes);
        const result = await work({
          getOperation: async (key) => o.get(key),
          getScope: async (key) => s.get(key),
          putScope: async (key, value) => { s.set(key, value); },
          insertOperation: async (record) => {
            if (o.has(record._id)) throw new Error('duplicate');
            o.set(record._id, record);
          },
          updateOperation: async (key, value) => { o.set(key, { ...o.get(key), ...value }); },
        });
        operations = o; scopes = s;
        return result;
      });
      queue = run.catch(() => {});
      return run;
    },
    scopes: () => [...scopes.entries()],
  };
}
const caps = { userDay: 100, userMonth: 100, platformDay: 100, platformMonth: 100 };
const base = { operationId: 'a', tenant: 't', user: 'u', provider: 'groq', model: 'm', quote: 60, caps };
const bill = { operationId: 'a', tenant: 't', user: 'u', actual: 70, evidenceId: 'invoice-1' };

describe('HIGHLANDER FINANCE ledger', () => {
  let store, ledger, date;
  beforeEach(() => {
    store = memoryStore();
    date = new Date('2026-12-05T23:59:59Z');
    ledger = createFinanceLedger(store, () => date);
  });
  test('atomic contract: parallel requests cannot both exceed shared budget', async () => {
    const results = await Promise.all([ledger.reserve(base), ledger.reserve({ ...base, operationId: 'b' })]);
    expect(results.filter((r) => r.allowed)).toHaveLength(1);
    expect(store.scopes().every(([, s]) => s.reserved === 60)).toBe(true);
  });
  test('duplicate reserve never authorizes a second provider call', async () => {
    await ledger.reserve(base);
    expect(await ledger.reserve(base)).toMatchObject({ allowed: false, duplicate: true });
    await expect(ledger.reserve({ ...base, quote: 1 })).rejects.toThrow('operation_conflict');
  });
  test('settles full actual cost, including overrun, only once', async () => {
    await ledger.reserve(base);
    expect(await ledger.settle(bill)).toMatchObject({ overrun: true, excess: 10, duplicate: false });
    expect(await ledger.settle(bill)).toMatchObject({ duplicate: true });
    expect(store.scopes().every(([, s]) => s.spent === 70 && s.reserved === 0)).toBe(true);
    await expect(ledger.settle({ ...bill, actual: 71 })).rejects.toThrow('settlement_conflict');
  });
  test('a different tenant cannot settle the operation', async () => {
    await ledger.reserve(base);
    await expect(ledger.settle({ ...bill, tenant: 'other' })).rejects.toThrow('operation_not_found');
    expect(store.scopes().every(([, s]) => s.reserved === 60)).toBe(true);
  });
  test('global limit applies across different tenants', async () => {
    await ledger.reserve(base);
    expect(await ledger.reserve({ ...base, operationId: 'b', tenant: 'other' })).toMatchObject({
      allowed: false, blocked: ['platformDay', 'platformMonth'],
    });
  });
  test('settlement uses original UTC day and month', async () => {
    date = new Date('2026-12-31T23:59:59Z');
    await ledger.reserve(base);
    date = new Date('2027-01-01T00:00:01Z');
    await ledger.settle(bill);
    expect(store.scopes().every(([k, s]) => k.includes('2026-12') && s.spent === 70)).toBe(true);
  });
  test('missing provider evidence cannot release reserves', async () => {
    await ledger.reserve(base);
    await expect(ledger.settle({ ...bill, evidenceId: '' })).rejects.toThrow('invalid_id');
    expect(store.scopes().every(([, s]) => s.reserved === 60)).toBe(true);
  });
});
