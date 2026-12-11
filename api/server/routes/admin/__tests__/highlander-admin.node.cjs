// Pruebas puras (node --test), sin dependencias npm ni red ni base de datos.
// Etiqueta: «real local sin IA».
const test = require('node:test');
const assert = require('node:assert/strict');
const core = require('../highlander-adminCore');
const { createMemoryStore, createSpendControl, createMongoStore } = require('../highlander-adminStore');
const { authorize, createHandlers } = require('../highlander-adminHandlers');

const ADMIN = '0123456789abcdef01234567';
const OTHER = 'abcdef0123456789abcdef01';
const fixedNow = () => new Date('2026-12-11T12:00:00.000Z');

function control(env = {}) {
  return createSpendControl({ store: createMemoryStore(), env, now: fixedNow, cacheMs: 0 });
}

test('gasto 0 por defecto: corte activo y topes en 0', async () => {
  const s = core.defaultSettings();
  assert.equal(s.killSwitch.active, true);
  assert.equal(s.global.platformDayMicroUsd, 0);
  for (const p of core.PLANS) assert.equal(s.plans[p].userDayMicroUsd, 0);
  const c = control();
  assert.deepEqual(await c.spendGate({ plan: 'pro', quoteMicroUsd: 0 }), { allowed: false, reason: 'kill_switch' });
});

test('ajustes corruptos vuelven a valores seguros', () => {
  const s = core.normalizeSettings({ killSwitch: { active: 'no' }, global: { platformDayMicroUsd: -5 }, plans: { pro: { userDayMicroUsd: 1.5 } }, copPerUsd: 0 });
  assert.equal(s.killSwitch.active, true);
  assert.equal(s.global.platformDayMicroUsd, 0);
  assert.equal(s.plans.pro.userDayMicroUsd, 0);
  assert.equal(s.copPerUsd, null);
});

test('subir topes exige operador; bajar no', async () => {
  const c = control();
  await assert.rejects(c.updateLimits({ global: { platformDayMicroUsd: 5000000 } }, { actor: ADMIN, operator: false }), { code: 'admin_operator_required' });
  const up = await c.updateLimits({ global: { platformDayMicroUsd: 5000000 }, plans: { pro: { userDayMicroUsd: 200000 } } }, { actor: ADMIN, operator: true });
  assert.equal(up.settings.global.platformDayMicroUsd, 5000000);
  assert.equal(up.changes.length, 2);
  const down = await c.updateLimits({ global: { platformDayMicroUsd: 1000000 } }, { actor: OTHER, operator: false });
  assert.equal(down.settings.global.platformDayMicroUsd, 1000000);
  const { events } = await c.listEvents(core.parseQuery({}));
  assert.deepEqual(events.map((e) => e.type).sort(), ['admin_change_denied', 'admin_limits_changed', 'admin_limits_changed']);
});

test('parches inválidos se rechazan', () => {
  const s = core.defaultSettings();
  for (const patch of [null, [], { otra: 1 }, { global: { platformDayMicroUsd: -1 } }, { global: { foo: 1 } },
    { plans: { gold: { userDayMicroUsd: 1 } } }, { plans: { pro: { dailyRequests: 1e9 } } },
    { tariffs: { rapido: { inputPerMTokMicroUsd: 1 } } }, { copPerUsd: 0 }, { copPerUsd: 4000.5 }]) {
    assert.throws(() => core.applyLimitsPatch(s, patch), /admin_invalid/);
  }
});

