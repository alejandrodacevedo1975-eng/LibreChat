'use strict';

// Public reference list, NOT an approved production catalog.
// Both model prices and account-wide quotas must be checked independently.
const CANDIDATES = Object.freeze([
  Object.freeze({ model: 'nvidia/nemotron-3.5-lightning:free',
    name: 'Nemotron 3.5 Lightning', source: 'https://openrouter.ai/nvidia/nemotron-3.5-lightning:free' }),
  Object.freeze({ model: 'google/gemma-4-26b-a4b-it:free',
    name: 'Gemma 4 26B A4B', source: 'https://openrouter.ai/google/gemma-4-26b-a4b-it:free' }),
  Object.freeze({ model: 'nvidia/nemotron-3-ultra-550b-a55b:free',
    name: 'Nemotron 3 Ultra', source: 'https://openrouter.ai/nvidia/nemotron-3-ultra-550b-a55b:free' }),
  Object.freeze({ model: 'baidu/ernie-5.5-flash-preview:free',
    name: 'ERNIE 5.5 Flash Preview', source: 'https://openrouter.ai/baidu/ernie-5.5-flash-preview:free' }),
  Object.freeze({ model: 'google/gemma-4-31b-it:free',
    name: 'Gemma 4 31B', source: 'https://openrouter.ai/google/gemma-4-31b-it:free' }),
]);
const REVIEW_TTL_MS = 60 * 60 * 1000;
const QUOTA_SCOPE = 'openrouter-free-shared';

/**
 * Reviews come exclusively from a trusted administrative configuration.
 * No key or user request can approve a model. Default catalog is empty.
 * Only one shared scope across ALL OpenRouter free variants.
 */
function buildFreeCatalog(reviews = [], now = Date.now()) {
  if (!Number.isSafeInteger(now) || now < 0 || !Array.isArray(reviews)) {
    throw new Error('invalid_free_reviews');
  }
  const result = new Map();
  for (const r of reviews) {
    if (!r || !CANDIDATES.some(c => c.model === r.model) ||
        result.has(r.model) ||
        r.enabled !== true || r.commercialUseApproved !== true ||
        r.privacyApproved !== true || r.freeCredentialIsolated !== true ||
        r.noPaidFallback !== true || r.outputIncludesReasoning !== true ||
        r.providerPriceZeroVerified !== true ||
        r.inputRate !== 0 || r.outputRate !== 0 || r.extraRate !== 0 ||
        typeof r.provider !== 'string' || !/^[a-zA-Z0-9._/-]{1,100}$/.test(r.provider) ||
        typeof r.responseProvider !== 'string' || !r.responseProvider ||
        !Number.isSafeInteger(r.reviewedAt) || r.reviewedAt > now ||
        now - r.reviewedAt >= REVIEW_TTL_MS) {
      throw new Error('free_review_rejected');
    }
    result.set(r.model, Object.freeze({
      enabled: true, zeroCostVerified: true, commercialUseApproved: true,
      privacyApproved: true, freeCredentialIsolated: true, noPaidFallback: true,
      inputRate: 0, outputRate: 0, extraRate: 0,
      provider: r.provider, responseProvider: r.responseProvider,
      outputIncludesReasoning: true, quotaScope: QUOTA_SCOPE,
      expiresAt: r.reviewedAt + REVIEW_TTL_MS,
    }));
  }
  return result;
}

module.exports = { CANDIDATES, REVIEW_TTL_MS, QUOTA_SCOPE, buildFreeCatalog };
