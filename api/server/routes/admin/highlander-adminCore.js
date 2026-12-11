/**
 * HIGHLANDER ADMIN-GASTOS: lógica pura del panel administrativo.
 * Sin red, sin base de datos, sin dependencias npm (probado con `node --test`).
 * - Ajustes de gasto: topes globales y por plan en micro-USD, interruptor de corte
 *   («kill switch»), tarifas de referencia por modo comercial y tasa COP/USD manual.
 * - Gasto 0 por defecto: sin ajustes guardados el corte está ACTIVO y todos los topes en 0.
 * - Registro de actividad administrativa con el mismo contrato que securityEvents
 *   (evento congelado, tipos cerrados, sin cabeceras/IP/prompts/credenciales).
 * - Agregación de uso/costos a partir de los snapshots existentes (usageMonitor,
 *   providerCostRuntime) y de operaciones del financeLedger (vía financeReport).
 */
const { quoteMicroUsd } = require('../../services/Highlander/guardFinance');
const { summarizeUserCosts } = require('../../services/Highlander/financeReport');

// Mismos planes que services/Highlander/commercialPlans.js (COMERCIAL), incluido «manual».
const PLANS = Object.freeze(['free', 'basic', 'plus', 'pro', 'business', 'manual']);
const PLAN_LABELS = Object.freeze({
  free: 'Gratis', basic: 'Básico', plus: 'Plus', pro: 'Pro', business: 'Business', manual: 'Manual', sin_dato: 'Sin dato de plan',
});
// Nombres comerciales: nunca se muestran al cliente los modelos/proveedores reales.
// Debe coincidir con ROUTES de services/Highlander/coreRouter.js (ver informe).
const MODES = Object.freeze({
  rapido: 'HIGHLANDER Rápido', pro: 'HIGHLANDER Pro', visual: 'HIGHLANDER Visual', otro: 'Otros motores',
});
const MODEL_TO_MODE = Object.freeze({
  'openai/gpt-oss-20b': 'rapido', 'openai/gpt-oss-120b': 'pro', 'openrouter/free': 'visual',
});
const MAX_MICRO_USD = 100000 * 1000000; // 100.000 USD: techo de cordura para un tope.
const MAX_DAILY_REQUESTS = 100000;
const MAX_RATE = 1000 * 1000000; // micro-USD por millón de tokens (1.000 USD/M).
const RESUME_CONFIRMATION = 'REANUDAR GASTO';

function modeOf(model) {
  return typeof model === 'string' && Object.hasOwn(MODEL_TO_MODE, model) ? MODEL_TO_MODE[model] : 'otro';
}

const OPERATIONS = Object.freeze(['photo_edit', 'demo_image', 'demo_video']);
const MAX_OPERATION_CREDITS = 100000;
const envMicro = (env, name) => {
  const n = Number(env?.[name]);
  return Number.isFinite(n) && n >= 0 && n <= 1000 ? Math.round(n * 1e6) : 0;
};
const envCredits = (env, name) => {
  const n = Number(env?.[name]);
  return Number.isSafeInteger(n) && n >= 0 && n <= MAX_OPERATION_CREDITS ? n : 0;
};

/**
 * Presupuesto global de TODOS los usuarios gratuitos juntos y créditos por operación de pago.
 * Las variables de entorno solo dan el valor inicial; el panel los edita (Mongo + auditoría).
 * 0 = sin presupuesto / costo sin definir = BLOQUEADO.
 */
function commercialDefaults(env = process.env) {
  return {
    freeBudget: {
      dayMicroUsd: envMicro(env, 'HIGHLANDER_FREE_BUDGET_DAY_USD'),
      monthMicroUsd: envMicro(env, 'HIGHLANDER_FREE_BUDGET_MONTH_USD'),
    },
    operationCredits: {
      photo_edit: envCredits(env, 'HIGHLANDER_CREDITS_PHOTO_EDIT'),
      demo_image: envCredits(env, 'HIGHLANDER_CREDITS_DEMO_IMAGE'),
      demo_video: envCredits(env, 'HIGHLANDER_CREDITS_DEMO_VIDEO'),
    },
  };
}

