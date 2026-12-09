import { randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, open, realpath, rename, unlink, writeFile } from 'node:fs/promises';
import { isAbsolute, join, resolve } from 'node:path';

import type { Ticket } from '../engineering/queue.mjs';

import { acquireLocalScheduler } from '../autonomy/lease.mts';

export const domains = [
  'users', 'subscriptions', 'credits', 'storage', 'models', 'apis', 'affiliates',
  'security', 'support', 'marketing', 'infrastructure', 'missions',
  'transfers', 'investments', 'procurement',
] as const;

type Domain = (typeof domains)[number];
type Role = 'owner' | 'supervisor' | 'agent';
type Decision = {
  id: string;
  domain: Domain;
  summary: string;
  by: string;
  at: number;
  status: 'pending' | 'approved' | 'rejected';
};
type State = {
  paused: boolean;
  revoked: string[];
  decisions: Decision[];
  audit: { by: string; at: number; action: string; target: string }[];
};
type Operation =
  | { action: 'propose'; domain: Domain; summary: string; quoteMicroUsd: number }
  | { action: 'decide'; id: string; approved: boolean }
  | { action: 'revoke'; id: string }
  | { action: 'pause'; paused: boolean };

export function commandRole(id: string, owner: string, supervisors: string, agents: string): Role | undefined {
  if (!/^[\w-]{1,100}$/.test(id) || !/^[\w-]{1,100}$/.test(owner)) return;
  if (id === owner) return 'owner';
  const supervisor = supervisors.split(',').map((value) => value.trim()).includes(id);
  const agent = agents.split(',').map((value) => value.trim()).includes(id);
  if (supervisor === agent) return;
  return supervisor ? 'supervisor' : 'agent';
}

const stateLimit = 1_048_576;

export function commandStore(directory: string) {
  if (!isAbsolute(directory)) throw new Error('command_directory_invalid');
  const root = resolve(directory);
  const path = join(root, 'command.json');

  async function read(): Promise<State> {
    const info = await lstat(root);
    if (!info.isDirectory() || (info.mode & 0o077) !== 0 || (await realpath(root)) !== root) {
      throw new Error('command_directory_invalid');
    }
    let file;
    try {
      file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      return { paused: false, revoked: [], decisions: [], audit: [] };
    }
    try {
      const stat = await file.stat();
      if (!stat.isFile() || (stat.mode & 0o077) !== 0 || stat.size > stateLimit) {
        throw new Error('command_store_invalid');
      }
      const state: State = JSON.parse(await file.readFile('utf8'));
      if (typeof state.paused !== 'boolean' || !Array.isArray(state.revoked) ||
          !Array.isArray(state.decisions) || !Array.isArray(state.audit)) {
        throw new Error('command_store_invalid');
      }
      return state;
    } finally {
      await file.close();
    }
  }

  async function mutate(id: string, role: Role, op: Operation) {
    if (!/^[\w-]{1,100}$/.test(id)) throw new Error('command_denied');
    if (!op || typeof op !== 'object' || !['propose', 'decide', 'revoke', 'pause'].includes(op.action)) {
      throw new Error('command_invalid');
    }
    await read();
    const release = await acquireLocalScheduler(root);
    try {
      const state = await read();
      if (state.revoked.includes(id) || (op.action !== 'propose' && role !== 'owner')) {
        throw new Error('command_denied');
      }
      let target: string;
      let result: { id?: string; status?: string; paused?: boolean } = {};
      if (op.action === 'propose') {
        if (state.paused || (role === 'agent' && op.domain !== 'missions')) throw new Error('command_denied');
        if (!domains.includes(op.domain) || typeof op.summary !== 'string' ||
            !op.summary.trim() || Buffer.byteLength(op.summary) > 500 || /[\x00-\x1f\x7f]/.test(op.summary)) {
          throw new Error('command_invalid');
        }
        if (op.quoteMicroUsd !== 0) throw new Error('command_budget_denied');
        if (role !== 'owner' && state.decisions.filter((item) => item.by === id && item.status === 'pending').length >= 10) {
          throw new Error('command_inbox_full');
        }
        if (state.decisions.length >= 500) throw new Error('command_inbox_full');
        target = randomUUID();
        state.decisions.push({
          id: target, domain: op.domain, summary: op.summary.trim(), by: id, at: Date.now(), status: 'pending',
        });
        result = { id: target, status: 'pending' };
      } else if (op.action === 'decide') {
        const item = state.decisions.find((entry) => entry.id === op.id);
        if (!item || item.status !== 'pending' || typeof op.approved !== 'boolean') {
          throw new Error('command_invalid');
        }
        item.status = op.approved ? 'approved' : 'rejected';
        target = item.id;
        result = { id: target, status: item.status };
      } else if (op.action === 'revoke') {
        if (typeof op.id !== 'string' || !/^[\w-]{1,100}$/.test(op.id) || op.id === id ||
            state.revoked.includes(op.id) || state.revoked.length >= 500) {
          throw new Error('command_invalid');
        }
        state.revoked.push(op.id);
        target = op.id;
      } else {
        if (typeof op.paused !== 'boolean' || op.paused === state.paused) throw new Error('command_invalid');
        state.paused = op.paused;
        target = String(op.paused);
        result = { paused: state.paused };
      }

      if (state.audit.length >= 1_000) state.audit.shift();
      state.audit.push({ by: id, at: Date.now(), action: op.action, target });
      const payload = JSON.stringify(state);
      if (Buffer.byteLength(payload) > stateLimit) throw new Error('command_store_full');
      const tmp = join(root, randomUUID() + '.tmp');
      try {
        await writeFile(tmp, payload, { flag: 'wx', mode: 0o600, flush: true });
        await rename(tmp, path);
      } finally {
        await unlink(tmp).catch(() => undefined);
      }
      return result;
    } finally {
      await release();
    }
  }

  async function view(id: string, role: Role) {
    const state = await read();
    if (role === 'agent' || state.revoked.includes(id)) throw new Error('command_denied');
    const brief = { paused: state.paused, pending: state.decisions.filter((item) => item.status === 'pending').length };
    return role === 'owner' ? { ...brief, decisions: state.decisions, audit: state.audit } : brief;
  }

  return { mutate, view, paused: async () => (await read()).paused,
    revoked: async (id: string) => (await read()).revoked.includes(id) };
}

export function dailyReport(day: string, tickets?: Pick<Ticket, 'createdAt' | 'status' | 'owner'>[]) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) throw new Error('command_invalid');
  const start = Date.parse(day + 'T00:00:00.000Z');
  if (!Number.isFinite(start) || new Date(start).toISOString().slice(0, 10) !== day) {
    throw new Error('command_invalid');
  }
  const missions = tickets?.filter((job) => job.createdAt >= start && job.createdAt < start + 86_400_000);
  return {
    day, timestampBasis: 'mission_created_at_utc', revenuesMicroUsd: null, expensesMicroUsd: null,
    platformUsers: null, consumption: null, platformIncidents: null,
    missionUsers: missions ? new Set(missions.map((job) => JSON.stringify(job.owner))).size : null,
    missions: missions?.length ?? null,
    failedMissions: missions?.filter((job) => job.status === 'failed').length ?? null,
  };
}
