'use strict';

const { MAX_MICROS, integer } = require('./guardBudget');

/**
 * Separate budget and reservation documents; one transaction covers the
 * global and user debit. No collection is touched until explicitly called.
 * Use only against a replica set with transactions enabled.
 * Budget documents are provisioned by a trusted billing/admin process.
 * A reservation id must be generated on the server for each attempt.
 */
function createGuardLedger({ client, budgets, reservations }) {
  async function atomic(fn) {
    const session = client.startSession();
    try {
      return await session.withTransaction(() => fn(session), {
        readConcern: { level: 'snapshot' },
        writeConcern: { w: 'majority' },
      });
    } finally {
      await session.endSession();
    }
  }

  function keys({ userId, period }) {
    if (typeof userId !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(userId) ||
        typeof period !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(period)) {
      throw new Error('invalid_budget_scope');
    }
    return ['global:' + period, 'user:' + userId + ':' + period];
  }

  function validId(id) {
    if (typeof id !== 'string' || !/^[a-zA-Z0-9_-]{16,128}$/.test(id)) {
      throw new Error('invalid_reservation_id');
    }
  }

  async function reserve({ userId, period, id, model, amountMicros, now }) {
    validId(id);
    integer(amountMicros, 1, MAX_MICROS, 'reservation');
    integer(now, 0, Number.MAX_SAFE_INTEGER, 'now');
    if (typeof model !== 'string' || model.length === 0 || model.length > 200) {
      throw new Error('invalid_model');
    }
    const scope = keys({ userId, period });
    return atomic(async (session) => {
      // A duplicate id must not authorize another provider call.
      const previous = await reservations.findOne({ _id: id }, { session });
      if (previous) throw new Error('duplicate_reservation');
      for (const key of scope) {
        const result = await budgets.updateOne(
          { _id: key, active: true, startsAt: { $lte: now },
            endsAt: { $gt: now }, availableMicros: { $gte: amountMicros } },
          { $inc: { availableMicros: -amountMicros, heldMicros: amountMicros } },
          { session },
        );
        if (result.modifiedCount !== 1) throw new Error('budget_unavailable');
      }
      await reservations.insertOne({
        _id: id, userId, period, model, amountMicros, state: 'held', createdAt: now,
      }, { session });
      return { id, amountMicros };
    });
  }

  /**
   * Only reconcile with trusted provider billing evidence. Unknown usage
   * remains held; disconnection or a timeout is not proof of zero cost.
   * Costs over the reserved amount freeze both budgets for manual review.
   */
  async function settle({ id, userId, period, actualMicros, now }) {
    validId(id);
    integer(actualMicros, 0, MAX_MICROS, 'actual');
    integer(now, 0, Number.MAX_SAFE_INTEGER, 'now');
    const scope = keys({ userId, period });
    return atomic(async (session) => {
      const record = await reservations.findOne({ _id: id, userId, period }, { session });
      if (!record) throw new Error('reservation_not_found');
      if (record.state === 'settled') {
        if (record.actualMicros !== actualMicros) throw new Error('settlement_conflict');
        return { state: 'settled', replay: true };
      }
      if (record.state !== 'held') throw new Error('invalid_reservation_state');
      const reserved = integer(record.amountMicros, 1, MAX_MICROS, 'reservation');
      const excess = Math.max(0, actualMicros - reserved);
      const release = Math.max(0, reserved - actualMicros);
      for (const key of scope) {
        const delta = {
          $inc: { heldMicros: -reserved, spentMicros: actualMicros, availableMicros: release - excess },
        };
        if (excess > 0) delta.$set = { active: false, reviewRequired: true };
        const result = await budgets.updateOne(
          { _id: key, heldMicros: { $gte: reserved } }, delta, { session },
        );
        if (result.modifiedCount !== 1) throw new Error('budget_inconsistent');
      }
      const result = await reservations.updateOne(
        { _id: id, userId, period, state: 'held' },
        { $set: { state: 'settled', actualMicros, settledAt: now, excessMicros: excess } },
        { session },
      );
      if (result.modifiedCount !== 1) throw new Error('reservation_conflict');
      return { state: 'settled', replay: false, excessMicros: excess };
    });
  }

  // Keep the provider reference even when the usage amount is absent.
  async function recordGeneration({ id, userId, period, generationId }) {
    validId(id);
    keys({ userId, period });
    if (typeof generationId !== 'string' || !generationId || generationId.length > 200) {
      throw new Error('invalid_generation_id');
    }
    const result = await reservations.updateOne(
      { _id: id, userId, period, state: 'held',
        $or: [{ generationId: { $exists: false } }, { generationId }] },
      { $set: { generationId } },
    );
    if (result.matchedCount !== 1) throw new Error('generation_conflict');
  }

  return { reserve, settle, recordGeneration };
}

module.exports = { createGuardLedger };
