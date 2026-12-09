import { constants } from 'node:fs';
import { execFile } from 'node:child_process';
import { lstat, mkdir, open, realpath, writeFile } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { promisify } from 'node:util';
import { randomUUID } from 'node:crypto';
import { prepareMaintenance } from './maintenance.mjs';
import finance from '../../api/server/services/Highlander/guardFinance.js';
import { acquireLocalScheduler } from '../../packages/api/src/highlander/autonomy/lease.mts';
import { createJobMemory } from '../../packages/api/src/highlander/autonomy/memory.mts';
import { createEngineeringCore } from '../../packages/api/src/highlander/engineering/core.mts';
import { createHttpEngineeringEngine, engineeringMessages } from '../../packages/api/src/highlander/engineering/engines.mts';
import { createEngineeringQueue } from '../../packages/api/src/highlander/engineering/queue.mts';
import { applyModuleChange, snapshot, validatePolicy } from '../../packages/api/src/highlander/engineering/repository.mts';
import { createEngineering } from '../../packages/api/src/highlander/engineering/supervisor.mts';
import { createContainerVerifier } from '../../packages/api/src/highlander/engineering/worker.mts';
import { claimPilot, verifyPermit } from '../../packages/api/src/highlander/engineering/permit.mts';
import { groqInputAllowance, groqPilotLimits, validateGroqPilotPricing } from '../../packages/api/src/highlander/engineering/groqFinance.mts';
import { sendGroqOnce } from '../../packages/api/src/highlander/engineering/groqTransport.mts';
import { prepareSimulation } from '../../packages/api/src/highlander/engineering/simulation.mts';

const [action, root, first, second] = process.argv.slice(2);
const exec = promisify(execFile);
const source = 'src/windows.mjs';
const test = 'test/windows.test.mjs';
const instruction = 'Implement longestQuietWindow(events, limit). Return the longest contiguous window of nonnegative integer loads whose total is at most limit, breaking ties by earliest start. Return {start:0,length:0} if no element fits. Keep the input unchanged.';

async function readPrivate(path, maxBytes) {
  if (typeof path !== 'string' || !isAbsolute(path)) throw new Error('staging_private_file_required');
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = await file.stat();
    if (!stat.isFile() || (stat.mode & 0o077) !== 0 || stat.size > maxBytes) {
      throw new Error('staging_private_file_required');
    }
    return await file.readFile('utf8');
  } finally { await file.close(); }
}

async function initialize() {
  if (!first || !/^[a-zA-Z0-9_-]{1,100}$/.test(first) ||
      (second && !/^[a-zA-Z0-9_-]{1,100}$/.test(second))) throw new Error('staging_operator_required');
  await mkdir(root, { mode: 0o700 });
  const repository = join(root, 'repository');
  await mkdir(join(repository, 'src'), { mode: 0o700, recursive: true });
  await mkdir(join(repository, 'test'), { mode: 0o700 });
  await writeFile(join(repository, source), 'export function longestQuietWindow() { return { start: 0, length: 0 }; }\n');
  await writeFile(join(repository, test), `import test from 'node:test';
import assert from 'node:assert/strict';
import { longestQuietWindow } from '../src/windows.mjs';
test('contiguous budget, ties, zeros, and no input mutation', () => {
  const loads = Object.freeze([4, 1, 1, 2, 6, 0, 0, 3]);
  assert.deepEqual(longestQuietWindow(loads, 4), {start:1,length:3});
  assert.deepEqual(longestQuietWindow([0,0,1], 0), {start:0,length:2});
  assert.deepEqual(longestQuietWindow([5,6], 2), {start:0,length:0});
  assert.deepEqual(longestQuietWindow([], 0), {start:0,length:0});
});\n`);
  const git = (...args) => exec('/usr/bin/git', ['-c', 'core.hooksPath=/dev/null', ...args], {
    cwd: repository,
    env: {
      PATH: '/usr/bin:/bin', GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null',
      GIT_AUTHOR_NAME: 'HIGHLANDER Staging', GIT_AUTHOR_EMAIL: 'fixture@example.invalid',
      GIT_COMMITTER_NAME: 'HIGHLANDER Staging', GIT_COMMITTER_EMAIL: 'fixture@example.invalid',
    },
    maxBuffer: 8192, timeout: 3000,
  });
  await git('init', '-q');
  await git('add', '--', source, test);
  await git('commit', '-qm', 'Stage synthetic window problem');
  const revision = (await git('rev-parse', 'HEAD')).stdout.trim();
  const owner = { user: first, tenant: second ?? null };
  await writeFile(join(root, 'staging.json'), JSON.stringify({ revision, owner }), { flag: 'wx', mode: 0o600 });
  await mkdir(join(root, 'queue'), { mode: 0o700 });
  await mkdir(join(root, 'jobs'), { mode: 0o700 });
  console.log(JSON.stringify({ revision, instruction, owner, queue: join(root, 'queue') }));
}

