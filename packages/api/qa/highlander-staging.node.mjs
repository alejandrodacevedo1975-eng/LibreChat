import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import test from 'node:test';
import { acquireLocalScheduler } from '../src/highlander/autonomy/lease.mts';
import { createJobMemory } from '../src/highlander/autonomy/memory.mts';
import { createEngineeringQueue } from '../src/highlander/engineering/queue.mts';
import { claimPilot, digest, verifyPermit } from '../src/highlander/engineering/permit.mts';

const exec = promisify(execFile);
const owner = { user: 'fixture', tenant: null };
const revision = 'a'.repeat(40);
const allow = (person) => person.user === owner.user && person.tenant === null;

async function workspace(t) {
  const directory = await mkdtemp('/tmp/highlander-stage-test-');
  t.after(() => rm(directory, { recursive: true, force: true }));
  return directory;
}

test('durable queue binds owner and scope, survives interruption and retains cancellation', async (t) => {
  const directory = await workspace(t);
  const open = () => createEngineeringQueue({
    directory, memory: createJobMemory(directory), authorize: allow,
    acquireAdmission: () => acquireLocalScheduler(join(directory, '.admission')),
  });
  const queue = open();
  const id = randomUUID();
  assert.equal((await queue.submit({ ...owner, tenant: 'other' }, id, 'new', 'fixture')).status, 403);
  assert.equal((await queue.submit(owner, id, 'new', 'fixture')).status, 202);
  assert.equal((await queue.submit(owner, randomUUID(), 'new', 'another')).status, 429);
  assert.equal((await queue.submit(owner, id, 'new', 'tamper')).status, 409);
  assert.equal(await queue.latest({ ...owner, tenant: 'other' }, 'new'), null);
  assert.equal(await queue.cancel({ ...owner, tenant: 'other' }, id), false);
  await assert.rejects(queue.runNext(async () => { throw Error('interrupted'); }), /interrupted/);
  const restarted = open();
  assert.equal((await restarted.latest(owner, 'new')).status, 'building');
  const recovered = await restarted.runNext(async (ticket) => {
    assert.equal(ticket.id, id);
    return { status: 'completed', diagnosis: 'verified_repair' };
  });
  assert.equal(recovered.status, 'completed');
  const cancelled = randomUUID();
  assert.equal((await restarted.submit(owner, cancelled, 'new', 'fixture')).status, 202);
  assert.equal(await restarted.cancel(owner, cancelled), true);
  assert.equal((await restarted.runNext(() => assert.fail('cancelled work ran'))).status, 'cancelled');
});

const makePermit = (ticket, commit = revision) => ({
  consent: 'AUTHORIZED_SINGLE_SYNTHETIC_TRIAL', provider: 'groq', model: 'openai/gpt-oss-20b',
  owner: ticket.owner.user, tenant: ticket.owner.tenant, jobId: ticket.id, revision: commit,
  instructionSha256: digest(ticket.instruction), expiresAt: Date.now() + 120_000,
  maxMicroUsd: 10000, inputRate: 290000, outputRate: 590000, providerHardCapConfirmed: true,
});

test('trial authorization binds exact request and one durable claim', async (t) => {
  const directory = await workspace(t);
  const ticket = { id: randomUUID(), owner, instruction: 'fixture' };
  const permit = makePermit(ticket);
  assert.doesNotThrow(() => verifyPermit(permit, ticket, revision));
  for (const invalid of [
    { ...permit, maxMicroUsd: 10001 }, { ...permit, expiresAt: 1 },
    { ...permit, revision: 'b'.repeat(40) }, { ...permit, providerHardCapConfirmed: false },
    { ...permit, tenant: 'other' },
  ]) assert.throws(() => verifyPermit(invalid, ticket, revision), /pilot_not_authorized/);
  assert.throws(() => verifyPermit(permit, { ...ticket, instruction: 'replaced' }, revision), /pilot_not_authorized/);
  await claimPilot(directory, permit);
  await claimPilot(directory, permit);
  await assert.rejects(claimPilot(directory, { ...permit, jobId: randomUUID() }), /already_claimed/);
});

if (process.env.HIGHLANDER_ENGINEERING_CONTAINER === '1') {
  test('staging queues the new challenge, rejects an unauthorized real run and verifies a simulated repair in Docker', async (t) => {
    const directory = await workspace(t);
    const root = join(directory, 'pilot');
    const cli = new URL('../../../scripts/highlander/staging.mjs', import.meta.url).pathname;
    const command = (...args) => exec(process.execPath, [cli, ...args], { timeout: 60_000 });
    const stage = JSON.parse((await command('init', root, owner.user)).stdout);
    const submitted = JSON.parse((await command('submit', root)).stdout);
    const baseline = JSON.parse((await command('preflight', root)).stdout);
    assert.deepEqual(baseline.result, { build: 0, tests: 1 });
    assert.equal(baseline.provider, 'none');

    const ticket = await createJobMemory(stage.queue).load(submitted.id);
    const permitFile = join(directory, 'invalid-permit.json');
    await writeFile(permitFile, JSON.stringify({
      ...makePermit(ticket, stage.revision), providerHardCapConfirmed: false,
    }), { mode: 0o600 });
    await assert.rejects(exec(process.execPath, [cli, 'run-authorized', root, permitFile, join(directory, 'no-credential')], {
      env: { HIGHLANDER_PILOT_STAGE: 'isolated' }, timeout: 20_000,
    }), (error) => error.stderr.trim() === 'engineering_pilot_not_authorized');

    const replay = join(directory, 'replay.json');
    await writeFile(replay, JSON.stringify({
      instruction: stage.instruction, analysis: 'Synthetic: scan all contiguous windows and preserve the first maximum.',
      proposals: [{ path: 'src/windows.mjs', replacement: `export function longestQuietWindow(events, limit) {
        let best = {start:0,length:0};
        for (let start=0; start<events.length; start++) {
          let total=0;
          for (let end=start; end<events.length; end++) {
            total += events[end];
            if (total>limit) break;
            if (end-start+1>best.length) best={start,length:end-start+1};
          }
        }
        return best;
      }\n` }],
      review: { accept: true, reason: 'Fixture-only simulation.' },
    }), { mode: 0o600 });
    const done = JSON.parse((await command('simulate', root, replay)).stdout);
    assert.equal(done.id, ticket.id);
    assert.equal(done.status, 'completed');
    const job = JSON.parse(await readFile(join(root, 'jobs', done.id + '.json'), 'utf8'));
    assert.deepEqual(job.evidence.map((entry) => entry.result.tests), [1, 0]);
    assert.ok(job.calls.every((entry) => entry.provenance === 'simulation' && entry.microUsd === 0));
    const tracked = await exec('/usr/bin/git', ['-C', join(root, 'repository'), 'status', '--short']);
    assert.equal(tracked.stdout, '');
  });
}