test('kill switch: activar cualquier admin; desactivar operador + frase exacta', async () => {
  const c = control();
  await assert.rejects(c.setKillSwitch({ active: false, confirm: core.RESUME_CONFIRMATION }, { actor: ADMIN, operator: false }), { code: 'admin_operator_required' });
  await assert.rejects(c.setKillSwitch({ active: false, confirm: 'reanudar' }, { actor: ADMIN, operator: true }), { code: 'admin_confirmation_required' });
  await c.updateLimits({ global: { platformDayMicroUsd: 1000000, platformMonthMicroUsd: 10000000 }, plans: { pro: { userDayMicroUsd: 100000, userMonthMicroUsd: 1000000 } } }, { actor: ADMIN, operator: true });
  const off = await c.setKillSwitch({ active: false, confirm: core.RESUME_CONFIRMATION }, { actor: ADMIN, operator: true });
  assert.equal(off.settings.killSwitch.active, false);
  assert.deepEqual((await c.spendGate({ plan: 'pro', quoteMicroUsd: 50000 })).allowed, true);
  assert.equal((await c.spendGate({ plan: 'pro', quoteMicroUsd: 200000 })).reason, 'cap_userDay');
  assert.equal((await c.spendGate({ plan: 'free', quoteMicroUsd: 1 })).reason, 'cap_userDay');
  assert.equal((await c.spendGate({ plan: 'gold', quoteMicroUsd: 1 })).reason, 'unknown_plan');
  assert.deepEqual(await c.caps('pro'), { userDay: 100000, userMonth: 1000000, platformDay: 1000000, platformMonth: 10000000 });
  assert.deepEqual(await c.planLimits('pro'), { caps: await c.caps('pro'), dailyRequests: 0, killSwitch: false });
  assert.equal(await c.planLimits('gold'), null);
  const on = await c.setKillSwitch({ active: true, reason: 'Gasto anómalo\n' }, { actor: OTHER, operator: false });
  assert.equal(on.settings.killSwitch.active, true);
  assert.equal(on.settings.killSwitch.reason, 'Gasto anómalo');
  assert.equal((await c.spendGate({ plan: 'pro', quoteMicroUsd: 1 })).reason, 'kill_switch');
  const types = (await c.listEvents(core.parseQuery({}))).events.map((e) => e.type);
  assert.ok(types.includes('admin_kill_switch_off') && types.includes('admin_kill_switch_on'));
});

test('HIGHLANDER_SPEND_KILL_SWITCH=true bloquea aunque el panel lo desactive', async () => {
  const c = control({ HIGHLANDER_SPEND_KILL_SWITCH: 'true' });
  await c.updateLimits({ global: { platformDayMicroUsd: 9, platformMonthMicroUsd: 9 }, plans: { pro: { userDayMicroUsd: 9, userMonthMicroUsd: 9 } } }, { actor: ADMIN, operator: true });
  await c.setKillSwitch({ active: false, confirm: core.RESUME_CONFIRMATION }, { actor: ADMIN, operator: true });
  assert.equal((await c.spendGate({ plan: 'pro', quoteMicroUsd: 1 })).reason, 'kill_switch_env');
});

test('almacén no disponible: falla cerrada', async () => {
  const c = createSpendControl({ store: createMongoStore(() => null), now: fixedNow, cacheMs: 0 });
  const s = await c.getSettings();
  assert.equal(s.killSwitch.active, true);
  assert.equal((await c.spendGate({ plan: 'pro', quoteMicroUsd: 0 })).allowed, false);
  // El registro cae a memoria y no lanza.
  await c.record('admin_access', { actor: ADMIN, method: 'GET' });
  const listed = await c.listEvents(core.parseQuery({}));
  assert.equal(listed.durable, false);
  assert.equal(listed.events.length, 1);
});

test('conflicto de versión (dos admins a la vez)', async () => {
  const store = createMemoryStore();
  await store.saveSettings(core.defaultSettings(), 0);
  await assert.rejects(store.saveSettings(core.defaultSettings(), 0), { code: 'admin_settings_conflict' });
});

test('eventos: tipos cerrados, sin datos sensibles, congelados', () => {
  assert.equal(core.buildAdminEvent({ type: 'login' }), null);
  const e = core.buildAdminEvent({ type: 'admin_limits_changed', actor: ADMIN.toUpperCase(), method: 'PUT', now: fixedNow(),
    details: { changes: [{ path: 'global.platformDayMicroUsd', before: 0, after: 5 }, { path: 'x;drop', before: 1, after: 2 }],
      email: 'a@b.c', ip: '1.2.3.4', reason: 'ok', token: 'secreto' } });
  assert.ok(Object.isFrozen(e));
  assert.equal(e.actor, ADMIN);
  assert.deepEqual(e.details, { changes: [{ path: 'global.platformDayMicroUsd', before: 0, after: 5 }], reason: 'ok' });
  assert.ok(!JSON.stringify(e).includes('secreto') && !JSON.stringify(e).includes('1.2.3.4'));
  const noActor = core.buildAdminEvent({ type: 'admin_access', actor: 'a@b.c' });
  assert.equal(noActor.actor, undefined);
});

