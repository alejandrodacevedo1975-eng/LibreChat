/**
 * Optional browser-origin boundary. Not a substitute for authentication or
 * CSRF tokens: non-browser clients may omit Origin or set arbitrary headers.
 * Configure exact HTTPS origins, including any separately hosted admin UI.
 */
function parseOrigins(value) {
  const origins = new Set();
  for (const entry of (value || '').split(',').map((v) => v.trim()).filter(Boolean)) {
    const url = new URL(entry);
    if (url.protocol !== 'https:' || url.origin !== entry) {
      throw new Error('invalid_guard_origin');
    }
    origins.add(url.origin);
  }
  if (!origins.size) throw new Error('missing_guard_origins');
  return origins;
}

function createBrowserOriginGuard({ enabled, origins, onDeny = () => {} }) {
  if (!enabled) return (_req, _res, next) => next();
  const allowed = parseOrigins(origins);
  return (req, res, next) => {
    if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
    const origin = req.headers.origin;
    // Leave authenticated CLI/API clients without Origin on existing auth paths.
    if (origin === undefined || (typeof origin === 'string' && allowed.has(origin))) return next();
    onDeny({ event: 'browser_origin_denied', method: req.method });
    return res.status(403).json({ error: 'Forbidden origin' });
  };
}

function securityHeaders(_req, res, next) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  return next();
}

module.exports = { createBrowserOriginGuard, securityHeaders, parseOrigins };
