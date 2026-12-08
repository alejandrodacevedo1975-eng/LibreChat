import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import test from 'node:test';
import { createJobMemory } from '../src/highlander/autonomy/memory.mts';
import { createOfficialCodexAdapter } from '../src/highlander/autonomy/adapters.mts';
import { createOllamaJsonAdapter } from '../src/highlander/autonomy/openmodel.mts';
import { createEngineeringCodex, createEngineeringOpenModel } from '../src/highlander/engineering/adapters.mts';
import { applyChange, snapshot, validatePolicy } from '../src/highlander/engineering/repository.mts';
import { createEngineering, planFixture, renderEngineeringPanel } from '../src/highlander/engineering/supervisor.mts';

const run = promisify(execFile);
const broken = 'export function add(left, right) {\n  return left - right;\n}\n';
const source = 'src/score.mjs';
const tests = 'test/score.test.mjs';
const testcase = `import { add } from '../src/score.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { networkInterfaces } from 'node:os';
test('worker has no external network interfaces and cannot write project files', () => {
  assert.equal(process.getuid(), 65532);
  assert.ok(Object.values(networkInterfaces()).flat().every((entry) => entry.internal));
  assert.throws(() => writeFileSync('/project/src/score.mjs', 'unexpected'), (error) => ['EROFS', 'EACCES'].includes(error.code));
});
test('combines scores', () => {
  assert.equal(add(5, 2), 7);
  assert.equal(add(0, -5), -5);
});
`;

async function fixture(t) {
  const root = await mkdtemp('/tmp/highlander-engineering-test-');
  t.after(() => rm(root, { force: true, recursive: true }));
  const repository = join(root, 'repository');
  const directory = join(root, 'memory');
  await mkdir(join(repository, 'src'), { recursive: true });
  await mkdir(join(repository, 'test'));
  const git = (...args) => run('/usr/bin/git', ['-c', 'core.hooksPath=/dev/null', ...args], {
    cwd: repository, env: {
      PATH: '/usr/bin:/bin', GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null',
      GIT_AUTHOR_NAME: 'Fixture', GIT_AUTHOR_EMAIL: 'fixture@example.invalid',
      GIT_COMMITTER_NAME: 'Fixture', GIT_COMMITTER_EMAIL: 'fixture@example.invalid',
    },
  });
  await writeFile(join(repository, source), broken);
  await writeFile(join(repository, tests), testcase);
  await writeFile(join(repository, 'src/security.mjs'), broken);
  await git('init', '-q');
  await git('add', '--', source, tests, 'src/security.mjs');
  await git('commit', '-qm', 'Synthetic arithmetic regression');
  const revision = (await git('rev-parse', 'HEAD')).stdout.trim();
  const policy = { repository, revision, source, test: tests };
  const memory = createJobMemory(directory);
  const base = {
    memory, policy, read: snapshot, guard: applyChange, planner: planFixture,
    stopped: async () => false, checkBudget: () => true,
  };
  return { root, git, policy, memory, directory, base };
}

test('reads only authorized tracked files and rejects protected or arbitrary code changes', async (t) => {
  const { policy } = await fixture(t);
  const base = await snapshot(policy);
  assert.deepEqual(Object.keys(base.files), [source, tests]);
  assert.throws(() => validatePolicy({ ...policy, source: 'src/security.mjs' }), /policy_invalid/);
  assert.throws(() => validatePolicy({ ...policy, source: 'src/../score.mjs' }), /policy_invalid/);
  assert.throws(() => applyChange(policy, base, {
    path: tests, before: '  return left - right;', after: '  return left + right;',
  }), /path_denied/);
  assert.throws(() => applyChange(policy, base, {
    path: source, before: '  return left - right;', after: '  return process.env;',
  }), /outside_pilot/);
});

test('supervisor records diagnosis, validated diff, persistent review and zero spend', async (t) => {
  const { root, git, policy, base, directory } = await fixture(t);
  const engineering = createEngineering({
    ...base,
    verify: async (files) => ({ build: 0, tests: files[source] === broken ? 1 : 0 }),
  });
  const job = await engineering.start();
  assert.equal(job.status, 'completed');
  assert.equal(job.diagnosis, 'verified_repair');
  assert.equal(job.spendMicroUsd, 0);
  assert.deepEqual(job.evidence.map((entry) => entry.result.tests), [1, 0]);
  const diff = join(root, 'candidate.diff');
  await writeFile(diff, job.review.changes);
  await git('apply', '--check', diff);
  assert.equal(await readFile(join(policy.repository, source), 'utf8'), broken);
  assert.equal((await git('status', '--short')).stdout, '');
  const reloaded = createJobMemory(directory);
  assert.deepEqual((await reloaded.load(job.id)).review, job.review);
  assert.match(renderEngineeringPanel(await reloaded.list()), /verified_repair/);
});