async function main() {
  if (typeof root !== 'string' || !isAbsolute(root)) throw new Error('staging_root_required');
  if (action === 'init') return initialize();
  const stat = await lstat(root);
  if (!stat.isDirectory() || (stat.mode & 0o077) !== 0 || await realpath(root) !== root) {
    throw new Error('staging_root_not_private');
  }
  const { revision, owner } = JSON.parse(await readPrivate(join(root, 'staging.json'), 8192));
  if (action === 'maintenance') {
    const copy = join(root, 'maintenance-copy');
    console.log(JSON.stringify(await prepareMaintenance(copy, first), null, 2));
    return;
  }
  const policy = { repository: join(root, 'repository'), revision, source, test };
  validatePolicy(policy);
  const directory = join(root, 'queue');
  const queue = createEngineeringQueue({
    directory, memory: createJobMemory(directory),
    acquireAdmission: () => acquireLocalScheduler(join(directory, '.admission')),
    authorize: (principal) => principal.user === owner.user && principal.tenant === owner.tenant,
  });
  if (action === 'submit') {
    const id = randomUUID();
    const result = await queue.submit(owner, id, 'new', instruction);
    if (result.status !== 202) throw new Error('staging_admission_denied');
    console.log(JSON.stringify({ id, revision, instruction }));
    return;
  }
  const verify = createContainerVerifier(policy, '/usr/bin/docker', true);
  if (action === 'preflight') {
    const result = await verify((await snapshot(policy)).files, AbortSignal.timeout(30_000));
    console.log(JSON.stringify({ revision, result, provider: 'none' }));
    if (result.build !== 0 || result.tests !== 1) process.exitCode = 1;
    return;
  }
  if (!['simulate', 'run-authorized'].includes(action)) throw new Error('staging_command_invalid');
  const permit = action === 'run-authorized' ? JSON.parse(await readPrivate(first, 8192)) : null;
  const replay = action === 'simulate' ? prepareSimulation(JSON.parse(await readPrivate(first, 32_768))) : null;
  if (permit && process.env.HIGHLANDER_PILOT_STAGE !== 'isolated') throw new Error('staging_only');
  const release = await acquireLocalScheduler(directory);
  const controller = new AbortController();
  const stop = () => controller.abort();
  process.once('SIGTERM', stop);
  process.once('SIGINT', stop);
  try {
    const budget = permit?.maxMicroUsd ?? 0;
    const account = { cap: budget, spent: 0, reserved: 0 };
    const scopes = { userDay: account, userMonth: account, platformDay: account, platformMonth: account };
    const ticket = await queue.runNext(async (item) => {
      if (item.instruction !== instruction) {
        return { status: 'failed', diagnosis: 'staging_instruction_not_approved' };
      }
      if (permit) {
        verifyPermit(permit, item, revision);
        if (permit.provider === 'groq') validateGroqPilotPricing(permit);
        await claimPilot(directory, permit);
      }
      const permitted = () => {
        if (!permit) return true;
        try { verifyPermit(permit, item, revision); return true; } catch { return false; }
      };
      const strictGroq = permit?.provider === 'groq';
      const engines = replay?.engines ?? [{
        id: permit.provider + ':' + permit.model,
        tier: permit.provider === 'groq' ? 'open' : 'standard', roles: ['analyze', 'build', 'review'],
        inputRate: permit.inputRate, outputRate: permit.outputRate,
        invoke: createHttpEngineeringEngine({
          provider: permit.provider, model: permit.model, enabled: true, authorize: permitted,
          bearer: async () => (await readPrivate(second, 4096)).trim(),
          ...(strictGroq ? {
            transport: sendGroqOnce, provenance: 'provider',
            admission: (messages, maxOutput) => groqInputAllowance(messages) <= groqPilotLimits.inputPerCall &&
              maxOutput <= groqPilotLimits.outputPerCall,
          } : {}),
        }),
      }];
      const memory = createJobMemory(join(root, 'jobs'));
      const run = createEngineeringCore(engines, {
        maxCalls: groqPilotLimits.maxCalls, maxTokens: groqPilotLimits.maxTokens,
        maxMicroUsd: Math.min(budget, groqPilotLimits.maxMicroUsd),
        maxCredits: Math.ceil(budget / 100), microUsdPerCredit: 100, outputPerCall: groqPilotLimits.outputPerCall,
        ...(strictGroq ? { conservative: {
          inputPerCall: groqPilotLimits.inputPerCall,
          quoteInput: (prompt) => groqInputAllowance(engineeringMessages(prompt)),
        } } : {}),
      }, finance.quoteMicroUsd);
      const core = createEngineering({
        memory, policy, read: snapshot, guard: applyModuleChange, planner: () => undefined,
        model: { id: replay?.id ?? permit.jobId + ':' + permit.provider + ':' + permit.model,
          instruction, run },
        durationMs: 300_000, verify, stopped: queue.stopped,
        checkBudget: () => permitted() && finance.checkBudget({ quote: 0, scopes }).allowed,
      });
      const job = await memory.load(item.id)
        ? await core.resume(item.id, controller.signal) : await core.start(controller.signal, item.id);
      return { status: job.status, diagnosis: job.diagnosis };
    }, permit?.jobId, (item) => !item.mission);
    console.log(JSON.stringify(ticket ? { id: ticket.id, status: ticket.status, diagnosis: ticket.diagnosis } : null));
    if (!ticket || ticket.status !== 'completed') process.exitCode = 1;
  } finally {
    process.removeListener('SIGTERM', stop);
    process.removeListener('SIGINT', stop);
    await release();
  }
}

main().catch((error) => {
  console.error(/^[a-z_]{3,48}$/.test(error.message) ? error.message : 'staging_operation_failed');
  process.exitCode = 1;
});
