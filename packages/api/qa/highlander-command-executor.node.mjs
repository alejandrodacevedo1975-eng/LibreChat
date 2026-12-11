// Prueba real local sin IA: ejecutor en proceso de HIGHLANDER COMMAND/CITY.
// Solo usa módulos de Node y código del repo. Ningún proveedor de IA ni red.
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';

import { budgetsFromEnv, createCommandExecutor, limitsFromEnv } from '../src/highlander/command/executor.mts';
import { commandStore } from '../src/highlander/command/control.mts';

const zero = budgetsFromEnv({});
const limits = { ...limitsFromEnv({}), stepTimeoutMs: 2_000, taskTimeoutMs: 10_000 };
const uuid = (n) => `${String(n).repeat(8)}-${String(n).repeat(4)}-4${String(n).repeat(3)}-8${String(n).repeat(3)}-${String(n).repeat(12)}`;

async function setup(t, extra = {}) {
  const dir = await mkdtemp('/tmp/highlander-executor-');
  t.after(() => rm(dir, { recursive: true, force: true }));
  const command = commandStore(dir);
  const executor = createCommandExecutor({
    directory: dir,
    halted: async () => await command.paused() || await command.revoked('owner'),
    budgets: zero, limits, ...extra,
  });
  t.after(() => executor.stop());
  return { dir, command, executor };
}

test('budget defaults are zero and invalid or excessive values fall back to zero', () => {
  assert.deepEqual(budgetsFromEnv({}), { taskMicroUsd: 0, dayMicroUsd: 0, globalMicroUsd: 0, aiStepQuoteMicroUsd: 10_000 });
  const bad = budgetsFromEnv({ HIGHLANDER_COMMAND_BUDGET_TASK_MICROUSD: '-1', HIGHLANDER_COMMAND_BUDGET_DAY_MICROUSD: '1.5',
    HIGHLANDER_COMMAND_BUDGET_GLOBAL_MICROUSD: '999999999999' });
  assert.equal(bad.taskMicroUsd, 0);
  assert.equal(bad.dayMicroUsd, 0);
  assert.equal(bad.globalMicroUsd, 0);
  const l = limitsFromEnv({ HIGHLANDER_COMMAND_EXECUTOR_INTERVAL_MS: '10' });
  assert.equal(l.intervalMs, 15_000);
  assert.equal(l.maxAttemptsPerStep, 2);
});

test('COMMAND delegates BUILDER → QA → MEMORY → FINANCE with zero spend and internal messages', async (t) => {
  const { dir, executor } = await setup(t);
  const id = uuid(1);
  const created = await executor.create({ id, instruction: 'Crea una tienda llamada Mesas Premium con catálogo',
    agents: ['builder', 'qa', 'memory', 'finance'] });
  assert.equal(created.status, 'queued');
  assert.equal(created.requiredMicroUsd, 0);
  const result = await executor.tick();
  assert.deepEqual(result, { outcome: 'completed', taskId: id });
  const view = await executor.view();
  const task = view.tasks[0];
  assert.equal(task.status, 'completed');
  assert.equal(task.spentMicroUsd, 0);
  assert.deepEqual(task.steps.map((step) => step.status), ['done', 'done', 'done', 'done']);
  assert.equal(task.steps[1].data.rebuild, true);
  assert.equal(task.steps[2].data.results.length, 2, 'MEMORY recibe los resultados de BUILDER y QA');
  assert.equal(task.steps[3].data.daySpentMicroUsd, 0);
  // Comunicación interna: asignación, traspasos y resultados entre agentes registrados.
  const flow = view.messages.filter((m) => m.taskId === id).map((m) => `${m.from}>${m.to}:${m.kind}`);
  assert.ok(flow.includes('command>builder:assign'));
  assert.ok(flow.includes('builder>qa:handoff'));
  assert.ok(flow.includes('qa>memory:handoff'));
  assert.ok(flow.includes('finance>command:result'));
  // Artefacto persistido, privado y verificable.
  const html = await executor.artifact(id);
  assert.match(html, /Mesas Premium/);
  assert.match(html, /Content-Security-Policy/);
  const info = await stat(join(dir, 'executor', 'artifacts', id + '.html'));
  assert.equal(info.mode & 0o077, 0);
  assert.equal(view.heartbeat.outcome, 'completed');
  // Persistencia: una instancia nueva lee lo mismo.
  const reopened = createCommandExecutor({ directory: dir, halted: async () => false, budgets: zero, limits });
  assert.equal((await reopened.view()).tasks[0].status, 'completed');
});