test('filtros del registro de actividad', () => {
  const ev = [
    core.buildAdminEvent({ type: 'admin_access', actor: ADMIN, now: new Date('2026-12-09T10:00:00Z') }),
    core.buildAdminEvent({ type: 'admin_export', actor: OTHER, now: new Date('2026-12-10T10:00:00Z') }),
    core.buildAdminEvent({ type: 'admin_access', actor: OTHER, now: new Date('2026-12-11T10:00:00Z') }),
  ];
  assert.deepEqual(core.filterEvents(ev, core.parseQuery({ type: 'admin_access' })).map((e) => e.actor), [OTHER, ADMIN]);
  assert.equal(core.filterEvents(ev, core.parseQuery({ from: '2026-12-10', to: '2026-12-10' })).length, 1);
  assert.equal(core.filterEvents(ev, core.parseQuery({ actor: ADMIN })).length, 1);
  assert.equal(core.parseQuery({ type: 'inventado', limit: '99999' }).type, undefined);
  assert.equal(core.parseQuery({ limit: '99999' }).limit, 200);
});

test('limitador de accesos: un registro por actor cada 10 minutos', () => {
  const t = core.createAccessThrottle();
  assert.equal(t(ADMIN, 0), true);
  assert.equal(t(ADMIN, 1000), false);
  assert.equal(t(OTHER, 1000), true);
  assert.equal(t(ADMIN, 600001), true);
});

test('agregación de uso: nombres comerciales, COP, plan, libro vía financeReport', () => {
  const settings = core.normalizeSettings({ copPerUsd: 4000, tariffs: { rapido: { inputPerMTokMicroUsd: 100000, outputPerMTokMicroUsd: 500000 } } });
  const report = core.aggregateUsage({
    settings,
    usageSnapshot: { dayUtc: '2026-12-11', missingEntries: 0, droppedObservations: 0,
      rows: [{ user: ADMIN, reportedInputTokens: 1000000, reportedOutputTokens: 200000 }, { user: 'malo', reportedInputTokens: 5 }],
      providerUsage: [{ provider: 'groq', model: 'openai/gpt-oss-20b', reportedInputTokens: 1000000, reportedOutputTokens: 200000 },
        { provider: 'x', model: 'desconocido', reportedInputTokens: 10, reportedOutputTokens: 1 }] },
    costSnapshot: { dayUtc: '2026-12-11', rows: [{ user: OTHER, reportedMicroUsd: 2500 }] },
    ledgerOps: [
      { _id: 'a', tenant: 't', user: ADMIN, model: 'openai/gpt-oss-120b', status: 'settled', actual: 1000000, quote: 1200000, createdAt: new Date('2026-12-10T05:00:00Z') },
      { _id: 'b', tenant: 't', user: OTHER, model: 'openrouter/free', status: 'reserved', quote: 300, createdAt: new Date('2026-12-11T05:00:00Z') },
    ],
    planOf: (id) => (id === ADMIN ? 'pro' : undefined),
  });
  assert.equal(report.totals.reportedToday.microUsd, 2500);
  assert.equal(report.totals.reportedToday.cop, 10);
  assert.equal(report.totals.ledger.microUsd, 1000000);
  assert.equal(report.totals.ledger.cop, 4000);
  const rapido = report.byMode.find((m) => m.mode === 'rapido');
  assert.equal(rapido.label, 'HIGHLANDER Rápido');
  assert.equal(rapido.estimatedMicroUsd, 200000); // 1M*0.1 + 0.2M*0.5
  assert.equal(report.byMode.find((m) => m.mode === 'pro').ledgerMicroUsd, 1000000);
  assert.equal(report.byMode.find((m) => m.mode === 'otro').inputTokens, 10);
  assert.ok(!JSON.stringify(report.byMode).includes('gpt-oss'), 'no expone modelos reales');
  assert.deepEqual(report.byPlan.map((p) => p.plan).sort(), ['pro', 'sin_dato']);
  assert.deepEqual(report.byDay.map((d) => d.day), ['2026-12-11', '2026-12-10']);
  assert.equal(report.ledgerState, 'ok');
  assert.equal(report.byUser.length, 2);
});

