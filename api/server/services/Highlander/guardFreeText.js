'use strict';
const { randomUUID } = require('node:crypto');
const { planFreeRequest } = require('./guardFree');
const { buildFreeCatalog } = require('./guardFreeCatalog');

/**
 * Isolated text-only adapter, NOT mounted on the live chat.
 * All dependencies are server-owned. loadAccount must resolve authenticated
 * identity and verification status, not client-supplied plan data.
 * checkLiveRoute must verify endpoint pricing, terms and provider constraints.
 * loadBuckets must return ALL applicable provisioned shared quota buckets
 * (minute/day/token limits and any provider-specific limits).
 * auditOutcome must persist incidents and quarantine routes on unexpected cost,
 * mismatched identity, usage limits, or missing accounting.
 */
function createFreeText({
  quota, loadAccount, loadReviews, countInputTokens, checkLiveRoute,
  loadBuckets, auditOutcome, env = process.env, fetchImpl = fetch,
  now = Date.now, newId = randomUUID,
}) {
  return async function freeText({ userId, model, messages }) {
    if (env.HIGHLANDER_FREE_ENABLED !== 'true' ||
        typeof env.HIGHLANDER_FREE_OPENROUTER_KEY !== 'string' ||
        !env.HIGHLANDER_FREE_OPENROUTER_KEY.trim()) throw new Error('free_disabled');
    const key = env.HIGHLANDER_FREE_OPENROUTER_KEY;
    if ([env.OPENROUTER_KEY, env.HIGHLANDER_PREMIUM_OPENROUTER_KEY].includes(key)) {
      throw new Error('free_key_not_isolated');
    }
    if (typeof userId !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(userId) ||
        typeof model !== 'string' || !model.endsWith(':free') ||
        !Array.isArray(messages) || messages.length < 1 || messages.length > 30) {
      throw new Error('invalid_free_request');
    }
    const clean = messages.map(m => {
      if (!m || !['system','user','assistant'].includes(m.role) ||
          typeof m.content !== 'string' || m.content.length > 10000) {
        throw new Error('free_text_only');
      }
      return { role: m.role, content: m.content };
    });
    if (JSON.stringify(clean).length > 20000) throw new Error('free_input_too_large');
    const account = await loadAccount(userId);
    if (!account || account.id !== userId || account.verified !== true || account.plan !== 'free') {
      throw new Error('free_account_required');
    }
    const catalog = buildFreeCatalog(await loadReviews(), now());
    const entry = catalog.get(model);
    if (!entry) throw new Error('free_model_not_verified');
    const tokens = await countInputTokens(model, clean);
    const plan = planFreeRequest({ account, catalog, model, inputTokens: tokens, now: now() });
    if (await checkLiveRoute({ model, entry }) !== true) throw new Error('free_route_unavailable');
    const providerBuckets = await loadBuckets({ scope: plan.quotaScope, model, now: now() });
    // At least both minute and day buckets must be present; loader owns the
    // exact provider reset windows and all additional quota limits.
    const prefix = 'provider:' + plan.quotaScope + ':';
    if (!Array.isArray(providerBuckets) ||
        !providerBuckets.some(k => typeof k === 'string' && k.startsWith(prefix + 'minute:')) ||
        !providerBuckets.some(k => typeof k === 'string' && k.startsWith(prefix + 'day:'))) {
      throw new Error('provider_quota_unknown');
    }
    const id = newId();
    const admitted = await quota.admit({ request: plan, providerBuckets, id, now: now() });
    if (!admitted || admitted.id !== id || admitted.outputLimit !== plan.outputLimit ||
        admitted.windowEnd !== plan.windowEnd) throw new Error('free_admission_failed');
    if (now() >= entry.expiresAt || now() >= plan.windowEnd) throw new Error('free_admission_expired');
    // Exactly one request. No model list, plugins, tools, retry or paid fallback.
    let payload;
    try {
      const response = await fetchImpl('https://openrouter.ai/api/v1/chat/completions', {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(60000),
        headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model, messages: clean, stream: false,
          max_completion_tokens: plan.outputLimit,
          provider: { only: [entry.provider], allow_fallbacks: false,
            require_parameters: true, max_price: { prompt: 0, completion: 0 },
            data_collection: 'deny' },
        }),
      });
      if (!response.ok) {
        await response.body?.cancel().catch(() => {});
        throw new Error('free_provider_error');
      }
      payload = await response.json();
    } catch {
      await auditOutcome({ id, model, status: 'unknown', quarantine: true });
      throw new Error('free_provider_unavailable');
    }
    const usage = payload?.usage;
    const generationId = typeof payload?.id === 'string' ? payload.id.slice(0,200) : null;
    const valid = generationId && payload.model === model &&
      payload.provider === entry.responseProvider && usage?.cost === 0 &&
      Number.isSafeInteger(usage.prompt_tokens) && usage.prompt_tokens >= 0 &&
      usage.prompt_tokens <= plan.inputTokens &&
      Number.isSafeInteger(usage.completion_tokens) && usage.completion_tokens >= 0 &&
      usage.completion_tokens <= plan.outputLimit;
    await auditOutcome({ id, model, generationId, status: valid ? 'verified_zero' : 'review',
      cost: typeof usage?.cost === 'number' && Number.isFinite(usage.cost) ? usage.cost : null,
      quarantine: !valid });
    if (!valid) throw new Error('free_usage_unverified');
    const text = payload.choices?.[0]?.message?.content;
    if (typeof text !== 'string' || !text.trim()) throw new Error('free_no_text');
    return { text, model, generationId, windowEnd: plan.windowEnd };
  };
}
module.exports = { createFreeText };
