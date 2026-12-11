const { createSecurityReporter, classifySecurityCounts } = require('./securityEvents');

// Fixed one-minute windows; only five known event types can allocate counters.
// This is intentionally process-local telemetry, not a durable audit log.
const thresholds = Object.freeze({
  browser_origin_denied: 30, generation_access_denied: 10,
  two_factor_rate_limited: 10, admin_access_denied: 10, finance_budget_denied: 30,
  finance_reconciliation_pending: 5,
});
function createSecurityMonitor({ now = Date.now, onAlert = () => {} } = {}) {
  let windowStart = null;
  let counts = Object.create(null);
  let notified = new Set();
  function rotate() {
    const current = Math.floor(now() / 60000) * 60000;
    if (current !== windowStart) {
      windowStart = current;
      counts = Object.create(null);
      notified = new Set();
    }
  }
  const record = createSecurityReporter({
    now: () => new Date(now()),
    sink: (event) => {
      rotate();
      const count = counts[event.type] ?? 0;
      counts[event.type] = Math.min(Number.MAX_SAFE_INTEGER, count + 1);
      for (const alert of classifySecurityCounts(counts, thresholds)) {
        if (notified.has(alert.type)) continue;
        notified.add(alert.type);
        // Telemetry failure must not turn a denial into an allowed operation.
        try { onAlert({ ...alert, windowStart: new Date(windowStart).toISOString() }); } catch {}
      }
    },
  });
  return {
    record,
    snapshot() {
      rotate();
      return {
        scope: 'process', durable: false, windowSeconds: 60,
        windowStart: new Date(windowStart).toISOString(),
        counts: Object.fromEntries(Object.keys(thresholds).map(type => [type, counts[type] ?? 0])),
        alerts: classifySecurityCounts(counts, thresholds),
      };
    },
  };
}
function isSecurityOperator(user, configuredIds) {
  if (typeof user?.id !== 'string' || !/^[a-f0-9]{24}$/i.test(user.id) || user.tenantId != null) return false;
  return (configuredIds || '').split(',').map(v => v.trim()).some(id => id === user.id);
}
module.exports = { createSecurityMonitor, isSecurityOperator };
