'use strict';
// Condiciones comerciales (real local sin IA): node --test api/server/services/Highlander/qa/comercialCondiciones.node.cjs
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { freeModelAllowed, routeForPlan } = require('../planModels');
const core = require('../../../routes/admin/highlander-adminCore');
const pb = require('../providerBudget');

test('plan Gratis: solo modelos económicos; CORE no lo sube a Pro', () => {
  assert.equal(freeModelAllowed({ spec: 'highlander-fast', model: 'openai/gpt-oss-20b' }), true);
  assert.equal(freeModelAllowed({ spec: 'highlander-pro', model: 'openai/gpt-oss-120b' }), false);
  assert.equal(freeModelAllowed({ model: 'openai/gpt-oss-120b' }), false);
  assert.equal(freeModelAllowed({ spec: 'highlander-general', model: 'openrouter/free' }), true);
  const pro = { spec: 'highlander-pro', endpoint: 'groq', model: 'openai/gpt-oss-120b' };
  const visual = { spec: 'highlander-general', endpoint: 'HIGHLANDER', model: 'openrouter/free' };
  assert.equal(routeForPlan(pro, 'free'), null);
  assert.equal(routeForPlan(pro, undefined), null);
  assert.deepEqual(routeForPlan(pro, 'plus'), pro);
  assert.deepEqual(routeForPlan(visual, 'free'), visual);
});

test('panel: presupuesto de gratuitos y costos por operación editables, auditados y conservadores', () => {
  const d = core.normalizeSettings(null);
  assert.deepEqual(d.freeBudget, { dayMicroUsd: 0, monthMicroUsd: 0 });
  assert.deepEqual(d.operationCredits, { photo_edit: 0, demo_image: 0, demo_video: 0 });
  const init = core.commercialDefaults({ HIGHLANDER_FREE_BUDGET_DAY_USD: '0.5', HIGHLANDER_CREDITS_DEMO_VIDEO: '300' });
  assert.equal(init.freeBudget.dayMicroUsd, 500000);
  assert.equal(init.operationCredits.demo_video, 300);
  const r = core.applyLimitsPatch(d, { freeBudget: { dayMicroUsd: 150000 }, operationCredits: { demo_image: 20 } }, { actor: 'a'.repeat(24) });
  assert.equal(r.raises, true);
  assert.deepEqual(r.changes.map((c) => c.path).sort(), ['freeBudget.dayMicroUsd', 'operationCredits.demo_image']);
  assert.equal(core.normalizeSettings(r.next).operationCredits.demo_image, 20);
  const down = core.applyLimitsPatch(r.next, { operationCredits: { demo_image: 10 } }, {});
  assert.equal(down.raises, true); // cambiar un costo siempre exige operador
  assert.throws(() => core.applyLimitsPatch(d, { operationCredits: { otra: 1 } }, {}), /admin_invalid_limit/);
  assert.throws(() => core.applyLimitsPatch(d, { freeBudget: { dayMicroUsd: -1 } }, {}), /admin_invalid_limit/);
});

test('presupuesto global: plataforma (todo) + gratuitos juntos, diario y mensual; 0 = bloqueado', () => {
  const s = { global: { platformDayMicroUsd: 5, platformMonthMicroUsd: 6 }, freeBudget: { dayMicroUsd: 1, monthMicroUsd: 2 } };
  const now = Date.parse('2026-12-11T15:00:00Z');
  const ids = pb.budgetsFor({ env: {}, settings: s, ctx: undefined, nowMs: now }).map((b) => b.id);
  assert.deepEqual(ids, ['platform-day:2026-12-11', 'platform-month:2026-12', 'free-day:2026-12-11', 'free-month:2026-12']);
  const agent = pb.budgetsFor({ env: {}, settings: s, ctx: { plan: 'pro' }, nowMs: now }).map((b) => b.id);
  assert.deepEqual(agent, ['platform-day:2026-12-11', 'platform-month:2026-12']);
  assert.equal(pb.budgetsFor({ env: {}, settings: {}, nowMs: now }), null);
});
