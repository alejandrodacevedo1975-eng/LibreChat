const jwt = require('jsonwebtoken');
const { logger } = require('@librechat/data-schemas');
const {
  verifyTOTP,
  getTOTPSecret,
  verifyBackupCode,
} = require('~/server/services/twoFactorService');
const { setAuthTokens } = require('~/server/services/AuthService');
const { getUserById } = require('~/models');

/**
 * Verifies the 2FA code during login using a temporary token.
 */
const verify2FAWithTempToken = async (req, res) => {
  try {
    const { tempToken, token, backupCode } = req.body ?? {};
    if (typeof tempToken !== 'string' || !tempToken || tempToken.length > 4096) {
      return res.status(400).json({ message: 'Missing temporary token' });
    }

    let payload;
    try {
      payload = jwt.verify(tempToken, process.env.JWT_SECRET, { algorithms: ['HS256'] });
    } catch (err) {
      logger.warn('[2FA] Temporary token verification failed');
      return res.status(401).json({ message: 'Invalid or expired temporary token' });
    }

    if (!payload || typeof payload !== 'object' || payload.twoFAPending !== true ||
        typeof payload.userId !== 'string' || !/^[a-f0-9]{24}$/i.test(payload.userId)) {
      return res.status(401).json({ message: 'Invalid or expired temporary token' });
    }
    const validOtp = typeof token === 'string' && /^[0-9]{6}$/.test(token);
    const validBackup = typeof backupCode === 'string' && /^[a-f0-9]{8}$/i.test(backupCode.trim());
    if (validOtp === validBackup || (token != null && !validOtp) || (backupCode != null && !validBackup)) {
      return res.status(400).json({ message: 'Provide one valid verification code' });
    }

    const user = await getUserById(payload.userId, '+totpSecret +backupCodes');
    if (!user || !user.twoFactorEnabled) {
      return res.status(400).json({ message: '2FA is not enabled for this user' });
    }

    const secret = await getTOTPSecret(user.totpSecret);
    let isVerified = false;
    if (validOtp && secret) {
      isVerified = await verifyTOTP(secret, token);
    } else if (validBackup) {
      isVerified = await verifyBackupCode({ user, backupCode });
    }

    if (!isVerified) {
      return res.status(401).json({ message: 'Invalid 2FA code or backup code' });
    }

    const userData = user.toObject ? user.toObject() : { ...user };
    delete userData.__v;
    delete userData.password;
    delete userData.totpSecret;
    delete userData.backupCodes;
    userData.id = user._id.toString();

    const authToken = await setAuthTokens(user._id, res, null, req);
    return res.status(200).json({ token: authToken, user: userData });
  } catch (err) {
    logger.error('[verify2FAWithTempToken]', err);
    return res.status(500).json({ message: 'Something went wrong' });
  }
};

module.exports = { verify2FAWithTempToken };
