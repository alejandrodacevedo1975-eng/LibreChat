jest.mock('jsonwebtoken', () => ({ verify: jest.fn() }));
jest.mock('@librechat/data-schemas', () => ({ logger: { warn: jest.fn(), error: jest.fn() } }));
jest.mock('~/server/services/twoFactorService', () => ({
  verifyTOTP: jest.fn(), getTOTPSecret: jest.fn(), verifyBackupCode: jest.fn(),
}));
jest.mock('~/server/services/AuthService', () => ({ setAuthTokens: jest.fn() }));
jest.mock('~/models', () => ({ getUserById: jest.fn() }));

const jwt = require('jsonwebtoken');
const { verifyTOTP, getTOTPSecret, verifyBackupCode } = require('~/server/services/twoFactorService');
const { getUserById } = require('~/models');
const { setAuthTokens } = require('~/server/services/AuthService');
const { verify2FAWithTempToken } = require('./TwoFactorAuthController');

const uid = '0123456789abcdef01234567';
const req = (body) => ({ body });
const response = () => {
  const res = { status: jest.fn(), json: jest.fn() };
  res.status.mockReturnValue(res);
  return res;
};
describe('GUARD second-factor login boundary', () => {
  beforeEach(() => {
    jest.resetAllMocks();
    jwt.verify.mockReturnValue({ userId: uid, twoFAPending: true });
    getUserById.mockResolvedValue({ _id: uid, twoFactorEnabled: true, totpSecret: 'secret', password: 'hash', backupCodes: [] });
    getTOTPSecret.mockResolvedValue('secret');
    verifyTOTP.mockResolvedValue(true);
    verifyBackupCode.mockResolvedValue(true);
    setAuthTokens.mockResolvedValue('session-token');
  });
  test.each([{ userId: uid }, { userId: uid, twoFAPending: false }, { userId: {}, twoFAPending: true }])(
    'rejects tokens without a valid second-factor purpose and subject: %j', async (payload) => {
      jwt.verify.mockReturnValue(payload);
      const res = response();
      await verify2FAWithTempToken(req({ tempToken: 'signed', token: '123456' }), res);
      expect(res.status).toHaveBeenCalledWith(401);
      expect(getUserById).not.toHaveBeenCalled();
      expect(setAuthTokens).not.toHaveBeenCalled();
    },
  );
  test.each([{ token: 123456 }, { token: '12345' }, { token: '123456', backupCode: 'abcdef12' }, { backupCode: {} }, {}])(
    'rejects malformed or ambiguous factor input: %j', async (factor) => {
      const res = response();
      await verify2FAWithTempToken(req({ tempToken: 'signed', ...factor }), res);
      expect(res.status).toHaveBeenCalledWith(400);
      expect(getUserById).not.toHaveBeenCalled();
    },
  );
  test('accepts a valid OTP only after verifying the scoped JWT', async () => {
    const res = response();
    await verify2FAWithTempToken(req({ tempToken: 'signed', token: '123456' }), res);
    expect(jwt.verify).toHaveBeenCalledWith('signed', process.env.JWT_SECRET, { algorithms: ['HS256'] });
    expect(verifyTOTP).toHaveBeenCalledWith('secret', '123456');
    expect(res.status).toHaveBeenCalledWith(200);
    expect(setAuthTokens).toHaveBeenCalledTimes(1);
    const result = res.json.mock.calls[0][0];
    expect(result.user).not.toHaveProperty('totpSecret');
    expect(result.user).not.toHaveProperty('backupCodes');
    expect(result.user).not.toHaveProperty('password');
  });
  test('incorrect OTP does not create session', async () => {
    verifyTOTP.mockResolvedValue(false);
    const res = response();
    await verify2FAWithTempToken(req({ tempToken: 'signed', token: '123456' }), res);
    expect(res.status).toHaveBeenCalledWith(401);
    expect(setAuthTokens).not.toHaveBeenCalled();
  });
  test('valid backup code retains normal recovery flow', async () => {
    const res = response();
    await verify2FAWithTempToken(req({ tempToken: 'signed', backupCode: 'abcdef12' }), res);
    expect(verifyBackupCode).toHaveBeenCalledTimes(1);
    expect(res.status).toHaveBeenCalledWith(200);
  });
});