test('agregación: libro inconsistente y monitores apagados', () => {
  const report = core.aggregateUsage({ settings: null, usageSnapshot: null, costSnapshot: null,
    ledgerOps: [{ _id: 'a', tenant: 't', user: ADMIN, status: 'settled', actual: -1 }] });
  assert.equal(report.ledgerState, 'inconsistente');
  assert.equal(report.totals.ledger.cop, null);
  assert.ok(report.notes.some((n) => n.includes('Monitor de uso apagado')));
});

test('CSV: escapado y mitigación de fórmulas', () => {
  const csv = core.toCsv([['a', 'A'], ['b', 'B']], [{ a: '=HYPERLINK("x")', b: 'hola, "mundo"' }, { a: -5, b: null }]);
  assert.ok(csv.startsWith('\ufeffA,B\r\n'));
  assert.ok(csv.includes('"\'=HYPERLINK(""x"")"'));
  assert.ok(csv.includes('"hola, ""mundo"""'));
  assert.ok(csv.includes('\r\n-5,\r\n'));
});

test('autorización: panel opt-in, rol ADMIN, sin tenant, operador', () => {
  const env = { HIGHLANDER_ADMIN_PANEL: 'true', HIGHLANDER_SECURITY_OPERATOR_IDS: ADMIN };
  assert.equal(authorize({ id: ADMIN, role: 'ADMIN' }, {}).status, 404);
  assert.equal(authorize({ id: ADMIN, role: 'USER' }, env).status, 403);
  assert.equal(authorize({ id: ADMIN, role: 'ADMIN', tenantId: 't' }, env).status, 403);
  assert.equal(authorize(undefined, env).status, 403);
  assert.deepEqual(authorize({ id: ADMIN, role: 'ADMIN' }, env), { ok: true, id: ADMIN, operator: true });
  assert.deepEqual(authorize({ _id: OTHER, role: 'ADMIN' }, env), { ok: true, id: OTHER, operator: false });
});

test('manejadores: flujo completo con monitores simulados', async () => {
  const env = { HIGHLANDER_ADMIN_PANEL: 'true', HIGHLANDER_USAGE_MONITOR: 'true', HIGHLANDER_SECURITY_MONITOR: 'true',
    HIGHLANDER_BACKUP_STATUS_FILE: '/respaldos/estado.json' };
  const c = control(env);
  const files = { '/respaldos/estado.json': JSON.stringify({ createdAt: '2026-12-11T03:00:00.000Z', database: 'LibreChat',
    archive: '/x/y/LibreChat-2026.archive.gz', sha256: 'a'.repeat(64), encrypted: false, uri: 'mongodb://user:clave@h/db',
    collections: [{ name: 'users', count: 3 }] }) };
  const h = createHandlers({ control: c, env, now: fixedNow, readFile: async (f) => files[f],
    monitors: { usage: () => ({ dayUtc: '2026-12-11', rows: [{ user: ADMIN, reportedInputTokens: 5, reportedOutputTokens: 6 }], providerUsage: [] }),
      security: () => ({ scope: 'process', counts: { browser_origin_denied: 2 }, alerts: [] }),
      providerCosts: () => { throw new Error('no debe llamarse'); } } });
  const op = { ok: true, id: ADMIN, operator: true };
  const adm = { ok: true, id: OTHER, operator: false };
  assert.equal((await h.overview({ auth: op })).body.killSwitch.active, true);
  const usage = await h.usage({ auth: op });
  assert.equal(usage.body.totals.inputTokens, 5);
  const csv = await h.usageCsv({ auth: op });
  assert.match(csv.filename, /highlander-uso-2026-12-11\.csv/);
  assert.ok(csv.csv.includes(ADMIN));
  assert.equal((await h.updateLimits({ auth: adm, body: { global: { platformDayMicroUsd: 10 } } })).status, 403);
  assert.equal((await h.updateLimits({ auth: op, body: { global: { platformDayMicroUsd: -1 } } })).status, 400);
  assert.equal((await h.updateLimits({ auth: op, body: { global: { platformDayMicroUsd: 10 } } })).status, 200);
  assert.equal((await h.killSwitch({ auth: adm, body: { active: false, confirm: core.RESUME_CONFIRMATION } })).status, 403);
  assert.equal((await h.killSwitch({ auth: op, body: { active: false, confirm: core.RESUME_CONFIRMATION } })).status, 200);
  assert.equal((await h.killSwitch({ auth: adm, body: { active: true, reason: 'prueba' } })).status, 200);
  const guard = await h.guard({ auth: op });
  assert.equal(guard.body.security.counts.browser_origin_denied, 2);
  assert.ok(guard.body.incidents.length >= 2);
  const act = await h.activity({ auth: op, query: { type: 'admin_kill_switch_on' } });
  assert.equal(act.body.events.length, 1);
  assert.equal(act.body.events[0].label, 'Corte de gasto ACTIVADO');
  const actCsv = await h.activityCsv({ auth: op, query: {} });
  assert.ok(actCsv.csv.includes('Corte de gasto'));
  const b = await h.backups({ auth: op });
  assert.equal(b.body.state, 'al_dia');
  assert.equal(b.body.last.archive, 'LibreChat-2026.archive.gz');
  assert.ok(!JSON.stringify(b.body).includes('clave'), 'nunca devuelve la URI');
  const exports = (await c.listEvents(core.parseQuery({ type: 'admin_export' }))).events;
  assert.equal(exports.length, 2);
});

