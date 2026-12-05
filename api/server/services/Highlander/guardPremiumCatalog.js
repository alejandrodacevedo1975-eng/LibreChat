'use strict';
const { quoteText } = require('./guardBudget');

// Reference prices: USD micro-units per million tokens, 2026-12-05.
// Not a production allowlist. Requires independent, current endpoint review.
const REFERENCES = Object.freeze([
  ['openai/gpt-6.2-sol',2000000,10000000,'plus'],
  ['google/gemini-4-hydrogen',1500000,7500000,'plus'],
  ['anthropic/claude-sonnet-5.5',2000000,10000000,'plus'],
  ['openai/gpt-6.2-astra',8000000,40000000,'pro'],
  ['google/gemini-4-carbon',4000000,20000000,'pro'],
  ['anthropic/claude-opus-5.5',4000000,20000000,'pro'],
].map(([model,inputRate,outputRate,minPlan]) => Object.freeze({model,inputRate,outputRate,minPlan})));
const RANK = Object.freeze({free:0,basic:1,plus:2,pro:3,business:4,enterprise:5});
const TTL = 3600000;
function preparePremium({ subscription, reviews = [], now = Date.now() }) {
  const catalog = new Map();
  if (!Number.isSafeInteger(now) || now < 0 || !subscription ||
    subscription.paymentVerified !== true || subscription.active !== true ||
    !Object.hasOwn(RANK,subscription.plan) || RANK[subscription.plan] < 2 ||
    !Number.isSafeInteger(subscription.startsAt) || !Number.isSafeInteger(subscription.endsAt) ||
    now < subscription.startsAt || now >= subscription.endsAt ||
    typeof subscription.period !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(subscription.period) ||
    !Array.isArray(reviews)) throw Error('premium_subscription_required');
  const seen = new Set();
  for (const r of reviews) {
    const ref = REFERENCES.find(x => x.model === r?.model);
    if (!ref || seen.has(r.model) || r.enabled !== true || r.commercialUseApproved !== true ||
      r.privacyApproved !== true || r.outputIncludesReasoning !== true ||
      r.priceVerified !== true || r.noExtraChargesVerified !== true ||
      typeof r.provider !== 'string' || !/^[a-zA-Z0-9._/-]{1,100}$/.test(r.provider) ||
      !Number.isSafeInteger(r.reviewedAt) || r.reviewedAt > now || now-r.reviewedAt >= TTL ||
      !Number.isSafeInteger(r.inputRate) || r.inputRate <= 0 || r.inputRate > ref.inputRate ||
      !Number.isSafeInteger(r.outputRate) || r.outputRate <= 0 || r.outputRate > ref.outputRate) {
      throw Error('premium_review_rejected');
    }
    seen.add(r.model);
    if (RANK[subscription.plan] < RANK[ref.minPlan]) continue;
    const entry = Object.freeze({ enabled:true,boundedTextOnly:true,provider:r.provider,
      priceVerified:true,outputIncludesReasoning:true,expiresAt:r.reviewedAt+TTL,
      inputRate:r.inputRate,outputRate:r.outputRate,inputLimit:10000,outputLimit:4000,feeBps:550 });
    quoteText(entry);
    catalog.set(r.model,entry);
  }
  return {catalog,entitlement:Object.freeze({active:true,period:subscription.period,
    startsAt:subscription.startsAt,endsAt:subscription.endsAt,allowedModels:Object.freeze([...catalog.keys()])})};
}
module.exports={REFERENCES,preparePremium};