test('AI agents wait for spend authorization and zero budget denies the authorization', async (t) => {
  const { executor } = await setup(t);
  const id = uuid(2);
  const created = await executor.create({ id, instruction: 'Investiga precios de la competencia', agents: ['research'] });
  assert.equal(created.status, 'awaiting_spend_authorization');
  assert.equal(created.requiredMicroUsd, 10_000);
  assert.deepEqual(await executor.tick(), { outcome: 'idle' });
  await assert.rejects(executor.authorizeSpend(id, true, 10_000), /command_budget_denied/);
  const rejected = await executor.authorizeSpend(id, false);
  assert.equal(rejected.status, 'cancelled');
  assert.equal(rejected.diagnosis, 'spend_rejected');
});

test('authorized AI step without a connected provider fails safely and releases the reservation', async (t) => {
  const budgets = { taskMicroUsd: 20_000, dayMicroUsd: 20_000, globalMicroUsd: 20_000, aiStepQuoteMicroUsd: 10_000 };
  const { executor } = await setup(t, { budgets });
  const id = uuid(3);
  await executor.create({ id, instruction: 'Redacta un anuncio', agents: ['marketing'] });
  await assert.rejects(executor.authorizeSpend(id, true, 30_000), /command_budget_denied/, 'supera el tope por tarea');
  await assert.rejects(executor.authorizeSpend(id, true, 5_000), /command_invalid/, 'menor que lo requerido');
  assert.equal((await executor.authorizeSpend(id, true, 10_000)).status, 'queued');
  const result = await executor.tick();
  assert.equal(result.outcome, 'failed');
  const view = await executor.view();
  assert.equal(view.tasks[0].diagnosis, 'ai_provider_not_connected');
  assert.equal(view.budgets.dayReservedMicroUsd, 0);
  assert.equal(view.budgets.daySpentMicroUsd, 0);
  assert.equal(view.agents.find((a) => a.agent === 'marketing').connected, false);
});

test('an injected AI handler is metered: overrun fails, in-budget cost is recorded per task, day and global', async (t) => {
  const budgets = { taskMicroUsd: 20_000, dayMicroUsd: 15_000, globalMicroUsd: 15_000, aiStepQuoteMicroUsd: 10_000 };
  let cost = 4_000;
  const { executor } = await setup(t, { budgets, aiHandlers: {
    studio: async ({ reservedMicroUsd }) => ({ summary: 'simulado', costMicroUsd: cost, data: { reservedMicroUsd } }),
  } });
  const ok = uuid(4);
  await executor.create({ id: ok, instruction: 'Imagen de prueba', agents: ['studio'] });
  await executor.authorizeSpend(ok, true, 10_000);
  assert.equal((await executor.tick()).outcome, 'completed');
  let view = await executor.view();
  assert.equal(view.tasks[0].spentMicroUsd, 4_000);
  assert.equal(view.budgets.globalSpentMicroUsd, 4_000);
  // El día ya tiene 4000 gastados: otra reserva de 10000 cabe (14000 ≤ 15000), una tercera no.
  cost = 50_000;
  const over = uuid(5);
  await executor.create({ id: over, instruction: 'Imagen cara', agents: ['studio'] });
  await executor.authorizeSpend(over, true, 10_000);
  assert.equal((await executor.tick()).outcome, 'failed');
  view = await executor.view();
  assert.equal(view.tasks.find((task) => task.id === over).diagnosis, 'budget_violation');
  const third = uuid(6);
  await executor.create({ id: third, instruction: 'Otra imagen', agents: ['studio'] });
  await assert.rejects(executor.authorizeSpend(third, true, 10_000), /command_budget_denied/);
});

