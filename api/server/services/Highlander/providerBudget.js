'use strict';
/**
 * HIGHLANDER: reserva atómica de presupuesto ANTES de cada llamada HTTP a un proveedor de IA.
 *
 * - Se instala sobre globalThis.fetch (el SDK de OpenAI que usa LibreChat para groq/OpenRouter
 *   lo toma de ahí al crear cada cliente). Cada intento HTTP, incluidos los reintentos del SDK,
 *   pasa por aquí y reserva por separado.
 * - Reserva el costo MÁXIMO estimado con $inc condicional en Mongo
 *   (gastado + reservado + monto ≤ tope). Si no cabe o la base falla → se bloquea (falla cerrado).
 * - Al terminar liquida con el costo real (campo usage de la respuesta: cost USD o tokens × tarifa).
 * - Error, cancelación, corte o respuesta sin usage: NUNCA se devuelve automáticamente. Queda
 *   cobrado el máximo reservado y se registra «pendiente de conciliación» (visible en el panel)
 *   hasta verificar el consumo real con el proveedor.
 * - Presupuestos: global de plataforma diario/mensual (TODO: chat, imágenes, videos, agentes
 *   COMMAND/CITY/CODE y reintentos), global diario/mensual de TODOS los gratuitos juntos y,
 *   si está activa, la prueba IA de STAGING (total). Todo en micro-USD. Tope 0 = bloqueado.
 */
const { AsyncLocalStorage } = require('node:async_hooks');

const COLLECTION = 'highlander_spend_budgets_v1';
const RECONCILIATION_COLLECTION = 'highlander_spend_reconciliation_v1';
const PROVIDER_HOSTS = Object.freeze(['api.groq.com', 'openrouter.ai', 'generativelanguage.googleapis.com',
  'api.openai.com', 'api.anthropic.com', 'api.muapi.ai']);
/** USD por millón de tokens (= micro-USD por token). Tarifa oficial vigente; desconocido → techo. */
const DEFAULT_RATES = Object.freeze({
  'openai/gpt-oss-20b': { prompt: 0.17, completion: 0.36 },
  'openai/gpt-oss-120b': { prompt: 0.33, completion: 0.71 },
  'openrouter/free': { prompt: 0, completion: 0 },
});
const CEILING_RATE = Object.freeze({ prompt: 1, completion: 2 });
const DEFAULT_MAX_OUTPUT = 4096;
const UNKNOWN_BODY_RESERVE_MICRO = 20000; // 0,02 USD por llamada sin cuerpo legible.
/** Reservas fijas para operaciones que no se cobran por tokens (configurables, en USD). */
const MEDIA_RESERVE_USD = Object.freeze({ images: 0.05, videos: 1 });
const STAGING_MAX_USD = 0.2;

const context = new AsyncLocalStorage();
const runWithContext = (ctx, fn) => context.run(ctx, fn);

/** Marca en el contexto del mensaje que una llamada se bloqueó ANTES de salir al proveedor. */
function markBlocked() {
  const ctx = context.getStore();
  if (ctx && typeof ctx === 'object') ctx.providerBlocked = true;
}
/** Marca que al menos una llamada SÍ salió hacia el proveedor (puede haber costo real). */
function markReached() {
  const ctx = context.getStore();
  if (ctx && typeof ctx === 'object') ctx.providerReached = true;
}
/**
 * ¿Se permite el descuento NATIVO de LibreChat (spendTokens) en este contexto?
 * No, solo cuando el mensaje fue bloqueado antes del proveedor y ninguna llamada llegó a salir:
 * en ese caso LibreChat descontaría una estimación de tokens que nadie consumió.
 * Si alguna llamada salió (o no hay contexto HIGHLANDER), se descuenta como siempre.
 */
function nativeSpendAllowed() {
  const ctx = context.getStore();
  return !(ctx && ctx.providerBlocked === true && ctx.providerReached !== true);
}
/** Envuelve spendTokens/spendStructuredTokens del módulo de modelos (una sola vez). */
function wrapSpendMethods(db) {
  if (!db || db.__highlanderSpendWrapped) return false;
  for (const name of ['spendTokens', 'spendStructuredTokens']) {
    const original = db[name];
    if (typeof original !== 'function') continue;
    db[name] = async function highlanderSpend(...args) {
      if (!nativeSpendAllowed()) return undefined; // bloqueado antes del proveedor: no descontar nada
      return original.apply(this, args);
    };
  }
  Object.defineProperty(db, '__highlanderSpendWrapped', { value: true });
  return true;
}

function usdToMicro(usd) { return Math.round(Number(usd) * 1e6); }

function stagingCapMicro(env) {
  const n = Number(env.HIGHLANDER_STAGING_AI_BUDGET_USD);
  return Number.isFinite(n) && n > 0 && n <= STAGING_MAX_USD ? usdToMicro(n) : null;
}

