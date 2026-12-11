'use strict';
/**
 * HIGHLANDER: servicio de pagos (órdenes, webhooks y acreditación) SIN cobros por defecto.
 * Flujo: checkout crea una orden 'pending' con el monto EXACTO del catálogo del servidor
 * (nunca del cliente) -> la pasarela notifica -> se verifica firma, orden, moneda y monto
 * exacto -> la orden pasa 'pending'->'paid' (compare-and-set) -> se activa el plan y se
 * acreditan los créditos mensuales en el saldo nativo, una sola vez (idempotente).
 */
const crypto = require('node:crypto');
const { planQuote } = require('./planPolicy');
const { PAID_PLANS, PLAN_NAMES, pricesApproved, planLimits, creditUnit, periodMs } = require('./commercialPlans');
const gw = require('./paymentGateways');

const USER_ID = /^[a-f0-9]{24}$/i;
const ORDER_ID = /^hl_[a-f0-9]{32}$/;
const ORDER_TTL_MS = 24 * 3600000;

class PaymentError extends Error {
  constructor(code, status, message) { super(code); this.code = code; this.status = status; this.userMessage = message; }
}
const ERR = {
  payments_disabled: [503, 'Los pagos aún no están activados en HIGHLANDER. No se realizó ningún cobro.'],
  provider_disabled: [503, 'Este medio de pago aún no está activado. No se realizó ningún cobro.'],
  provider_not_configured: [503, 'Este medio de pago aún no está configurado. No se realizó ningún cobro.'],
  live_not_allowed: [503, 'Los cobros reales no están autorizados. No se realizó ningún cobro.'],
  unknown_provider: [400, 'Medio de pago no válido.'],
  prices_pending: [409, 'Los precios están pendientes de aprobación del propietario. No se realizó ningún cobro.'],
  invalid_plan: [400, 'Plan o país no válido.'],
  country_not_supported: [400, 'Este medio de pago no está disponible para el país elegido.'],
  invalid_user: [401, 'Inicia sesión para continuar.'],
  price_not_configured: [503, 'Falta configurar el precio en la pasarela. No se realizó ningún cobro.'],
  gateway_error: [502, 'La pasarela no respondió. No se realizó ningún cobro.'],
};
function fail(code) { const [s, m] = ERR[code] ?? [500, 'Error de pago.']; return new PaymentError(code, s, m); }

