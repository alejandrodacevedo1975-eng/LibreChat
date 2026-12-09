import type { MissionAgent, Ticket } from './queue.mjs';

const bindings = Object.freeze({ openmanus: 'builder', openhands: 'engineering', 'agent-reach': 'research' });
export function requireWorkerProfile(agent: string, worker: string | undefined) {
  if (worker === undefined) return;
  if (!Object.hasOwn(bindings, worker) || bindings[worker as keyof typeof bindings] !== agent) {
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
      return {
        agent, status: working ? 'working' : active ? 'active' : jobs.length ? 'finished' : 'available',
        workingIsCheckpoint: working,
      };
    }),
    ...Object.entries(bindings).map(([worker, agent]) =>
      ({ worker, agent, status: 'blocked', workingIsCheckpoint: false })),
  ];
}
