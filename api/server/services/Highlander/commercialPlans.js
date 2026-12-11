'use strict';
/**
 * HIGHLANDER: catálogo comercial y límites por plan (fuente única del servidor).
 * - Precios: se reutiliza el catálogo existente de planPolicy.js (mismo que muestra
 *   client/src/components/Nav/HighlanderPlans.tsx). Son PRECIOS PROPUESTOS, pendientes
 *   de aprobación del propietario: ningún cobro se crea si HIGHLANDER_PRICES_APPROVED !== 'true'.
 * - Créditos: se usa el saldo nativo de LibreChat (Balance.tokenCredits), donde
 *   1.000.000 tokenCredits = 1 USD de costo de proveedor. 1 crédito HIGHLANDER equivale
 *   por defecto a 1.000 tokenCredits (0,001 USD); configurable con HIGHLANDER_CREDIT_TOKEN_CREDITS.
 * - Límites: valores por defecto conservadores, configurables por variables de entorno
 *   HIGHLANDER_LIMIT_<PLAN>_<CLAVE> (ej. HIGHLANDER_LIMIT_FREE_MESSAGES_DAY=10).
 * Sin E/S, sin dependencias npm.
 */
const { planQuote } = require('./planPolicy');

const PAID_PLANS = Object.freeze(['basic', 'plus', 'pro', 'business']);
const PLANS = Object.freeze(['free', ...PAID_PLANS, 'manual']);
const COUNTRIES = Object.freeze(['CO', 'MX', 'ES']);
const PLAN_NAMES = Object.freeze({
  free: 'Gratis', basic: 'Básico', plus: 'Plus', pro: 'Pro', business: 'Business', manual: 'Manual',
});

// Conservadores a propósito. credits = créditos HIGHLANDER por día (no tokenCredits).
// photoEditsDay se limita además por HIGHLANDER_IMAGE_EDIT_DAILY_LIMIT (imageEditQuota.js).
// monthlyCredits: créditos que se acreditan al confirmar un pago; 0 hasta que el propietario los fije.
const DEFAULT_LIMITS = Object.freeze({
  free: Object.freeze({ messagesDay: 25, creditsDay: 50, photoEditsDay: 0, storageMb: 50, monthlyCredits: 0 }),
  basic: Object.freeze({ messagesDay: 150, creditsDay: 300, photoEditsDay: 3, storageMb: 500, monthlyCredits: 0 }),
  plus: Object.freeze({ messagesDay: 400, creditsDay: 1000, photoEditsDay: 10, storageMb: 2048, monthlyCredits: 0 }),
  pro: Object.freeze({ messagesDay: 1000, creditsDay: 3000, photoEditsDay: 25, storageMb: 10240, monthlyCredits: 0 }),
  business: Object.freeze({ messagesDay: 2500, creditsDay: 8000, photoEditsDay: 50, storageMb: 25600, monthlyCredits: 0 }),
  manual: Object.freeze({ messagesDay: 150, creditsDay: 300, photoEditsDay: 3, storageMb: 500, monthlyCredits: 0 }),
});
const ENV_KEYS = Object.freeze({
  messagesDay: 'MESSAGES_DAY', creditsDay: 'CREDITS_DAY', photoEditsDay: 'PHOTO_EDITS_DAY',
  storageMb: 'STORAGE_MB', monthlyCredits: 'MONTHLY_CREDITS',
});
const MAX_VALUE = 1_000_000_000;

function intFromEnv(raw, fallback) {
  if (raw == null || raw === '') return fallback;
  const n = Number(raw);
  // Valor inválido => 0 (falla cerrado: bloquea en lugar de abrir sin límite).
  if (!Number.isSafeInteger(n) || n < 0) return 0;
  return Math.min(n, MAX_VALUE);
}

function normalizePlan(plan) {
  return PLANS.includes(plan) ? plan : 'free';
}

function planLimits(plan, env = process.env) {
  const p = normalizePlan(plan);
  const base = DEFAULT_LIMITS[p];
  const out = {};
  for (const [k, suffix] of Object.entries(ENV_KEYS)) {
    out[k] = intFromEnv(env['HIGHLANDER_LIMIT_' + p.toUpperCase() + '_' + suffix], base[k]);
  }
  return Object.freeze(out);
}

function creditUnit(env = process.env) {
  const n = intFromEnv(env.HIGHLANDER_CREDIT_TOKEN_CREDITS, 1000);
  return n > 0 ? n : 1000;
}

function pricesApproved(env = process.env) {
  return env.HIGHLANDER_PRICES_APPROVED === 'true';
}

/** Catálogo de precios para mostrar, SIEMPRE marcado como pendiente si no está aprobado. */
function priceCatalog(env = process.env) {
  const approved = pricesApproved(env);
  const rows = [];
  for (const country of COUNTRIES) {
    for (const plan of ['free', ...PAID_PLANS]) {
      const q = planQuote(country, plan);
      rows.push({ ...q, name: PLAN_NAMES[plan], status: approved ? 'approved_by_owner' : 'pending_owner_approval' });
    }
  }
  return { approved, rows };
}

function periodMs(env = process.env) {
  const days = intFromEnv(env.HIGHLANDER_PLAN_PERIOD_DAYS, 30);
  return Math.max(1, Math.min(days, 366)) * 86400000;
}

module.exports = {
  PLANS, PAID_PLANS, COUNTRIES, PLAN_NAMES, DEFAULT_LIMITS,
  normalizePlan, planLimits, creditUnit, pricesApproved, priceCatalog, periodMs, intFromEnv,
};
