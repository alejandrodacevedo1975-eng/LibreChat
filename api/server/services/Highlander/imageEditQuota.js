const fs = require('node:fs/promises');
const path = require('node:path');

/**
 * Daily per-user cap for the paid photo editor (HIGHLANDER_IMAGE_EDITING).
 * Slots are created atomically ('wx') on the persistent volume, so the cap
 * survives restarts and concurrent requests. Without a persistent volume the
 * editor fails closed: a paid call is never made without a durable counter.
 */
const DEFAULT_DAILY_LIMIT = 3;
const MAX_DAILY_LIMIT = 50;

function dailyLimit(env = process.env) {
  const raw = env.HIGHLANDER_IMAGE_EDIT_DAILY_LIMIT;
  if (raw == null || raw === '') {
    return DEFAULT_DAILY_LIMIT;
  }
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 0) {
    return 0;
  }
  return Math.min(n, MAX_DAILY_LIMIT);
}

function quotaRoot(env = process.env) {
  const mount = env.RAILWAY_VOLUME_MOUNT_PATH;
  if (typeof mount !== 'string' || !path.isAbsolute(mount)) {
    return null;
  }
  return path.join(mount, 'highlander-demo-budget', 'image-edits-v1');
}

/** Premium editor tier stays blocked unless the owner explicitly allows it. */
function isTierAllowed(env = process.env) {
  const tier = env.HIGHLANDER_IMAGE_TIER || 'economic';
  return tier !== 'premium' || env.HIGHLANDER_IMAGE_PREMIUM_ALLOWED === 'true';
}

async function claimImageEditSlot(userId, { env = process.env, now = new Date(), root } = {}) {
  const id = String(userId ?? '');
  if (!/^[a-f0-9]{24}$/i.test(id) || !isTierAllowed(env)) {
    return false;
  }
  const base = root ?? quotaRoot(env);
  const limit = dailyLimit(env);
  if (!base || limit <= 0) {
    return false;
  }
  const day = now.toISOString().slice(0, 10);
  const dir = path.join(base, day, id.toLowerCase());
  await fs.mkdir(dir, { recursive: true, mode: 0o700 });
  for (let i = 0; i < limit; i++) {
    let fd;
    try {
      fd = await fs.open(path.join(dir, 'slot-' + i), 'wx', 0o600);
    } catch (e) {
      if (e.code === 'EEXIST') {
        continue;
      }
      throw e;
    }
    await fd.close();
    return true;
  }
  return false;
}

module.exports = { claimImageEditSlot, dailyLimit, isTierAllowed, quotaRoot, DEFAULT_DAILY_LIMIT };