function createPaymentService({ store, env = process.env, now = Date.now, fetchImpl = globalThis.fetch,
  newId = () => 'hl_' + crypto.randomUUID().replace(/-/g, '') } = {}) {
  if (!store) throw new Error('payment_store_required');

  function status() {
    return {
      enabled: env.HIGHLANDER_PAYMENTS_ENABLED === 'true',
      pricesApproved: pricesApproved(env),
      providers: gw.PROVIDERS.map((p) => {
        const s = gw.providerState(p, env);
        return { provider: s.provider, enabled: s.enabled, mode: s.mode, reason: s.reason, countries: s.countries };
      }),
    };
  }

  async function createCheckout({ userId, provider, plan, country, baseUrl }) {
    const user = String(userId ?? '');
    if (!USER_ID.test(user)) throw fail('invalid_user');
    if (!gw.PROVIDERS.includes(provider)) throw fail('unknown_provider');
    const state = gw.providerState(provider, env);
    if (!state.enabled) throw fail(state.reason);
    if (!pricesApproved(env)) throw fail('prices_pending');
    if (!PAID_PLANS.includes(plan)) throw fail('invalid_plan');
    if (!gw.SUPPORT[provider].includes(country)) throw fail('country_not_supported');
    let quote;
    try { quote = planQuote(country, plan); } catch { throw fail('invalid_plan'); }
    if (!(quote.gross > 0)) throw fail('invalid_plan');
    const t = now();
    const order = {
      _id: newId(), user, plan, planName: PLAN_NAMES[plan], country, provider, mode: state.mode,
      currency: quote.currency, gross: quote.gross, minorPerUnit: quote.minorPerUnit, cents: gw.toCents(quote),
      status: 'pending', createdAt: t, expiresAt: t + ORDER_TTL_MS, creditsGranted: false,
    };
    if (!ORDER_ID.test(order._id)) throw new Error('invalid_order_id');
    const notify = baseUrl ? new URL('/api/payments/webhooks/' + provider, baseUrl).toString() : undefined;
    let checkoutUrl;
    if (provider === 'wompi') {
      checkoutUrl = gw.wompiCheckoutUrl({ order, quote, publicKey: env.WOMPI_PUBLIC_KEY,
        integritySecret: env.WOMPI_INTEGRITY_SECRET, redirectUrl: baseUrl ? new URL('/c/new', baseUrl).toString() : undefined });
      await store.insertOrder(order);
    } else {
      let request;
      let auth;
      if (provider === 'mercadopago') {
        request = gw.mercadoPagoCheckoutRequest({ order, quote, notificationUrl: notify,
          backUrl: baseUrl ? new URL('/c/new', baseUrl).toString() : undefined });
        auth = env.MERCADOPAGO_ACCESS_TOKEN;
      } else {
        const priceId = env['HIGHLANDER_PADDLE_PRICE_' + plan.toUpperCase() + '_' + country];
        if (!/^pri_[A-Za-z0-9]{10,64}$/.test(priceId ?? '')) throw fail('price_not_configured');
        request = gw.paddleCheckoutRequest({ order, priceId, live: state.mode === 'live' });
        auth = env.PADDLE_API_KEY;
      }
      await store.insertOrder(order);
      let res;
      try {
        res = await fetchImpl(request.url, {
          method: request.method, redirect: 'error', signal: AbortSignal.timeout(15000),
          headers: { Authorization: 'Bearer ' + auth, 'Content-Type': 'application/json',
            'X-Idempotency-Key': order._id },
          body: JSON.stringify(request.body),
        });
      } catch { throw fail('gateway_error'); }
      if (!res?.ok) throw fail('gateway_error');
      const data = await res.json().catch(() => null);
      checkoutUrl = provider === 'mercadopago'
        ? (state.mode === 'live' ? data?.init_point : data?.sandbox_init_point)
        : data?.data?.checkout?.url;
      if (typeof checkoutUrl !== 'string' || !/^https:\/\//.test(checkoutUrl)) throw fail('gateway_error');
    }
    return { orderId: order._id, provider, mode: state.mode, currency: order.currency, amount: order.gross,
      minorPerUnit: order.minorPerUnit, checkoutUrl };
  }

  /** Activa plan y créditos de una orden pagada. Idempotente. */
  async function fulfill(order) {
    const t = now();
    await store.applyEntitlement(order.user, { plan: order.plan, orderId: order._id, now: t, periodMs: periodMs(env) });
    const credits = planLimits(order.plan, env).monthlyCredits * creditUnit(env);
    if (credits > 0 && await store.claimCreditGrant(order._id)) {
      await store.grantCredits(order.user, credits, { orderId: order._id, plan: order.plan });
    }
    return { plan: order.plan, creditsGranted: credits };
  }

  /** confirmation = {orderId, paymentId, currency, cents, live} verificada por el adaptador. */
  async function confirm(provider, confirmation) {
    if (!confirmation) return { status: 200, result: 'ignored' };
    const { orderId, paymentId, currency, cents, live } = confirmation;
    if (!ORDER_ID.test(orderId ?? '')) return { status: 200, result: 'ignored_unknown_order' };
    const order = await store.getOrder(orderId);
    if (!order || order.provider !== provider) return { status: 200, result: 'ignored_unknown_order' };
    const mode = gw.providerState(provider, env).mode;
    if (live != null && live !== (mode === 'live')) {
      await store.logPaymentEvent({ provider, paymentId, orderId, result: 'rejected_mode' });
      return { status: 200, result: 'rejected_mode' };
    }
    if (currency !== order.currency || cents !== order.cents) {
      await store.logPaymentEvent({ provider, paymentId, orderId, result: 'rejected_amount' });
      return { status: 200, result: 'rejected_amount' };
    }
    if (order.status === 'pending') {
      const ok = await store.markOrderPaid(orderId, paymentId, now());
      if (!ok) {
        const again = await store.getOrder(orderId);
        if (again?.status !== 'paid' || again.paymentId !== paymentId) return { status: 200, result: 'conflict' };
      }
    } else if (order.status !== 'paid' || order.paymentId !== paymentId) {
      await store.logPaymentEvent({ provider, paymentId, orderId, result: 'rejected_duplicate_payment' });
      return { status: 200, result: 'rejected_duplicate_payment' };
    }
    const done = await fulfill(order);
    await store.logPaymentEvent({ provider, paymentId, orderId, result: 'fulfilled' });
    return { status: 200, result: 'fulfilled', ...done };
  }

  /** req-like: {headers, query, rawBody(Buffer)} */
  async function handleWebhook(provider, { headers, query, rawBody }) {
    const state = gw.providerState(provider, env);
    if (!state.enabled) return { status: 503, result: state.reason };
    if (!Buffer.isBuffer(rawBody) || rawBody.length > 256 * 1024) return { status: 400, result: 'invalid_body' };
    let event;
    try { event = JSON.parse(rawBody.toString('utf8')); } catch { return { status: 400, result: 'invalid_json' }; }
    if (provider === 'paddle') {
      if (!gw.verifyPaddle({ headers, rawBody, secret: env.PADDLE_WEBHOOK_SECRET, now: now() })) return { status: 401, result: 'bad_signature' };
      return confirm(provider, gw.paddleConfirmation(event));
    }
    if (provider === 'wompi') {
      if (!gw.verifyWompi({ event, headers, secret: env.WOMPI_EVENTS_SECRET })) return { status: 401, result: 'bad_signature' };
      return confirm(provider, gw.wompiConfirmation(event));
    }
    if (provider === 'mercadopago') {
      if (!gw.verifyMercadoPago({ headers, query, secret: env.MERCADOPAGO_WEBHOOK_SECRET, now: now() })) return { status: 401, result: 'bad_signature' };
      const type = query?.type ?? event?.type;
      if (type !== 'payment') return { status: 200, result: 'ignored' };
      const id = query['data.id'];
      if (!/^\d{1,20}$/.test(id)) return { status: 200, result: 'ignored' };
      // Fuente de verdad: consulta del pago (solo con el proveedor habilitado).
      let payment;
      try {
        const res = await fetchImpl('https://api.mercadopago.com/v1/payments/' + id, {
          method: 'GET', redirect: 'error', signal: AbortSignal.timeout(15000),
          headers: { Authorization: 'Bearer ' + env.MERCADOPAGO_ACCESS_TOKEN, Accept: 'application/json' },
        });
        if (!res?.ok) return { status: 502, result: 'lookup_failed' };
        payment = await res.json();
      } catch { return { status: 502, result: 'lookup_failed' }; }
      if (String(payment?.id) !== id) return { status: 200, result: 'ignored' };
      return confirm(provider, gw.mercadoPagoConfirmation(payment));
    }
    return { status: 404, result: 'unknown_provider' };
  }

  return { status, createCheckout, handleWebhook, confirm, fulfill };
}

module.exports = { createPaymentService, PaymentError, ORDER_ID };
