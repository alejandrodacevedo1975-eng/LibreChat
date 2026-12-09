import { lstat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { createJobMemory } from '../autonomy/memory.mjs';

export type Principal = { user: string; tenant: string | null };
export const commandMissionScope = 'db30f020-1fa1-4ecf-8e0a-179cf6ddcd39';
export const missionAgents = ['research', 'engineering', 'builder', 'marketing'] as const;
export type MissionAgent = (typeof missionAgents)[number];
export type Mission = {
  agents: MissionAgent[]; cursor: number; deadline?: number; stepAttempts: number; updatedAt?: number;
  results?: { agent: MissionAgent; evidence: string; provenance: 'offline' | 'simulation' }[];
  events: { agent: MissionAgent; outcome: 'verified' | 'retry' | 'running' | 'interrupted'; at: number }[];
};
export type Ticket = {
  id: string; owner: Principal; scope: string; instruction: string; createdAt: number;
  status: 'planned' | 'building' | 'completed' | 'failed' | 'cancelled';
  diagnosis?: string;
  mission?: Mission;
};
type Options = {
  directory: string;
  memory: ReturnType<typeof createJobMemory<Ticket>>;
  authorize: (owner: Principal) => boolean;
  acquireAdmission: () => Promise<() => Promise<void>>;
};
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const validId = (value: string) => typeof value === 'string' && value.length === 36 && uuid.test(value);
const pending = (ticket: Ticket) => ticket.status === 'planned' || ticket.status === 'building';
const same = (a: Principal, b: Principal) => a.user === b.user && a.tenant === b.tenant;

export function createEngineeringQueue({ directory, memory, authorize, acquireAdmission }: Options) {
  async function exists(path: string) {
    try {
      await lstat(join(directory, path));
      return true;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false;
      throw error;
    }
  }

  async function stopped(id: string) {
    if (!validId(id)) throw new Error('engineering_ticket_invalid');
    return (await exists('.emergency-stop')) || (await exists(id + '.cancel'));
  }

  return {
    stopped,
    async submit(owner: Principal, id: string, scope: string, instruction: string, agents?: MissionAgent[]) {
      if (!authorize(owner)) return { status: 403 as const };
      if (!validId(id) || (scope !== 'new' && !validId(scope)) ||
          (agents !== undefined && (!Array.isArray(agents) || !agents.length || agents.length > 4 ||
            new Set(agents).size !== agents.length || agents.some((agent) => !missionAgents.includes(agent)))) ||
          typeof instruction !== 'string' || !instruction.trim() || Buffer.byteLength(instruction) > 500) {
        return { status: 400 as const };
      }
      const release = await acquireAdmission();
      try {
        const existing = await memory.load(id);
        if (existing) {
          return same(existing.owner, owner) && existing.scope === scope && existing.instruction === instruction &&
            JSON.stringify(existing.mission?.agents) === JSON.stringify(agents)
            ? { status: 202 as const, ticket: existing } : { status: 409 as const };
        }
        if (await exists('.emergency-stop')) return { status: 503 as const };
        const jobs = await memory.list();
        if (jobs.length >= 128 || jobs.some((job) => pending(job) && same(job.owner, owner))) {
          return { status: 429 as const };
        }
        const ticket: Ticket = {
          id, owner: { ...owner }, scope, instruction, createdAt: Date.now(), status: 'planned',
          ...(agents ? { mission: { agents: [...agents], cursor: 0, stepAttempts: 0, events: [] } } : {}),
        };
        await memory.save(ticket);
        return { status: 202 as const, ticket };
      } finally {
        await release();
      }
    },
    async latest(owner: Principal, scope: string) {
      if (!authorize(owner) || (scope !== 'new' && !validId(scope))) return null;
      return (await memory.list()).filter((job) => same(job.owner, owner) && job.scope === scope)
        .sort((a, b) => b.createdAt - a.createdAt)[0] ?? null;
    },
    async cancel(owner: Principal, id: string) {
      if (!authorize(owner) || !validId(id)) return false;
      const ticket = await memory.load(id);
      if (!ticket || !same(ticket.owner, owner)) return false;
      if (pending(ticket)) {
        await writeFile(join(directory, id + '.cancel'), '', { flag: 'wx', mode: 0o600 }).catch((error) => {
          if (error.code !== 'EEXIST') throw error;
        });
      }
      return true;
    },
    // Caller holds the single-worker flock for the entire drain.
    async runNext(run: (ticket: Ticket) => Promise<{ status: Ticket['status']; diagnosis?: string }>, id?: string, select = (_ticket: Ticket) => true) {
      const ticket = (await memory.listPending()).filter((job) => (!id || job.id === id) && select(job))
        .sort((a, b) => a.createdAt - b.createdAt)[0];
      if (!ticket) return null;
      if (!authorize(ticket.owner) || await stopped(ticket.id)) {
        ticket.status = 'cancelled';
        ticket.diagnosis = 'operator_stop_or_access_revoked';
      } else {
        ticket.status = 'building';
        await memory.save(ticket);
        const result = await run(ticket);
        ticket.status = result.status;
        ticket.diagnosis = result.diagnosis;
      }
      await memory.save(ticket);
      return ticket;
    },
  };
}