test('global COMMAND pause stops the executor before and during a task; resume continues', async (t) => {
  const { command, executor } = await setup(t);
  const id = uuid(7);
  await executor.create({ id, instruction: 'Informe interno', agents: ['guard', 'finance'] });
  await command.mutate('owner', 'owner', { action: 'pause', paused: true });
  assert.deepEqual(await executor.tick(), { outcome: 'paused' });
  assert.equal((await executor.view()).tasks[0].status, 'queued');
  await command.mutate('owner', 'owner', { action: 'pause', paused: false });
  assert.equal((await executor.tick()).outcome, 'completed');
  const guard = (await executor.view()).tasks[0].steps[0];
  assert.equal(guard.data.alerts, null, 'sin monitor: GUARD lo dice en vez de inventar datos');
});

test('pause during a slow step aborts it and returns the task to the queue', async (t) => {
  let paused = false;
  const dir = await mkdtemp('/tmp/highlander-executor-');
  t.after(() => rm(dir, { recursive: true, force: true }));
  const budgets = { taskMicroUsd: 10_000, dayMicroUsd: 10_000, globalMicroUsd: 10_000, aiStepQuoteMicroUsd: 10_000 };
  const executor = createCommandExecutor({ directory: dir, halted: async () => paused, budgets, limits,
    aiHandlers: { research: ({ signal }) => new Promise((_, reject) => {
      setTimeout(() => { paused = true; }, 50);
      signal.addEventListener('abort', () => reject(new Error('aborted')));
    }) } });
  const id = uuid(8);
  await executor.create({ id, instruction: 'Lento', agents: ['research'] });
  await executor.authorizeSpend(id, true, 10_000);
  const result = await executor.tick();
  assert.equal(result.outcome, 'paused');
  const task = (await executor.view()).tasks[0];
  assert.equal(task.status, 'queued');
  assert.equal(task.spentMicroUsd, 10_000, 'la reserva interrumpida se contabiliza de forma conservadora');
});

test('timeouts, attempt caps, cancellation and validation', async (t) => {
  const budgets = { taskMicroUsd: 30_000, dayMicroUsd: 30_000, globalMicroUsd: 30_000, aiStepQuoteMicroUsd: 10_000 };
  let calls = 0;
  const { executor } = await setup(t, { budgets, limits: { ...limits, stepTimeoutMs: 1_000 }, aiHandlers: {
    research: () => { calls++; return new Promise(() => {}); },
  } });
  const id = uuid(9);
  await executor.create({ id, instruction: 'Nunca responde', agents: ['research'] });
  await executor.authorizeSpend(id, true, 30_000);
  const result = await executor.tick();
  assert.equal(result.outcome, 'failed');
  const task = (await executor.view()).tasks[0];
  assert.equal(task.diagnosis, 'step_timeout');
  assert.equal(calls, 2, 'máximo 2 intentos por paso');
  assert.equal(task.spentMicroUsd, 20_000, 'cada intento agotado cuenta su reserva');
  await assert.rejects(executor.create({ instruction: 'x', agents: ['code'] }), /command_invalid/);
  await assert.rejects(executor.create({ instruction: 'x', agents: ['qa'] }), /command_invalid/, 'QA exige BUILDER antes');
  await assert.rejects(executor.create({ instruction: 'a\u0000b', agents: ['guard'] }), /command_invalid/);
  await assert.rejects(executor.create({ instruction: 'x', agents: ['guard', 'guard'] }), /command_invalid/);
  const other = uuid('a');
  await executor.create({ id: other, instruction: 'Cancelar', agents: ['guard'] });
  await assert.rejects(executor.create({ id: other, instruction: 'dup', agents: ['guard'] }), /command_task_conflict/);
  assert.equal((await executor.cancel(other)).status, 'cancelled');
  assert.deepEqual(await executor.tick(), { outcome: 'idle' });
});

