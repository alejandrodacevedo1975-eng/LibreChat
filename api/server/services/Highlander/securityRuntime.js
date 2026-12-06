const { logger } = require('@librechat/data-schemas');
const { createSecurityMonitor } = require('./securityMonitor');

const monitor = createSecurityMonitor({
  onAlert: (event) => logger.warn('[HIGHLANDER GUARD] Security threshold reached', event),
});
function recordSecurityEvent(type, method) {
  if (process.env.HIGHLANDER_SECURITY_MONITOR !== 'true') return;
  try { monitor.record(type, method); } catch {
    // Observability must never break existing request handling.
  }
}
module.exports = { monitor, recordSecurityEvent };
