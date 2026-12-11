'use strict';
// «real local sin IA»: node --test api/server/services/Highlander/commercialLimits.test.cjs
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { createMemoryCommercialStore } = require('./commercialStore');
const { createCommercialLimits, dayKey, dayStart, hasEditIntent } = require('./commercialLimits');
const { planLimits, priceCatalog, DEFAULT_LIMITS } = require('./commercialPlans');
const { configureImageEditing } = require('./imageEditing');

const U = 'a'.repeat(24);
const EDIT = 'google/gemini-3.1-flash-lite-image';
const T0 = Date.parse('2026-12-11T15:00:00Z'); // 10:00 en Bogotá
function setup(env = {}, now = () => T0) {
  const store = createMemoryCommercialStore({ editModels: [EDIT] });
  return { store, limits: createCommercialLimits({ store, env, now }) };
}

test('día comercial en hora de Colombia (UTC-5)', () => {
  assert.equal(dayKey(Date.parse('2026-12-12T04:59:00Z'), {}), '2026-12-11');
  assert.equal(dayKey(Date.parse('2026-12-12T05:00:00Z'), {}), '2026-12-12');
  assert.equal(dayStart(T0, {}).toISOString(), '2026-12-11T05:00:00.000Z');
});

test('valores por defecto conservadores y configurables por entorno; inválido => 0', () => {
  assert.equal(planLimits('free', {}).messagesDay, DEFAULT_LIMITS.free.messagesDay);
  assert.equal(planLimits('free', {}).photoEditsDay, 0);
  assert.equal(planLimits('plus', { HIGHLANDER_LIMIT_PLUS_MESSAGES_DAY: '7' }).messagesDay, 7);
  assert.equal(planLimits('plus', { HIGHLANDER_LIMIT_PLUS_MESSAGES_DAY: 'abc' }).messagesDay, 0);
  assert.equal(planLimits('desconocido', {}).messagesDay, DEFAULT_LIMITS.free.messagesDay);
});

test('mensajes por día: bloquea al exceder con mensaje en español', async () => {
  const { limits } = setup({ HIGHLANDER_LIMIT_FREE_MESSAGES_DAY: '2' });
  assert.equal((await limits.checkChat({ userId: U, text: 'hola' })).allowed, true);
  assert.equal((await limits.checkChat({ userId: U, text: 'hola' })).allowed, true);
  const d = await limits.checkChat({ userId: U, text: 'hola' });
  assert.equal(d.allowed, false);
  assert.equal(d.reason, 'messages');
  assert.match(d.message, /límite diario de mensajes de tu plan Gratis \(2 por día\)/);
});

test('el contador se reinicia al día siguiente', async () => {
  let t = T0;
  const { limits } = setup({ HIGHLANDER_LIMIT_FREE_MESSAGES_DAY: '1' }, () => t);
  assert.equal((await limits.checkChat({ userId: U })).allowed, true);
  assert.equal((await limits.checkChat({ userId: U })).allowed, false);
  t += 86400000;
  assert.equal((await limits.checkChat({ userId: U })).allowed, true);
});

test('créditos por día usan consumo real (transacciones negativas) del día', async () => {
  const { store, limits } = setup({ HIGHLANDER_LIMIT_FREE_CREDITS_DAY: '10' });
  store.state.transactions.push({ user: U, tokenValue: -9000, createdAt: new Date(T0 - 3600000) });
  store.state.transactions.push({ user: U, tokenValue: -50000, createdAt: new Date(T0 - 86400000) }); // ayer
  assert.equal((await limits.checkChat({ userId: U })).allowed, true);
  store.state.transactions.push({ user: U, tokenValue: -1000, createdAt: new Date(T0) });
  const d = await limits.checkChat({ userId: U });
  assert.equal(d.reason, 'credits');
  assert.match(d.message, /límite diario de créditos/);
});

test('plan pagado activo amplía límites; vencido vuelve a Gratis', async () => {
  const { store, limits } = setup({ HIGHLANDER_LIMIT_FREE_MESSAGES_DAY: '0', HIGHLANDER_LIMIT_PRO_MESSAGES_DAY: '5' });
  assert.equal((await limits.checkChat({ userId: U })).reason, 'messages');
  await store.setEntitlement(U, { plan: 'pro', startsAt: T0 - 1, expiresAt: T0 + 1000 });
  const ok = await limits.checkChat({ userId: U });
  assert.equal(ok.allowed, true);
  assert.equal(ok.plan, 'pro');
  await store.setEntitlement(U, { plan: 'pro', startsAt: T0 - 10, expiresAt: T0 - 1 });
  assert.equal((await limits.resolvePlan(U)), 'free');
});

test('plan manual asignado por admin', async () => {
  const { store, limits } = setup({ HIGHLANDER_LIMIT_MANUAL_MESSAGES_DAY: '1' });
  await store.setEntitlement(U, { plan: 'manual', startsAt: T0 - 1, expiresAt: T0 + 1000, source: 'admin_manual' });
  assert.equal((await limits.checkChat({ userId: U })).plan, 'manual');
  assert.match((await limits.checkChat({ userId: U })).message, /plan Manual/);
});

