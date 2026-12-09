import { constants } from 'node:fs';
import { lstat, open, writeFile } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import finance from '../../api/server/services/Highlander/guardFinance.js';
import { acquireLocalScheduler } from '../../packages/api/src/highlander/autonomy/lease.mts';
import { createJobMemory } from '../../packages/api/src/highlander/autonomy/memory.mts';
import { applyChange, applyModuleChange, snapshot, validatePolicy } from '../../packages/api/src/highlander/engineering/repository.mts';
import { createEngineering, planFixture, renderEngineeringPanel } from '../../packages/api/src/highlander/engineering/supervisor.mts';
import { createContainerVerifier } from '../../packages/api/src/highlander/engineering/worker.mts';

import { createEngineeringCore } from '../../packages/api/src/highlander/engineering/core.mts';
import { prepareSimulation } from '../../packages/api/src/highlander/engineering/simulation.mts';

const [command, directory, policyPath, id, replayPath] = process.argv.slice(2);
const commands = ['start', 'resume', 'simulate', 'resume-simulation', 'status', 'panel', 'cancel', 'halt'];
const validId = (value) => /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(value ?? '') && value.length === 36;

async function exists(path) {
  try {
    await lstat(path);
    return true;
  } catch (error) {
    if (error.code === 'ENOENT') return false;
    throw error;
  }
}

async function marker(path) {
  try {
    await writeFile(path, '', { flag: 'wx', mode: 0o600 });
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
  }
}

async function readOperatorJson(path, maxBytes) {
  if (!path || !isAbsolute(path)) throw new Error('operator_policy_required');
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = await file.stat();
    if (!stat.isFile() || stat.size > maxBytes || (stat.mode & 0o077) !== 0) throw new Error('operator_policy_not_private');
    return JSON.parse(await file.readFile('utf8'));
  } finally {
    await file.close();
  }
}

async function main() {
  if (!commands.includes(command) || !directory || !isAbsolute(directory)) throw new Error('engineering_usage_invalid');
  const memory = createJobMemory(directory);
  if (command === 'status' || command === 'panel') {
    const jobs = await memory.list();
    console.log(command === 'status' ? JSON.stringify(jobs, null, 2) : renderEngineeringPanel(jobs));
    return;
  }
  const emergency = join(directory, '.emergency-stop');
  if (command === 'halt' || command === 'cancel') {
    await memory.list();
    if (command === 'halt') return marker(emergency);
    if (!validId(policyPath) || !(await memory.load(policyPath))) throw new Error('engineering_job_unavailable');
    return marker(join(directory, policyPath + '.cancel'));
  }
  const { repository, revision, source, test } = await readOperatorJson(policyPath, 8192);
  const policy = { repository, revision, source, test };
  validatePolicy(policy);
  const sim = command === 'simulate' || command === 'resume-simulation'
    ? prepareSimulation(await readOperatorJson(command === 'simulate' ? id : replayPath, 32_768))
    : undefined;
  const model = sim ? {
    id: sim.id, instruction: sim.instruction, run: createEngineeringCore(sim.engines, {
      maxCalls: 5, maxTokens: 65_536, maxMicroUsd: 0, maxCredits: 0, microUsdPerCredit: 100,
      outputPerCall: 4096,
    }, finance.quoteMicroUsd),
  } : undefined;
  const release = await acquireLocalScheduler(directory);
  const controller = new AbortController();
  const stop = () => controller.abort();
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  try {
    const zero = { cap: 0, spent: 0, reserved: 0 };
    const scopes = { userDay: zero, userMonth: zero, platformDay: zero, platformMonth: zero };
    const engineering = createEngineering({
      memory, policy, read: snapshot, guard: model ? applyModuleChange : applyChange, planner: planFixture, model,
      checkBudget: () => finance.checkBudget({ quote: 0, scopes }).allowed,
      verify: createContainerVerifier(policy, '/usr/bin/docker', !!model),
      stopped: async (id) => (await exists(emergency)) || (await exists(join(directory, id + '.cancel'))),
    });
    const job = command === 'start' || command === 'simulate'
      ? await engineering.start(controller.signal) : await engineering.resume(id, controller.signal);
    console.log(JSON.stringify(job, null, 2));
    if (job.status !== 'completed') process.exitCode = 1;
  } finally {
    process.removeListener('SIGINT', stop);
    process.removeListener('SIGTERM', stop);
    await release();
  }
}

main().catch((error) => {
  console.error(/^[a-z_]{3,48}$/.test(error.message) ? error.message : 'engineering_operator_error');
  process.exitCode = 1;
});