function colombiaDay(nowMs) {
  return new Date(nowMs - 5 * 3600000).toISOString().slice(0, 10);
}

/**
 * Presupuestos que aplican a una llamada. null = configuración inválida → bloquear.
 * settings.freeBudget en micro-USD (editable en el panel); 0 = sin presupuesto = bloqueado.
 */
function budgetsFor({ env, settings, ctx, nowMs }) {
  const list = [];
  if (env.HIGHLANDER_STAGING_AI_TEST === 'true') {
    const cap = stagingCapMicro(env);
    if (cap === null) return null;
    list.push({ id: 'staging-ai:' + (env.HIGHLANDER_STAGING_AI_BUDGET_ID || 'default'), cap });
  }
  const g = settings?.global;
  if (!g) return null;
  const day = colombiaDay(nowMs);
  list.push({ id: 'platform-day:' + day, cap: g.platformDayMicroUsd });
  list.push({ id: 'platform-month:' + day.slice(0, 7), cap: g.platformMonthMicroUsd });
  const plan = ctx?.plan ?? 'free';
  if (plan === 'free') {
    const free = settings?.freeBudget;
    if (!free) return null;
    list.push({ id: 'free-day:' + day, cap: free.dayMicroUsd });
    list.push({ id: 'free-month:' + day.slice(0, 7), cap: free.monthMicroUsd });
  }
  return list;
}

function rateFor(model, env) {
  let extra = {};
  try { extra = env.HIGHLANDER_PROVIDER_RATES ? JSON.parse(env.HIGHLANDER_PROVIDER_RATES) : {}; } catch { extra = {}; }
  const r = extra[model] ?? DEFAULT_RATES[model];
  return r && Number.isFinite(r.prompt) && Number.isFinite(r.completion) ? r : null;
}

/** Prepara el cuerpo (fija max_tokens si falta) y devuelve el máximo a reservar. */
function prepareCall(url, body, env = process.env) {
  const media = new URL(url).pathname.match(/\/(images|videos)(\/|$)/)?.[1];
  if (media) {
    const usd = Number(env['HIGHLANDER_PROVIDER_' + media.toUpperCase() + '_RESERVE_USD']);
    return { body, maxMicro: usdToMicro(usd > 0 ? usd : MEDIA_RESERVE_USD[media]), model: null };
  }
  if (typeof body !== 'string') return { body, maxMicro: UNKNOWN_BODY_RESERVE_MICRO, model: null };
  let json;
  try { json = JSON.parse(body); } catch { return { body, maxMicro: UNKNOWN_BODY_RESERVE_MICRO, model: null }; }
  const model = typeof json.model === 'string' ? json.model : null;
  const maxDefault = Number(env.HIGHLANDER_PROVIDER_MAX_OUTPUT_TOKENS) > 0
    ? Math.floor(Number(env.HIGHLANDER_PROVIDER_MAX_OUTPUT_TOKENS)) : DEFAULT_MAX_OUTPUT;
  let out = Number(json.max_completion_tokens ?? json.max_tokens);
  let nextBody = body;
  if (/\/chat\/completions$/.test(new URL(url).pathname) && !(out > 0)) {
    json.max_tokens = maxDefault;
    out = maxDefault;
    nextBody = JSON.stringify(json);
  }
  if (!(out > 0)) out = maxDefault;
  const promptTokens = Math.ceil(body.length / 2); // techo: ≥ 1 token cada 2 caracteres.
  // Reservar SIEMPRE a tarifa techo: el modelo final puede diferir del pedido (enrutadores).
  const maxMicro = Math.ceil(promptTokens * CEILING_RATE.prompt + out * CEILING_RATE.completion);
  return { body: nextBody, maxMicro, model };
}

/** Lee usage (último) del texto final de la respuesta (JSON o SSE). */
function parseUsage(text) {
  const last = (re) => { let m, v = null; while ((m = re.exec(text))) v = Number(m[1]); return v; };
  const prompt = last(/"prompt_tokens"\s*:\s*(\d+)/g);
  const completion = last(/"completion_tokens"\s*:\s*(\d+)/g);
  const cost = last(/"cost"\s*:\s*([0-9]+(?:\.[0-9]+)?(?:e-?[0-9]+)?)/g);
  if (prompt == null || completion == null) return cost == null ? null : { cost };
  return { prompt, completion, cost };
}

function actualMicro(usage, model, maxMicro, env) {
  if (usage && Number.isFinite(usage.cost)) return Math.min(maxMicro, Math.ceil(usage.cost * 1e6 - 1e-6));
  const rate = model && rateFor(model, env);
  if (!usage || usage.prompt == null || !rate) return maxMicro;
  return Math.min(maxMicro, Math.ceil(usage.prompt * rate.prompt + usage.completion * rate.completion));
}