function defaultSettings() {
  const plans = {};
  for (const plan of PLANS) plans[plan] = { userDayMicroUsd: 0, userMonthMicroUsd: 0, dailyRequests: 0 };
  const tariffs = {};
  for (const mode of Object.keys(MODES)) tariffs[mode] = null;
  return {
    version: 0,
    killSwitch: { active: true, reason: 'Gasto 0 por defecto (sin ajustes guardados)', changedAt: null, changedBy: null },
    global: { platformDayMicroUsd: 0, platformMonthMicroUsd: 0 },
    plans, tariffs, copPerUsd: null, updatedAt: null, updatedBy: null,
    ...commercialDefaults(),
  };
}

const isInt = (n, max) => Number.isSafeInteger(n) && n >= 0 && n <= max;
const clone = (v) => JSON.parse(JSON.stringify(v));

/** Normaliza ajustes leídos del almacén; cualquier dato inválido vuelve al valor seguro (0 / corte activo). */
function normalizeSettings(raw) {
  const base = defaultSettings();
  if (!raw || typeof raw !== 'object') return base;
  const out = clone(base);
  out.version = isInt(raw.version, Number.MAX_SAFE_INTEGER) ? raw.version : 0;
  const ks = raw.killSwitch;
  out.killSwitch = {
    active: ks?.active === false ? false : true,
    reason: cleanText(ks?.reason) ?? (ks?.active === false ? null : base.killSwitch.reason),
    changedAt: typeof ks?.changedAt === 'string' ? ks.changedAt : null,
    changedBy: isId(ks?.changedBy) ? ks.changedBy : null,
  };
  for (const k of Object.keys(base.global)) {
    if (isInt(raw.global?.[k], MAX_MICRO_USD)) out.global[k] = raw.global[k];
  }
  for (const plan of PLANS) {
    for (const k of Object.keys(base.plans[plan])) {
      const max = k === 'dailyRequests' ? MAX_DAILY_REQUESTS : MAX_MICRO_USD;
      if (isInt(raw.plans?.[plan]?.[k], max)) out.plans[plan][k] = raw.plans[plan][k];
    }
  }
  for (const mode of Object.keys(MODES)) {
    const t = raw.tariffs?.[mode];
    if (t && isInt(t.inputPerMTokMicroUsd, MAX_RATE) && isInt(t.outputPerMTokMicroUsd, MAX_RATE)) {
      out.tariffs[mode] = { inputPerMTokMicroUsd: t.inputPerMTokMicroUsd, outputPerMTokMicroUsd: t.outputPerMTokMicroUsd };
    }
  }
  if (Number.isSafeInteger(raw.copPerUsd) && raw.copPerUsd >= 1 && raw.copPerUsd <= 100000) out.copPerUsd = raw.copPerUsd;
  for (const k of Object.keys(base.freeBudget)) {
    if (isInt(raw.freeBudget?.[k], MAX_MICRO_USD)) out.freeBudget[k] = raw.freeBudget[k];
  }
  for (const k of OPERATIONS) {
    if (isInt(raw.operationCredits?.[k], MAX_OPERATION_CREDITS)) out.operationCredits[k] = raw.operationCredits[k];
  }
  out.updatedAt = typeof raw.updatedAt === 'string' ? raw.updatedAt : null;
  out.updatedBy = isId(raw.updatedBy) ? raw.updatedBy : null;
  return out;
}

function invalid(code) {
  const error = new Error(code);
  error.code = code;
  return error;
}

/**
 * Aplica un cambio de topes/tarifas/tasa. Solo claves conocidas; números enteros acotados.
 * Devuelve { next, changes, raises } donde raises indica si algún tope sube (requiere operador).
 */
