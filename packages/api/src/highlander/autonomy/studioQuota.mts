import { mkdir, open, readdir, unlink } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { isAbsolute, join } from 'node:path';

/**
 * STUDIO credits: a small daily credit allowance per user plus a daily global pool.
 * Each credit is a file created atomically with 'wx' on the persistent volume, so the
 * counters survive restarts and concurrent requests. A failed partial claim releases what
 * it took (fail closed). Without a persistent absolute root nothing can be claimed.
 * Credits are never returned after a provider call has started (unknown cost).
 */

export const studioCosts = Object.freeze({ text_short: 1, text_medium: 2, text_long: 3, image: 5, video: 20 });
export type StudioCost = keyof typeof studioCosts;

export interface StudioQuotaOptions {
  root: string | null;
  /** Credits per user per UTC day. 0 = Studio generation off. */
  dailyCredits: number;
  /** Credits for all users per UTC day. 0 = Studio generation off. */
  globalDailyCredits: number;
  now?: () => Date;
}

const MAX_CREDITS = 1000;
const MAX_GLOBAL = 20000;
const userKey = (user: string, tenant: string | null) =>
  createHash('sha256').update(JSON.stringify([user, tenant])).digest('hex').slice(0, 40);

export function parseCredits(raw: string | undefined, max = MAX_CREDITS) {
  if (raw == null || raw === '') return 0;
  const n = Number(raw);
  return Number.isSafeInteger(n) && n > 0 ? Math.min(n, max) : 0;
}

export function createStudioQuota({ root, dailyCredits, globalDailyCredits, now = () => new Date() }: StudioQuotaOptions) {
  const usable = typeof root === 'string' && isAbsolute(root) && dailyCredits > 0 && globalDailyCredits > 0;
  const day = () => now().toISOString().slice(0, 10);

  async function take(dir: string, limit: number, count: number) {
    await mkdir(dir, { recursive: true, mode: 0o700 });
    const taken: string[] = [];
    for (let i = 0; i < limit && taken.length < count; i++) {
      const file = join(dir, 'c-' + i);
      try {
        const handle = await open(file, 'wx', 0o600);
        await handle.close();
        taken.push(file);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      }
    }
    return taken;
  }

  async function used(dir: string) {
    try {
      return (await readdir(dir)).filter((name) => /^c-\d+$/.test(name)).length;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return 0;
      throw error;
    }
  }

  const dirs = (user: string, tenant: string | null) => {
    const base = join(root as string, 'highlander-studio-credits-v1', day());
    return { mine: join(base, 'users', userKey(user, tenant)), all: join(base, 'global') };
  };

  /**
   * Claims `cost` credits for the principal. Returns null (and takes nothing) if not possible,
   * otherwise a release function. Call release only when no provider call was started.
   */
  async function claim(user: string, tenant: string | null, cost: StudioCost): Promise<null | (() => Promise<void>)> {
    const amount = studioCosts[cost];
    if (!usable || !user || amount > dailyCredits) return null;
    const { mine, all } = dirs(user, tenant);
    const personal = await take(mine, dailyCredits, amount);
    if (personal.length < amount) {
      await Promise.all(personal.map((file) => unlink(file).catch(() => undefined)));
      return null;
    }
    const shared = await take(all, Math.min(globalDailyCredits, MAX_GLOBAL), amount);
    if (shared.length < amount) {
      await Promise.all([...personal, ...shared].map((file) => unlink(file).catch(() => undefined)));
      return null;
    }
    let released = false;
    return async () => {
      if (released) return;
      released = true;
      await Promise.all([...personal, ...shared].map((file) => unlink(file).catch(() => undefined)));
    };
  }

  async function remaining(user: string, tenant: string | null) {
    if (!usable || !user) return 0;
    const { mine, all } = dirs(user, tenant);
    const own = dailyCredits - await used(mine);
    const global = Math.min(globalDailyCredits, MAX_GLOBAL) - await used(all);
    return Math.max(0, Math.min(own, global));
  }

  return { claim, remaining, usable, dailyCredits };
}