function createMemoryBudgetStore() {
  const docs = new Map();
  return {
    docs,
    async reserve(id, cap, amount) {
      const d = docs.get(id) ?? { spent: 0, reserved: 0 };
      if (!Number.isSafeInteger(cap) || d.spent + d.reserved + amount > cap) return false;
      d.reserved += amount;
      docs.set(id, d);
      return true;
    },
    async settle(id, reserved, actual) {
      const d = docs.get(id);
      d.reserved -= reserved;
      d.spent += actual;
    },
    async read(id) { return { ...(docs.get(id) ?? { spent: 0, reserved: 0 }) }; },
    pending: [],
    async logPending(entry) { this.pending.push(entry); },
  };
}

function createMongoBudgetStore(getDb) {
  const col = () => {
    const db = getDb();
    if (!db) throw new Error('budget_store_unavailable');
    return db.collection(COLLECTION);
  };
  return {
    async reserve(id, cap, amount) {
      if (!Number.isSafeInteger(cap) || cap <= 0) return false;
      await col().updateOne({ _id: id }, { $setOnInsert: { spent: 0, reserved: 0, createdAt: new Date() } }, { upsert: true });
      const r = await col().updateOne(
        { _id: id, $expr: { $lte: [{ $add: ['$spent', '$reserved', amount] }, cap] } },
        { $inc: { reserved: amount }, $set: { cap, updatedAt: new Date() } },
      );
      return r.modifiedCount === 1;
    },
    async settle(id, reserved, actual) {
      await col().updateOne({ _id: id }, { $inc: { reserved: -reserved, spent: actual }, $set: { updatedAt: new Date() } });
    },
    async read(id) {
      const d = await col().findOne({ _id: id });
      return { spent: d?.spent ?? 0, reserved: d?.reserved ?? 0 };
    },
    async logPending(entry) {
      await getDb().collection(RECONCILIATION_COLLECTION).insertOne({ ...entry, at: new Date() });
    },
  };
}

/** Reserva en todos los presupuestos; si uno falla, devuelve lo reservado. */
async function reserveAll(store, budgets, amount) {
  const done = [];
  try {
    for (const b of budgets) {
      if (!(await store.reserve(b.id, b.cap, amount))) throw new Error('budget_exhausted');
      done.push(b);
    }
    return done;
  } catch (error) {
    await Promise.all(done.map((b) => store.settle(b.id, amount, 0).catch(() => {})));
    return null;
  }
}

function settleAll(store, budgets, reserved, actual) {
  return Promise.all(budgets.map((b) => store.settle(b.id, reserved, actual).catch(() => {})));
}

function blockedResponse(message = 'HIGHLANDER: tope de gasto alcanzado o no verificable.') {
  return new Response(JSON.stringify({ error: { message, type: 'highlander_budget' } }), {
    status: 402, headers: { 'content-type': 'application/json', 'x-should-retry': 'false' },
  });
}

function providerUrl(input) {
  try {
    const u = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input?.url);
    return PROVIDER_HOSTS.includes(u.hostname) ? u.href : null;
  } catch { return null; }
}

/**
 * Envuelve una función fetch. deps: { store, getSettings, env, now }.
 */