test('saldo nativo (transactions): consumo por día/usuario/modo y plan asíncrono', async () => {
  const env = { HIGHLANDER_ADMIN_PANEL: 'true', HIGHLANDER_SPEND_GATE_ENABLED: 'true' };
  const c = control(env);
  c.listTransactions = async () => [
    { day: '2026-12-10', user: ADMIN, model: 'openai/gpt-oss-20b', spentCredits: 1500.4, promptTokens: -100, completionTokens: -50, count: 2 },
    { day: '2026-12-11', user: OTHER, model: 'openrouter/free', spentCredits: 0, promptTokens: -10, completionTokens: -5, count: 2 },
    { day: '2026-12-11', user: ADMIN, model: 'openai/gpt-oss-120b', spentCredits: 2000, promptTokens: -20, completionTokens: -10, count: 2 },
    { day: 'malo', user: ADMIN, spentCredits: 5 },
  ];
  const h = createHandlers({ control: c, env, now: fixedNow,
    resolvePlan: async (id) => (id === ADMIN ? 'manual' : new Promise(() => {})), // OTHER nunca responde: timeout
    commercialLimits: () => [{ plan: 'free', label: 'Gratis', limits: { messagesDay: 25 } }] });
  const started = Date.now();
  const r = (await h.usage({ auth: { ok: true, id: ADMIN, operator: true } })).body;
  assert.ok(Date.now() - started < 5000);
  assert.equal(r.transactionsState, 'parcial');
  assert.equal(r.totals.consumed.microUsd, 3500);
  const admin = r.byUser.find((u) => u.user === ADMIN);
  assert.equal(admin.plan, 'manual');
  assert.equal(admin.consumedMicroUsd, 3500);
  assert.equal(admin.requests, 4);
  assert.equal(r.byUser.find((u) => u.user === OTHER).plan, 'sin_dato');
  const d11 = r.byDay.find((d) => d.day === '2026-12-11');
  assert.deepEqual([d11.consumedMicroUsd, d11.requests, d11.users, d11.inputTokens, d11.outputTokens], [2000, 4, 2, 30, 15]);
  assert.equal(r.byMode.find((m) => m.mode === 'pro').consumedMicroUsd, 2000);
  assert.equal(r.byPlan.find((p) => p.plan === 'manual').label, 'Manual');
  const ov = (await h.overview({ auth: { ok: true, id: ADMIN, operator: true } })).body;
  assert.equal(ov.killSwitch.enforced, true);
  const lim = (await h.limits({ auth: { ok: true, id: ADMIN, operator: true } })).body;
  assert.equal(lim.commercialLimits[0].limits.messagesDay, 25);
  assert.deepEqual(await c.spendBlocked(), { blocked: true, reason: 'kill_switch' });
});
