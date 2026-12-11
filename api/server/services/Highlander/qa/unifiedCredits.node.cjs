'use strict';
// Saldo único de créditos (real local sin IA): node --test api/server/services/Highlander/qa/unifiedCredits.node.cjs
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { createMemoryCommercialStore } = require('../commercialStore');
const { createCommercialLimits, operationCredits } = require('../commercialLimits');
const { chargeUnified } = require('../unifiedCharge');

const U = 'b'.repeat(24);
const T0 = Date.parse('2026-12-11T15:00:00Z');
function setup(env) {
  const store = createMemoryCommercialStore({ editModels: [] });
  return { store, limits: createCommercialLimits({ store, env, now: () => T0 }) };
}

test('costo por operación: 0 por defecto, inválido => null', () => {
  assert.equal(operationCredits('photo_edit', {}), 0);
  assert.equal(operationCredits('photo_edit', { HIGHLANDER_CREDITS_PHOTO_EDIT: '' }), 0);
  assert.equal(operationCredits('demo_video', { HIGHLANDER_CREDITS_DEMO_VIDEO: '25' }), 25);
  assert.equal(operationCredits('demo_image', { HIGHLANDER_CREDITS_DEMO_IMAGE: '-1' }), null);
  assert.equal(operationCredits('otra', {}), null);
});

test('costo 0 o sin definir: operación BLOQUEADA (no gratis), sin tocar el saldo', async () => {
  const never = () => { throw new Error('no debe usarse'); };
  const zero = await chargeUnified(U, 'demo_image', {}, never, async () => ({ operationCredits: { demo_image: 0 } }));
  assert.equal(zero.allowed, false);
  assert.equal(zero.reason, 'not_priced');
  const down = await chargeUnified(U, 'demo_video', {}, never, async () => { throw new Error('db'); });
  assert.equal(down.allowed, false);
});

test('costo editable en el panel: se usa el de Mongo, no el de la variable', async () => {
  const { store, limits } = setup({ HIGHLANDER_CREDITS_DEMO_IMAGE: '99' });
  await store.grantCredits(U, 100000, { plan: 'free' });
  const r = await chargeUnified(U, 'demo_image', {}, () => ({ limits }), async () => ({ operationCredits: { demo_image: 7 } }));
  assert.equal(r.charged, 7);
  assert.equal(store.state.balances.get(U), 93000);
});

test('descuenta del mismo saldo (1 crédito = 1000 tokenCredits) y cuenta en creditsDay', async () => {
  const env = { HIGHLANDER_CREDITS_PHOTO_EDIT: '10', HIGHLANDER_LIMIT_FREE_CREDITS_DAY: '25' };
  const { store, limits } = setup(env);
  await store.grantCredits(U, 100000, { plan: 'free' });
  assert.equal((await limits.chargeOperation({ userId: U, kind: 'photo_edit' })).charged, 10);
  assert.equal(store.state.balances.get(U), 90000);
  assert.equal((await limits.summary(U)).usage.creditsSpent, 10);
  assert.equal((await limits.summary(U)).usage.creditsSpentMonth, 10);
  assert.equal((await limits.chargeOperation({ userId: U, kind: 'photo_edit' })).allowed, true);
  const third = await limits.chargeOperation({ userId: U, kind: 'photo_edit' });
  assert.equal(third.allowed, false);
  assert.equal(third.reason, 'credits');
});

test('saldo insuficiente: se niega sin descontar', async () => {
  const env = { HIGHLANDER_CREDITS_DEMO_VIDEO: '50' };
  const { store, limits } = setup(env);
  await store.grantCredits(U, 1000, { plan: 'free' });
  const r = await limits.chargeOperation({ userId: U, kind: 'demo_video' });
  assert.equal(r.allowed, false);
  assert.equal(r.reason, 'balance');
  assert.equal((await limits.summary(U)).usage.creditsSpent, 0);
});

test('mes comercial en hora de Colombia', () => {
  const { monthStart } = require('../commercialLimits');
  assert.equal(monthStart(Date.parse('2026-12-11T15:00:00Z'), {}).toISOString(), '2026-12-01T05:00:00.000Z');
  assert.equal(monthStart(Date.parse('2026-12-01T04:00:00Z'), {}).toISOString(), '2026-11-01T05:00:00.000Z');
});
