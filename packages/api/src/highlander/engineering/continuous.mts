import { createHash } from 'node:crypto';
import type { MissionAgent, Ticket } from './queue.mjs';

type Result = { verified: boolean; costMicroUsd: number; evidence: string; provenance: 'offline' | 'simulation' };
type Options = {
  save: (ticket: Ticket) => Promise<void>;
  stopped: (id: string) => Promise<boolean>;
  guard: (owner: Ticket['owner'], agent: MissionAgent) => boolean;
  finance: () => boolean;
  dispatch: (agent: MissionAgent, ticket: Ticket, attempt: number, signal: AbortSignal) => Promise<Result>;
};

export function recurringTicket(schedule: string, everyMinutes: number, now: number) {
  if (!/^[a-z0-9_-]{1,64}$/.test(schedule) || !Number.isSafeInteger(everyMinutes) ||
      everyMinutes < 15 || everyMinutes > 1440 || !Number.isSafeInteger(now) || now < 0) {
    throw new Error('continuous_schedule_invalid');
  }
  const slot = Math.floor(now / (everyMinutes * 60_000));
  const bytes = createHash('sha256').update(JSON.stringify([schedule, everyMinutes, slot])).digest('hex');
  return bytes.slice(0,8) + '-' + bytes.slice(8,12) + '-4' + bytes.slice(13,16) +
    '-8' + bytes.slice(17,20) + '-' + bytes.slice(20,32);
}

export function createContinuousSupervisor(options: Options) {
  return async (ticket: Ticket, external?: AbortSignal) => {
    const mission = ticket.mission;
    if (!mission) throw new Error('continuous_plan_required');
    mission.deadline ??= Date.now() + 240_000;
    const evaluate = async () => {
      if (await options.stopped(ticket.id)) return 'cancelled' as const;
      if (external?.aborted) return 'building' as const;
      if (Date.now() >= mission.deadline!) return 'failed' as const;
      return null;
    };
    while (mission.cursor < mission.agents.length) {
      const agent = mission.agents[mission.cursor];
      const stop = await evaluate();
      if (stop) return { status: stop, diagnosis: 'continuous_stop' };
      if (!options.guard(ticket.owner, agent) || !options.finance()) {
        return { status: 'failed' as const, diagnosis: 'continuous_policy_denied' };
      }
      if (mission.stepAttempts >= 2) return { status: 'failed' as const, diagnosis: 'continuous_attempts_exhausted' };
      const event = (outcome: 'verified' | 'retry' | 'running' | 'interrupted') => {
        mission.updatedAt = Date.now();
        mission.events.push({ agent, outcome, at: mission.updatedAt });
      };
      mission.stepAttempts++;
      event('running');
      await options.save(ticket);
      const beforeDispatch = await evaluate();
      if (beforeDispatch || !options.guard(ticket.owner, agent) || !options.finance()) {
        event('interrupted');
        await options.save(ticket);
        return beforeDispatch
          ? { status: beforeDispatch, diagnosis: 'continuous_stop' }
          : { status: 'failed' as const, diagnosis: 'continuous_policy_denied' };
      }
      const cancellation = new AbortController();
      const timeout = AbortSignal.timeout(Math.max(1, Math.min(30_000, mission.deadline - Date.now())));
      const signal = AbortSignal.any(external ? [external, timeout, cancellation.signal] : [timeout, cancellation.signal]);
      const poll = setInterval(() => {
        void options.stopped(ticket.id).then((stopped) => {
          if (stopped) cancellation.abort();
        }, () => cancellation.abort());
      }, 200);
      poll.unref();
      let result: Result | undefined;
      try {
        signal.throwIfAborted();
        result = await options.dispatch(agent, ticket, mission.stepAttempts, signal);
      } catch (error) {
        if (error instanceof Error && ['continuous_external_worker_blocked', 'continuous_worker_profile_invalid'].includes(error.message)) {
          event('interrupted');
          await options.save(ticket);
          return { status: 'failed' as const, diagnosis: error.message };
        }
        // A failed worker can consume at most one correction attempt.
      } finally {
        clearInterval(poll);
      }
      const after = await evaluate();
      if (after) {
        event('interrupted');
        await options.save(ticket);
        return { status: after, diagnosis: 'continuous_interrupted' };
      }
      if (result && result.costMicroUsd !== 0) {
        event('retry');
        await options.save(ticket);
        return { status: 'failed' as const, diagnosis: 'continuous_budget_violation' };
      }
      if (!signal.aborted && result?.verified && ['offline', 'simulation'].includes(result.provenance) &&
          typeof result.evidence === 'string' && /^[a-z0-9_]{1,80}$/.test(result.evidence)) {
        (mission.results ??= []).push({ agent, evidence: result.evidence, provenance: result.provenance });
        event('verified');
        mission.cursor++;
        mission.stepAttempts = 0;
      } else {
        event('retry');
      }
      await options.save(ticket);
    }
    return { status: 'completed' as const, diagnosis: 'continuous_verified' };
  };
}

export function summarizeMission(ticket: Ticket) {
  const mission = ticket.mission;
  if (!mission) return undefined;
  return {
    agents: [...mission.agents],
    currentAgent: ticket.status === 'building' ? mission.agents[mission.cursor] : undefined,
    verified: mission.cursor, total: mission.agents.length,
    attempts: mission.stepAttempts, updatedAt: mission.updatedAt,
    lastOutcome: mission.events[mission.events.length - 1]?.outcome,
    results: mission.results ?? [],
    costMicroUsd: 0,
  };
}
