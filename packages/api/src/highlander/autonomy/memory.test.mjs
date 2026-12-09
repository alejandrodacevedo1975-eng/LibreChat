import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { chmod, mkdir, mkdtemp, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createJobMemory } from './memory.mts';

async function testDirectory(t) {
  const directory = await mkdtemp(join(tmpdir(), 'highlander-memory-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  return directory;
}

test('restores checkpoints and lists only pending jobs', async (t) => {
  const directory = await testDirectory(t);
  const repository = createJobMemory(directory);
  const job = { id: randomUUID(), status: 'building', attempts: 1 };
  assert.equal(await repository.load(job.id), null);
  await repository.withJob(job.id, () => repository.save(job));
  const restored = createJobMemory(directory);
  assert.deepEqual(await restored.load(job.id), job);
  assert.deepEqual(await restored.listPending(), [job]);
  assert.equal((await stat(join(directory, job.id + '.json'))).mode & 0o777, 0o600);

  await restored.withJob(job.id, () => restored.save({ ...job, status: 'completed' }));
  assert.deepEqual(await repository.listPending(), []);
});

test('serializes each job and releases the lock after an error', async (t) => {
  const directory = await testDirectory(t);
  const repository = createJobMemory(directory);
  const otherWorker = createJobMemory(directory);
  const id = randomUUID();
  await assert.rejects(repository.withJob(id, async () => {
    await assert.rejects(otherWorker.withJob(id, async () => assert.fail()), { code: 'JOB_LOCKED' });
    throw new Error('job failed');
  }), /job failed/);
  assert.equal(await otherWorker.withJob(id, async () => 'acquired'), 'acquired');
});

test('keeps abandoned checkpoints visible while denying new execution', async (t) => {
  const directory = await testDirectory(t);
  const repository = createJobMemory(directory);
  const job = { id: randomUUID(), status: 'verifying' };
  await repository.save(job);
  await writeFile(join(directory, job.id + '.lock'), '{}', { mode: 0o600, flag: 'wx' });
  const restored = createJobMemory(directory);
  assert.deepEqual(await restored.listPending(), [job]);
  await assert.rejects(restored.withJob(job.id, async () => assert.fail()), { code: 'JOB_LOCKED' });
});

test('rejects unsafe paths, permissions and records', async (t) => {
  const directory = await testDirectory(t);
  const repository = createJobMemory(directory);
  const id = randomUUID();
  await assert.rejects(repository.load('../other'), /Invalid job ID/);
  await assert.rejects(repository.save({ id, status: 'other' }), /Invalid job record/);
  await assert.rejects(repository.save({ id, status: 'planned', output: 'x'.repeat(1024 * 1024) }),
    /memory limit/);

  const shared = join(directory, 'shared');
  await mkdir(shared, { mode: 0o755 });
  await chmod(shared, 0o755);
  await assert.rejects(createJobMemory(shared).load(id), /requires a private directory/);

  const target = join(directory, 'target.json');
  await writeFile(target, JSON.stringify({ id, status: 'planned' }), { mode: 0o600 });
  await symlink(target, join(directory, id + '.json'));
  await assert.rejects(repository.load(id), { code: 'ELOOP' });
});