function applyLimitsPatch(current, patch, { actor, now = new Date() } = {}) {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) throw invalid('admin_invalid_patch');
  const allowedTop = new Set(['global', 'plans', 'tariffs', 'copPerUsd', 'freeBudget', 'operationCredits']);
  for (const key of Object.keys(patch)) if (!allowedTop.has(key)) throw invalid('admin_invalid_patch');
  const next = clone(normalizeSettings(current));
  const changes = [];
  let raises = false;
  const set = (path, before, after) => {
    if (before === after || JSON.stringify(before) === JSON.stringify(after)) return;
    changes.push({ path, before, after });
  };
  if (patch.global !== undefined) {
    if (!patch.global || typeof patch.global !== 'object') throw invalid('admin_invalid_patch');
    for (const [k, v] of Object.entries(patch.global)) {
      if (!Object.hasOwn(next.global, k) || !isInt(v, MAX_MICRO_USD)) throw invalid('admin_invalid_limit');
      if (v > next.global[k]) raises = true;
      set('global.' + k, next.global[k], v);
      next.global[k] = v;
    }
  }
  if (patch.plans !== undefined) {
    if (!patch.plans || typeof patch.plans !== 'object') throw invalid('admin_invalid_patch');
    for (const [plan, values] of Object.entries(patch.plans)) {
      if (!PLANS.includes(plan) || !values || typeof values !== 'object') throw invalid('admin_invalid_plan');
      for (const [k, v] of Object.entries(values)) {
        const max = k === 'dailyRequests' ? MAX_DAILY_REQUESTS : MAX_MICRO_USD;
        if (!Object.hasOwn(next.plans[plan], k) || !isInt(v, max)) throw invalid('admin_invalid_limit');
        if (v > next.plans[plan][k]) raises = true;
        set('plans.' + plan + '.' + k, next.plans[plan][k], v);
        next.plans[plan][k] = v;
      }
    }
  }
  if (patch.tariffs !== undefined) {
    if (!patch.tariffs || typeof patch.tariffs !== 'object') throw invalid('admin_invalid_patch');
    for (const [mode, t] of Object.entries(patch.tariffs)) {
      if (!Object.hasOwn(MODES, mode)) throw invalid('admin_invalid_mode');
      const value = t === null ? null : t;
      if (value !== null && (typeof value !== 'object' || Object.keys(value).some((k) =>
        !['inputPerMTokMicroUsd', 'outputPerMTokMicroUsd'].includes(k)) ||
        !isInt(value.inputPerMTokMicroUsd, MAX_RATE) || !isInt(value.outputPerMTokMicroUsd, MAX_RATE))) {
        throw invalid('admin_invalid_tariff');
      }
      const clean = value && { inputPerMTokMicroUsd: value.inputPerMTokMicroUsd, outputPerMTokMicroUsd: value.outputPerMTokMicroUsd };
      set('tariffs.' + mode, next.tariffs[mode], clean);
      next.tariffs[mode] = clean;
    }
  }
  if (patch.freeBudget !== undefined) {
    if (!patch.freeBudget || typeof patch.freeBudget !== 'object') throw invalid('admin_invalid_patch');
    for (const [k, v] of Object.entries(patch.freeBudget)) {
      if (!Object.hasOwn(next.freeBudget, k) || !isInt(v, MAX_MICRO_USD)) throw invalid('admin_invalid_limit');
      if (v > next.freeBudget[k]) raises = true;
      set('freeBudget.' + k, next.freeBudget[k], v);
      next.freeBudget[k] = v;
    }
  }
  if (patch.operationCredits !== undefined) {
    if (!patch.operationCredits || typeof patch.operationCredits !== 'object') throw invalid('admin_invalid_patch');
    for (const [k, v] of Object.entries(patch.operationCredits)) {
      if (!OPERATIONS.includes(k) || !isInt(v, MAX_OPERATION_CREDITS)) throw invalid('admin_invalid_limit');
      // Cambiar un costo cambia lo que paga el cliente: siempre requiere operador.
      if (v !== next.operationCredits[k]) raises = true;
      set('operationCredits.' + k, next.operationCredits[k], v);
      next.operationCredits[k] = v;
    }
  }
  if (patch.copPerUsd !== undefined) {
    const v = patch.copPerUsd;
    if (v !== null && !(Number.isSafeInteger(v) && v >= 1 && v <= 100000)) throw invalid('admin_invalid_fx');
    set('copPerUsd', next.copPerUsd, v);
    next.copPerUsd = v;
  }
  if (changes.length) {
    next.updatedAt = now.toISOString();
    next.updatedBy = isId(actor) ? actor : null;
  }
  return { next, changes, raises };
}

