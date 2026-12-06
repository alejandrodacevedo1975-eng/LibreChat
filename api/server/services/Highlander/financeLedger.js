const { checkBudget, settlement } = require('./guardFinance');

const NAMES = ['userDay', 'userMonth', 'platformDay', 'platformMonth'];
function id(value) {
  if (typeof value !== 'string' || !value.trim() || value.length > 200) throw new Error('invalid_id');
  return value;
}
function money(value) {
  if (!Number.isSafeInteger(value) || value < 0) throw new Error('invalid_amount');
  return value;
}
function add(a, b) {
  return money(a + b);
}
function keys({ tenant, user, date }) {
  id(tenant); id(user);
  const iso = date.toISOString();
  const day = iso.slice(0, 10);
  const month = iso.slice(0, 7);
  // JSON tuple keys prevent ambiguous delimiter concatenation.
  return {
    userDay: JSON.stringify(['userDay', tenant, user, day]),
    userMonth: JSON.stringify(['userMonth', tenant, user, month]),
    platformDay: JSON.stringify(['platformDay', day]),
    platformMonth: JSON.stringify(['platformMonth', month]),
  };
}
function createFinanceLedger(store, now = () => new Date()) {
  // store.transaction must commit all operations atomically and retry write conflicts.
  return {
    async reserve({ operationId, tenant, user, provider, model, quote, caps }) {
      [operationId, tenant, user, provider, model].forEach(id);
      money(quote);
      for (const n of NAMES) money(caps?.[n]);
      const at = now();
      const scopeKeys = keys({ tenant, user, date: at });
      return store.transaction(async (tx) => {
        const previous = await tx.getOperation(operationId);
        if (previous) {
          if (previous.tenant !== tenant || previous.user !== user ||
              previous.provider !== provider || previous.model !== model ||
              previous.quote !== quote) throw new Error('operation_conflict');
          // A duplicate reservation is never authorization to invoke a provider again.
          return { allowed: false, duplicate: true, status: previous.status };
        }
        const scopes = {};
        for (const n of NAMES) {
          const state = await tx.getScope(scopeKeys[n]);
          scopes[n] = { cap: caps[n], spent: state?.spent ?? 0, reserved: state?.reserved ?? 0 };
        }
        const decision = checkBudget({ quote, scopes });
        if (!decision.allowed) return decision;
        for (const n of NAMES) {
          const { spent, reserved } = scopes[n];
          await tx.putScope(scopeKeys[n], { spent, reserved: add(reserved, quote) });
        }
        await tx.insertOperation({
          _id: operationId, tenant, user, provider, model, quote, scopeKeys,
          createdAt: at, status: 'reserved',
        });
        return { allowed: true, operationId };
      });
    },
    async settle({ operationId, tenant, user, actual, evidenceId }) {
      [operationId, tenant, user, evidenceId].forEach(id);
      money(actual);
      const at = now();
      return store.transaction(async (tx) => {
        const op = await tx.getOperation(operationId);
        if (!op || op.tenant !== tenant || op.user !== user) throw new Error('operation_not_found');
        if (op.status === 'settled') {
          if (op.actual !== actual || op.evidenceId !== evidenceId) throw new Error('settlement_conflict');
          return { duplicate: true, ...settlement({ reserved: op.quote, actual }) };
        }
        if (op.status !== 'reserved') throw new Error('invalid_status');
        const result = settlement({ reserved: op.quote, actual });
        for (const n of NAMES) {
          const k = op.scopeKeys[n];
          const state = await tx.getScope(k);
          if (!state || money(state.reserved) < op.quote) throw new Error('ledger_inconsistent');
          await tx.putScope(k, { spent: add(money(state.spent), actual), reserved: state.reserved - op.quote });
        }
        await tx.updateOperation(operationId, { status: 'settled', actual, evidenceId, settledAt: at, overrun: result.overrun });
        return { duplicate: false, ...result };
      });
    },
  };
}

/**
 * Opt-in MongoDB adapter. Inject a dedicated MongoClient and database.
 * Collections must be explicitly provisioned in a replica set before use.
 * No connection, collection creation or writes occur on import.
 * No production routes currently call this module.
 */
function createMongoFinanceStore({ client, db }) {
  const operations = db.collection('highlander_finance_operations_v1');
  const scopes = db.collection('highlander_finance_scopes_v1');
  // No automatic schema changes. Verify the invariant before any transactional write.
  async function verifyEvidenceIndex() {
    const indexes = await operations.listIndexes().toArray();
    const valid = indexes.some(index => index.unique === true && index.sparse !== true &&
      index.hidden !== true && Object.keys(index.key ?? {}).join(',') === 'provider,evidenceId' &&
      index.key.provider === 1 && index.key.evidenceId === 1 &&
      Object.keys(index.partialFilterExpression ?? {}).length === 1 &&
      index.partialFilterExpression.status === 'settled' &&
      (!index.collation || index.collation.locale === 'simple'));
    if (!valid) throw new Error('finance_evidence_index_required');
  }
  return {
    async transaction(work) {
      await verifyEvidenceIndex();
      const session = client.startSession();
      try {
        return await session.withTransaction(async () => work({
          getOperation: (_id) => operations.findOne({ _id }, { session }),
          getScope: (_id) => scopes.findOne({ _id }, { session }),
          putScope: (_id, values) => scopes.updateOne({ _id }, { $set: values }, { session, upsert: true }),
          insertOperation: (record) => operations.insertOne(record, { session }),
          updateOperation: async (_id, values) => {
            const result = await operations.updateOne({ _id, status: 'reserved' }, { $set: values }, { session });
            if (result.matchedCount !== 1) throw new Error('settlement_conflict');
          },
        }), { readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' }, readPreference: 'primary' });
      } finally {
        await session.endSession();
      }
    },
  };
}
module.exports = { createFinanceLedger, createMongoFinanceStore };
