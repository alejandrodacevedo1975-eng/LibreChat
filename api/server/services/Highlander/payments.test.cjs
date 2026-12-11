'use strict';
// «real local sin IA, sin red»: node --test api/server/services/Highlander/payments.test.cjs
// Ninguna prueba contacta pasarelas: fetch se sustituye por funciones locales.
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { test } = require('node:test');
const gw = require('./paymentGateways');
const { createPaymentService } = require('./paymentService');
const { createMemoryCommercialStore } = require('./commercialStore');

const U = 'b'.repeat(24);
const NOW = 1_765_000_000_000;
const SECRETS = {
  MERCADOPAGO_ACCESS_TOKEN: 'TEST-token', MERCADOPAGO_WEBHOOK_SECRET: 'mp-secret',
  PADDLE_API_KEY: 'pdl_sdbx_key', PADDLE_WEBHOOK_SECRET: 'pdl_ntfset_secret',
  WOMPI_PUBLIC_KEY: 'pub_test_x', WOMPI_INTEGRITY_SECRET: 'test_integrity_x', WOMPI_EVENTS_SECRET: 'test_events_x',
};
const ON = {
  ...SECRETS, HIGHLANDER_PAYMENTS_ENABLED: 'true', HIGHLANDER_PRICES_APPROVED: 'true',
  HIGHLANDER_PAY_MERCADOPAGO_ENABLED: 'true', HIGHLANDER_PAY_PADDLE_ENABLED: 'true', HIGHLANDER_PAY_WOMPI_ENABLED: 'true',
  HIGHLANDER_PADDLE_PRICE_PLUS_CO: 'pri_01abcdefghijk', HIGHLANDER_LIMIT_PLUS_MONTHLY_CREDITS: '5000',
};
let seq = 0;
const newId = () => 'hl_' + (++seq).toString(16).padStart(32, '0');
function svc(env, fetchImpl = async () => { throw new Error('red prohibida en pruebas'); }) {
  const store = createMemoryCommercialStore();
  return { store, payments: createPaymentService({ store, env, now: () => NOW, fetchImpl, newId }) };
}
const json = (b) => Buffer.from(JSON.stringify(b));

test('todo APAGADO por defecto: sin variables no hay checkout ni webhooks', async () => {
  const { payments } = svc({ ...SECRETS });
  const s = payments.status();
  assert.equal(s.enabled, false);
  assert.equal(s.pricesApproved, false);
  assert.ok(s.providers.every((p) => !p.enabled && p.mode === 'sandbox'));
  await assert.rejects(payments.createCheckout({ userId: U, provider: 'wompi', plan: 'plus', country: 'CO' }),
    (e) => e.code === 'payments_disabled' && /No se realizó ningún cobro/.test(e.userMessage));
  const r = await payments.handleWebhook('wompi', { headers: {}, rawBody: json({}) });
  assert.equal(r.status, 503);
});

test('LIVE exige doble autorización; precios exigen aprobación del propietario', async () => {
  assert.equal(gw.providerState('wompi', { ...ON, HIGHLANDER_PAY_WOMPI_LIVE: 'true' }).reason, 'live_not_allowed');
  assert.equal(gw.providerState('wompi', { ...ON, HIGHLANDER_PAY_WOMPI_LIVE: 'true', HIGHLANDER_PAYMENTS_ALLOW_LIVE: 'true' }).mode, 'live');
  assert.equal(gw.providerState('wompi', { ...ON, WOMPI_EVENTS_SECRET: '' }).reason, 'provider_not_configured');
  const { payments } = svc({ ...ON, HIGHLANDER_PRICES_APPROVED: 'false' });
  await assert.rejects(payments.createCheckout({ userId: U, provider: 'wompi', plan: 'plus', country: 'CO' }),
    (e) => e.code === 'prices_pending');
});

test('Wompi: checkout local con firma de integridad y monto exacto del catálogo', async () => {
  const { payments, store } = svc(ON);
  const r = await payments.createCheckout({ userId: U, provider: 'wompi', plan: 'plus', country: 'CO', baseUrl: 'https://staging.example' });
  const u = new URL(r.checkoutUrl);
  assert.equal(u.searchParams.get('amount-in-cents'), '4990000');
  assert.equal(u.searchParams.get('currency'), 'COP');
  const expected = crypto.createHash('sha256').update(r.orderId + '4990000COP' + SECRETS.WOMPI_INTEGRITY_SECRET).digest('hex');
  assert.equal(u.searchParams.get('signature:integrity'), expected);
  assert.equal((await store.getOrder(r.orderId)).status, 'pending');
  await assert.rejects(payments.createCheckout({ userId: U, provider: 'wompi', plan: 'plus', country: 'MX' }),
    (e) => e.code === 'country_not_supported');
  await assert.rejects(payments.createCheckout({ userId: U, provider: 'wompi', plan: 'free', country: 'CO' }),
    (e) => e.code === 'invalid_plan');
});