/**
 * Cambia el interruptor de corte. Activar (bloquear gasto) lo puede hacer cualquier ADMIN;
 * desactivar (reanudar gasto) exige operador y la frase exacta de confirmación.
 */
function applyKillSwitch(current, { active, reason, confirm, operator, actor, now = new Date() }) {
  if (typeof active !== 'boolean') throw invalid('admin_invalid_patch');
  const next = clone(normalizeSettings(current));
  if (!active) {
    if (!operator) throw invalid('admin_operator_required');
    if (confirm !== RESUME_CONFIRMATION) throw invalid('admin_confirmation_required');
  }
  const changed = next.killSwitch.active !== active;
  next.killSwitch = {
    active, reason: cleanText(reason) ?? (active ? 'Corte manual de gasto' : null),
    changedAt: now.toISOString(), changedBy: isId(actor) ? actor : null,
  };
  return { next, changed };
}

/** Topes en el formato que espera financeLedger.reserve({ caps }). */
function capsFor(settings, plan) {
  const s = normalizeSettings(settings);
  if (!PLANS.includes(plan)) return null;
  return {
    userDay: s.plans[plan].userDayMicroUsd, userMonth: s.plans[plan].userMonthMicroUsd,
    platformDay: s.global.platformDayMicroUsd, platformMonth: s.global.platformMonthMicroUsd,
  };
}

/** Puerta de gasto previa a cualquier reserva/llamada de pago. Falla cerrada. */
function spendDecision(settings, env = {}, { plan, quoteMicroUsd: quote } = {}) {
  if (env.HIGHLANDER_SPEND_KILL_SWITCH === 'true') return { allowed: false, reason: 'kill_switch_env' };
  const s = normalizeSettings(settings);
  if (s.killSwitch.active) return { allowed: false, reason: 'kill_switch' };
  const caps = capsFor(s, plan);
  if (!caps) return { allowed: false, reason: 'unknown_plan' };
  if (!Number.isSafeInteger(quote) || quote < 0) return { allowed: false, reason: 'invalid_quote' };
  for (const [k, v] of Object.entries(caps)) if (quote > v) return { allowed: false, reason: 'cap_' + k, caps };
  return { allowed: true, caps };
}

// ---------- Registro de actividad administrativa ----------
const ADMIN_EVENT_TYPES = Object.freeze([
  'admin_access', 'admin_access_denied', 'admin_limits_changed', 'admin_change_denied',
  'admin_kill_switch_on', 'admin_kill_switch_off', 'admin_export',
]);
const EVENT_LABELS = Object.freeze({
  admin_access: 'Acceso al panel', admin_access_denied: 'Acceso denegado',
  admin_limits_changed: 'Cambio de límites', admin_change_denied: 'Cambio rechazado',
  admin_kill_switch_on: 'Corte de gasto ACTIVADO', admin_kill_switch_off: 'Corte de gasto DESACTIVADO',
  admin_export: 'Exportación CSV',
});
const METHODS = new Set(['GET', 'POST', 'PUT', 'PATCH', 'DELETE']);
function isId(v) { return typeof v === 'string' && /^[a-f0-9]{24}$/i.test(v); }
function cleanText(v) {
  if (typeof v !== 'string') return null;
  const t = v.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 200);
  return t || null;
}
function cleanValue(v) {
  if (v === null || typeof v === 'boolean' || (Number.isSafeInteger(v))) return v;
  if (v && typeof v === 'object' && !Array.isArray(v)) {
    const o = {};
    for (const [k, x] of Object.entries(v)) if (/^[a-zA-Z]{1,40}$/.test(k) && Number.isSafeInteger(x)) o[k] = x;
    return o;
  }
  return null;
}

