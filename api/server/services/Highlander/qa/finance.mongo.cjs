const { test } = require('node:test');
const assert = require('node:assert/strict');
const { mongo: { MongoClient } } = require('mongoose');
const { createFinanceLedger, createMongoFinanceStore } = require('../financeLedger');

// Intentionally fixed localhost-only target. No production URI or credentials read.
const URI = 'mongodb://127.0.0.1:27019/?replicaSet=highlander-ci&directConnection=true';
test('FINANCE real replica-set transactions, concurrency, duplicate evidence and restart', { timeout: 90000 }, async () => {
  const client = new MongoClient(URI, { serverSelectionTimeoutMS: 10000 });
  try {
    await client.connect();
    const db = client.db('highlander_finance_ci');
    const operations = await db.createCollection('highlander_finance_operations_v1');
    const scopes = await db.createCollection('highlander_finance_scopes_v1');
    const unprotected = createFinanceLedger(createMongoFinanceStore({ client, db }));
    await assert.rejects(unprotected.reserve({
      operationId: 'missing-index', tenant: 'test-tenant', user: 'test-user',
      provider: 'openrouter', model: 'synthetic', quote: 1,
      caps: { userDay: 100, userMonth: 100, platformDay: 100, platformMonth: 100 },
    }), /finance_evidence_index_required/);
    assert.equal(await operations.countDocuments(), 0);
    assert.equal(await scopes.countDocuments(), 0);
    await operations.createIndex({ provider: 1, evidenceId: 1 }, {
      name: 'unique_provider_evidence',
      unique: true,
      partialFilterExpression: { status: 'settled' },
    });
    const makeLedger = () => createFinanceLedger(createMongoFinanceStore({ client, db }), () => new Date('2026-12-06T12:00:00Z'));
    let ledger = makeLedger();
    const caps = { userDay: 100, userMonth: 100, platformDay: 100, platformMonth: 100 };
    const op = { tenant: 'test-tenant', user: 'test-user', provider: 'openrouter', model: 'synthetic', quote: 60, caps };
    const results = await Promise.allSettled(['a', 'b'].map(operationId => ledger.reserve({ ...op, operationId })));
    assert.equal(results.filter(r => r.status === 'fulfilled' && r.value.allowed).length, 1);
    const stored = await operations.find({}).toArray();
    assert.equal(stored.length, 1);
    const winner = stored[0]._id;
    const bill = { operationId: winner, tenant: op.tenant, user: op.user, actual: 30, evidenceId: 'synthetic-receipt-1' };
    await ledger.settle(bill);
    // Re-create the adapter to simulate application restart; durable state must persist.
    ledger = makeLedger();
    assert.equal((await ledger.settle(bill)).duplicate, true);
    assert.equal((await ledger.reserve({ ...op, operationId: winner })).duplicate, true);
    assert.equal((await ledger.reserve({ ...op, operationId: 'second', quote: 40 })).allowed, true);
    await assert.rejects(ledger.settle({ ...bill, operationId: 'second' }), error => error.code === 11000);
    const records = await operations.find({}).toArray();
    assert.equal(records.filter(r => r.status === 'settled').length, 1);
    assert.equal(records.find(r => r._id === 'second').status, 'reserved');
    const totals = await scopes.find({}).toArray();
    assert.equal(totals.length, 4);
    for (const row of totals) {
      assert.equal(row.spent, 30);
      assert.equal(row.reserved, 40);
    }
    await assert.rejects(ledger.settle({ ...bill, operationId: 'second', tenant: 'other', evidenceId: 'synthetic-receipt-2' }), /operation_not_found/);
    await ledger.settle({ ...bill, operationId: 'second', actual: 80, evidenceId: 'synthetic-receipt-2' });
    assert.equal((await ledger.reserve({ ...op, operationId: 'third', quote: 1 })).allowed, false);
    for (const row of await scopes.find({}).toArray()) {
      assert.equal(row.spent, 110);
      assert.equal(row.reserved, 0);
    }
  } finally { await client.close(); }
});
