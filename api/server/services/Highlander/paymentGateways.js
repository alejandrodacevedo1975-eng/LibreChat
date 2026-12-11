'use strict';
/**
 * HIGHLANDER: adaptadores de pasarelas de pago PREPARADOS, sin cobros.
 * - Mercado Pago (Colombia COP / México MXN), Paddle (Billing), Wompi (Colombia COP).
 * - Todo APAGADO por defecto: HIGHLANDER_PAYMENTS_ENABLED=false y cada proveedor
 *   HIGHLANDER_PAY_<PROV>_ENABLED=false. Modo sandbox por defecto: *_LIVE=false.
 *   Para modo real hacen falta *_LIVE=true Y HIGHLANDER_PAYMENTS_ALLOW_LIVE=true.
 * - Este módulo NO hace llamadas de red al importarse. Las únicas funciones con red
 *   reciben fetchImpl inyectado y solo se usan si el proveedor está habilitado.
 * - Las firmas se verifican en tiempo constante. Los montos se comparan en enteros exactos.
 */
const crypto = require('node:crypto');

const PROVIDERS = Object.freeze(['mercadopago', 'paddle', 'wompi']);
const SUPPORT = Object.freeze({
  mercadopago: Object.freeze(['CO', 'MX']),
  wompi: Object.freeze(['CO']),
  paddle: Object.freeze(['CO', 'MX', 'ES']),
});
const ENV = Object.freeze({
  mercadopago: { flag: 'HIGHLANDER_PAY_MERCADOPAGO_ENABLED', live: 'HIGHLANDER_PAY_MERCADOPAGO_LIVE',
    secrets: ['MERCADOPAGO_ACCESS_TOKEN', 'MERCADOPAGO_WEBHOOK_SECRET'] },
  paddle: { flag: 'HIGHLANDER_PAY_PADDLE_ENABLED', live: 'HIGHLANDER_PAY_PADDLE_LIVE',
    secrets: ['PADDLE_API_KEY', 'PADDLE_WEBHOOK_SECRET'] },
  wompi: { flag: 'HIGHLANDER_PAY_WOMPI_ENABLED', live: 'HIGHLANDER_PAY_WOMPI_LIVE',
    secrets: ['WOMPI_PUBLIC_KEY', 'WOMPI_INTEGRITY_SECRET', 'WOMPI_EVENTS_SECRET'] },
});

function nonEmpty(v) { return typeof v === 'string' && v.trim().length > 0 && !/[\r\n]/.test(v); }

function providerState(provider, env = process.env) {
  if (!PROVIDERS.includes(provider)) return { provider, enabled: false, reason: 'unknown_provider' };
  const e = ENV[provider];
  const global = env.HIGHLANDER_PAYMENTS_ENABLED === 'true';
  const flag = env[e.flag] === 'true';
  const liveRequested = env[e.live] === 'true';
  const live = liveRequested && env.HIGHLANDER_PAYMENTS_ALLOW_LIVE === 'true';
  const configured = e.secrets.every((k) => nonEmpty(env[k]));
  let reason = null;
  if (!global) reason = 'payments_disabled';
  else if (!flag) reason = 'provider_disabled';
  else if (liveRequested && !live) reason = 'live_not_allowed';
  else if (!configured) reason = 'provider_not_configured';
  return { provider, enabled: reason === null, mode: live ? 'live' : 'sandbox', reason, configured, countries: SUPPORT[provider] };
}

function safeEqualHex(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || !/^[0-9a-f]+$/i.test(a) || !/^[0-9a-f]+$/i.test(b)) return false;
  const x = Buffer.from(a.toLowerCase(), 'hex');
  const y = Buffer.from(b.toLowerCase(), 'hex');
  return x.length === y.length && x.length > 0 && crypto.timingSafeEqual(x, y);
}

function header(headers, name) {
  if (!headers) return undefined;
  const v = headers[name] ?? headers[name.toLowerCase()];
  return Array.isArray(v) ? v[0] : v;
}