/** Evento congelado. Solo IDs internos de administrador (24 hex), nunca correo/IP/cabeceras. */
function buildAdminEvent({ type, actor, method, details = {}, now = new Date() }) {
  if (!ADMIN_EVENT_TYPES.includes(type)) return null;
  const event = { component: 'highlander_admin', type, at: now.toISOString() };
  if (METHODS.has(method)) event.method = method;
  if (isId(actor)) event.actor = actor.toLowerCase();
  const d = {};
  if (Array.isArray(details.changes)) {
    d.changes = details.changes.slice(0, 50).filter((c) => typeof c?.path === 'string' &&
      /^[a-zA-Z.]{1,80}$/.test(c.path)).map((c) => ({ path: c.path, before: cleanValue(c.before), after: cleanValue(c.after) }));
  }
  const reason = cleanText(details.reason);
  if (reason) d.reason = reason;
  if (['usage', 'activity'].includes(details.export)) d.export = details.export;
  if (Number.isSafeInteger(details.status)) d.status = details.status;
  if (typeof details.code === 'string' && /^[a-z_]{1,60}$/.test(details.code)) d.code = details.code;
  if (Object.keys(d).length) event.details = Object.freeze(d);
  return Object.freeze(event);
}

function createRing(max = 500) {
  const items = [];
  return {
    push(e) { if (!e) return; items.push(e); if (items.length > max) items.splice(0, items.length - max); },
    list() { return items.slice(); },
  };
}

/** Evita inundar el registro con el sondeo del panel: 1 «admin_access» por actor cada 10 min. */
function createAccessThrottle(windowMs = 10 * 60 * 1000, maxActors = 1000) {
  const seen = new Map();
  return (actor, nowMs = Date.now()) => {
    const last = seen.get(actor);
    if (last != null && nowMs - last < windowMs) return false;
    if (seen.size >= maxActors) seen.clear();
    seen.set(actor, nowMs);
    return true;
  };
}

function parseQuery(q = {}) {
  const out = { limit: 200 };
  if (typeof q.type === 'string' && ADMIN_EVENT_TYPES.includes(q.type)) out.type = q.type;
  if (isId(q.actor)) out.actor = q.actor.toLowerCase();
  const day = (v) => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null);
  if (day(q.from)) out.from = q.from + 'T00:00:00.000Z';
  if (day(q.to)) out.to = q.to + 'T23:59:59.999Z';
  const n = Number(q.limit);
  if (Number.isInteger(n) && n >= 1 && n <= 1000) out.limit = n;
  return out;
}

function filterEvents(events, query) {
  return events.filter((e) => (!query.type || e.type === query.type) &&
    (!query.actor || e.actor === query.actor) &&
    (!query.from || e.at >= query.from) && (!query.to || e.at <= query.to))
    .sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0)).slice(0, query.limit);
}

// ---------- Uso y costos ----------
function toCop(microUsd, copPerUsd) {
  if (!Number.isSafeInteger(microUsd) || !Number.isSafeInteger(copPerUsd)) return null;
  return Math.round((microUsd * copPerUsd) / 1000000);
}
const sum = (a, b) => Math.min(Number.MAX_SAFE_INTEGER, a + (Number.isSafeInteger(b) ? b : 0));

/**
 * @param usageSnapshot  usageMonitor.snapshot() o null (monitor apagado)
 * @param costSnapshot   providerCostMonitor.snapshot() o null
 * @param ledgerOps      operaciones del financeLedger (solo lectura) o null
 * @param planOf         (userId) => plan | undefined  (lo debe proveer COMERCIAL)
 */
