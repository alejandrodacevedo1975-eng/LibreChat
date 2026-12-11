'use strict';
/**
 * HIGHLANDER: comisiones de afiliados (cálculo puro), integrado de forma SELECTIVA desde
 * origin/highlander-guard:api/server/services/Highlander/guardFinance.js
 * (allí convive con otro guardFinance.js -> conflicto add/add; por eso se copia aquí como
 * archivo nuevo y el guardFinance.js local queda intacto).
 * Tasas y retención = PROPUESTA del branch guard, pendiente de aprobación del propietario.
 * Sin acceso bancario, sin transferencias, sin pago automático: solo 'held' y
 * 'awaiting_human_approval'. Persistencia, rutas de referidos y antifraude: fase 2.
 */
const HOLD_MS = 30 * 86400000;
const AFFILIATE_BPS = Object.freeze({ free: 0, basic: 2000, plus: 2000, pro: 1000, business: 1000 });
const CURRENCY = Object.freeze({ CO: 'COP', MX: 'MXN', ES: 'EUR' });
const validId = (x) => typeof x === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(x);
const validTime = (x) => Number.isSafeInteger(x) && x >= 0;

function calculateCommission({ payment, referral, renewalPolicy = 'first-only', now }) {
  if (!validTime(now) || !payment || !referral ||
      !['first-only', 'six-paid-periods'].includes(renewalPolicy) ||
      !validId(payment.id) || !validId(payment.customerId) ||
      !validId(payment.subscriptionId) || !validId(referral.affiliateId) ||
      !validId(referral.customerId) || referral.customerId !== payment.customerId ||
      referral.affiliateId === payment.customerId || referral.verified !== true ||
      referral.direct !== true || !validTime(referral.attributedAt) ||
      !validTime(payment.paidAt) || payment.paidAt < referral.attributedAt ||
      payment.paidAt > now || payment.paidAt > Number.MAX_SAFE_INTEGER - HOLD_MS ||
      payment.sourceVerified !== true || payment.reconciled !== true ||
      payment.status !== 'paid' || payment.refunded !== false ||
      payment.disputed !== false || payment.fraudReview !== 'clear' ||
      !Object.hasOwn(CURRENCY, payment.country) ||
      payment.currency !== CURRENCY[payment.country] ||
      !Object.hasOwn(AFFILIATE_BPS, payment.plan) || AFFILIATE_BPS[payment.plan] === 0 ||
      !Number.isSafeInteger(payment.amountMinor) || payment.amountMinor <= 0 ||
      !Number.isSafeInteger(payment.paidPeriod) || payment.paidPeriod < 1 ||
      payment.paidPeriod > (renewalPolicy === 'first-only' ? 1 : 6)) {
    throw Error('commission_not_eligible');
  }
  const rateBps = AFFILIATE_BPS[payment.plan];
  const amountMinor = Number(BigInt(payment.amountMinor) * BigInt(rateBps) / 10000n);
  if (amountMinor <= 0) throw Error('commission_zero');
  return Object.freeze({
    paymentId: payment.id, customerId: payment.customerId, subscriptionId: payment.subscriptionId,
    affiliateId: referral.affiliateId, paidPeriod: payment.paidPeriod,
    currency: payment.currency, country: payment.country, amountMinor, rateBps,
    releaseAt: payment.paidAt + HOLD_MS, status: 'held',
  });
}

function preparePayout({ commission, payment, referral, now, renewalPolicy = 'first-only', risk, alreadyPaid }) {
  const current = calculateCommission({ payment, referral, now, renewalPolicy });
  if (!commission || commission.status !== 'held' || alreadyPaid !== false ||
      !risk || risk.fraudReview !== 'clear' || risk.beneficiaryVerified !== true ||
      risk.bankChangePending !== false || risk.affiliateVerified !== true ||
      risk.affiliateId !== commission.affiliateId || now < current.releaseAt ||
      Object.keys(current).some((key) => current[key] !== commission[key])) {
    throw Error('payout_not_eligible');
  }
  return Object.freeze({ paymentId: current.paymentId, affiliateId: current.affiliateId,
    amountMinor: current.amountMinor, currency: current.currency, status: 'awaiting_human_approval' });
}

module.exports = { HOLD_MS, AFFILIATE_BPS, calculateCommission, preparePayout };
