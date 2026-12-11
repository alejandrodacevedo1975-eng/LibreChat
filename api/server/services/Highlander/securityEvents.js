const EVENT_TYPES = new Set([
  'browser_origin_denied', 'generation_access_denied', 'finance_budget_denied',
  'two_factor_rate_limited', 'finance_reconciliation_pending', 'admin_access_denied',
]);
const METHODS = new Set(['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS']);

/**
 * Minimal structured events. Never serialize arbitrary request data, identities,
 * IP addresses, credentials, prompts, or headers.
 * The sink is server-owned; it must implement rate limiting and durable storage
 * before this is used for operational alerting.
 */
function createSecurityReporter({ sink, now = () => new Date() }) {
  if (typeof sink !== 'function') throw new Error('missing_security_sink');
  return function report(type, method) {
    if (!EVENT_TYPES.has(type)) return false;
    const event = { component: 'highlander_guard', type, at: now().toISOString() };
    if (METHODS.has(method)) event.method = method;
    sink(Object.freeze(event));
    return true;
  };
}

/**
 * Pure calculation over trusted, server-side event counts. No timers, network,
 * persistence, or alert dispatch. Thresholds are illustrative until approved.
 */
function classifySecurityCounts(counts, thresholds) {
  const alerts = [];
  for (const type of EVENT_TYPES) {
    if (!Object.hasOwn(thresholds, type)) continue;
    const count = counts[type] ?? 0;
    const threshold = thresholds[type];
    if (!Number.isSafeInteger(count) || count < 0 ||
        !Number.isSafeInteger(threshold) || threshold < 1) {
      throw new Error('invalid_security_count');
    }
    if (count >= threshold) alerts.push({ type, count, threshold });
  }
  return alerts;
}
module.exports = { createSecurityReporter, classifySecurityCounts };
