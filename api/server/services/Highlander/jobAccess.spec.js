const { canAccessGenerationJob } = require('./jobAccess');
const user = { id: 'user-a', tenantId: 'tenant-a' };
const job = (metadata) => ({ metadata });

describe('GUARD generation ownership', () => {
  test.each([
    [{ userId: 'user-a', tenantId: 'tenant-a' }, true],
    [{ userId: 'user-b', tenantId: 'tenant-a' }, false],
    [{ userId: 'user-a', tenantId: 'tenant-b' }, false],
    [{ userId: 'user-a' }, true],
    [{ tenantId: 'tenant-a' }, false],
    [{ userId: '' }, false],
    [undefined, false],
    [null, false],
  ])('validates owner and tenant: %j', (metadata, expected) => {
    expect(canAccessGenerationJob(job(metadata), user)).toBe(expected);
  });
  test('missing user or job never permits access', () => {
    expect(canAccessGenerationJob(job({ userId: 'user-a' }), null)).toBe(false);
    expect(canAccessGenerationJob(null, user)).toBe(false);
  });
});
