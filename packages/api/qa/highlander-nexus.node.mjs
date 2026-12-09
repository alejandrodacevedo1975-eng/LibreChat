import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { promisify } from 'node:util';
import { join } from 'node:path';
import test from 'node:test';
import finance from '../../../api/server/services/Highlander/guardFinance.js';
import { runNexusContainer } from '../../../scripts/highlander/nexus-worker.mjs';
import { createJobMemory } from '../src/highlander/autonomy/memory.mts';
import { createNexusCore, nexusBridgeTargets } from '../src/highlander/autonomy/nexus.mts';

const exec = promisify(execFile);
const alice = { user: 'alice', tenant: 'fixture' };
const url = 'https://www.youtube.com/watch?v=fixture';
const day = new Date(Date.now() - 86400000).toISOString().slice(0, 10).replaceAll('-', '');
const fixtures = {
  videos: [{ title: 'Tutorial sintético', duration: 60, view_count: 700, upload_date: day, webpage_url: url }],
  transcripts: { [url]: 'WEBVTT\n\n00:00:00.000 --> 00:00:10.000\nEjemplo sintético.' },
  pages: { 'https://example.invalid/research': 'Fuente sintética.' },
  reasoning: { observations: ['fixture'], opportunities: [{ opportunity: 'A', evidence: 'fixture', confidence: 90 }] },
  evaluation: { objective_met: true, final_status: 'completed', missing_checks: [], next_tool: 'openhands' },
  ideas: { ideas: [{ title: 'Idea de prueba' }] },
  video_summary: 'Resumen sintético.',
};

const zero = { cap: 0, spent: 0, reserved: 0 };
const scopes = { userDay: zero, userMonth: zero, platformDay: zero, platformMonth: zero };

async function context(t) {
  const dir = await mkdtemp('/tmp/highlander-nexus-');
  t.after(() => rm(dir, { recursive: true, force: true }));
  return { dir, options: {
    memory: createJobMemory(dir),
    guard: (owner) => owner.tenant === 'fixture',
    finance: () => finance.checkBudget({ quote: 0, scopes }).allowed,
  } };
}

async function worker(request, signal) {
  if (process.env.HIGHLANDER_NEXUS_CONTAINER === '1') return runNexusContainer(request, signal);
  const workerPath = new URL('../../../scripts/highlander/nexus/mission.py', import.meta.url).pathname;
  const { stdout } = await exec('/usr/bin/python3', ['-B', workerPath, JSON.stringify(request)], {
    signal, timeout: 8000, maxBuffer: 96000, env: {},
  });
  return JSON.parse(stdout);
}

test('MARKETING uses the preserved URL for transcript analysis and persists the result', async (t) => {
  const { dir, options } = await context(t);
  const request = createNexusCore({ ...options, runOffline: (request, signal) => worker({ ...request, fixtures }, signal) });
  const id = randomUUID();
  const job = await request(id, alice, 'marketing', 'Prueba');
  assert.equal(job.status, 'completed', JSON.stringify(job.faults));
  assert.equal(job.result.result.deep_analysis[0].video.url, url);
  assert.equal(job.result.result.deep_analysis[0].success, true);
  assert.equal(job.result.result.opportunity_scoring.top_opportunity.priority, 'ALTA');
  const resume = createNexusCore({ ...options, memory: createJobMemory(dir),
    runOffline: () => assert.fail('completed job must not run again') });
  assert.deepEqual(await resume(id, alice, 'marketing', 'Prueba'), job);
  await assert.rejects(resume(id, { ...alice, user: 'other' }, 'marketing', 'Prueba'), /unavailable/);
});

test('RESEARCH handles a failed worker and recovers from a prior QA rejection', async (t) => {
  const { options } = await context(t);
  const id = randomUUID();
  await options.memory.save({ id, owner: alice, kind: 'research', topic: 'Prueba',
    status: 'building', deadline: Date.now() + 55_000, attempts: 1, faults: ['nexus_qa_rejected'] });
  const resume = createNexusCore({ ...options, runOffline: (request, signal) => {
    assert.equal(request.attempt, 2);
    assert.equal(request.previous, 'nexus_qa_rejected');
    return worker({ ...request, fixtures }, signal);
  } });
  const done = await resume(id, alice, 'research', 'Prueba');
  assert.equal(done.status, 'completed', JSON.stringify(done.faults));
  assert.equal(done.result.result.sources[0].content, 'Fuente sintética.');
  const retry = createNexusCore({ ...options, runOffline: (request, signal) => {
    if (request.attempt === 1) throw new Error('synthetic failure');
    return worker({ ...request, fixtures }, signal);
  } });
  const recovered = await retry(randomUUID(), alice, 'research', 'Prueba');
  assert.equal(recovered.status, 'completed');
  assert.deepEqual(recovered.faults, ['nexus_worker_failed']);
});

test('a rejected evaluation selects the supplied offline correction on attempt two', async (t) => {
  const { options } = await context(t);
  const request = createNexusCore({ ...options, runOffline: (request, signal) => worker({
    ...request, fixtures: { ...fixtures, evaluation: {
      objective_met: false, missing_checks: ['fixture'], final_status: 'incomplete',
    }, correction: { evaluation: fixtures.evaluation } },
  }, signal) });
  const job = await request(randomUUID(), alice, 'research', 'Prueba');
  assert.equal(job.status, 'completed');
  assert.deepEqual(job.faults, ['nexus_qa_rejected']);
  assert.equal(job.attempts, 2);
});

test('QA rejects claimed success without evidence and blocks bridge execution', async (t) => {
  const { options } = await context(t);
  const request = createNexusCore({ ...options, runOffline: (request, signal) => worker({
    ...request, fixtures: { ...fixtures, pages: { 'https://elsewhere.invalid/': 'unapproved' } },
  }, signal) });
  const job = await request(randomUUID(), alice, 'research', 'Prueba');
  assert.equal(job.status, 'failed');
  assert.deepEqual(job.faults, ['nexus_qa_rejected', 'nexus_qa_rejected']);
  assert.deepEqual(nexusBridgeTargets, { openmanus: 'BUILDER', openhands: 'ENGINEERING' });
  await assert.rejects(request(randomUUID(), alice, 'openhands', 'Prueba'), /guard_denied/);
});

test('GUARD, FINANCE and cancellation prevent dispatch or further retries', async (t) => {
  const { options } = await context(t);
  const noDispatch = createNexusCore({ ...options, finance: () => false,
    runOffline: () => assert.fail('dispatch not authorized') });
  await assert.rejects(noDispatch(randomUUID(), { ...alice, tenant: 'other' }, 'research', 'x'), /guard_denied/);
  assert.equal((await noDispatch(randomUUID(), alice, 'research', 'x')).status, 'failed');
  const controller = new AbortController();
  const run = createNexusCore({ ...options, runOffline: async () => {
    controller.abort();
    throw Error('test cancellation');
  } });
  const job = await run(randomUUID(), alice, 'research', 'x', controller.signal);
  assert.equal(job.status, 'cancelled');
  assert.equal(job.attempts, 1);
});
