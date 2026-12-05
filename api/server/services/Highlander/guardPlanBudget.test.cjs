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
  assert.equal(estimatePlan('MX','pro','mx-proposal').apiReserveMinor,29980);
  assert.equal(estimatePlan('MX','pro','mx-proposal').providerCreditsMicros,13531933);
  assert.equal(estimatePlan('MX','enterprise','mx-proposal').grossMinor,699900);
});
test('invalid inputs never resolve to a price', () => {
  for (const args of [['XX','pro'],['MX','enterprise'],['CO','pro','mx-proposal'],['__proto__','pro'],['MX','constructor']]) assert.throws(() => estimatePlan(...args));
});

test('affiliate rates follow subscription tier across countries and proposals', () => {
  const rates = { free: 0, basic: 2000, plus: 2000, pro: 1000, business: 1000, enterprise: 1000 };
  for (const [country, plans] of Object.entries(PREVIEW)) {
    for (const plan of Object.keys(plans)) {
      const q = estimatePlan(country, plan);
      assert.equal(q.affiliateBps, rates[plan]);
      assert.equal(q.affiliateReserveMinor, Math.ceil(q.grossMinor * rates[plan] / 10000));
      assert.equal(q.apiReserveMinor, Math.floor(q.grossMinor * 2000 / 10000));
    }
  }
  for (const plan of Object.keys(MX_PROPOSAL)) {
    const q = estimatePlan('MX', plan, 'mx-proposal');
    assert.equal(q.affiliateBps, rates[plan]);
    assert.equal(q.affiliateReserveMinor, Math.ceil(q.grossMinor * rates[plan] / 10000));
  }
  assert.equal(estimatePlan('CO','pro').affiliateReserveMinor,9990);
  assert.equal(estimatePlan('CO','business').affiliateReserveMinor,19990);
});

test('Colombian API limits reflect 20% across all paid plans', () => {
  for (const [plan, expected] of Object.entries({ basic: 3980, plus: 9980, pro: 19980, business: 39980 })) {
    assert.equal(estimatePlan('CO', plan).apiReserveMinor, expected);
  }
});