test('start holds a single-process lease, recovers an interrupted task and is opt-in', async (t) => {
  const { dir, executor } = await setup(t);
  const id = uuid('b');
  await executor.create({ id, instruction: 'Recuperación', agents: ['memory'] });
  // Simula una caída a mitad de tarea dejando el estado en «running».
  const state = await executor._readState();
  state.tasks[0].status = 'running';
  state.tasks[0].steps[0].status = 'running';
  const { writeFile } = await import('node:fs/promises');
  await writeFile(join(dir, 'executor', 'state.json'), JSON.stringify(state), { mode: 0o600 });
  assert.equal(executor.status(), 'stopped', 'no arranca solo');
  assert.equal(await executor.start(), 'running');
  const second = createCommandExecutor({ directory: dir, halted: async () => false, budgets: zero, limits });
  assert.equal(await second.start(), 'standby', 'solo un ejecutor activo por directorio');
  assert.deepEqual(await second.tick(), { outcome: 'standby' }, 'un proceso en espera no toca tareas ajenas');
  for (let i = 0; i < 50 && (await executor.view()).tasks[0].status !== 'completed'; i++) {
    await new Promise((done) => setTimeout(done, 20));
  }
  assert.equal((await executor.view()).tasks[0].status, 'completed');
  await executor.stop();
  await second.stop();
});

test('executor directory stays private inside the COMMAND directory', async (t) => {
  const { dir, executor } = await setup(t);
  await executor.create({ instruction: 'Privado', agents: ['finance'] });
  const info = await stat(join(dir, 'executor', 'state.json'));
  assert.equal(info.mode & 0o077, 0);
  const raw = JSON.parse(await readFile(join(dir, 'executor', 'state.json'), 'utf8'));
  assert.equal(raw.version, 1);
  await mkdir(join(dir, 'x'), { mode: 0o755 });
  assert.throws(() => createCommandExecutor({ directory: 'relative', halted: async () => false, budgets: zero, limits }), /command_directory_invalid/);
});

