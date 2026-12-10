import type { MissionAgent, Ticket } from './queue.mjs';

export const workerBindings = Object.freeze({ openmanus: 'builder', openhands: 'engineering', codex: 'engineering', 'agent-reach': 'research' });
export function requireWorkerProfile(agent: string, worker: string | undefined) {
  if (worker === undefined) return;
  if (!Object.hasOwn(workerBindings, worker) || workerBindings[worker as keyof typeof workerBindings] !== agent) {
    throw new Error('continuous_worker_profile_invalid');
  }
  // A verified image does not confer operation or egress authorization.
  throw new Error('continuous_external_worker_blocked');
}

export function summarizeWorkers(tickets: Pick<Ticket, 'status' | 'mission'>[], missionAgents: readonly MissionAgent[], now = Date.now()) {
  return [
    ...missionAgents.map((agent) => {
      const jobs = tickets.filter((ticket) => ticket.mission?.agents.includes(agent));
      const working = jobs.some((ticket) => {
        const m = ticket.mission!;
        return ticket.status === 'building' && m.agents[m.cursor] === agent &&
          m.events[m.events.length - 1]?.outcome === 'running' && now - (m.updatedAt ?? 0) <= 30_000;
      });
      const active = jobs.some((ticket) => ticket.status === 'building' || ticket.status === 'planned');
      const checkpoints = jobs.flatMap((ticket) => ticket.mission?.events ?? [])
        .filter((event) => event.agent === agent && Number.isSafeInteger(event.at) && event.at >= 0 && event.at <= now);
      const latest = checkpoints.reduce<(typeof checkpoints)[number] | undefined>(
        (last, event) => !last || event.at >= last.at ? event : last, undefined);
      return {
        agent,
        lastCheckpointAt: latest?.at ?? null,
        lastOutcome: latest?.outcome ?? null, status: working ? 'working' : active ? 'active' : jobs.length ? 'finished' : 'available',
        workingIsCheckpoint: working,
      };
    }),
    ...Object.entries(workerBindings).map(([worker, agent]) =>
      ({ worker, agent, status: 'blocked', workingIsCheckpoint: false })),
  ];
}

type Worker = keyof typeof workerBindings;
type MissionRequest = {
  version: 1;
  worker: Worker;
  mission: string;
  attempt: number;
  instruction: string;
  budgetMicroUsd: 0;
};
type Receipt = {
  version: 1;
  worker: Worker;
  mission: string;
  attempt: number;
  artifactDigest: string;
  costMicroUsd: number;
};
type WorkerPolicy = {
  authorize: (owner: Ticket['owner'], worker: Worker, mission: string) => boolean;
  finance: () => boolean;
  provenance?: 'offline' | 'simulation';
  exchange: (request: MissionRequest, signal: AbortSignal) => Promise<Receipt>;
  verify: (receipt: Receipt, signal: AbortSignal) => Promise<boolean>;
};

function abortable<T>(work: Promise<T>, signal: AbortSignal) {
  return new Promise<T>((resolve, reject) => {
    const abort = () => reject(signal.reason);
    if (signal.aborted) abort();
    else signal.addEventListener('abort', abort, { once: true });
    void work.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort));
  });
}

export function createMissionTransport(policy: WorkerPolicy) {
  return async (worker: string, agent: MissionAgent, ticket: Ticket, attempt: number, signal: AbortSignal) => {
    signal.throwIfAborted();
    if (!Object.hasOwn(workerBindings, worker) || workerBindings[worker as Worker] !== agent ||
        !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(ticket.id) ||
        typeof ticket.instruction !== 'string' || !ticket.instruction.trim() || ticket.instruction.length > 500 ||
        ![1, 2].includes(attempt)) {
      throw new Error('continuous_worker_profile_invalid');
    }
    const profile = worker as Worker;
    if (!policy.authorize(ticket.owner, profile, ticket.id) || !policy.finance()) {
      throw new Error('continuous_external_worker_blocked');
    }
    const request: MissionRequest = Object.freeze({
      version: 1, worker: profile, mission: ticket.id, attempt,
      instruction: ticket.instruction, budgetMicroUsd: 0,
    });
    const deadline = AbortSignal.any([signal, AbortSignal.timeout(25_000)]);
    const result = await abortable(policy.exchange(request, deadline), deadline);
    deadline.throwIfAborted();
    if (result?.version !== 1 || result.worker !== profile || result.mission !== ticket.id ||
        result.attempt !== attempt || result.costMicroUsd !== 0 ||
        typeof result.artifactDigest !== 'string' || !/^[0-9a-f]{64}$/.test(result.artifactDigest) ||
        !policy.authorize(ticket.owner, profile, ticket.id) || !policy.finance()) {
      throw new Error('continuous_external_worker_blocked');
    }
    const receipt: Receipt = Object.freeze({
      version: 1, worker: profile, mission: ticket.id, attempt,
      artifactDigest: result.artifactDigest, costMicroUsd: 0,
    });
    const verified = await abortable(policy.verify(receipt, deadline), deadline);
    deadline.throwIfAborted();
    return { verified: verified === true, costMicroUsd: 0,
      evidence: 'artifact_' + receipt.artifactDigest, provenance: policy.provenance ?? 'simulation' };
  };
}
