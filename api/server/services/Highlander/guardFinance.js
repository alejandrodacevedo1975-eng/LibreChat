'use strict';
const { POLICY, ASSUMPTIONS } = require('./guardPlanBudget');
const HOLD_MS = 30 * 86400000;
const validId = x => typeof x === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(x);
const validTime = x => Number.isSafeInteger(x) && x >= 0;

/**
 * Pure calculation from trusted, reconciled payment and referral records.
 * No bank access, no transfer, no automatic payout. Renewals disabled unless
 * explicitly approved as business policy. Six paid periods is a proposal.
 */
function calculateCommission({ payment, referral, renewalPolicy = 'first-only', now }) {
  if (!validTime(now) || !payment || !referral ||
      !['first-only','six-paid-periods'].includes(renewalPolicy) ||
      !validId(payment.id) || !validId(payment.customerId) ||
      !validId(payment.subscriptionId) || !validId(referral.affiliateId) ||
      !validId(referral.customerId) || referral.customerId !== payment.customerId ||
      referral.affiliateId === payment.customerId || referral.verified !== true ||
      referral.direct !== true || !validTime(referral.attributedAt) ||
      !validTime(payment.paidAt) || payment.paidAt < referral.attributedAt ||
      payment.paidAt > now || payment.paidAt > Number.MAX_SAFE_INTEGER-HOLD_MS ||
      payment.sourceVerified !== true || payment.reconciled !== true ||
      payment.status !== 'paid' || payment.refunded !== false ||
      payment.disputed !== false || payment.fraudReview !== 'clear' ||
      !Object.hasOwn(ASSUMPTIONS,payment.country) ||
      payment.currency !== ASSUMPTIONS[payment.country].currency ||
      !Object.hasOwn(POLICY.affiliateBps,payment.plan) ||
      POLICY.affiliateBps[payment.plan] === 0 ||
      !Number.isSafeInteger(payment.amountMinor) || payment.amountMinor <= 0 ||
      !Number.isSafeInteger(payment.paidPeriod) || payment.paidPeriod < 1 ||
      payment.paidPeriod > (renewalPolicy === 'first-only' ? 1 : 6)) {
    throw Error('commission_not_eligible');
  }
  const rateBps = POLICY.affiliateBps[payment.plan];
  const amountMinor = Number(BigInt(payment.amountMinor)*BigInt(rateBps)/10000n);
  if (amountMinor <= 0) throw Error('commission_zero');
  return Object.freeze({
    // Database must uniquely enforce both payment identity and
    // customer/referral paid period across subscription replacements.
    paymentId:payment.id, customerId:payment.customerId, subscriptionId:payment.subscriptionId,
    affiliateId:referral.affiliateId, paidPeriod:payment.paidPeriod,
    currency:payment.currency, country:payment.country, amountMinor, rateBps,
    releaseAt:payment.paidAt+HOLD_MS, status:'held',
  });
}

// Recheck current payment and risk state before preparing an authorization.
// Human approval and transactional payout idempotency are still required.
function preparePayout({ commission, payment, referral, now, renewalPolicy = 'first-only',
  risk, alreadyPaid }) {
  const current = calculateCommission({payment,referral,now,renewalPolicy});
  if (!commission || commission.status !== 'held' || alreadyPaid !== false ||
      !risk || risk.fraudReview !== 'clear' || risk.beneficiaryVerified !== true ||
      risk.bankChangePending !== false || risk.affiliateVerified !== true ||
      risk.affiliateId !== commission.affiliateId || now < current.releaseAt ||
      Object.keys(current).some(key => current[key] !== commission[key])) {
    throw Error('payout_not_eligible');
  }
  return Object.freeze({ paymentId:current.paymentId, affiliateId:current.affiliateId,
    amountMinor:current.amountMinor, currency:current.currency, status:'awaiting_human_approval' });
}
module.exports={HOLD_MS,calculateCommission,preparePayout};
