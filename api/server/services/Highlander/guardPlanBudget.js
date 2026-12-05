'use strict';

/**
 * Commercial planning only. Never grants an entitlement, charges a customer,
 * or provisions a budget. All values must be approved before activation.
 * Price and reserves use minor currency units; USD budgets use microdollars.
 */
const PREVIEW = Object.freeze({
  CO: Object.freeze({ free: 0, basic: 19900, plus: 49900, pro: 99900, business: 199900 }),
  MX: Object.freeze({ free: 0, basic: 10900, plus: 24900, pro: 54900, business: 109900 }),
  ES: Object.freeze({ free: 0, basic: 599, plus: 1299, pro: 2999, business: 5999 }),
});
const MX_PROPOSAL = Object.freeze({
  free: 0, basic: 10900, plus: 29900, pro: 149900, business: 299900, enterprise: 699900,
});
const ASSUMPTIONS = Object.freeze({
  CO: Object.freeze({ currency: 'COP', minorPerUsd: 3700, taxBps: 1900 }),
  MX: Object.freeze({ currency: 'MXN', minorPerUsd: 2100, taxBps: 1600 }),
  ES: Object.freeze({ currency: 'EUR', minorPerUsd: 100, taxBps: 2100 }),
});
const POLICY = Object.freeze({ apiBps: 2000, affiliateBps: Object.freeze({ free: 0, basic: 2000, plus: 2000, pro: 1000, business: 1000, enterprise: 1000 }), paymentBps: 500, feeBps: 550 });
function ceilDiv(a, b) { return (a + b - 1n) / b; }

function estimatePlan(country, plan, scenario = 'preview') {
  if (!Object.hasOwn(ASSUMPTIONS, country)) throw new Error('invalid_country');
  if (scenario !== 'preview' && !(scenario === 'mx-proposal' && country === 'MX')) {
    throw new Error('invalid_scenario');
  }
  const prices = scenario === 'preview' ? PREVIEW[country] : MX_PROPOSAL;
  if (!Object.hasOwn(prices, plan)) throw new Error('invalid_plan');
  const { currency, minorPerUsd, taxBps } = ASSUMPTIONS[country];
  const gross = BigInt(prices[plan]);
  // Planning assumption: displayed gross price includes consumption tax.
  const tax = ceilDiv(gross * BigInt(taxBps), BigInt(10000 + taxBps));
  const affiliate = ceilDiv(gross * BigInt(POLICY.affiliateBps[plan]), 10000n);
  const payment = ceilDiv(gross * BigInt(POLICY.paymentBps), 10000n);
  const api = gross * BigInt(POLICY.apiBps) / 10000n;
  const remaining = gross - tax - affiliate - payment - api;
  const budgetMicros = api * 1000000n / BigInt(minorPerUsd);
  // The held amount includes funding fees; do not count them twice.
  const providerCreditsMicros = budgetMicros * 10000n / BigInt(10000 + POLICY.feeBps);
  return Object.freeze({
    country, plan, scenario, currency, status: 'proposal_only',
    grossMinor: Number(gross), taxReserveMinor: Number(tax),
    affiliateBps: POLICY.affiliateBps[plan], affiliateReserveMinor: Number(affiliate), paymentReserveMinor: Number(payment),
    apiReserveMinor: Number(api), remainingBeforeOperatingCostsMinor: Number(remaining),
    budgetMicros: Number(budgetMicros), providerCreditsMicros: Number(providerCreditsMicros),
  });
}
module.exports = { PREVIEW, MX_PROPOSAL, ASSUMPTIONS, POLICY, estimatePlan };
