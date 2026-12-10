import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import test from 'node:test';
import vm from 'node:vm';

import * as control from '../src/highlander/command/control.mts';

import { commandRole, commandStore, dailyReport } from '../src/highlander/command/control.mts';
import { createMissionTransport, workerBindings } from '../src/highlander/engineering/workerProfiles.mts';
import { tickContinuous } from '../../../scripts/highlander/continuous.mjs';

async function directory(t) {
  const dir = await mkdtemp('/tmp/highlander-command-');
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

test('roles, approvals, audit and revocation survive reopening the private store', async (t) => {
  const dir = await directory(t);
  const command = commandStore(dir);
  assert.equal(commandRole('owner', 'owner', 'supervisor', 'agent'), 'owner');
  assert.equal(commandRole('other', 'owner', 'supervisor', 'agent'), undefined);
  assert.equal(commandRole('both', 'owner', 'both', 'both'), undefined);
  const proposal = { action: 'propose', domain: 'transfers', summary: 'Revisión manual', quoteMicroUsd: 0 };
  await assert.rejects(command.mutate('agent', 'agent', proposal), /command_denied/);
  await assert.rejects(command.mutate('supervisor', 'supervisor', { ...proposal, quoteMicroUsd: 1 }), /budget_denied/);
  const item = await command.mutate('supervisor', 'supervisor', proposal);
  await assert.rejects(command.mutate('supervisor', 'supervisor', { action: 'decide', id: item.id, approved: true }), /command_denied/);
  assert.deepEqual(await command.view('supervisor', 'supervisor'), { paused: false, pending: 1 });
  await command.mutate('owner', 'owner', { action: 'decide', id: item.id, approved: true });
  await assert.rejects(command.mutate('owner', 'owner', { action: 'decide', id: item.id, approved: true }), /command_invalid/);
  await command.mutate('owner', 'owner', { action: 'revoke', id: 'supervisor' });
  const reopened = commandStore(dir);
  await assert.rejects(reopened.view('supervisor', 'supervisor'), /command_denied/);
  const view = await reopened.view('owner', 'owner');
  assert.equal(view.decisions[0].status, 'approved');
  assert.deepEqual(view.audit.map((event) => event.action), ['propose', 'decide', 'revoke']);
});

test('emergency pause stops the actual continuous scheduler before mission admission', async (t) => {
  const dir = await directory(t);
  const command = commandStore(dir);
  const previous = [process.env.HIGHLANDER_COMMAND_ENABLED, process.env.HIGHLANDER_COMMAND_DIRECTORY];
  process.env.HIGHLANDER_COMMAND_ENABLED = 'true';
  process.env.HIGHLANDER_COMMAND_DIRECTORY = dir;
  t.after(() => {
    for (const [index, key] of ['HIGHLANDER_COMMAND_ENABLED', 'HIGHLANDER_COMMAND_DIRECTORY'].entries()) {
      if (previous[index] === undefined) delete process.env[key];
      else process.env[key] = previous[index];
    }
  });
  await command.mutate('owner', 'owner', { action: 'pause', paused: true });
  const result = await tickContinuous(dir, { owner: { user: 'owner', tenant: 'isolated' }, agents: ['builder'] });
  assert.deepEqual(result, { status: 'command_paused' });
});

test('daily UTC report separates known missions from metrics with no source', () => {
  const createdAt = Date.parse('2026-12-09T00:00:00Z');
  const owner = { user: 'owner', tenant: null };
  const result = dailyReport('2026-12-09', [
    { createdAt, owner, status: 'failed' },
    { createdAt: createdAt + 1, owner, status: 'completed' },
    { createdAt: createdAt - 1, owner, status: 'failed' },
  ]);
  assert.equal(result.missions, 2);
  assert.equal(result.missionUsers, 1);
  assert.equal(result.failedMissions, 1);
  assert.equal(result.revenuesMicroUsd, null);
  assert.equal(dailyReport('2026-12-09').missions, null);
  assert.throws(() => dailyReport('2026-02-30'), /command_invalid/);
});

test('worker contracts bind receipt to ticket and attempt, enforce finance and delegate verification', async () => {
  const ticket = { id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', instruction: 'Build a local example', owner: {} };
  let finance = true;
  let altered = false;
  let calls = 0;
  let checks = 0;
  const transport = createMissionTransport({
    authorize: () => true, finance: () => finance,
    exchange: async (request) => {
      calls++;
      assert.equal(request.budgetMicroUsd, 0);
      assert.equal('owner' in request, false);
      return { ...request, attempt: altered ? 2 : request.attempt, costMicroUsd: 0, artifactDigest: 'a'.repeat(64) };
    },
    verify: async (receipt) => {
      checks++;
      assert.equal('instruction' in receipt, false);
      return true;
    },
  });
  const signal = new AbortController().signal;
  for (const [worker, agent] of Object.entries(workerBindings)) {
    assert.equal((await transport(worker, agent, ticket, 1, signal)).verified, true);
  }
  altered = true;
  await assert.rejects(transport('openhands', 'engineering', ticket, 1, signal), /blocked/);
  finance = false;
  await assert.rejects(transport('openhands', 'engineering', ticket, 1, signal), /blocked/);
  assert.equal(calls, 4);
  assert.equal(checks, 3);
});

test('a non-responsive transport releases the scheduler on cancellation', async () => {
  const controller = new AbortController();
  const transport = createMissionTransport({
    authorize: () => true, finance: () => true,
    exchange: () => new Promise(() => {}),
    verify: async () => { throw new Error('unexpected verification'); },
  });
  const pending = transport('openmanus', 'builder',
    { id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', owner: {}, instruction: 'Build' }, 1, controller.signal);
  controller.abort();
  await assert.rejects(pending, { name: 'AbortError' });
});

test('registered HTTP handlers enforce JWT, tenant, role and explicit owner decisions', async (t) => {
  const path = await directory(t);
  const { writeFile } = await import('node:fs/promises');
  const { createHash } = await import('node:crypto');
  const { join } = await import('node:path');
  const auth = await import('../src/highlander/command/supervisor.mts');
  const quota = await import('../src/highlander/command/quota.mts');
  const token = 'e'.repeat(64);
  const grantPath = join(path, 'test-grant.json');
  await writeFile(grantPath, JSON.stringify({
    id: 'supervisor', tenant: 'test', sha256: createHash('sha256').update(token).digest('hex'),
    issuedAt: Date.now(), expiresAt: Date.now() + 60_000, tools: ['assign'],
    presets: { sample: { instruction: 'Build a page', agents: ['builder'] } },
  }), { mode: 0o600 });
  const routes = new Map();
  const router = {
    use() {},
    get: (name, ...handlers) => routes.set('GET ' + name, handlers),
    post: (name, ...handlers) => routes.set('POST ' + name, handlers),
  };
  const source = await readFile(new URL('../../../api/server/routes/admin/highlanderGuard.js', import.meta.url), 'utf8');
  const middleware = (_req, _res, next) => next();
  const stubs = {
    express: { Router: () => router },
    '@librechat/data-schemas': { SystemCapabilities: { ACCESS_ADMIN: 1 } },
    '~/server/middleware': {
      checkBan: middleware,
      requireJwtAuth: (req, res, next) => req.user ? next() : res.sendStatus(401),
    },
    '~/server/middleware/roles/capabilities': { requireCapability: () => middleware },
    '~/server/services/Highlander/securityRuntime': {},
    '~/server/services/Highlander/providerCostRuntime': {},
    '~/server/services/Highlander/usageRuntime': {},
    '~/server/services/Highlander/securityMonitor': {},
    '../agents/engineeringQueue': {},
    '../../../../packages/api/src/highlander/command/control.mts': control,
    '../../../../packages/api/src/highlander/command/supervisor.mts': auth,
    '../../../../packages/api/src/highlander/command/quota.mts': quota,
  };
  vm.runInNewContext(source, {
    process: { versions: process.versions, env: {
      HIGHLANDER_COMMAND_ENABLED: 'true',
      HIGHLANDER_COMMAND_DIRECTORY: path,
      HIGHLANDER_COMMAND_OWNER_ID: 'owner',
      HIGHLANDER_COMMAND_TENANT_ID: 'test',
      HIGHLANDER_COMMAND_SUPERVISOR_IDS: 'supervisor',
      HIGHLANDER_COMMAND_SUPERVISOR_GRANT: grantPath,
      HIGHLANDER_COMMAND_AGENT_IDS: 'agent',
    } },
    module: {},
    require: (name) => stubs[name] ?? (
      name === 'node:fs/promises' || name === 'node:path' ? process.getBuiltinModule(name) : assert.fail(name)
    ),
  });
  async function request(method, id, { tenant = 'test', bearer = 'Bearer test', body } = {}) {
    const req = {
      user: id ? { id, tenantId: tenant } : undefined,
      get: (name) => name === 'Authorization' ? bearer : undefined,
      is: (type) => type === 'application/json',
      body,
    };
    const res = {
      sendStatus: (status) => ({ status }),
      json: (value) => ({ status: 200, value }),
    };
    const handlers = routes.get(method + ' /command');
    const next = () => handlers.shift()(req, res, next);
    const original = [...handlers];
    try { return await next(); }
    finally { routes.set(method + ' /command', original); }
  }
  const [assign] = routes.get('POST /command/supervisor/:tool');
  const assignment = await assign({
    is: () => true, get: (name) => name === 'Authorization' ? 'Bearer ' + token : undefined,
    params: { tool: 'assign' }, body: { id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', preset: 'sample' },
  }, { sendStatus: (status) => ({ status }) });
  assert.equal(assignment.status, 403);
  assert.equal((await request('GET', 'supervisor', { bearer: '' })).status, 401);
  assert.equal((await request('GET', null)).status, 401);
  assert.equal((await request('GET', 'supervisor', { tenant: 'other' })).status, 403);
  assert.equal((await request('GET', 'other')).status, 403);
  assert.equal((await request('GET', 'agent')).status, 403);
  const output = await request('POST', 'supervisor', {
    body: { action: 'propose', domain: 'marketing', summary: 'Review a campaign', quoteMicroUsd: 0 },
  });
  assert.equal(output.status, 200);
  const decision = { action: 'decide', id: output.value.id, approved: true };
  assert.equal((await request('POST', 'supervisor', { body: decision })).status, 403);
  assert.equal((await request('POST', 'owner', { body: decision })).status, 200);
});

test('explicit Spanish instruction creates a zero-cost mission in the existing queue and CORE verifies it', async (t) => {
  const { interpretCommand } = await import('../src/highlander/command/conversation.mts');
  const { commandMissionScope, createEngineeringQueue } = await import('../src/highlander/engineering/queue.mts');
  const { createJobMemory } = await import('../src/highlander/autonomy/memory.mts');
  const { acquireLocalScheduler } = await import('../src/highlander/autonomy/lease.mts');
  const { join } = await import('node:path');
  const { mkdir } = await import('node:fs/promises');
  const root = await directory(t);
  const admin = join(root, 'command');
  await mkdir(admin, { mode: 0o700 });
  const oldEnabled = process.env.HIGHLANDER_COMMAND_ENABLED;
  const oldDirectory = process.env.HIGHLANDER_COMMAND_DIRECTORY;
  process.env.HIGHLANDER_COMMAND_ENABLED = 'true';
  process.env.HIGHLANDER_COMMAND_DIRECTORY = admin;
  t.after(() => {
    if (oldEnabled === undefined) delete process.env.HIGHLANDER_COMMAND_ENABLED;
    else process.env.HIGHLANDER_COMMAND_ENABLED = oldEnabled;
    if (oldDirectory === undefined) delete process.env.HIGHLANDER_COMMAND_DIRECTORY;
    else process.env.HIGHLANDER_COMMAND_DIRECTORY = oldDirectory;
  });
  const owner = { user: 'owner', tenant: 'isolated' };
  const memory = createJobMemory(root);
  const queue = createEngineeringQueue({ directory: root, memory,
    authorize: (person) => person.user === owner.user && person.tenant === owner.tenant,
    acquireAdmission: () => acquireLocalScheduler(join(root, '.admission')),
  });
  const draft = interpretCommand('Asigna una misión a BUILDER: Crea una página empresarial');
  assert.equal(draft.action, 'mission');
  assert.throws(() => interpretCommand('Asigna a GUARD: cambia los permisos'), /command_invalid/);
  assert.throws(() => interpretCommand('Aprueba una transferencia'), /command_invalid/);
  const proposal = interpretCommand('Propón transfers: Revisar una transferencia manual');
  assert.equal(proposal.quoteMicroUsd, 0);
  assert.equal(proposal.action, 'propose');
  const id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const config = { owner, schedule: 'city', everyMinutes: 15, instruction: 'Recurring task', agents: ['builder'] };
  assert.equal((await queue.submit(owner, id, commandMissionScope, draft.instruction, draft.agents)).status, 202);
  const result = await tickContinuous(root, config);
  assert.equal(result.id, id);
  assert.equal(result.status, 'completed');
  assert.equal(result.mission.verified, 1);
  assert.equal(result.mission.costMicroUsd, 0);
  assert.equal(result.mission.results[0].provenance, 'offline');
  assert.equal((await memory.load(id)).instruction, draft.instruction);
  assert.equal((await memory.list()).length, 1);
  const next = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  assert.equal((await queue.submit(owner, next, commandMissionScope, draft.instruction, draft.agents)).status, 202);
  assert.equal(await queue.cancel(owner, next), true);
  assert.equal((await tickContinuous(root, config)).status, 'cancelled');
});

test('supervisor grant enforces expiry, revocation and an immutable preset allowlist', async (t) => {
  const { authenticateSupervisor, supervisorTool } = await import('../src/highlander/command/supervisor.mts');
  const { createHash } = await import('node:crypto');
  const { join } = await import('node:path');
  const { writeFile, unlink, symlink } = await import('node:fs/promises');
  const dir = await directory(t);
  const path = join(dir, 'grant.json');
  const token = 'a'.repeat(64);
  const now = Date.now();
  const grant = { id: 'supervisor', tenant: 'isolated',
    sha256: createHash('sha256').update(token).digest('hex'), issuedAt: now, expiresAt: now + 60000,
    tools: ['assign', 'panel', 'propose'],
    presets: { brochure: { instruction: 'Build a web page', agents: ['builder'] } },
  };
  await writeFile(path, JSON.stringify(grant), { mode: 0o600 });
  assert.equal(await authenticateSupervisor(path, 'Bearer ' + 'b'.repeat(64)), null);
  assert.equal(await authenticateSupervisor(path, 'Bearer ' + token, now + 60000), null);
  const authenticated = await authenticateSupervisor(path, 'Bearer ' + token);
  const id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  assert.deepEqual(supervisorTool(authenticated, 'assign', { id, preset: 'brochure' }), {
    kind: 'assign', id, instruction: 'Build a web page', agents: ['builder'],
  });
  assert.throws(() => supervisorTool(authenticated, 'assign', { id, preset: 'brochure', agents: ['engineering'] }), /invalid/);
  assert.throws(() => supervisorTool(authenticated, 'assign', { id, preset: '__proto__' }), /invalid/);
  for (const tool of ['revoke', 'decide', 'pause', 'users']) {
    assert.throws(() => supervisorTool(authenticated, tool, {}), /denied/);
  }
  assert.throws(() => supervisorTool(authenticated, 'propose', { domain: 'users', summary: 'review', quoteMicroUsd: 1 }), /invalid/);
  await unlink(path);
  await assert.rejects(authenticateSupervisor(path, 'Bearer ' + token), { code: 'ENOENT' });
  await symlink('/etc/passwd', path);
  await assert.rejects(authenticateSupervisor(path, 'Bearer ' + token), { code: 'ELOOP' });
});

test('renewed supervisor assertions remain read-only and expire independently of the grant', async (t) => {
  const { authenticateSupervisor, supervisorAssertion } = await import('../src/highlander/command/supervisor.mts');
  const { join } = await import('node:path');
  const { writeFile, unlink } = await import('node:fs/promises');
  const path = join(await directory(t), 'renewable.json');
  const key = 'b'.repeat(64);
  const start = 24 * 60_000;
  await writeFile(path, JSON.stringify({ id: 'reader', tenant: 'isolated', renewalKey: key,
    tools: ['panel', 'report', 'agents'] }), { mode: 0o600 });
  const first = supervisorAssertion(key, 'panel', start);
  assert.deepEqual(await authenticateSupervisor(path, first, start, 'panel'),
    { id: 'reader', tenant: 'isolated', tools: ['panel', 'report', 'agents'] });
  assert.equal(await authenticateSupervisor(path, first, start, 'report'), null);
  assert.equal(await authenticateSupervisor(path, first, start + 120_000, 'panel'), null);
  const next = start + 3_600_000;
  assert.ok(await authenticateSupervisor(path, supervisorAssertion(key, 'panel', next), next, 'panel'));
  assert.equal(await authenticateSupervisor(path, supervisorAssertion(key, 'assign', next), next, 'assign'), null);
  await unlink(path);
  await assert.rejects(authenticateSupervisor(path, supervisorAssertion(key, 'panel', next), next, 'panel'),
    { code: 'ENOENT' });
});

test('rate limit remains atomic across processes and survives process restart', async (t) => {
  const { execFile } = await import('node:child_process');
  const { promisify } = await import('node:util');
  const run = promisify(execFile);
  const dir = await directory(t);
  const module = new URL('../src/highlander/command/quota.mts', import.meta.url).href;
  const { randomUUID } = await import('node:crypto');
  const { join } = await import('node:path');
  const worker = async (minute, count) => {
    const result = join(dir, randomUUID());
    await run(process.execPath, ['--disable-warning=ExperimentalWarning', '--input-type=module', '-e',
      `import { consumeSupervisorQuota } from ${JSON.stringify(module)};
      import { writeFileSync } from 'node:fs';
      let allowed=0;
      for(let i=0;i<${count};i++) allowed+=Number(consumeSupervisorQuota(${JSON.stringify(dir)},${minute}*60000));
      writeFileSync(${JSON.stringify(result)},String(allowed));`], { env: {} });
    return Number(await readFile(result, 'utf8'));
  };
  const admitted = await Promise.all([worker(9, 20), worker(9, 20), worker(9, 20)]);
  assert.equal(admitted.reduce((sum, count) => sum + count, 0), 30);
  assert.equal(await worker(9, 1), 0);
  assert.equal(await worker(8, 1), 0);
  assert.equal(await worker(10, 1), 1);
});

test('the continuous CLI stays disabled with no queue approval', async () => {
  const { spawnSync } = await import('node:child_process');
  const { fileURLToPath } = await import('node:url');
  const { mkdtemp, readFile, rm } = await import('node:fs/promises');
  const { join } = await import('node:path');
  const dir = await mkdtemp('/tmp/highlander-disabled-');
  try {
    const out = join(dir, 'output');
    const result = spawnSync('/bin/sh', ['-c', 'exec "$1" "$2" > "$3"', 'sh', process.execPath,
      fileURLToPath(new URL('../../../scripts/highlander/continuous.mjs', import.meta.url)), out], { env: {} });
    assert.equal(result.status, 0);
    assert.equal(JSON.parse(await readFile(out, 'utf8')).status, 'queue_disabled');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('CORE rechecks the stop after saving its checkpoint and before dispatch', async () => {
  const { createContinuousSupervisor } = await import('../src/highlander/engineering/continuous.mts');
  let paused = false;
  let calls = 0;
  const ticket = { id: 'test', owner: { user: 'owner', tenant: 'test' },
    mission: { agents: ['builder', 'marketing'], cursor: 0, stepAttempts: 0, events: [] } };
  const run = createContinuousSupervisor({
    stopped: async () => paused, guard: () => true, finance: () => true,
    save: async () => { paused = true; },
    dispatch: async () => { calls++; throw new Error('unexpected_dispatch'); },
  });
  assert.equal((await run(ticket)).status, 'cancelled');
  assert.equal(calls, 0);
  assert.equal(ticket.mission.cursor, 0);
  assert.equal(ticket.mission.events.at(-1).outcome, 'interrupted');
});
