'use strict';

/**
 * HIGHLANDER GUARD — integer USD micro-unit accounting.
 * Pricing and limits are trusted server configuration, never request fields.
 * The estimate is valid only for a bounded, single text inference, with
 * provider-enforced input/output limits, no tools, retries or extra charges.
 */
const MAX_MICROS = 1_000_000_000_000;
const MAX_TOKENS = 10_000_000;
const MAX_RATE = 1_000_000_000;

function integer(value, min, max, name) {
  if (!Number.isSafeInteger(value) || value < min || value > max) {
    throw new Error('invalid_' + name);
  }
  return value;
}

function quoteText({ inputLimit, outputLimit, inputRate, outputRate, feeBps = 0 }) {
  integer(inputLimit, 1, MAX_TOKENS, 'input_limit');
  integer(outputLimit, 1, MAX_TOKENS, 'output_limit');
  integer(inputRate, 0, MAX_RATE, 'input_rate');
  integer(outputRate, 0, MAX_RATE, 'output_rate');
  integer(feeBps, 0, 10000, 'fee_bps');
  // Rates are micro-USD per million tokens; round every reservation UP.
  const raw = BigInt(inputLimit) * BigInt(inputRate) +
    BigInt(outputLimit) * BigInt(outputRate);
  const numerator = raw * BigInt(10000 + feeBps);
  const denominator = 1000000n * 10000n;
  const amount = Number((numerator + denominator - 1n) / denominator);
  return integer(amount, 1, MAX_MICROS, 'reservation');
}

function authorizeText({ entitlement, catalog, model, now }) {
  if (!entitlement || entitlement.active !== true ||
      !Array.isArray(entitlement.allowedModels) ||
      !entitlement.allowedModels.includes(model) ||
      !Number.isSafeInteger(now) ||
      !Number.isSafeInteger(entitlement.startsAt) ||
      !Number.isSafeInteger(entitlement.endsAt) ||
      now < entitlement.startsAt || now >= entitlement.endsAt) {
    throw new Error('premium_not_authorized');
  }
  const entry = catalog instanceof Map ? catalog.get(model) : undefined;
  if (!entry || entry.enabled !== true || entry.boundedTextOnly !== true) {
    throw new Error('model_not_approved');
  }
  return Object.freeze({
    model,
    inputLimit: entry.inputLimit,
    outputLimit: entry.outputLimit,
    reservationMicros: quoteText(entry),
  });
}

module.exports = { MAX_MICROS, integer, quoteText, authorizeText };
