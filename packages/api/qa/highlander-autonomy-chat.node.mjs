import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { setTimeout as pause } from 'node:timers/promises';
import test from 'node:test';
import { createAutonomyChat } from '../src/highlander/autonomy/chat.mts';
import { acquireLocalScheduler } from '../src/highlander/autonomy/lease.mts';
import { createJobMemory } from '../src/highlander/autonomy/memory.mts';
import * as web from '../src/highlander/autonomy/web.mts';

const owner = { user: 'alice', tenant: 'one' };
const crossTenant = { user: 'alice', tenant: 'two' };
const other = { user: 'bob', tenant: 'one' };
const scope = randomUUID();

async function setup(t) {
  const path = await mkdtemp('/tmp/highlander-chat-');
  t.after(() => rm(path, { recursive: true, force: true }));
  const memory = createJobMemory(path);
  const options = {
    memory, web, authorize: ({ user }) => ['alice', 'bob'].includes(user),
    checkBudget: () => true, reportError: () => assert.fail('scheduler failed'),
  };
  return { path, memory, options };
}

async function waitFor(service, id, expected) {
  for (let i = 0; i < 100; i++) {
    const current = await service.get(owner, id, 'status');
    if (current.job?.status === expected) return current.job;
    await pause(10);
  }
  assert.fail('job did not reach ' + expected);
}

test('chat coordinates a build, verifies the output, and isolates tenants and users', async (t) => {
  const { options } = await setup(t);
  const service = createAutonomyChat(options);
  const id = randomUUID();
  const prompt = '</title><script src="https://example.invalid/steal"></script>';
  assert.equal((await service.start(owner, scope, prompt, id)).status, 202);
  await waitFor(service, id, 'completed');
  assert.equal((await service.start(owner, scope, prompt, id)).status, 202);
  assert.equal((await service.start(owner, scope, 'changed', id)).status, 409);
  assert.equal((await service.latest(owner, scope)).id, id);
  assert.equal(await service.latest(other, scope), null);
  for (const principal of [other, crossTenant]) {
    for (const action of ['status', 'cancel', 'artifact']) {
      assert.equal((await service.get(principal, id, action)).status, 404);
    }
  }
  assert.equal((await service.get(owner, '../../outside', 'artifact')).status, 404);
  const artifact = await service.get(owner, id, 'artifact');
  assert.equal(artifact.status, 200);
  assert.ok(web.verifyWeb(web.planWeb(prompt), artifact.html));
  assert.match(artifact.html, /default-src 'none'/);
  assert.match(artifact.html, /script-src 'sha256-/);
  assert.match(artifact.html, /&lt;script/);
  assert.doesNotMatch(artifact.html, /<script src/);
  assert.equal(web.verifyWeb(web.planWeb(prompt), artifact.html + '<img src=x>'), false);
});

test('recovery handles pending, expired and cancelled work from persistent checkpoints', async (t) => {
  const { path, memory, options } = await setup(t);
  const base = {
    owner, scope, instruction: 'Counter', createdAt: Date.now(),
    deadline: Date.now() + 20_000, attempts: 0, status: 'building',
  };
  const resumed = randomUUID();
  const expired = randomUUID();
  const cancelled = randomUUID();
  await memory.save({ ...base, id: resumed });
  await memory.save({ ...base, id: expired, deadline: 1 });
  await memory.save({ ...base, id: cancelled });
  const recovered = createAutonomyChat({ ...options, memory: createJobMemory(path) });
  assert.equal((await recovered.get(owner, cancelled, 'cancel')).job.status, 'cancelled');
  recovered.recover();
  await waitFor(recovered, resumed, 'completed');
  await waitFor(recovered, expired, 'failed');
  assert.equal((await recovered.get(owner, cancelled, 'status')).job.status, 'cancelled');
  assert.equal((await recovered.get(owner, cancelled, 'artifact')).status, 404);
});

test('permissions, input validation and budget stop work before a checkpoint', async (t) => {
  const { options, memory } = await setup(t);
  const denied = createAutonomyChat({ ...options, checkBudget: () => false });
  assert.equal((await denied.start({ ...owner, user: 'unknown' }, scope, 'Counter', randomUUID())).status, 403);
  assert.equal((await denied.start(owner, scope, 'x'.repeat(501), randomUUID())).status, 400);
  assert.equal((await denied.start(owner, scope, 'Counter', randomUUID())).status, 429);
  assert.deepEqual(await memory.list(), []);
});

test('only one scheduler can hold the same directory and a replacement recovers the lease', async (t) => {
  const { path } = await setup(t);
  const release = await acquireLocalScheduler(path);
  try {
    await assert.rejects(acquireLocalScheduler(path), /autonomy_scheduler_locked/);
  } finally {
    await release();
  }
  const replacement = await acquireLocalScheduler(path);
  await replacement();
});