test('honors emergency stop, budget gate and resumes a verification checkpoint', async (t) => {
  const { base, memory, policy } = await fixture(t);
  const blocked = createEngineering({ ...base, stopped: async () => true,
    verify: async () => assert.fail('verification must not run') });
  assert.equal((await blocked.start()).diagnosis, 'operator_stop');
  const denied = createEngineering({ ...base, checkBudget: () => false,
    verify: async () => assert.fail('verification must not run') });
  assert.equal((await denied.start()).diagnosis, 'budget_denied');

  const running = createEngineering({ ...base,
    verify: async (files) => ({ build: 0, tests: files[source] === broken ? 1 : 0 }),
  });
  const job = await running.start();
  await memory.save({ ...job, status: 'verifying', phase: 'verify', review: undefined,
    evidence: job.evidence.slice(0, 1), deadline: Date.now() + 20_000 });
  const recovered = await running.resume(job.id);
  assert.equal(recovered.status, 'completed');
  assert.equal(recovered.attempts, job.attempts);
  assert.deepEqual(recovered.evidence.map((item) => item.result.tests), [1, 0]);
  const mismatched = createEngineering({ ...base, policy: { ...policy, revision: 'a'.repeat(40) },
    verify: async () => assert.fail('verification must not run') });
  await assert.rejects(mismatched.resume(job.id), /engineering_job_unavailable/);
});

test('operator stop interrupts active verification and withholds review', async (t) => {
  const { base } = await fixture(t);
  let stopped = false;
  const job = await createEngineering({
    ...base,
    stopped: async () => stopped,
    verify: async (_files, signal) => new Promise((resolve, reject) => {
      stopped = true;
      const escape = setTimeout(() => resolve({ build: 0, tests: 0 }), 1000);
      signal.addEventListener('abort', () => {
        clearTimeout(escape);
        reject(signal.reason);
      }, { once: true });
    }),
  }).start();
  assert.equal(job.status, 'cancelled');
  assert.equal(job.diagnosis, 'operator_stop');
  assert.equal(job.review, undefined);
});

test('open-model and Codex engineering adapters remain off and accept only typed simulated proposals', async () => {
  const change = { path: source, before: '  return left - right;', after: '  return left + right;' };
  const open = createEngineeringOpenModel(createOllamaJsonAdapter, {
    model: 'fixture', transport: () => assert.fail('unexpected network'),
  });
  await assert.rejects(open.plan('fix'), /open_model_disabled/);
  const simulated = createEngineeringOpenModel(createOllamaJsonAdapter, {
    enabled: true, model: 'fixture', authorize: () => true,
    transport: async () => Response.json({ message: { content: JSON.stringify(change) } }),
  });
  assert.deepEqual(await simulated.plan('fix'), change);
  await assert.rejects(createEngineeringCodex(createOfficialCodexAdapter).execute({ phase: 'build' }), {
    code: 'CODEX_DISABLED',
  });
  const codex = createEngineeringCodex(createOfficialCodexAdapter, {
    enabled: true,
    withAuthorizedWorker: async (_request, task) => task({ workingDirectory: '/isolated', environment: {} }),
    loadSdk: async () => ({ Codex: class {
      startThread() { return { run: async () => ({ finalResponse: JSON.stringify(change) }) }; }
    } }),
  });
  assert.deepEqual(await codex.execute({ phase: 'build' }), change);
});

if (process.env.HIGHLANDER_ENGINEERING_CONTAINER === '1') {
  test('synthetic Git repository regression is reproduced and repaired in Docker without touching the source', async (t) => {
    const { root, policy, git, directory } = await fixture(t);
    const policyFile = join(root, 'policy.json');
    await writeFile(policyFile, JSON.stringify(policy), { mode: 0o600 });
    const cli = new URL('../../../scripts/highlander/engineering.mjs', import.meta.url).pathname;
    const started = await run(process.execPath, [cli, 'start', directory, policyFile]);
    const job = JSON.parse(started.stdout);
    assert.equal(job.status, 'completed', job.diagnosis);
    assert.deepEqual(job.evidence.map((item) => item.result), [{ build: 0, tests: 1 }, { build: 0, tests: 0 }]);
    const diff = join(root, 'proposed.diff');
    await writeFile(diff, job.review.changes);
    await git('apply', '--check', diff);
    assert.equal((await git('status', '--short')).stdout, '');
    const output = await run(process.execPath, [cli, 'panel', directory]);
    assert.match(output.stdout, /verified_repair/);
  });
}