function aggregateUsage({ usageSnapshot, costSnapshot, ledgerOps, transactions, planOf = () => undefined, settings }) {
  const s = normalizeSettings(settings);
  const notes = [];
  const users = new Map();
  const userRow = (id) => {
    if (!users.has(id)) {
      const p = planOf(id);
      users.set(id, { user: id, plan: PLANS.includes(p) ? p : 'sin_dato', inputTokens: 0, outputTokens: 0,
        reportedMicroUsd: 0, ledgerMicroUsd: 0, ledgerReservedMicroUsd: 0, consumedMicroUsd: 0, requests: 0 });
    }
    return users.get(id);
  };
  if (usageSnapshot) {
    for (const r of usageSnapshot.rows ?? []) {
      if (!isId(r.user)) continue;
      const row = userRow(r.user);
      row.inputTokens = sum(row.inputTokens, r.reportedInputTokens);
      row.outputTokens = sum(row.outputTokens, r.reportedOutputTokens);
    }
    if (usageSnapshot.missingEntries || usageSnapshot.droppedObservations) {
      notes.push('Monitor de uso con cobertura parcial (entradas sin uso o descartadas).');
    }
  } else notes.push('Monitor de uso apagado (HIGHLANDER_USAGE_MONITOR≠true): sin tokens de hoy.');
  if (costSnapshot) {
    for (const r of costSnapshot.rows ?? []) {
      if (!isId(r.user)) continue;
      userRow(r.user).reportedMicroUsd = sum(userRow(r.user).reportedMicroUsd, r.reportedMicroUsd);
    }
  } else notes.push('Monitor de costos del proveedor apagado (HIGHLANDER_PROVIDER_COST_MONITOR≠true).');

  const modes = new Map(Object.keys(MODES).map((m) => [m, { mode: m, label: MODES[m], inputTokens: 0, outputTokens: 0, estimatedMicroUsd: null, ledgerMicroUsd: 0, consumedMicroUsd: 0, requests: 0 }]));
  for (const p of usageSnapshot?.providerUsage ?? []) {
    const m = modes.get(modeOf(p.model));
    m.inputTokens = sum(m.inputTokens, p.reportedInputTokens);
    m.outputTokens = sum(m.outputTokens, p.reportedOutputTokens);
  }
  for (const m of modes.values()) {
    const t = s.tariffs[m.mode];
    if (t && (m.inputTokens || m.outputTokens)) {
      m.estimatedMicroUsd = quoteMicroUsd({ inputTokens: m.inputTokens, outputTokens: m.outputTokens,
        inputRate: t.inputPerMTokMicroUsd, outputRate: t.outputPerMTokMicroUsd, fixedMicroUsd: 0 });
    } else if (!t && (m.inputTokens || m.outputTokens)) {
      notes.push('Sin tarifa de referencia para ' + m.label + ': costo estimado no disponible.');
    }
  }

  const days = new Map();
  let ledgerState = 'sin_datos';
  if (Array.isArray(ledgerOps)) {
    ledgerState = 'ok';
    const byTenant = new Map();
    for (const op of ledgerOps) {
      if (!op || typeof op.tenant !== 'string') { ledgerState = 'inconsistente'; continue; }
      if (!byTenant.has(op.tenant)) byTenant.set(op.tenant, []);
      byTenant.get(op.tenant).push({ ...op, _id: String(op._id) });
      const at = op.createdAt instanceof Date ? op.createdAt.toISOString() : String(op.createdAt ?? '');
      const day = /^\d{4}-\d{2}-\d{2}/.test(at) ? at.slice(0, 10) : 'sin_fecha';
      const d = days.get(day) || { day, operations: 0, settledMicroUsd: 0, reservedMicroUsd: 0 };
      d.operations++;
      if (op.status === 'settled') d.settledMicroUsd = sum(d.settledMicroUsd, op.actual);
      else if (op.status === 'reserved') d.reservedMicroUsd = sum(d.reservedMicroUsd, op.quote);
      days.set(day, d);
      if (op.status === 'settled') {
        const m = modes.get(modeOf(op.model));
        m.ledgerMicroUsd = sum(m.ledgerMicroUsd, op.actual);
      }
    }
    for (const [tenant, ops] of byTenant) {
      try {
        // Reutiliza financeReport (valida duplicados, estados y montos).
        for (const r of summarizeUserCosts({ tenant, operations: ops }).rows) {
          if (!isId(r.user)) continue;
          const row = userRow(r.user);
          row.ledgerMicroUsd = sum(row.ledgerMicroUsd, r.actualMicroUsd);
          row.ledgerReservedMicroUsd = sum(row.ledgerReservedMicroUsd, r.reservedMicroUsd);
        }
      } catch { ledgerState = 'inconsistente'; }
    }
    if (ledgerState === 'inconsistente') notes.push('El libro de gastos tiene registros inválidos; revisar antes de confiar en los totales.');
  } else notes.push('Libro de reservas (financeLedger) no provisionado: sin reservas ni liquidaciones.');

  // Consumo durable del saldo nativo de LibreChat (Transaction.tokenValue < 0; 1.000.000 tokenCredits = 1 USD).
  let transactionsState = 'sin_datos';
  if (Array.isArray(transactions)) {
    transactionsState = 'ok';
    for (const t of transactions) {
      const id = typeof t?.user === 'string' ? t.user : String(t?.user ?? '');
      const spent = Number.isFinite(t?.spentCredits) && t.spentCredits >= 0 ? Math.round(t.spentCredits) : null;
      const day = typeof t?.day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(t.day) ? t.day : null;
      if (!isId(id) || spent == null || !day) { transactionsState = 'parcial'; continue; }
      const count = Number.isSafeInteger(t.count) && t.count >= 0 ? t.count : 0;
      const prompt = Number.isFinite(t.promptTokens) ? Math.round(Math.abs(t.promptTokens)) : 0;
      const completion = Number.isFinite(t.completionTokens) ? Math.round(Math.abs(t.completionTokens)) : 0;
      const row = userRow(id);
      row.consumedMicroUsd = sum(row.consumedMicroUsd, spent);
      row.requests = sum(row.requests, count);
      const m = modes.get(modeOf(t.model));
      m.consumedMicroUsd = sum(m.consumedMicroUsd, spent);
      m.requests = sum(m.requests, count);
      const d = days.get(day) || { day, operations: 0, settledMicroUsd: 0, reservedMicroUsd: 0 };
      d.consumedMicroUsd = sum(d.consumedMicroUsd ?? 0, spent);
      d.requests = sum(d.requests ?? 0, count);
      d.inputTokens = sum(d.inputTokens ?? 0, prompt);
      d.outputTokens = sum(d.outputTokens ?? 0, completion);
      d.users = (d.userSet ??= new Set()).add(id).size;
      days.set(day, d);
    }
    if (transactionsState === 'parcial') notes.push('Algunas transacciones del saldo nativo eran inválidas y se omitieron.');
  } else notes.push('Transacciones del saldo nativo no disponibles (base de datos no conectada).');
  const spentOf = (u) => u.ledgerMicroUsd + u.reportedMicroUsd + u.consumedMicroUsd;
  const byUser = [...users.values()].sort((a, b) => spentOf(b) - spentOf(a) || b.inputTokens - a.inputTokens);
  const plans = new Map();
  for (const u of byUser) {
    const p = plans.get(u.plan) || { plan: u.plan, label: PLAN_LABELS[u.plan], users: 0, inputTokens: 0, outputTokens: 0, costMicroUsd: 0 };
    p.users++;
    p.inputTokens = sum(p.inputTokens, u.inputTokens);
    p.outputTokens = sum(p.outputTokens, u.outputTokens);
    p.costMicroUsd = sum(p.costMicroUsd, spentOf(u));
    plans.set(u.plan, p);
  }
  if (byUser.some((u) => u.plan === 'sin_dato')) notes.push('Plan por usuario no disponible todavía (pendiente del módulo comercial).');
  const reported = byUser.reduce((a, u) => sum(a, u.reportedMicroUsd), 0);
  const ledger = byUser.reduce((a, u) => sum(a, u.ledgerMicroUsd), 0);
  const estimated = [...modes.values()].reduce((a, m) => sum(a, m.estimatedMicroUsd ?? 0), 0);
  const consumed = byUser.reduce((a, u) => sum(a, u.consumedMicroUsd), 0);
  const withCop = (o) => ({ ...o, cop: toCop(o.microUsd, s.copPerUsd) });
  return {
    dayUtc: usageSnapshot?.dayUtc ?? costSnapshot?.dayUtc ?? null,
    scope: 'proceso + libro + saldo nativo', durable: Array.isArray(ledgerOps) || Array.isArray(transactions), ledgerState, transactionsState,
    copPerUsd: s.copPerUsd,
    totals: {
      reportedToday: withCop({ microUsd: reported }),
      ledger: withCop({ microUsd: ledger }),
      consumed: withCop({ microUsd: consumed }),
      estimatedToday: withCop({ microUsd: estimated }),
      inputTokens: byUser.reduce((a, u) => sum(a, u.inputTokens), 0),
      outputTokens: byUser.reduce((a, u) => sum(a, u.outputTokens), 0),
    },
    byUser: byUser.map((u) => ({ ...u, planLabel: PLAN_LABELS[u.plan] })),
    byPlan: [...plans.values()],
    byMode: [...modes.values()],
    byDay: [...days.values()].map(({ userSet, ...d }) => ({ consumedMicroUsd: 0, requests: 0, inputTokens: 0, outputTokens: 0, users: 0, ...d }))
      .sort((a, b) => (a.day < b.day ? 1 : -1)),
    notes: [...new Set(notes)],
  };
}

