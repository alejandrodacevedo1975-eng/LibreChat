import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import test from 'node:test';
import { tickContinuous } from '../../../scripts/highlander/continuous.mjs';
import { acquireLocalScheduler } from '../src/highlander/autonomy/lease.mts';
import { createJobMemory } from '../src/highlander/autonomy/memory.mts';
import { createEngineeringQueue } from '../src/highlander/engineering/queue.mts';
import { createContinuousSupervisor, recurringTicket } from '../src/highlander/engineering/continuous.mts';

const exec = promisify(execFile);
const owner = { user: 'synthetic', tenant: 'offline' };
async function temp(t) {
  const root = await mkdtemp('/tmp/highlander-continuous-');
  t.after(() => rm(root, { recursive: true, force: true }));
  return root;
}

test('same persistent queue deduplicates a schedule, preserves checkpoints and retries once', async (t) => {
  const directory = await temp(t);
  const memory = createJobMemory(directory);
  const queue = createEngineeringQueue({ directory, memory, authorize: () => true,
    acquireAdmission: () => acquireLocalScheduler(join(directory, '.admission')) });
  const id = recurringTicket('fixture', 15, 45 * 60000);
  assert.equal(id, recurringTicket('fixture', 15, 59 * 60000));
  assert.notEqual(id, recurringTicket('fixture', 15, 60 * 60000));
  assert.equal((await queue.submit(owner, id, 'new', 'joint mission', ['research', 'builder'])).status, 202);
  assert.equal((await queue.submit(owner, id, 'new', 'joint mission', ['research', 'builder'])).status, 202);
  const actual = [];
  const stop = new AbortController();
  const supervisor = (interrupt = false) => createContinuousSupervisor({
    save: memory.save, stopped: queue.stopped, guard: () => true, finance: () => true,
    dispatch: async (agent, ticket, attempt) => {
      actual.push([agent, attempt]);
      if (agent === 'builder') {
        assert.equal(ticket.mission.results[0].agent, 'research');
        if (interrupt) stop.abort();
      }
      return { verified: true, costMicroUsd: 0, provenance: 'simulation', evidence: agent + '_fixture' };
    },
  });
  const original = await queue.runNext((ticket) => supervisor(true)(ticket, stop.signal));
  assert.equal(original.status, 'building');
  const restarted = await queue.runNext(supervisor());
  assert.equal(restarted.status, 'completed');
  assert.deepEqual(actual, [['research', 1], ['builder', 1], ['builder', 2]]);
  assert.equal(restarted.mission.cursor, 2);
});

test('each step caps failed attempts and refuses nonzero costs', async (t) => {
  const directory = await temp(t);
  const memory = createJobMemory(directory);
  const base = { id: randomUUID(), owner, instruction: 'test', scope: 'new', status: 'building',
    createdAt: Date.now(), mission: { agents: ['research'], cursor: 0, stepAttempts: 0, events: [] } };
  let count = 0;
  const options = { save: memory.save, stopped: async () => false, guard: () => true, finance: () => true };
  const retry = createContinuousSupervisor({ ...options, dispatch: async () => {
    count++;
    return { verified: false, costMicroUsd: 0, provenance: 'simulation', evidence: 'invalid' };
  } });
  assert.equal((await retry(structuredClone(base))).diagnosis, 'continuous_attempts_exhausted');
  assert.equal(count, 2);
  const cost = createContinuousSupervisor({ ...options, dispatch: async () =>
    ({ verified: true, costMicroUsd: 1, provenance: 'simulation', evidence: 'invalid' }) });
  assert.equal((await cost(structuredClone(base))).diagnosis, 'continuous_budget_violation');
  const denied = createContinuousSupervisor({ ...options, stopped: async () => true,
    dispatch: () => assert.fail('cancelled work dispatched') });
  assert.equal((await denied(structuredClone(base))).status, 'cancelled');
});

if (process.env.HIGHLANDER_NEXUS_CONTAINER === '1') {
  test('continuous mission collaborates across all four agents using network-isolated workers', async (t) => {
    const root = await temp(t);
    const repository = join(root, 'git');
    await mkdir(join(repository, 'src'), { recursive: true });
    await mkdir(join(repository, 'test'));
    await writeFile(join(repository, 'src/score.mjs'), 'export function add(left, right) {\n  return left - right;\n}\n');
    await writeFile(join(repository, 'test/score.test.mjs'),
      "import { add } from '../src/score.mjs';\nimport assert from 'node:assert/strict';\nassert.equal(add(6,2),8);\n");
    const git = (...args) => exec('/usr/bin/git', ['-c', 'core.hooksPath=/dev/null', ...args], {
      cwd: repository, env: { PATH: '/usr/bin:/bin', GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null',
        GIT_AUTHOR_NAME: 'Fixture', GIT_AUTHOR_EMAIL: 'fixture@example.invalid',
        GIT_COMMITTER_NAME: 'Fixture', GIT_COMMITTER_EMAIL: 'fixture@example.invalid' },
    });
    await git('init', '-q');
    await git('add', '--', 'src/score.mjs', 'test/score.test.mjs');
    await git('commit', '-qm', 'Synthetic baseline');
    const revision = (await git('rev-parse', 'HEAD')).stdout.trim();
    const url = 'https://www.youtube.com/watch?v=fixture';
    const day = new Date(Date.now() - 86400000).toISOString().slice(0, 10).replaceAll('-', '');
    const config = {
      owner, schedule: 'integration', everyMinutes: 1440, instruction: 'Página empresarial de prueba',
      agents: ['research', 'engineering', 'builder', 'marketing'],
      engineering: { repository, revision, source: 'src/score.mjs', test: 'test/score.test.mjs' },
      fixtures: {
        pages: { 'https://example.invalid/source': 'Fuente de prueba' },
        videos: [{ title: 'Tutorial', duration: 60, view_count: 100, upload_date: day, webpage_url: url }],
        transcripts: { [url]: 'WEBVTT\n\n00:00:00.000 --> 00:00:10.000\nTexto sintético.' },
        video_summary: 'Resumen.',
        reasoning: { opportunities: [{ opportunity: 'Prueba', confidence: 90, evidence: 'fixture' }] },
        evaluation: { objective_met: true, missing_checks: [], final_status: 'completed' },
        ideas: { ideas: [{ title: 'Propuesta' }] },
      },
    };
    const directory = join(root, 'queue');
    const result = await tickContinuous(directory, config);
    assert.equal(result.status, 'completed', JSON.stringify(result));
    assert.deepEqual(result.mission.results.map((item) => item.agent), config.agents);
    assert.deepEqual(result.mission.results.map((item) => item.provenance),
      ['simulation', 'offline', 'offline', 'simulation']);
    assert.equal(result.mission.costMicroUsd, 0);
    assert.equal((await git('status', '--short')).stdout, '');
    assert.deepEqual(await tickContinuous(directory, config), result);
  });
}
