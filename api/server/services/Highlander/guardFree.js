'use strict';
const { integer } = require('./guardBudget');
const WINDOW_MS = 8 * 60 * 60 * 1000;
const PILOT = Object.freeze({ messagesPerWindow: 3, inputLimit: 1500, outputLimit: 300 });

/**
 * Free-tier admission policy, not a public endpoint or provider client.
 * Only trusted account status, a server-reviewed catalog, and verified
 * provider-wide quota configuration may reach this module.
 * Explicitly separate zero-price free credentials from paid credentials.
 */
function planFreeRequest({ account, catalog, model, inputTokens, now }) {
  integer(now, 0, Number.MAX_SAFE_INTEGER - WINDOW_MS, 'time');
  if (!account || account.verified !== true || account.plan !== 'free' ||
      typeof account.id !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(account.id)) {
    throw new Error('free_account_required');
  }
  const entry = catalog instanceof Map ? catalog.get(model) : undefined;
  if (!entry || entry.enabled !== true || entry.zeroCostVerified !== true ||
      entry.commercialUseApproved !== true || entry.privacyApproved !== true ||
      entry.freeCredentialIsolated !== true || entry.noPaidFallback !== true ||
      entry.inputRate !== 0 || entry.outputRate !== 0 || entry.extraRate !== 0 ||
      !Number.isSafeInteger(entry.expiresAt) || now >= entry.expiresAt ||
      typeof model !== 'string' || model.length > 200 ||
      /(?:\/auto|\/free|latest)$/i.test(model) ||
      typeof entry.quotaScope !== 'string' ||
      !/^[a-zA-Z0-9_-]{1,128}$/.test(entry.quotaScope)) {
    throw new Error('free_model_not_verified');
  }
  integer(inputTokens, 1, PILOT.inputLimit, 'input_tokens');
  const windowStart = Math.floor(now / WINDOW_MS) * WINDOW_MS;
  // Reserve the entire output allowance. A timeout or abort does not refund it.
  return Object.freeze({
    userId: account.id, model, quotaScope: entry.quotaScope,
    windowStart, windowEnd: windowStart + WINDOW_MS,
    messagesPerWindow: PILOT.messagesPerWindow,
    inputTokens, outputLimit: PILOT.outputLimit,
    reserveTokens: inputTokens + PILOT.outputLimit,
  });
}

/**
 * Quota buckets must be provisioned by a trusted server based on actual
 * provider reset times and account limits. Shared provider quotas MUST use
 * the same scope across models and accounts; add buckets for every applicable
 * provider limit. No automatic refill of provider budgets in this module.
 * Atomic debit via MongoDB transaction. No calls to an actual API.
 */
function createFreeQuota({ client, buckets, admissions }) {
  async function admit({ request, providerBuckets, id, now }) {
    integer(now, 0, Number.MAX_SAFE_INTEGER, 'time');
    if (typeof id !== 'string' || !/^[a-zA-Z0-9_-]{16,128}$/.test(id)) {
      throw new Error('invalid_admission_id');
    }
    if (!request || !/^[a-zA-Z0-9_-]{1,128}$/.test(request.userId ?? '') ||
        !/^[a-zA-Z0-9_-]{1,128}$/.test(request.quotaScope ?? '') ||
        !Number.isSafeInteger(request.windowStart) ||
        request.windowEnd !== request.windowStart + WINDOW_MS ||
        now < request.windowStart || now >= request.windowEnd ||
        request.messagesPerWindow !== PILOT.messagesPerWindow ||
        request.outputLimit !== PILOT.outputLimit ||
        request.reserveTokens !== request.inputTokens + PILOT.outputLimit) {
      throw new Error('invalid_or_expired_admission');
    }
    integer(request.inputTokens, 1, PILOT.inputLimit, 'input_tokens');
    if (!Array.isArray(providerBuckets) || providerBuckets.length === 0 ||
        providerBuckets.length > 16 ||
        providerBuckets.some(k => typeof k !== 'string' ||
          !k.startsWith('provider:' + request.quotaScope + ':') || k.length > 240) ||
        new Set(providerBuckets).size !== providerBuckets.length) {
      throw new Error('provider_quota_unknown');
    }
    const session = client.startSession();
    try {
      return await session.withTransaction(async () => {
        if (await admissions.findOne({ _id: id }, { session })) {
          throw new Error('duplicate_admission');
        }
        const userKey = 'user:' + request.userId + ':' + request.windowStart;
        // A deterministic unique _id prevents parallel first-use creation
        // from manufacturing an additional quota. Failed transactions roll back.
        await buckets.updateOne({ _id: userKey }, { $setOnInsert: {
          active: true, startsAt: request.windowStart, endsAt: request.windowEnd,
          remainingRequests: PILOT.messagesPerWindow,
          remainingTokens: PILOT.messagesPerWindow * (PILOT.inputLimit + PILOT.outputLimit),
        } }, { upsert: true, session });
        for (const key of [...providerBuckets, userKey]) {
          const updated = await buckets.updateOne({
            _id: key, active: true, startsAt: { $lte: now }, endsAt: { $gt: now },
            remainingRequests: { $gte: 1 }, remainingTokens: { $gte: request.reserveTokens },
          }, { $inc: { remainingRequests: -1, remainingTokens: -request.reserveTokens } }, { session });
          if (updated.modifiedCount !== 1) throw new Error('free_quota_exhausted');
        }
        await admissions.insertOne({
          _id: id, userId: request.userId, model: request.model,
          quotaScope: request.quotaScope, tokens: request.reserveTokens, createdAt: now,
        }, { session });
        return { id, outputLimit: request.outputLimit, windowEnd: request.windowEnd };
      }, { readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' } });
    } finally {
      await session.endSession();
    }
  }
  return { admit };
}

module.exports = { WINDOW_MS, PILOT, planFreeRequest, createFreeQuota };
