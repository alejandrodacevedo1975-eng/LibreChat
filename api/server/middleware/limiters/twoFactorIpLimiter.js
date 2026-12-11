const rateLimit = require('express-rate-limit');
const { limiterCache, removePorts } = require('@librechat/api');
const { recordSecurityEvent } = require('~/server/services/Highlander/securityRuntime');

// Separate from password-login quota, so entering a password does not consume OTP quota.
// The existing proxy configuration and limiter cache must be validated in staging.
const twoFactorIpLimiter = rateLimit({
  windowMs: 5 * 60 * 1000,
  max: 10,
  keyGenerator: removePorts,
  store: limiterCache('highlander_two_factor_ip_v1'),
  handler: (req, res) => {
    recordSecurityEvent('two_factor_rate_limited', req.method);
    return res
      .status(429)
      .json({ message: 'Demasiados intentos de verificación. Inténtalo de nuevo más tarde.' });
  },
});

module.exports = twoFactorIpLimiter;
