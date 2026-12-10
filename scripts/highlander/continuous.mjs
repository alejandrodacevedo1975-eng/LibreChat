import { constants } from 'node:fs';
import { open } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import financePolicy from '../../api/server/services/Highlander/guardFinance.js';
import { acquireLocalScheduler } from '../../packages/api/src/highlander/autonomy/lease.mts';
import { createJobMemory } from '../../packages/api/src/highlander/autonomy/memory.mts';
import { commandMissionScope, createEngineeringQueue, missionAgents } from '../../packages/api/src/highlander/engineering/queue.mts';
import { createContinuousSupervisor, recurringTicket, summarizeMission } from '../../packages/api/src/highlander/engineering/continuous.mts';
import { commandStore } from '../../packages/api/src/highlander/command/control.mts';
import { createContinuousWorkers } from './continuous-workers.mjs';

async function readConfig(path) {
  if (!path || !isAbsolute(path)) throw new Error('continuous_config_required');
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = await file.stat();
    if (!stat.isFile() || (stat.mode & 0o077) !== 0 || stat.size > 32_768) {
      throw new Error('continuous_config_not_private');
    }
    return JSON.parse(await file.readFile('utf8'));
  } finally {
    await file.close();
  }
}

export async function tickContinuous(directory, config, external, runNexus, workerPolicy) {
  if (!isAbsolute(directory) || !config.owner || typeof config.owner.user !== 'string' ||
      !config.owner.user || (config.owner.tenant !== null &&
        (typeof config.owner.tenant !== 'string' || !config.owner.tenant)) ||
      !Array.isArray(config.agents) || !config.agents.length ||
      config.agents.some((agent) => !missionAgents.includes(agent))) {
    throw new Error('continuous_config_invalid');
  }
  const commandEnabled = process.env.HIGHLANDER_COMMAND_ENABLED === 'true';
  if (commandEnabled && (config.owner.user !== process.env.HIGHLANDER_COMMAND_OWNER_ID ||
      config.owner.tenant !== (process.env.HIGHLANDER_COMMAND_TENANT_ID || null))) {
    throw new Error('continuous_command_scope_mismatch');
  }
  const command = commandEnabled ? commandStore(process.env.HIGHLANDER_COMMAND_DIRECTORY ?? '') : null;
  const halted = async () => command ? await command.paused() || await command.revoked(config.owner.user) : false;
  if (await halted()) return { status: 'command_paused' };
  const id = recurringTicket(config.schedule, config.everyMinutes, Date.now());
  const authorize = (owner) => owner.user === config.owner.user && owner.tenant === config.owner.tenant;
  const guard = (owner, agent) => authorize(owner) && config.agents.includes(agent);
  const zero = { cap: 0, spent: 0, reserved: 0 };
  const scopes = { userDay: zero, userMonth: zero, platformDay: zero, platformMonth: zero };
  const finance = () => financePolicy.checkBudget({ quote: 0, scopes }).allowed;
  const memory = createJobMemory(directory);
  const release = await acquireLocalScheduler(directory);
  try {
    const queue = createEngineeringQueue({
      directory, memory, authorize,
      acquireAdmission: () => acquireLocalScheduler(join(directory, '.admission')),
    });
    const stopped = async (id) => await halted() || await queue.stopped(id);
    const dispatch = createContinuousWorkers({ directory: join(directory, 'continuous-jobs'),
      config, guard, finance, stopped, runNexus, workerPolicy });
    const run = createContinuousSupervisor({ save: memory.save, stopped, guard, finance, dispatch });
    const belongs = (ticket) => Boolean(ticket.mission && authorize(ticket.owner) &&
      ((commandEnabled && ticket.scope === commandMissionScope) ||
        (ticket.scope === 'new' && ticket.instruction === config.instruction &&
          JSON.stringify(ticket.mission.agents) === JSON.stringify(config.agents))));
    // Give an unfinished occurrence precedence over a new slot.
    const pending = await queue.runNext((ticket) => run(ticket, external), undefined, belongs);
    if (pending) return { id: pending.id, status: pending.status, diagnosis: pending.diagnosis,
      mission: summarizeMission(pending) };
    if (external?.aborted) return null;
    if (await halted()) return { status: 'command_paused' };
    const submission = await queue.submit(config.owner, id, 'new', config.instruction, config.agents);
    if (submission.status !== 202) return { status: 'admission_denied', code: submission.status };
    const result = await queue.runNext((ticket) => run(ticket, external), id, belongs);
    const ticket = result ?? submission.ticket;
    return { id: ticket.id, status: ticket.status, diagnosis: ticket.diagnosis, mission: summarizeMission(ticket) };
  } finally {
    await release();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.env.HIGHLANDER_ENGINEERING_QUEUE_ENABLED !== 'true') {
    console.log(JSON.stringify({ status: 'queue_disabled' }));
    process.exit(0);
  }
  const [, , directory, configPath] = process.argv;
  const stop = new AbortController();
  const cancel = () => stop.abort();
  process.once('SIGTERM', cancel);
  process.once('SIGINT', cancel);
  try {
    if (!directory) throw new Error('continuous_directory_required');
    console.log(JSON.stringify(await tickContinuous(directory, await readConfig(configPath), stop.signal)));
  } catch (error) {
    console.error(/^[a-z_]{3,48}$/.test(error.message) ? error.message : 'continuous_run_failed');
    process.exitCode = 1;
  } finally {
    process.removeListener('SIGTERM', cancel);
    process.removeListener('SIGINT', cancel);
  }
}
