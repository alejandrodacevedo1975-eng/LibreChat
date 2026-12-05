'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { PREVIEW, MX_PROPOSAL, estimatePlan } = require('./guardPlanBudget');
test('all preview plans reconcile exactly and do not grant entitlement', () => {
  for (const [country, plans] of Object.entries(PREVIEW)) {
    for (const plan of Object.keys(plans)) {
      const q = estimatePlan(country, plan);
      assert.equal(q.status, 'proposal_only');
      assert.equal(q.grossMinor, q.taxReserveMinor + q.affiliateReserveMinor + q.paymentReserveMinor + q.apiReserveMinor + q.remainingBeforeOperatingCostsMinor);
      assert.ok(q.remainingBeforeOperatingCostsMinor >= 0);
      assert.ok(q.providerCreditsMicros <= q.budgetMicros);
    }
  }
});
test('free plan has no paid API budget', () => {
  for (const country of Object.keys(PREVIEW)) assert.equal(estimatePlan(country,'free').budgetMicros,0);
});
test('Mexican price proposal does not modify the preview', () => {
  assert.equal(estimatePlan('MX','pro').grossMinor,54900);
  assert.equal(estimatePlan('MX','pro','mx-proposal').grossMinor,149900);
  assert.equal(estimatePlan('MX','pro','mx-proposal').apiReserveMinor,44970);
  assert.equal(estimatePlan('MX','pro','mx-proposal').providerCreditsMicros,20297900);
  assert.equal(estimatePlan('MX','enterprise','mx-proposal').grossMinor,699900);
});
test('invalid inputs never resolve to a price', () => {
  for (const args of [['XX','pro'],['MX','enterprise'],['CO','pro','mx-proposal'],['__proto__','pro'],['MX','constructor']]) assert.throws(() => estimatePlan(...args));
});
