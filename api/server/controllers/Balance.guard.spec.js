jest.mock('~/models', () => ({ findBalanceByUser: jest.fn() }));
const { findBalanceByUser } = require('~/models');
const controller = require('./Balance');
const user = { id: 'user-a', tenantId: 'tenant-a' };
function response() {
  const res = { status: jest.fn(), json: jest.fn() };
  res.status.mockReturnValue(res);
  return res;
}
describe('GUARD private balance', () => {
  beforeEach(() => jest.resetAllMocks());
  test('uses authenticated identity, not request parameters', async () => {
    findBalanceByUser.mockResolvedValue({ user: 'user-a', tenantId: 'tenant-a', tokenCredits: 100 });
    const res = response();
    await controller({ user, query: { user: 'user-b' } }, res);
    expect(findBalanceByUser).toHaveBeenCalledWith('user-a');
    expect(res.status).toHaveBeenCalledWith(200);
  });
  test.each([null, { user: 'user-b' }, { user: 'user-a', tenantId: 'tenant-b' }, { tokenCredits: 100 }])(
    'does not expose missing or mismatched balance: %j', async (record) => {
      findBalanceByUser.mockResolvedValue(record);
      const res = response();
      await controller({ user }, res);
      expect(res.status).toHaveBeenCalledWith(404);
      expect(res.json).toHaveBeenCalledWith({ error: 'Balance not found' });
    },
  );
  test('denies missing identity before database lookup', async () => {
    const res = response();
    await controller({}, res);
    expect(res.status).toHaveBeenCalledWith(401);
    expect(findBalanceByUser).not.toHaveBeenCalled();
  });
});