test('HTTP routes: only the owner reaches the executor; pause blocks admission; artifact downloads with sandbox CSP', async (t) => {
  const { createRequire } = await import('node:module');
  const vm = await import('node:vm');
  const dir = await mkdtemp('/tmp/highlander-executor-http-');
  t.after(() => rm(dir, { recursive: true, force: true }));
  const env = {
    HIGHLANDER_COMMAND_ENABLED: 'true', HIGHLANDER_COMMAND_DIRECTORY: dir,
    HIGHLANDER_COMMAND_OWNER_ID: 'owner', HIGHLANDER_COMMAND_TENANT_ID: '',
    HIGHLANDER_COMMAND_SUPERVISOR_IDS: 'supervisor',
    HIGHLANDER_COMMAND_EXECUTOR_ENABLED: 'true', HIGHLANDER_COMMAND_EXECUTOR_INTERVAL_MS: '3600000',
  };
  const url = new URL('../../../api/server/routes/admin/highlanderGuard.js', import.meta.url);
  const require = createRequire(url);
  const routes = new Map();
  const router = { use() {}, get: (n, ...h) => routes.set('GET ' + n, h), post: (n, ...h) => routes.set('POST ' + n, h) };
  const pass = (_req, _res, next) => next();
  const errors = [];
  const stubs = {
    express: { Router: () => router },
    '@librechat/data-schemas': { SystemCapabilities: { ACCESS_ADMIN: 1 }, logger: { error: (m) => errors.push(m) } },
    '~/server/middleware': { checkBan: pass, requireJwtAuth: (req, res, next) => req.user ? next() : res.sendStatus(401) },
    '~/server/middleware/roles/capabilities': { requireCapability: () => pass },
    '~/server/services/Highlander/securityRuntime': { monitor: { snapshot: () => ({ alerts: [] }) } },
    '~/server/services/Highlander/providerCostRuntime': {},
    '~/server/services/Highlander/usageRuntime': { usageMonitor: { snapshot: () => ({ rows: [] }) } },
    '~/server/services/Highlander/securityMonitor': {},
    '../agents/engineeringQueue': {},
  };
  vm.runInNewContext(await readFile(url, 'utf8'), {
    process: { versions: process.versions, env }, module: {},
    require: (name) => Object.hasOwn(stubs, name) ? stubs[name] : require(name),
  });
  async function call(route, { user = { id: 'owner', tenantId: null }, body, params = {} } = {}) {
    const headers = {};
    const req = { user, body, params, is: () => true,
      get: (name) => name === 'Authorization' ? 'Bearer test' : undefined };
    const res = { code: 200,
      status(c) { this.code = c; return this; }, sendStatus: (status) => ({ status }),
      json(value) { return { status: this.code, value }; },
      set(k, v) { headers[k] = v; }, send(value) { return { status: this.code, value, headers }; } };
    const handlers = routes.get(route);
    assert.ok(handlers, route);
    let i = 0;
    const next = () => handlers[i++](req, res, next);
    return next();
  }
  for (const user of [{ id: 'other', tenantId: null }, { id: 'supervisor', tenantId: null }, { id: 'owner', tenantId: 'x' }]) {
    assert.equal((await call('GET /command/executor', { user })).status, 403);
    assert.equal((await call('POST /command/executor/tasks', { user, body: { instruction: 'x', agents: ['guard'] } })).status, 403);
  }
  assert.equal((await call('GET /command/executor', { user: null })).status, 401);
  const id = uuid('c');
  const created = await call('POST /command/executor/tasks', { body: { id, instruction: 'Crea una página llamada Prueba Ciudad', agents: ['builder', 'qa', 'guard'] } });
  assert.equal(created.status, 202);
  assert.equal((await call('POST /command/executor/tasks', { body: { instruction: 'x', agents: ['code'] } })).status, 400);
  const tick = await call('POST /command/executor/tick', { body: {} });
  assert.equal(tick.status, 200);
  let view;
  for (let n = 0; n < 50; n++) {
    view = (await call('GET /command/executor')).value;
    if (view.tasks[0].status === 'completed') break;
    await new Promise((done) => setTimeout(done, 20));
  }
  assert.equal(view.enabled, true);
  assert.equal(view.mode, 'running');
  assert.equal(view.tasks[0].status, 'completed');
  assert.equal(view.tasks[0].steps[2].data.observedUsers, null, 'monitor de uso apagado por variable');
  const file = await call('GET /command/executor/tasks/:id/artifact', { params: { id } });
  assert.equal(file.status, 200);
  assert.equal(file.headers['Content-Security-Policy'], 'sandbox');
  assert.match(file.value, /Prueba Ciudad/);
  assert.equal((await call('GET /command/executor/tasks/:id/artifact', { params: { id: '../x' } })).status, 400);
  const spend = await call('POST /command/executor/tasks', { body: { instruction: 'Investiga', agents: ['research'] } });
  assert.equal(spend.value.status, 'awaiting_spend_authorization');
  assert.equal((await call('POST /command/executor/tasks/:id/spend', { params: { id: spend.value.id },
    body: { approved: true, maxMicroUsd: 10_000 } })).status, 403, 'presupuesto 0 por defecto');
  // Pausa global existente (POST /command) bloquea admisión y ejecución.
  assert.equal((await call('POST /command', { body: { action: 'pause', paused: true } })).status, 200);
  assert.equal((await call('POST /command/executor/tasks', { body: { instruction: 'x', agents: ['guard'] } })).status, 409);
  assert.deepEqual((await call('POST /command/executor/tick', { body: {} })).value, { outcome: 'paused' });
  assert.deepEqual(errors, []);
});
