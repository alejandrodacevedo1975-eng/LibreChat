import { createHash } from 'node:crypto';
import { compile, inspect, interpret } from '../../packages/api/src/highlander/autonomy/project.mts';
import { createNexusCore } from '../../packages/api/src/highlander/autonomy/nexus.mts';
import { createEngineering, planFixture } from '../../packages/api/src/highlander/engineering/supervisor.mts';
import { applyChange, snapshot, validatePolicy } from '../../packages/api/src/highlander/engineering/repository.mts';
import { createContainerVerifier } from '../../packages/api/src/highlander/engineering/worker.mts';
import { createJobMemory } from '../../packages/api/src/highlander/autonomy/memory.mts';
import { join } from 'node:path';
import { createMissionTransport, requireWorkerProfile } from '../../packages/api/src/highlander/engineering/workerProfiles.mts';
import { runNexusContainer } from './nexus-worker.mjs';

const stepId = (id, attempt) => {
  const hex = createHash('sha256').update(id + ':' + attempt).digest('hex');
  return hex.slice(0, 8) + '-' + hex.slice(8, 12) + '-4' + hex.slice(13, 16) +
    '-8' + hex.slice(17, 20) + '-' + hex.slice(20, 32);
};

export function createContinuousWorkers({ directory, config, guard, finance, stopped, workerPolicy, runNexus = runNexusContainer }) {
  const engineering = config.engineering;
  if (engineering) validatePolicy(engineering);
  const transport = workerPolicy ? createMissionTransport(workerPolicy) : null;

  return async (agent, ticket, attempt, signal) => {
    signal.throwIfAborted();
    if (!guard(ticket.owner, agent) || !finance()) throw new Error('continuous_worker_denied');
    const worker = config.externalWorkers?.[agent];
    if (worker !== undefined && transport) return transport(worker, agent, ticket, attempt, signal);
    requireWorkerProfile(agent, worker);
    const prior = (ticket.mission?.results ?? []).map((result) => result.evidence).join(' ');
    if (agent === 'builder') {
      const plan = interpret((ticket.instruction + ' ' + prior).slice(0, 500));
      const files = compile(plan);
      const hash = createHash('sha256').update(JSON.stringify(files)).digest('hex').slice(0, 16);
      return { verified: inspect(plan, files, plan.sections).length === 0,
        costMicroUsd: 0, provenance: 'offline', evidence: 'builder_' + hash };
    }
    if (agent === 'engineering') {
      if (!engineering) throw new Error('continuous_engineering_policy_required');
      const core = createEngineering({
        memory: createJobMemory(join(directory, 'engineering')), policy: engineering,
        read: snapshot, guard: applyChange, planner: planFixture, verify: createContainerVerifier(engineering),
        checkBudget: finance, stopped: () => stopped(ticket.id), durationMs: 25_000,
      });
      const job = await core.start(signal, stepId(ticket.id, attempt));
      return { verified: job.status === 'completed' && job.diagnosis === 'verified_repair',
        costMicroUsd: job.spendMicroUsd, provenance: 'offline', evidence: 'engineering_verified' };
    }
    if (agent === 'marketing' || agent === 'research') {
      const core = createNexusCore({
        memory: createJobMemory(join(directory, agent)), guard: (owner) => guard(owner, agent), finance,
        runOffline: (request, workerSignal) =>
          runNexus({ ...request, fixtures: config.fixtures }, workerSignal),
      });
      const job = await core(stepId(ticket.id, attempt), ticket.owner, agent,
        (ticket.instruction + ' ' + prior).slice(0, 460), signal);
      return { verified: job.status === 'completed',
        costMicroUsd: 0, provenance: 'simulation', evidence: agent + '_verified' };
    }
    throw new Error('continuous_agent_invalid');
  };
}
