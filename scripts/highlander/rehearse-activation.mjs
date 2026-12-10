import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { commandStore } from '../../packages/api/src/highlander/command/control.mts';
import { authenticateSupervisor, supervisorTool } from '../../packages/api/src/highlander/command/supervisor.mts';
import { acquireLocalScheduler } from '../../packages/api/src/highlander/autonomy/lease.mts';
import { createJobMemory } from '../../packages/api/src/highlander/autonomy/memory.mts';
import { commandMissionScope, createEngineeringQueue } from '../../packages/api/src/highlander/engineering/queue.mts';
import { tickContinuous } from './continuous.mjs';

const root = await mkdtemp('/tmp/highlander-activation-');
const owner = { user: 'rehearsal-owner', tenant: 'rehearsal' };
const sha256 = (value) => createHash('sha256').update(value).digest('hex');
const oldEnabled = process.env.HIGHLANDER_COMMAND_ENABLED;
const oldDirectory = process.env.HIGHLANDER_COMMAND_DIRECTORY;
const oldOwner = process.env.HIGHLANDER_COMMAND_OWNER_ID;
const oldTenant = process.env.HIGHLANDER_COMMAND_TENANT_ID;

try {
  const [control, jobs, restoredControl, restoredJobs] =
    await Promise.all(['command', 'queue', 'restored-command', 'restored-queue'].map(async (name) => {
      const dir = join(root, name);
      await mkdir(dir, { mode: 0o700 });
      return dir;
    }));
  const policy = commandStore(control);
  process.env.HIGHLANDER_COMMAND_ENABLED = 'true';
  process.env.HIGHLANDER_COMMAND_DIRECTORY = control;
  process.env.HIGHLANDER_COMMAND_OWNER_ID = owner.user;
  process.env.HIGHLANDER_COMMAND_TENANT_ID = owner.tenant;
  const memory = createJobMemory(jobs);
  const queue = createEngineeringQueue({
    directory: jobs, memory, authorize: (person) => person.user === owner.user && person.tenant === owner.tenant,
    acquireAdmission: () => acquireLocalScheduler(join(jobs, '.admission')),
  });
  const id = randomUUID();
  assert.equal((await queue.submit(owner, id, commandMissionScope, 'Construye una página empresarial', ['builder'])).status, 202);
  const config = { owner, schedule: 'activation', everyMinutes: 15, instruction: 'Rehearsal', agents: ['builder'] };
  const job = await tickContinuous(jobs, config);
  assert.equal(job.status, 'completed');
  assert.equal(job.mission.costMicroUsd, 0);

  const grantPath = join(root, 'grant.json');
  const now = Date.now();
  const token = 'a'.repeat(64);
  const auth = 'Bearer ' + token;
  await writeFile(grantPath, JSON.stringify({
    id: 'rehearsal-supervisor', tenant: owner.tenant, sha256: sha256(token),
    issuedAt: now, expiresAt: now + 60_000, tools: ['panel', 'agents', 'report'],
  }), { mode: 0o600, flag: 'wx' });
  const grant = await authenticateSupervisor(grantPath, auth, now);
  for (const tool of ['panel', 'agents', 'report']) assert.equal(supervisorTool(grant, tool, {}).kind, 'read');
  for (const tool of ['propose', 'assign', 'decide']) assert.throws(() => supervisorTool(grant, tool, {}), /denied/);
  assert.equal(await authenticateSupervisor(grantPath, auth, now + 60_000), null);
  await rm(grantPath);
  await assert.rejects(authenticateSupervisor(grantPath, auth, now), { code: 'ENOENT' });

  await policy.mutate(owner.user, 'owner', { action: 'pause', paused: true });
  assert.deepEqual(await tickContinuous(jobs, config), { status: 'command_paused' });
  for (const [source, destination] of [
    [join(control, 'command.json'), join(restoredControl, 'command.json')],
    [join(jobs, id + '.json'), join(restoredJobs, id + '.json')],
  ]) {
    const data = await readFile(source);
    await writeFile(destination, data, { mode: 0o600, flag: 'wx', flush: true });
    assert.equal(sha256(data), sha256(await readFile(destination)));
  }
  assert.equal(await commandStore(restoredControl).paused(), true);
  assert.equal((await createJobMemory(restoredJobs).load(id)).status, 'completed');
  console.log(JSON.stringify({ scope: 'local_synthetic', worker: 'builder_offline', mission: 'completed',
    budgetMicroUsd: 0, readOnly: 'verified', expiredAndRevoked: 'verified', pause: 'verified',
    restore: 'verified', providerCalls: 0 }));
} finally {
  if (oldEnabled === undefined) delete process.env.HIGHLANDER_COMMAND_ENABLED;
  else process.env.HIGHLANDER_COMMAND_ENABLED = oldEnabled;
  if (oldDirectory === undefined) delete process.env.HIGHLANDER_COMMAND_DIRECTORY;
  else process.env.HIGHLANDER_COMMAND_DIRECTORY = oldDirectory;
  if (oldOwner === undefined) delete process.env.HIGHLANDER_COMMAND_OWNER_ID;
  else process.env.HIGHLANDER_COMMAND_OWNER_ID = oldOwner;
  if (oldTenant === undefined) delete process.env.HIGHLANDER_COMMAND_TENANT_ID;
  else process.env.HIGHLANDER_COMMAND_TENANT_ID = oldTenant;
  await rm(root, { recursive: true, force: true });
}
