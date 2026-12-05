'use strict';

const { randomUUID } = require('node:crypto');
const { authorizeText, MAX_MICROS, integer } = require('./guardBudget');

/**
 * Isolated, non-streaming premium text adapter. Not mounted on any route.
 * All dependencies (catalog, authenticated user/entitlement lookup, tokenizer,
 * ledger and API key) must be supplied by trusted server code.
 */
function createPremiumText({
  ledger, catalog, loadEntitlement, countInputTokens,
  env = process.env, fetchImpl = fetch, now = Date.now, newId = randomUUID,
}) {
  return async function premiumText({ userId, model, messages }) {
    if (env.HIGHLANDER_PREMIUM_ENABLED !== 'true' ||
        typeof env.HIGHLANDER_PREMIUM_OPENROUTER_KEY !== 'string' ||
        !env.HIGHLANDER_PREMIUM_OPENROUTER_KEY.trim()) {
      throw new Error('premium_disabled');
    }
    if (typeof userId !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(userId) ||
        typeof model !== 'string' || !Array.isArray(messages) ||
        messages.length === 0 || messages.length > 100) {
      throw new Error('invalid_premium_request');
    }
    const clean = messages.map((m) => {
      if (!m || !['system', 'user', 'assistant'].includes(m.role) ||
          typeof m.content !== 'string' || m.content.length > 100000) {
        throw new Error('text_only');
      }
      return { role: m.role, content: m.content };
    });
    if (JSON.stringify(clean).length > 200000) throw new Error('input_too_large');
    const entitlement = await loadEntitlement(userId);
    const entry = catalog instanceof Map ? catalog.get(model) : undefined;
    const quote = authorizeText({ entitlement, catalog, model, now: now() });
    // Require a reviewed exact model/provider configuration, not auto or aliases.
    if (!entry.provider || typeof entry.provider !== 'string' ||
        !/^[a-zA-Z0-9._/-]+$/.test(entry.provider) ||
        !/^(openai|anthropic|google)\/[a-zA-Z0-9._-]+$/.test(model) ||
        /(?:latest|auto)$/i.test(model) ||
        !Number.isSafeInteger(entry.expiresAt) || now() >= entry.expiresAt ||
        entry.priceVerified !== true || entry.outputIncludesReasoning !== true) {
      throw new Error('unverified_premium_model');
    }
    // The supplied server tokenizer must conservatively count the actual model
    // prompt including formatting overhead. Unknown counts are rejected.
    const tokens = await countInputTokens(model, clean);
    integer(tokens, 1, quote.inputLimit, 'input_tokens');
    const id = newId();
    const period = entitlement.period;
    await ledger.reserve({ id, userId, period, model, amountMicros: quote.reservationMicros, now: now() });

    // Exactly one outbound attempt, no tools/plugins, no retries, no fallback.
    // On timeout, error or missing billing evidence, keep the hold.
    const response = await fetchImpl('https://openrouter.ai/api/v1/chat/completions', {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(120000),
      headers: {
        Authorization: 'Bearer ' + env.HIGHLANDER_PREMIUM_OPENROUTER_KEY,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model, messages: clean, stream: false,
        max_completion_tokens: quote.outputLimit,
        provider: {
          only: [entry.provider], allow_fallbacks: false, require_parameters: true,
          max_price: { prompt: entry.inputRate / 1000000, completion: entry.outputRate / 1000000 },
        },
      }),
    });
    if (!response.ok) {
      await response.body?.cancel().catch(() => {});
      throw new Error('premium_provider_error');
    }
    const payload = await response.json();
    if (typeof payload.id !== 'string' || !payload.id || payload.id.length > 200) {
      throw new Error('missing_generation_id');
    }
    await ledger.recordGeneration({ id, userId, period, generationId: payload.id });
    const cost = payload.usage?.cost;
    if (typeof cost !== 'number' || !Number.isFinite(cost) || cost < 0 ||
        payload.model !== model) {
      throw new Error('premium_usage_unverified');
    }
    // OpenRouter charges credits; add the configured funding fee reserve.
    const actualMicros = integer(Math.ceil(cost * 1000000 * (1 + (entry.feeBps ?? 0) / 10000)),
      0, MAX_MICROS, 'provider_cost');
    const settlement = await ledger.settle({ id, userId, period, actualMicros, now: now() });
    if (settlement.excessMicros > 0) throw new Error('premium_budget_review');
    const answer = payload.choices?.[0]?.message?.content;
    if (typeof answer !== 'string') throw new Error('premium_no_text');
    return { text: answer, model, generationId: payload.id, actualMicros };
  };
}

module.exports = { createPremiumText };
