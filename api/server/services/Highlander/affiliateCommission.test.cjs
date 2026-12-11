'use strict';
// «real local sin IA»: node --test api/server/services/Highlander/affiliateCommission.test.cjs
// Casos portados de origin/highlander-guard:api/server/services/Highlander/guardCommercial.test.cjs
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { HOLD_MS, calculateCommission, preparePayout } = require('./affiliateCommission');

const payment = { id: 'pay1', customerId: 'customer', subscriptionId: 'sub', paidAt: 10, sourceVerified: true,
  reconciled: true, status: 'paid', refunded: false, disputed: false, fraudReview: 'clear', country: 'CO',
  currency: 'COP', plan: 'plus', amountMinor: 49900, paidPeriod: 1 };
const referral = { affiliateId: 'affiliate', customerId: 'customer', verified: true, direct: true, attributedAt: 0 };
const commission = (patch = {}, options = {}) => calculateCommission({ payment: { ...payment, ...patch }, referral, now: 100, ...options });

test('tasas y retención exactas', () => {
  assert.equal(commission().amountMinor, 9980);
  assert.equal(commission({ plan: 'pro', amountMinor: 99900 }).amountMinor, 9990);
  assert.equal(commission().releaseAt, 10 + HOLD_MS);
  assert.equal(commission().status, 'held');
});
test('rechaza pagos falsos, disputados, plan gratis y auto-referido', () => {
  for (const patch of [{ sourceVerified: false }, { reconciled: false }, { status: 'pending' }, { refunded: true },
    { disputed: true }, { fraudReview: 'review' }, { plan: 'free' }, { currency: 'MXN' }, { amountMinor: 0 }]) {
    assert.throws(() => commission(patch), /commission_not_eligible/);
  }
  assert.throws(() => commission({}, { referral: { ...referral, affiliateId: 'customer' } }), /commission_not_eligible/);
});
test('renovaciones solo con política explícita; máximo seis periodos', () => {
  assert.throws(() => commission({ paidPeriod: 2 }), /commission_not_eligible/);
  assert.equal(commission({ paidPeriod: 6 }, { renewalPolicy: 'six-paid-periods' }).amountMinor, 9980);
  assert.throws(() => commission({ paidPeriod: 7 }, { renewalPolicy: 'six-paid-periods' }), /commission_not_eligible/);
});
const risk = { fraudReview: 'clear', beneficiaryVerified: true, bankChangePending: false, affiliateVerified: true, affiliateId: 'affiliate' };
const payout = (patch = {}) => preparePayout({ commission: commission(), payment, referral, now: 10 + HOLD_MS, risk, alreadyPaid: false, ...patch });
test('el pago al afiliado solo queda en espera de aprobación humana', () => {
  assert.equal(payout().status, 'awaiting_human_approval');
  for (const patch of [{ now: 100 }, { alreadyPaid: true }, { risk: { ...risk, bankChangePending: true } },
    { risk: { ...risk, beneficiaryVerified: false } }, { commission: { ...commission(), amountMinor: 100000 } }]) {
    assert.throws(() => payout(patch), /payout_not_eligible/);
  }
  assert.throws(() => payout({ payment: { ...payment, refunded: true } }), /commission_not_eligible/);
});