function wompiEvent(orderId, cents, status = 'APPROVED', secret = SECRETS.WOMPI_EVENTS_SECRET) {
  const transaction = { id: '1234-1610641025-49201', status, amount_in_cents: cents, reference: orderId, currency: 'COP' };
  const timestamp = 1530291411;
  const checksum = crypto.createHash('sha256')
    .update(transaction.id + status + cents + timestamp + secret).digest('hex');
  return { event: 'transaction.updated', data: { transaction }, environment: 'test',
    signature: { properties: ['transaction.id', 'transaction.status', 'transaction.amount_in_cents'], checksum }, timestamp };
}

test('Wompi webhook: firma, monto exacto, acredita plan y créditos una sola vez', async () => {
  const { payments, store } = svc(ON);
  const { orderId } = await payments.createCheckout({ userId: U, provider: 'wompi', plan: 'plus', country: 'CO' });
  // firma inválida
  const bad = wompiEvent(orderId, 4990000, 'APPROVED', 'otro');
  assert.equal((await payments.handleWebhook('wompi', { headers: {}, rawBody: json(bad) })).status, 401);
  // monto distinto => rechazado, no acredita
  const wrong = await payments.handleWebhook('wompi', { headers: {}, rawBody: json(wompiEvent(orderId, 4989900)) });
  assert.equal(wrong.result, 'rejected_amount');
  assert.equal(await store.getEntitlement(U), null);
  // correcto
  const ok = await payments.handleWebhook('wompi', { headers: {}, rawBody: json(wompiEvent(orderId, 4990000)) });
  assert.equal(ok.result, 'fulfilled');
  const ent = await store.getEntitlement(U);
  assert.equal(ent.plan, 'plus');
  assert.equal(ent.expiresAt, NOW + 30 * 86400000);
  assert.equal(store.state.balances.get(U), 5000 * 1000);
  // reintento idéntico => sin doble crédito ni doble periodo
  const again = await payments.handleWebhook('wompi', { headers: {}, rawBody: json(wompiEvent(orderId, 4990000)) });
  assert.equal(again.result, 'fulfilled');
  assert.equal(store.state.balances.get(U), 5000 * 1000);
  assert.equal((await store.getEntitlement(U)).expiresAt, NOW + 30 * 86400000);
  // transacción rechazada (DECLINED) => se ignora
  const declined = await payments.handleWebhook('wompi', { headers: {}, rawBody: json(wompiEvent(orderId, 4990000, 'DECLINED')) });
  assert.equal(declined.result, 'ignored');
});

test('Wompi: header X-Event-Checksum debe coincidir con el cuerpo', () => {
  const e = wompiEvent('hl_' + '0'.repeat(32), 100);
  assert.equal(gw.verifyWompi({ event: e, headers: { 'x-event-checksum': e.signature.checksum.toUpperCase() }, secret: SECRETS.WOMPI_EVENTS_SECRET }), true);
  assert.equal(gw.verifyWompi({ event: e, headers: { 'x-event-checksum': 'ab'.repeat(32) }, secret: SECRETS.WOMPI_EVENTS_SECRET }), false);
});

function paddleSig(body, ts = Math.floor(NOW / 1000), secret = SECRETS.PADDLE_WEBHOOK_SECRET) {
  const h1 = crypto.createHmac('sha256', secret).update(ts + ':' + body).digest('hex');
  return `ts=${ts};h1=${h1}`;
}

test('Paddle: checkout sandbox (fetch simulado) y webhook con cuerpo crudo firmado', async () => {
  const calls = [];
  const fakeFetch = async (url, init) => {
    calls.push({ url, body: JSON.parse(init.body) });
    return { ok: true, json: async () => ({ data: { checkout: { url: 'https://sandbox-checkout.paddle.test/x' } } }) };
  };
  const { payments, store } = svc(ON, fakeFetch);
  const r = await payments.createCheckout({ userId: U, provider: 'paddle', plan: 'plus', country: 'CO' });
  assert.equal(calls[0].url, 'https://sandbox-api.paddle.com/transactions');
  assert.equal(calls[0].body.items[0].price_id, 'pri_01abcdefghijk');
  const event = { event_type: 'transaction.completed', data: { id: 'txn_1', status: 'completed', currency_code: 'COP',
    custom_data: { highlander_order: r.orderId }, details: { totals: { grand_total: '4990000' } } } };
  const raw = JSON.stringify(event);
  // cuerpo alterado (re-serializado con espacios) => firma inválida
  const tampered = JSON.stringify(event, null, 1);
  assert.equal((await payments.handleWebhook('paddle', { headers: { 'paddle-signature': paddleSig(raw) }, rawBody: Buffer.from(tampered) })).status, 401);
  // firma vieja (> 5 min)
  assert.equal((await payments.handleWebhook('paddle', { headers: { 'paddle-signature': paddleSig(raw, Math.floor(NOW / 1000) - 600) }, rawBody: Buffer.from(raw) })).status, 401);
  const ok = await payments.handleWebhook('paddle', { headers: { 'paddle-signature': paddleSig(raw) }, rawBody: Buffer.from(raw) });
  assert.equal(ok.result, 'fulfilled');
  assert.equal((await store.getEntitlement(U)).plan, 'plus');
  // otro pago distinto para la misma orden => rechazado
  const event2 = { ...event, data: { ...event.data, id: 'txn_2' } };
  const raw2 = JSON.stringify(event2);
  const dup = await payments.handleWebhook('paddle', { headers: { 'paddle-signature': paddleSig(raw2) }, rawBody: Buffer.from(raw2) });
  assert.equal(dup.result, 'rejected_duplicate_payment');
  assert.equal(store.state.balances.get(U), 5000 * 1000);
});