/* ---------- Montos exactos ---------- */
// planQuote da gross en "minor" del catálogo: COP minorPerUnit=1 (pesos), MXN/EUR 100 (centavos).
function toCents(quote) {
  // Centavos ISO-4217 (2 decimales para COP, MXN y EUR).
  return quote.gross * (100 / quote.minorPerUnit);
}
function decimalToCents(value) {
  // Acepta number o string decimal con hasta 2 decimales; rechaza lo demás.
  const s = typeof value === 'number' ? String(value) : value;
  if (typeof s !== 'string' || !/^\d{1,12}(\.\d{1,2})?$/.test(s)) return null;
  const [int, frac = ''] = s.split('.');
  return Number(int) * 100 + Number((frac + '00').slice(0, 2));
}

/* ---------- Mercado Pago ---------- */
function verifyMercadoPago({ headers, query, secret, now = Date.now(), toleranceMs = 15 * 60000 }) {
  const sig = header(headers, 'x-signature');
  const requestId = header(headers, 'x-request-id');
  let dataId = query?.['data.id'];
  if (!nonEmpty(secret) || typeof sig !== 'string' || typeof dataId !== 'string' || !nonEmpty(requestId)) return false;
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(dataId)) return false;
  if (/[A-Z]/.test(dataId)) dataId = dataId.toLowerCase();
  const parts = Object.fromEntries(sig.split(',').map((p) => p.trim().split('=').map((s) => s.trim())));
  const ts = parts.ts;
  if (!/^\d{10,13}$/.test(ts ?? '')) return false;
  const tsMs = ts.length === 13 ? Number(ts) : Number(ts) * 1000;
  if (Math.abs(now - tsMs) > toleranceMs) return false;
  const manifest = `id:${dataId};request-id:${requestId};ts:${ts};`;
  const expected = crypto.createHmac('sha256', secret).update(manifest).digest('hex');
  return safeEqualHex(expected, parts.v1);
}

/** Petición preparada (no enviada) para crear la preferencia de Checkout Pro. */
function mercadoPagoCheckoutRequest({ order, quote, notificationUrl, backUrl }) {
  return {
    method: 'POST',
    url: 'https://api.mercadopago.com/checkout/preferences',
    body: {
      items: [{ id: order.plan, title: 'HIGHLANDER ' + order.planName, quantity: 1,
        currency_id: quote.currency, unit_price: toCents(quote) / 100 }],
      external_reference: order._id,
      notification_url: notificationUrl,
      back_urls: backUrl ? { success: backUrl, failure: backUrl, pending: backUrl } : undefined,
      metadata: { highlander_order: order._id },
    },
  };
}

/** Interpreta el pago consultado (GET /v1/payments/{id}) — fuente de verdad. */
function mercadoPagoConfirmation(payment) {
  if (!payment || payment.status !== 'approved') return null;
  const cents = decimalToCents(payment.transaction_amount);
  if (cents == null || typeof payment.external_reference !== 'string') return null;
  return { orderId: payment.external_reference, paymentId: 'mp:' + String(payment.id),
    currency: payment.currency_id, cents, live: payment.live_mode === true };
}

/* ---------- Paddle Billing ---------- */
function verifyPaddle({ headers, rawBody, secret, now = Date.now(), toleranceSec = 300 }) {
  const sig = header(headers, 'paddle-signature');
  if (!nonEmpty(secret) || typeof sig !== 'string' || !Buffer.isBuffer(rawBody)) return false;
  let ts = null;
  const h1 = [];
  for (const part of sig.split(';')) {
    const [k, v] = part.split('=');
    if (k === 'ts') ts = v;
    else if (k === 'h1' && v) h1.push(v);
  }
  if (!/^\d{1,12}$/.test(ts ?? '') || !h1.length) return false;
  if (Math.abs(Math.floor(now / 1000) - Number(ts)) > toleranceSec) return false;
  const expected = crypto.createHmac('sha256', secret)
    .update(Buffer.concat([Buffer.from(ts + ':'), rawBody])).digest('hex');
  return h1.some((v) => safeEqualHex(expected, v));
}

