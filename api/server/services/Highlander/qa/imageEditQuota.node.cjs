const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { claimImageEditSlot, dailyLimit, isTierAllowed } = require('../imageEditQuota');

const user = '0123456789abcdef01234567';
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'hl-edit-quota-'));

test('default limit is 3 per user per UTC day, then denied', async () => {
  const root = tmp();
  const now = new Date('2026-12-11T10:00:00Z');
  const env = {};
  for (let i = 0; i < 3; i++) {
    assert.equal(await claimImageEditSlot(user, { env, now, root }), true);
  }
  assert.equal(await claimImageEditSlot(user, { env, now, root }), false);
  // Another user keeps an independent quota.
  assert.equal(await claimImageEditSlot('fedcba9876543210fedcba98', { env, now, root }), true);
  // Next UTC day resets.
  assert.equal(
    await claimImageEditSlot(user, { env, now: new Date('2026-12-12T00:00:01Z'), root }),
    true,
  );
});

test('concurrent claims never exceed the limit', async () => {
  const root = tmp();
  const env = { HIGHLANDER_IMAGE_EDIT_DAILY_LIMIT: '2' };
  const now = new Date('2026-12-11T10:00:00Z');
  const results = await Promise.all(
    Array.from({ length: 10 }, () => claimImageEditSlot(user, { env, now, root })),
  );
  assert.equal(results.filter(Boolean).length, 2);
});

test('fails closed without volume, invalid user, zero/invalid limit or premium tier', async () => {
  assert.equal(await claimImageEditSlot(user, { env: {} }), false);
  assert.equal(await claimImageEditSlot('not-a-user', { env: {}, root: tmp() }), false);
  assert.equal(await claimImageEditSlot(user, { env: { HIGHLANDER_IMAGE_EDIT_DAILY_LIMIT: '0' }, root: tmp() }), false);
  assert.equal(dailyLimit({ HIGHLANDER_IMAGE_EDIT_DAILY_LIMIT: 'abc' }), 0);
  assert.equal(dailyLimit({ HIGHLANDER_IMAGE_EDIT_DAILY_LIMIT: '999' }), 50);
  assert.equal(isTierAllowed({ HIGHLANDER_IMAGE_TIER: 'premium' }), false);
  assert.equal(
    isTierAllowed({ HIGHLANDER_IMAGE_TIER: 'premium', HIGHLANDER_IMAGE_PREMIUM_ALLOWED: 'true' }),
    true,
  );
  assert.equal(
    await claimImageEditSlot(user, { env: { HIGHLANDER_IMAGE_TIER: 'premium' }, root: tmp() }),
    false,
  );
});