test('ediciones de foto: Gratis no incluye; Plus limitado por plan y tope global', async () => {
  const body = { files: [{ type: 'image/png' }] };
  const { store, limits } = setup({ HIGHLANDER_IMAGE_EDIT_DAILY_LIMIT: '2' });
  const free = await limits.checkChat({ userId: U, text: 'Edita esta foto y quita el fondo', body });
  assert.equal(free.reason, 'photo_edits');
  assert.match(free.message, /no incluye edición de fotos/);
  // Describir una foto sin intención de editar no se bloquea, pero el editor queda apagado.
  const describe = await limits.checkChat({ userId: U, text: '¿qué ves en la imagen?', body });
  assert.equal(describe.allowed, true);
  assert.equal(describe.photoEditsRemaining, 0);
  await store.setEntitlement(U, { plan: 'plus', startsAt: T0 - 1, expiresAt: T0 + 1e6 });
  let d = await limits.checkChat({ userId: U, text: 'edita la foto', body });
  assert.equal(d.photoEditsRemaining, 2); // min(10 del plan, 2 global)
  store.state.transactions.push({ user: U, tokenType: 'completion', model: EDIT, tokenValue: -10, createdAt: new Date(T0) });
  store.state.transactions.push({ user: U, tokenType: 'completion', model: EDIT, tokenValue: -10, createdAt: new Date(T0) });
  d = await limits.checkChat({ userId: U, text: 'edita la foto', body });
  assert.equal(d.reason, 'photo_edits');
  assert.match(d.message, /\(2 por día\)/);
});

test('imageEditing respeta photoEditsRemaining=0 del middleware', () => {
  const env = { HIGHLANDER_IMAGE_EDITING: 'true', OPENROUTER_KEY: 'x' };
  const cfg = { modelSpecs: { list: [{ name: 'highlander-general', preset: { endpoint: 'HIGHLANDER' } }] } };
  const base = { user: { id: U }, body: { files: [{ type: 'image/png' }] } };
  assert.equal(configureImageEditing({ ...base }, 'HIGHLANDER', 'highlander-general', cfg, env), true);
  assert.equal(configureImageEditing({ ...base, highlanderCommercial: { photoEditsRemaining: 0 } },
    'HIGHLANDER', 'highlander-general', cfg, env), false);
});

test('almacenamiento por usuario: bloquea si uso + subida supera la cuota', async () => {
  const { store, limits } = setup({ HIGHLANDER_LIMIT_FREE_STORAGE_MB: '1' });
  store.state.files.push({ user: U, bytes: 900 * 1024 });
  assert.equal((await limits.checkStorage({ userId: U, incomingBytes: 100 * 1024 })).allowed, true);
  const d = await limits.checkStorage({ userId: U, incomingBytes: 200 * 1024 });
  assert.equal(d.reason, 'storage');
  assert.match(d.message, /Superaste el almacenamiento de tu plan Gratis \(1 MB\)/);
});

test('falla cerrado si el almacén falla; se puede apagar con HIGHLANDER_LIMITS_ENABLED=false', async () => {
  const broken = { getEntitlement: async () => { throw new Error('db'); } };
  const l = createCommercialLimits({ store: broken, env: {}, now: () => T0 });
  const d = await l.checkChat({ userId: U });
  assert.equal(d.reason, 'unavailable');
  assert.match(d.message, /No pudimos verificar tu cupo/);
  assert.equal((await l.checkChat({ userId: 'no-valido' })).allowed, false);
  const off = createCommercialLimits({ store: broken, env: { HIGHLANDER_LIMITS_ENABLED: 'false' } });
  assert.equal((await off.checkChat({ userId: U })).allowed, true);
});

test('intención de edición en español', () => {
  assert.equal(hasEditIntent('Quítale el fondo, por favor'), true);
  assert.equal(hasEditIntent('Añade un sombrero'), true);
  assert.equal(hasEditIntent('describe la imagen'), false);
});

test('resumen del usuario', async () => {
  const { store, limits } = setup();
  store.state.transactions.push({ user: U, tokenValue: -2500, createdAt: new Date(T0) });
  await limits.checkChat({ userId: U });
  const s = await limits.summary(U);
  assert.equal(s.plan, 'free');
  assert.equal(s.usage.messages, 1);
  assert.equal(s.usage.creditsSpent, 3);
});

test('catálogo: precios del catálogo existente, marcados pendientes de aprobación', () => {
  const c = priceCatalog({});
  assert.equal(c.approved, false);
  const plusCO = c.rows.find((r) => r.country === 'CO' && r.plan === 'plus');
  assert.equal(plusCO.gross, 49900);
  assert.equal(plusCO.status, 'pending_owner_approval');
  assert.equal(priceCatalog({ HIGHLANDER_PRICES_APPROVED: 'true' }).rows[0].status, 'approved_by_owner');
});