function paddleCheckoutRequest({ order, priceId, live }) {
  return {
    method: 'POST',
    url: (live ? 'https://api.paddle.com' : 'https://sandbox-api.paddle.com') + '/transactions',
    body: { items: [{ price_id: priceId, quantity: 1 }], custom_data: { highlander_order: order._id } },
  };
}

function paddleConfirmation(event) {
  if (event?.event_type !== 'transaction.completed') return null;
  const d = event.data;
  const orderId = d?.custom_data?.highlander_order;
  const total = d?.details?.totals?.grand_total;
  if (typeof orderId !== 'string' || typeof total !== 'string' || !/^\d{1,14}$/.test(total)) return null;
  if (!['completed', 'paid'].includes(d.status)) return null;
  return { orderId, paymentId: 'paddle:' + String(d.id), currency: d.currency_code, cents: Number(total), live: null };
}

/* ---------- Wompi ---------- */
function pathValue(obj, path) {
  return path.split('.').reduce((o, k) => (o == null ? undefined : o[k]), obj);
}
function verifyWompi({ event, headers, secret }) {
  const sig = event?.signature;
  if (!nonEmpty(secret) || !Array.isArray(sig?.properties) || sig.properties.length > 20 ||
      !Number.isSafeInteger(event?.timestamp)) return false;
  let concat = '';
  for (const p of sig.properties) {
    if (typeof p !== 'string' || !/^[A-Za-z0-9_.]{1,80}$/.test(p)) return false;
    const v = pathValue(event.data, p);
    if (v == null || typeof v === 'object') return false;
    concat += String(v);
  }
  const expected = crypto.createHash('sha256').update(concat + event.timestamp + secret).digest('hex');
  const given = header(headers, 'x-event-checksum') ?? sig.checksum;
  if (sig.checksum != null && header(headers, 'x-event-checksum') != null &&
      String(sig.checksum).toLowerCase() !== String(header(headers, 'x-event-checksum')).toLowerCase()) return false;
  return safeEqualHex(expected, String(given ?? ''));
}

/** URL de Web Checkout con firma de integridad (cálculo local, sin red). */
function wompiCheckoutUrl({ order, quote, publicKey, integritySecret, redirectUrl }) {
  const cents = toCents(quote);
  const signature = crypto.createHash('sha256')
    .update(order._id + cents + quote.currency + integritySecret).digest('hex');
  const u = new URL('https://checkout.wompi.co/p/');
  u.searchParams.set('public-key', publicKey);
  u.searchParams.set('currency', quote.currency);
  u.searchParams.set('amount-in-cents', String(cents));
  u.searchParams.set('reference', order._id);
  u.searchParams.set('signature:integrity', signature);
  if (redirectUrl) u.searchParams.set('redirect-url', redirectUrl);
  return u.toString();
}

function wompiConfirmation(event) {
  if (event?.event !== 'transaction.updated') return null;
  const t = event.data?.transaction;
  if (!t || t.status !== 'APPROVED' || typeof t.reference !== 'string' || !Number.isSafeInteger(t.amount_in_cents)) return null;
  return { orderId: t.reference, paymentId: 'wompi:' + String(t.id), currency: t.currency,
    cents: t.amount_in_cents, live: event.environment === 'prod' };
}

module.exports = {
  PROVIDERS, SUPPORT, providerState, safeEqualHex, toCents, decimalToCents,
  verifyMercadoPago, mercadoPagoCheckoutRequest, mercadoPagoConfirmation,
  verifyPaddle, paddleCheckoutRequest, paddleConfirmation,
  verifyWompi, wompiCheckoutUrl, wompiConfirmation,
};
