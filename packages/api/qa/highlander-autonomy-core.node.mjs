import assert from 'node:assert/strict';
import { Worker } from 'node:worker_threads';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createCore } from '../src/highlander/autonomy/core.mts';
import { createJobMemory } from '../src/highlander/autonomy/memory.mts';

import { main } from '../../../scripts/highlander/autonomy.mjs';

async function cli(...args) {
  const output = [];
  const code = await main(args, { log: (line) => output.push(line), error: (line) => output.push(line) });
  assert.equal(code, 0, output.join('\n'));
  return JSON.parse(output.join(''));
}
const principal = { user: 'fixture-user', tenant: 'fixture-tenant' };

async function workspace(t) {
  const directory = await mkdtemp(join(tmpdir(), 'highlander-test-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  return directory;
}

test('CLI builds, detects the wrong result, corrects, verifies and delivers a runnable app', async (t) => {
  const directory = await workspace(t);
  const job = await cli('start', directory, 'Construye una aplicación que sume dos números');
  assert.equal(job.status, 'completed');
  assert.deepEqual(job.checks.map(({ passed }) => passed), [false, true]);
  assert.equal(job.corrections, 1);
  assert.equal(job.steps, 4);
  const result = await new Promise((resolve, reject) => {
    const worker = new Worker(job.output, { argv: ['7', '8'], stdout: true });
    let output = '';
    worker.stdout.on('data', (chunk) => { output += chunk; });
    worker.once('error', reject);
    worker.once('exit', (code) => code === 0 ? resolve(output.trim()) : reject(new Error(String(code))));
  });
  assert.equal(result, '15');
  const checkpoint = await createJobMemory(directory).load(job.id);
  assert.equal(checkpoint.artifact, await readFile(job.output, 'utf8'));

  const resumed = await cli('resume', directory, job.id);
  assert.equal(resumed.steps, 4);
});

test('checks authorization, budget, cancellation and correction limit', async (t) => {
  const memory = createJobMemory(await workspace(t));
  const base = { memory, authorize: () => true, checkBudget: () => true };
  await assert.rejects(
    createCore({ ...base, authorize: () => false }).start('sumar', principal),
    /execution_denied/,
  );
  await assert.rejects(createCore(base).start('suma y producto', principal), /instruction_requires_one/);
  const denied = await createCore({ ...base, checkBudget: () => false }).start('sumar', principal);
  assert.equal(denied.steps, 0);
  assert.equal(denied.failure, 'budget_denied');
  const cancelled = await createCore(base).start('sumar', principal, AbortSignal.abort());
  assert.equal(cancelled.status, 'cancelled');
  const failed = await createCore({ ...base, maxCorrections: 0 }).start('producto', principal);
  assert.equal(failed.status, 'failed');
  assert.equal(failed.failure, 'qa_failed');
  assert.equal(failed.artifact, undefined);
  await assert.rejects(createCore(base).resume(failed.id, { ...principal, tenant: 'other' }), /job_unavailable/);
});

test('resumes a persisted pending job through a fresh memory instance', async (t) => {
  const directory = await workspace(t);
  const id = 'e6f645fd-60ef-460c-a672-aacc83d3de20';
  await createJobMemory(directory).save({
    id, owner: principal, plan: { operation: 'product', instruction: 'producto' },
    status: 'verifying', next: 'correct', implementation: 'sum', checks: [{ passed: false, exitCode: 0 }],
    corrections: 0, steps: 2, deadline: Date.now() + 10_000,
  });
  const memory = createJobMemory(directory);
  const core = createCore({ memory, authorize: () => true, checkBudget: () => true });
  const result = await core.resume(id, principal);
  assert.equal(result.status, 'completed');
  assert.equal(result.corrections, 1);
  assert.equal(result.steps, 4);
});
