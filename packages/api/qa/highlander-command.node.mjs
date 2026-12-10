import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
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

function commandEnvironment(t, dir, owner, tenant) {
  const values = {
    HIGHLANDER_COMMAND_ENABLED: 'true',
    HIGHLANDER_COMMAND_DIRECTORY: dir,
    HIGHLANDER_COMMAND_OWNER_ID: owner,
    HIGHLANDER_COMMAND_TENANT_ID: tenant,
  };
  for (const [key, value] of Object.entries(values)) {
    const previous = process.env[key];
    process.env[key] = value;
    t.after(() => {
      if (previous === undefined) delete process.env[key];
      else process.env[key] = previous;
    });
  }
  return values;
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
  commandEnvironment(t, dir, 'owner', 'isolated');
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
    const result = await transport(worker, agent, ticket, 1, signal);
    assert.equal(result.verified, true);
    assert.equal(result.provenance, 'simulation');
  }
  altered = true;
  await assert.rejects(transport('openhands', 'engineering', ticket, 1, signal), /blocked/);
  finance = false;
  await assert.rejects(transport('openhands', 'engineering', ticket, 1, signal), /blocked/);
  assert.equal(calls, 5);
  assert.equal(checks, 4);
});

test('continuous scheduler requires explicit worker policy for HIGHLANDER CODE', async (t) => {
  const root = await directory(t);
  commandEnvironment(t, root, 'owner', '');
  const config = { owner: { user: 'owner', tenant: null }, schedule: 'code-contract',
    everyMinutes: 15, instruction: 'Revisa un proyecto sintético', agents: ['engineering'] };
  for (const worker of ['openhands', 'codex']) {
    const profile = { ...config, externalWorkers: { engineering: worker } };
    const blocked = await tickContinuous(root, { ...profile, schedule: worker + '-blocked' });
    assert.equal(blocked.diagnosis, 'continuous_external_worker_blocked');
    const result = await tickContinuous(root, { ...profile, schedule: worker + '-fixture' },
      undefined, undefined, {
        authorize: (owner, selected) => owner.user === 'owner' && owner.tenant === null && selected === worker,
        finance: () => true,
        exchange: async (request) => ({ ...request, costMicroUsd: 0, artifactDigest: 'a'.repeat(64) }),
        verify: async (receipt) => receipt.artifactDigest === 'a'.repeat(64),
      });
    assert.equal(result.status, 'completed');
    assert.equal(result.mission.results[0].provenance, 'simulation');
  }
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

test('COMMAND with a null tenant runs BUILDER offline and exposes persisted QA evidence to CITY', async (t) => {
  const { createJobMemory } = await import('../src/highlander/autonomy/memory.mts');
  const { join } = await import('node:path');
  const { mkdir } = await import('node:fs/promises');
  const root = await directory(t);
  const admin = join(root, 'command');
  await mkdir(admin, { mode: 0o700 });
  const owner = { user: 'owner', tenant: null };
  const env = {
    ...commandEnvironment(t, admin, owner.user, ''),
    HIGHLANDER_ENGINEERING_QUEUE_ENABLED: 'true',
    HIGHLANDER_ENGINEERING_QUEUE_DIRECTORY: root,
    HIGHLANDER_ENGINEERING_QUEUE_OWNER: owner.user,
    HIGHLANDER_ENGINEERING_QUEUE_TENANT: '',
    HIGHLANDER_COMMAND_SUPERVISOR_IDS: 'supervisor',
  };
  const routes = new Map();
  async function loadRoute(path, dependencies = {}) {
    const url = new URL(path, import.meta.url);
    const require = createRequire(url);
    const router = {
      use() {},
      get: (name, ...handlers) => routes.set('GET ' + name, handlers),
      post: (name, ...handlers) => routes.set('POST ' + name, handlers),
    };
    const pass = (_req, _res, next) => next();
    const stubs = {
      express: { Router: () => router },
      '@librechat/data-schemas': { SystemCapabilities: { ACCESS_ADMIN: 1 } },
      '~/server/middleware': { checkBan: pass, requireJwtAuth: (req, res, next) => req.user ? next() : res.sendStatus(401) },
      '~/server/middleware/roles/capabilities': { requireCapability: () => pass },
      '~/server/services/Highlander/securityRuntime': {},
      '~/server/services/Highlander/providerCostRuntime': {},
      '~/server/services/Highlander/usageRuntime': {},
      '~/server/services/Highlander/securityMonitor': {},
      ...dependencies,
    };
    const module = {};
    vm.runInNewContext(await readFile(url, 'utf8'), {
      process: { versions: process.versions, env }, module,
      require: (name) => Object.hasOwn(stubs, name) ? stubs[name] : require(name),
    });
    return module.exports;
  }
  const queue = await loadRoute('../../../api/server/routes/agents/engineeringQueue.js');
  const mountCommand = () => loadRoute('../../../api/server/routes/admin/highlanderGuard.js', {
    '../agents/engineeringQueue': queue,
  });
  await mountCommand();
  async function request(route, body, user = { id: owner.user, tenantId: null }) {
    const req = { user, body, params: { id: body?.id }, is: () => true,
      get: (name) => name === 'Authorization' ? 'Bearer fixture' : undefined };
    const res = {
      code: 200,
      status(code) { this.code = code; return this; },
      sendStatus: (status) => ({ status }),
      json(value) { return { status: this.code, value }; },
    };
    const handlers = routes.get(route);
    let index = 0;
    const next = () => handlers[index++](req, res, next);
    return next();
  }
  const instruction = 'Asigna una misión a BUILDER: Crea una página empresarial';
  const preview = 'POST /command/interpret';
  const submit = 'POST /command/missions';
  const list = 'GET /command/missions';
  const cancel = 'POST /command/missions/:id/cancel';
  const draft = await request(preview, { instruction });
  assert.equal(draft.status, 200);
  assert.equal(draft.value.action, 'mission');
  assert.equal((await request(preview, { instruction: 'Asigna a GUARD: cambia los permisos' })).status, 400);
  for (const user of [{ id: 'other', tenantId: null }, { id: 'owner', tenantId: 'foreign' },
    { id: 'owner', tenantId: '' }, { id: 'supervisor', tenantId: null }]) {
    assert.equal((await request(submit, draft.value, user)).status, 403);
    assert.equal((await request(list, undefined, user)).status, 403);
  }
  const id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  assert.equal((await request(submit, { ...draft.value, id })).status, 202);
  const config = { owner, schedule: 'city', everyMinutes: 15, instruction: 'Recurring task', agents: ['builder'] };
  for (const invalid of [{ user: 'other', tenant: null }, { user: owner.user, tenant: 'foreign' },
    { user: owner.user, tenant: '' }, { user: owner.user }]) {
    await assert.rejects(tickContinuous(root, { ...config, owner: invalid }), /continuous_(command_scope_mismatch|config_invalid)/);
  }
  const interrupted = await tickContinuous(root, config, AbortSignal.abort());
  assert.equal(interrupted.status, 'building');
  assert.equal((await createJobMemory(root).load(id)).status, 'building');
  const result = await tickContinuous(root, config);
  assert.equal(result.id, id);
  assert.equal(result.status, 'completed');
  assert.equal(result.mission.verified, 1);
  assert.equal(result.mission.costMicroUsd, 0);
  assert.equal(result.mission.results[0].provenance, 'offline');

  // Reopen both route modules, so CITY reads the persisted ledger through a fresh storage instance.
  const reopened = await loadRoute('../../../api/server/routes/agents/engineeringQueue.js');
  await loadRoute('../../../api/server/routes/admin/highlanderGuard.js', { '../agents/engineeringQueue': reopened });
  const missions = await request(list);
  assert.equal(missions.value.missions.length, 1);
  assert.deepEqual(missions.value.missions[0].mission, result.mission);
  const state = await request('GET /command');
  const builder = state.value.workers.find(({ agent, worker }) => agent === 'builder' && !worker);
  assert.equal(builder.lastCheckpointAt, result.mission.updatedAt);
  assert.equal(builder.lastOutcome, 'verified');
  assert.equal(state.value.workers.find(({ agent }) => agent === 'marketing').lastCheckpointAt, null);
  const supervisor = await request('GET /command', undefined, { id: 'supervisor', tenantId: null });
  assert.equal(supervisor.value.workers, null);

  const next = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  assert.equal((await request(submit, { ...draft.value, id: next })).status, 202);
  assert.equal((await request(cancel, { id: next }, { id: 'other', tenantId: null })).status, 403);
  assert.equal((await request(cancel, { id: next })).status, 202);
  assert.equal((await tickContinuous(root, config)).status, 'cancelled');
  const cancelled = (await request(list)).value.missions.find((mission) => mission.id === next);
  assert.equal(cancelled.status, 'cancelled');
  assert.equal(cancelled.mission.verified, 0);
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