test('Paddle: sin price id configurado no crea checkout', async () => {
  const { payments } = svc(ON, async () => assert.fail('no debe llamar'));
  await assert.rejects(payments.createCheckout({ userId: U, provider: 'paddle', plan: 'pro', country: 'CO' }),
    (e) => e.code === 'price_not_configured');
});

function mpHeaders(dataId, requestId = 'req-1', ts = String(NOW), secret = SECRETS.MERCADOPAGO_WEBHOOK_SECRET) {
  const v1 = crypto.createHmac('sha256', secret).update(`id:${dataId.toLowerCase()};request-id:${requestId};ts:${ts};`).digest('hex');
  return { 'x-signature': `ts=${ts},v1=${v1}`, 'x-request-id': requestId };
}

test('Mercado Pago México: firma x-signature, consulta del pago (simulada) y monto exacto MXN', async () => {
  let order;
  const fakeFetch = async (url, init) => {
    if (url.endsWith('/checkout/preferences')) {
      const b = JSON.parse(init.body);
      assert.equal(b.items[0].unit_price, 249);
      assert.equal(b.items[0].currency_id, 'MXN');
      return { ok: true, json: async () => ({ sandbox_init_point: 'https://sandbox.mercadopago.test/p', init_point: 'https://live.invalid' }) };
    }
    assert.equal(url, 'https://api.mercadopago.com/v1/payments/987654');
    return { ok: true, json: async () => ({ id: 987654, status: 'approved', external_reference: order,
      transaction_amount: 249, currency_id: 'MXN', live_mode: false }) };
  };
  const { payments, store } = svc({ ...ON, HIGHLANDER_LIMIT_PLUS_MONTHLY_CREDITS: '0' }, fakeFetch);
  const r = await payments.createCheckout({ userId: U, provider: 'mercadopago', plan: 'plus', country: 'MX' });
  assert.equal(r.checkoutUrl, 'https://sandbox.mercadopago.test/p');
  order = r.orderId;
  const body = json({ type: 'payment', data: { id: '987654' } });
  const bad = await payments.handleWebhook('mercadopago', { headers: mpHeaders('987654', 'req-1', String(NOW), 'x'), query: { 'data.id': '987654', type: 'payment' }, rawBody: body });
  assert.equal(bad.status, 401);
  const ok = await payments.handleWebhook('mercadopago', { headers: mpHeaders('987654'), query: { 'data.id': '987654', type: 'payment' }, rawBody: body });
  assert.equal(ok.result, 'fulfilled');
  assert.equal((await store.getEntitlement(U)).plan, 'plus');
  assert.equal(store.state.balances.get(U), undefined); // créditos mensuales en 0 => no acredita
});

test('Mercado Pago: pago live contra orden sandbox se rechaza; monto con decimales exactos', async () => {
  assert.equal(gw.decimalToCents('249.5'), 24950);
  assert.equal(gw.decimalToCents(49900), 4990000);
  assert.equal(gw.decimalToCents('1.234'), null);
  const c = gw.mercadoPagoConfirmation({ id: 1, status: 'approved', external_reference: 'x', transaction_amount: 10, currency_id: 'COP', live_mode: true });
  assert.equal(c.live, true);
  const { payments, store } = svc(ON);
  await store.insertOrder({ _id: 'hl_' + 'f'.repeat(32), user: U, plan: 'plus', provider: 'mercadopago', currency: 'COP', cents: 4990000, status: 'pending' });
  const r = await payments.confirm('mercadopago', { orderId: 'hl_' + 'f'.repeat(32), paymentId: 'mp:1', currency: 'COP', cents: 4990000, live: true });
  assert.equal(r.result, 'rejected_mode');
});

test('Mercado Pago: firma con ts vencido se rechaza', () => {
  const h = mpHeaders('123', 'r', String(NOW - 3600000));
  assert.equal(gw.verifyMercadoPago({ headers: h, query: { 'data.id': '123' }, secret: SECRETS.MERCADOPAGO_WEBHOOK_SECRET, now: NOW }), false);
  const ok = mpHeaders('123', 'r');
  assert.equal(gw.verifyMercadoPago({ headers: ok, query: { 'data.id': '123' }, secret: SECRETS.MERCADOPAGO_WEBHOOK_SECRET, now: NOW }), true);
});