// ---------- CSV ----------
function csvCell(v) {
  if (v === null || v === undefined) return '';
  let s = typeof v === 'string' ? v : String(v);
  // Mitiga inyección de fórmulas en hojas de cálculo.
  if (typeof v === 'string' && /^[=+\-@\t\r]/.test(s)) s = "'" + s;
  return /[",\n\r;]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}
function toCsv(headers, rows) {
  const lines = [headers.map(([, label]) => csvCell(label)).join(',')];
  for (const r of rows) lines.push(headers.map(([key]) => csvCell(r[key])).join(','));
  return '\ufeff' + lines.join('\r\n') + '\r\n';
}
function usageCsv(report) {
  const rows = report.byUser.map((u) => ({ ...u, day: report.dayUtc,
    copReported: toCop(u.reportedMicroUsd, report.copPerUsd), copLedger: toCop(u.ledgerMicroUsd, report.copPerUsd),
    copConsumed: toCop(u.consumedMicroUsd, report.copPerUsd) }));
  return toCsv([
    ['day', 'Día (UTC)'], ['user', 'Usuario (ID)'], ['planLabel', 'Plan'], ['inputTokens', 'Tokens entrada'],
    ['outputTokens', 'Tokens salida'], ['reportedMicroUsd', 'Costo reportado hoy (micro-USD)'],
    ['copReported', 'Costo reportado hoy (COP ref.)'], ['ledgerMicroUsd', 'Gasto liquidado (micro-USD)'],
    ['copLedger', 'Gasto liquidado (COP ref.)'], ['ledgerReservedMicroUsd', 'Reservado (micro-USD)'],
    ['consumedMicroUsd', 'Consumo saldo nativo 31 días (micro-USD)'], ['copConsumed', 'Consumo saldo nativo (COP ref.)'],
    ['requests', 'Transacciones 31 días'],
  ], rows);
}
function activityCsv(events) {
  return toCsv([['at', 'Fecha (UTC)'], ['label', 'Evento'], ['type', 'Tipo'], ['actor', 'Administrador (ID)'],
    ['method', 'Método'], ['detail', 'Detalle']], events.map((e) => ({ ...e, label: EVENT_LABELS[e.type] ?? e.type,
    detail: e.details ? JSON.stringify(e.details) : '' })));
}

module.exports = {
  PLANS, PLAN_LABELS, MODES, ADMIN_EVENT_TYPES, EVENT_LABELS, RESUME_CONFIRMATION,
  modeOf, defaultSettings, commercialDefaults, OPERATIONS, normalizeSettings, applyLimitsPatch, applyKillSwitch, capsFor, spendDecision,
  buildAdminEvent, createRing, createAccessThrottle, parseQuery, filterEvents,
  aggregateUsage, toCop, toCsv, csvCell, usageCsv, activityCsv, isId,
};