function guardFetch(baseFetch, deps) {
  const { store, getSettings, env = process.env, now = Date.now } = deps;
  return async function highlanderFetch(input, init = {}) {
    const url = providerUrl(input);
    const method = String(init.method ?? input?.method ?? 'GET').toUpperCase();
    if (!url || method === 'GET' || method === 'HEAD') return baseFetch(input, init);
    let budgets;
    let call;
    try {
      const settings = await getSettings();
      budgets = budgetsFor({ env, settings, ctx: context.getStore(), nowMs: now() });
      call = prepareCall(url, init.body ?? null, env);
    } catch { budgets = null; }
    if (!budgets) { markBlocked(); return blockedResponse(); }
    const reserved = await reserveAll(store, budgets, call.maxMicro);
    if (!reserved) { markBlocked(); return blockedResponse(); }
    // Cupo diario de mensajes: se descuenta (una sola vez por mensaje, atómico) solo cuando la
    // llamada va a salir hacia el proveedor. Si no hay cupo, el proveedor NO se llama y la reserva
    // se libera completa (costo real 0, sin conciliación pendiente).
    const ctx = context.getStore();
    if (ctx && typeof ctx.claimMessage === 'function') {
      let ok = false;
      try { ok = (await ctx.claimMessage()) === true; } catch { ok = false; }
      if (!ok) {
        await settleAll(store, reserved, call.maxMicro, 0);
        markBlocked();
        return blockedResponse('HIGHLANDER: límite diario de mensajes alcanzado.');
      }
    }
    let settled = false;
    const finish = (usage, reason) => {
      if (settled) return;
      settled = true;
      const cost = actualMicro(usage, call.model, call.maxMicro, env);
      settleAll(store, reserved, call.maxMicro, cost);
      if (!usage) {
        store.logPending({
          status: 'pendiente_conciliacion', reason, host: new URL(url).hostname, path: new URL(url).pathname,
          model: call.model, reservedMicroUsd: call.maxMicro, chargedMicroUsd: cost,
          plan: context.getStore()?.plan ?? null, budgets: reserved.map((b) => b.id),
        }).catch(() => {});
      }
    };
    let res;
    markReached();
    try {
      res = await baseFetch(input, call.body === init.body ? init : { ...init, body: call.body });
    } catch (error) {
      finish(null, 'error_de_red');
      throw error;
    }
    if (!res.body) {
      finish(null, res.ok ? 'respuesta_sin_cuerpo' : 'http_' + res.status);
      return res;
    }
    const decoder = new TextDecoder();
    let tail = '';
    const reasonFor = (cut) => (res.ok ? cut : 'http_' + res.status);
    const tap = new TransformStream({
      transform(chunk, controller) {
        tail = (tail + decoder.decode(chunk, { stream: true })).slice(-16384);
        controller.enqueue(chunk);
      },
      flush() { finish(parseUsage(tail), reasonFor('sin_usage')); },
    });
    const reader = res.body.pipeThrough(tap).getReader();
    const wrapped = new ReadableStream({
      async pull(controller) {
        const r = await reader.read().catch((e) => { finish(parseUsage(tail), reasonFor('corte')); throw e; });
        if (r.done) controller.close(); else controller.enqueue(r.value);
      },
      cancel(reason) { finish(parseUsage(tail), reasonFor('cancelada')); return reader.cancel(reason).catch(() => {}); },
    });
    return new Response(wrapped, { status: res.status, statusText: res.statusText, headers: res.headers });
  };
}

/**
 * Tarifas para el descuento NATIVO de créditos (endpointTokenConfig de LibreChat) iguales a las
 * del presupuesto atómico: así el saldo del usuario baja lo mismo que registra el presupuesto.
 * Solo para endpoints que declaran tokenConfig en librechat.yaml (groq/OpenRouter); se conserva
 * `context` del yaml y las tarifas del presupuesto (DEFAULT_RATES + HIGHLANDER_PROVIDER_RATES) ganan.
 */
function endpointTokenConfigFor(yamlTokenConfig, env = process.env) {
  if (!yamlTokenConfig || typeof yamlTokenConfig !== 'object') return undefined;
  const out = {};
  for (const [model, v] of Object.entries(yamlTokenConfig)) {
    if (v && typeof v === 'object') out[model] = { ...v };
  }
  let extra = {};
  try { extra = env.HIGHLANDER_PROVIDER_RATES ? JSON.parse(env.HIGHLANDER_PROVIDER_RATES) : {}; } catch { extra = {}; }
  for (const model of new Set([...Object.keys(DEFAULT_RATES), ...Object.keys(extra || {})])) {
    const r = rateFor(model, env);
    if (r) out[model] = { ...(out[model] || {}), prompt: r.prompt, completion: r.completion };
  }
  return out;
}

let installed = false;
function providerBudgetInstalled() { return installed; }
/** Se llama una vez al arrancar el servidor. Desactivable solo con HIGHLANDER_PROVIDER_BUDGET_ENABLED=false. */
function installProviderBudget(env = process.env) {
  if (installed || env.HIGHLANDER_PROVIDER_BUDGET_ENABLED === 'false') return false;
  // eslint-disable-next-line global-require
  const mongoose = require('mongoose');
  const store = createMongoBudgetStore(() => mongoose.connection?.db);
  const getSettings = async () => {
    // eslint-disable-next-line global-require
    const { spendControl } = require('~/server/routes/admin/highlander-adminStore');
    return spendControl.getSettings();
  };
  globalThis.fetch = guardFetch(globalThis.fetch.bind(globalThis), { store, getSettings, env });
  // Un mensaje bloqueado antes del proveedor no descuenta nada del saldo nativo.
  // eslint-disable-next-line global-require
  wrapSpendMethods(require('~/models'));
  installed = true;
  return true;
}

module.exports = {
  COLLECTION, RECONCILIATION_COLLECTION, DEFAULT_RATES, CEILING_RATE, runWithContext, budgetsFor, prepareCall, parseUsage,
  actualMicro, createMemoryBudgetStore, createMongoBudgetStore, reserveAll, guardFetch,
  installProviderBudget, stagingCapMicro, colombiaDay, providerBudgetInstalled, endpointTokenConfigFor,
  nativeSpendAllowed, wrapSpendMethods,
};
