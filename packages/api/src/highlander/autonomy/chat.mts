import { setImmediate as yieldTurn } from 'node:timers/promises';
import type * as Web from './web.mjs';
import type { createJobMemory } from './memory.mjs';

interface Principal { user: string; tenant: string | null }
type Status = 'planned' | 'building' | 'verifying' | 'completed' | 'failed' | 'cancelled';
interface Job {
  id: string;
  scope: string;
  owner: Principal;
  instruction: string;
  status: Status;
  createdAt: number;
  deadline: number;
  attempts: number;
  html?: string;
}

interface Options {
  memory: ReturnType<typeof createJobMemory<Job>>;
  web: typeof Web;
  authorize: (principal: Principal) => boolean;
  checkBudget: () => boolean;
  reportError: () => void;
}

const idPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const validId = (value: string) => value.length === 36 && idPattern.test(value);
const active = (job: Job) => ['planned', 'building', 'verifying'].includes(job.status);
const summary = ({ id, status, scope }: Job) => ({ id, status, scope });
const maxRecords = 128;

export function createAutonomyChat({ memory, web, authorize, checkBudget, reportError }: Options) {
  const { buildWeb, planWeb, verifyWeb } = web;
  // The pilot runs one scheduler per private directory. All mutations use this queue.
  let tail: Promise<object | undefined> = Promise.resolve(undefined);
  let running = false;
  let wakeRequested = false;

  function serialize<T extends object | undefined>(operation: () => Promise<T>) {
    const next = tail.then(operation);
    tail = next.catch(() => undefined);
    return next;
  }

  function owns(job: Job, principal: Principal) {
    return job.owner.user === principal.user && job.owner.tenant === principal.tenant;
  }

  async function step() {
    const job = (await memory.listPending()).sort((a, b) => a.createdAt - b.createdAt)[0];
    if (!job) return undefined;
    if (!authorize(job.owner) || !checkBudget() || Date.now() >= job.deadline) {
      job.status = 'failed';
      delete job.html;
    } else if (job.status === 'planned') {
      job.status = 'building';
    } else if (job.status === 'building') {
      job.attempts++;
      job.html = buildWeb(planWeb(job.instruction));
      job.status = 'verifying';
    } else if (job.html && verifyWeb(planWeb(job.instruction), job.html)) {
      job.status = 'completed';
    } else {
      delete job.html;
      job.status = job.attempts < 2 ? 'building' : 'failed';
    }
    await memory.save(job);
    return job;
  }

  async function drain() {
    try {
      do {
        wakeRequested = false;
        while (await serialize(step)) await yieldTurn();
      } while (wakeRequested);
    } catch {
      reportError();
    } finally {
      running = false;
    }
  }

  function recover() {
    wakeRequested = true;
    if (running) return;
    running = true;
    void drain();
  }

  return {
    recover,
    async start(principal: Principal, scope: string, instruction: string, id: string) {
      if (!authorize(principal)) return { status: 403 as const };
      if (
        typeof instruction !== 'string' || !instruction.trim() || instruction.length > 500 ||
        typeof scope !== 'string' || (scope !== 'new' && !validId(scope)) ||
        typeof id !== 'string' || !validId(id)
      ) return { status: 400 as const };

      const result = await serialize(async () => {
        const existing = await memory.load(id);
        if (existing) {
          if (!owns(existing, principal) || existing.scope !== scope || existing.instruction !== instruction) {
            return { status: 409 as const };
          }
          return { status: 202 as const, job: summary(existing) };
        }

        const now = Date.now();
        const jobs = await memory.list();
        if (
          !checkBudget() || jobs.length >= maxRecords || jobs.some((job) => active(job) && owns(job, principal)) ||
          jobs.filter((job) => owns(job, principal) && now - job.createdAt < 60_000).length >= 3
        ) return { status: 429 as const };
        const job: Job = {
          id, owner: { ...principal }, scope, instruction, status: 'planned',
          createdAt: now, deadline: now + 30_000, attempts: 0,
        };
        await memory.save(job);
        return { status: 202 as const, job: summary(job) };
      });
      if (result.status === 202) recover();
      return result;
    },

    async latest(principal: Principal, scope: string) {
      if (!authorize(principal)) return null;
      const jobs = await serialize(() => memory.list());
      const latest = jobs.filter((job) => job.scope === scope && owns(job, principal))
        .sort((a, b) => b.createdAt - a.createdAt)[0];
      return latest ? summary(latest) : null;
    },

    async get(principal: Principal, id: string, action: 'status' | 'cancel' | 'artifact') {
      if (!authorize(principal) || !validId(id)) return { status: 404 as const };
      return serialize(async () => {
        const job = await memory.load(id);
        if (!job || !owns(job, principal)) return { status: 404 as const };
        if (action === 'artifact') {
          if (job.status !== 'completed' || !job.html || !verifyWeb(planWeb(job.instruction), job.html)) {
            return { status: 404 as const };
          }
          return { status: 200 as const, html: job.html };
        }
        if (action === 'cancel' && active(job)) {
          job.status = 'cancelled';
          delete job.html;
          await memory.save(job);
        }
        return { status: 200 as const, job: summary(job) };
      });
    },
  };
}

