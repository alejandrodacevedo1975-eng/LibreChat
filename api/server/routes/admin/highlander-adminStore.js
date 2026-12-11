/**
 * HIGHLANDER ADMIN-GASTOS: persistencia de ajustes de gasto y registro administrativo.
 * - Memoria (pruebas / sin base de datos) o MongoDB (colecciones dedicadas, creadas al
 *   primer cambio administrativo; nunca toca colecciones existentes).
 * - Sin conexión al importar. El adaptador Mongo recibe getDb() y no abre conexiones propias.
 * - Si la base no está disponible, los ajustes se leen como «gasto 0 + corte activo».
 */
const {
  normalizeSettings, applyLimitsPatch, applyKillSwitch, spendDecision, capsFor,
  buildAdminEvent, createRing, filterEvents,
} = require('./highlander-adminCore');

const SETTINGS_COLLECTION = 'highlander_admin_settings_v1';
const AUDIT_COLLECTION = 'highlander_admin_audit_v1';
const LEDGER_COLLECTION = 'highlander_finance_operations_v1';
const SETTINGS_ID = 'global';

function conflict() {
  const e = new Error('admin_settings_conflict');
  e.code = 'admin_settings_conflict';
  return e;
}

function createMemoryStore() {
  let settings = null;
  const ring = createRing(1000);
  return {
    kind: 'memory', durable: false,
    async loadSettings() { return settings ? JSON.parse(JSON.stringify(settings)) : null; },
    async saveSettings(next, expectedVersion) {
      const current = settings?.version ?? 0;
      if (current !== expectedVersion) throw conflict();
      settings = { ...JSON.parse(JSON.stringify(next)), version: expectedVersion + 1 };
      return settings.version;
    },
    async appendEvent(event) { ring.push(event); },
    async listEvents(query) { return filterEvents(ring.list(), query); },
    async listLedgerOps() { return null; },
    async listTransactions() { return null; },
    async budgetStatus() { return null; },
  };
}

function createMongoStore(getDb) {
  const db = () => {
    const d = getDb();
    if (!d) throw Object.assign(new Error('admin_store_unavailable'), { code: 'admin_store_unavailable' });
    return d;
  };
  return {
    kind: 'mongo', durable: true,
    async loadSettings() {
      const doc = await db().collection(SETTINGS_COLLECTION).findOne({ _id: SETTINGS_ID });
      if (!doc) return null;
      const { _id, ...rest } = doc;
      return rest;
    },
    async saveSettings(next, expectedVersion) {
      const { _id, ...body } = next;
      const version = expectedVersion + 1;
      const col = db().collection(SETTINGS_COLLECTION);
      if (expectedVersion === 0) {
        try {
          await col.insertOne({ _id: SETTINGS_ID, ...body, version });
        } catch (error) {
          if (error?.code === 11000) throw conflict();
          throw error;
        }
        return version;
      }
      const result = await col.updateOne({ _id: SETTINGS_ID, version: expectedVersion }, { $set: { ...body, version } });
      if (result.matchedCount !== 1) throw conflict();
      return version;
    },
    async appendEvent(event) {
      await db().collection(AUDIT_COLLECTION).insertOne({ ...event });
    },
    async listEvents(query) {
      const filter = {};
      if (query.type) filter.type = query.type;
      if (query.actor) filter.actor = query.actor;
      if (query.from || query.to) filter.at = { ...(query.from && { $gte: query.from }), ...(query.to && { $lte: query.to }) };
      const docs = await db().collection(AUDIT_COLLECTION).find(filter, { projection: { _id: 0 } })
        .sort({ at: -1 }).limit(query.limit).toArray();
      return docs;
    },
    /** Solo lectura y acotado: nunca crea la colección del libro de gastos. */
    async listLedgerOps({ sinceIso }) {
      const d = db();
      const exists = await d.listCollections({ name: LEDGER_COLLECTION }, { nameOnly: true }).toArray();
      if (!exists.length) return null;
      return d.collection(LEDGER_COLLECTION).find({ createdAt: { $gte: new Date(sinceIso) } }, {
        projection: { _id: 1, tenant: 1, user: 1, model: 1, quote: 1, actual: 1, status: 1, createdAt: 1 },
      }).sort({ createdAt: -1 }).limit(10000).toArray();
    },
    /**
     * Consumo del saldo nativo (colección `transactions` de LibreChat), solo lectura y agregado
     * en el servidor por día UTC, usuario y modelo. Nunca devuelve conversaciones ni mensajes.
     */
    async listTransactions({ sinceIso }) {
      const rows = await db().collection('transactions').aggregate([
        { $match: { createdAt: { $gte: new Date(sinceIso) }, tokenValue: { $lt: 0 } } },
        { $group: {
          _id: { day: { $dateToString: { format: '%Y-%m-%d', date: '$createdAt' } }, user: '$user', model: '$model' },
          spent: { $sum: { $multiply: ['$tokenValue', -1] } },
          prompt: { $sum: { $cond: [{ $eq: ['$tokenType', 'prompt'] }, { $abs: { $ifNull: ['$rawAmount', 0] } }, 0] } },
          completion: { $sum: { $cond: [{ $eq: ['$tokenType', 'completion'] }, { $abs: { $ifNull: ['$rawAmount', 0] } }, 0] } },
          count: { $sum: 1 },
        } },
        { $limit: 20000 },
      ], { maxTimeMS: 10000 }).toArray();
      return rows.map((r) => ({ day: r._id.day, user: String(r._id.user), model: r._id.model ?? null,
        spentCredits: r.spent, promptTokens: r.prompt, completionTokens: r.completion, count: r.count }));
    },
    /** Presupuestos atómicos del día/mes (Colombia) y llamadas pendientes de conciliación. */
    async budgetStatus({ day }) {
      const ids = ['platform-day:' + day, 'platform-month:' + day.slice(0, 7), 'free-day:' + day, 'free-month:' + day.slice(0, 7)];
      const budgets = await db().collection('highlander_spend_budgets_v1')
        .find({ $or: [{ _id: { $in: ids } }, { _id: /^staging-ai:/ }] }).limit(20).toArray();
      const filter = { status: 'pendiente_conciliacion' };
      const pendingCol = db().collection('highlander_spend_reconciliation_v1');
      const [pendingCount, pending] = await Promise.all([
        pendingCol.countDocuments(filter),
        pendingCol.find(filter).sort({ at: -1 }).limit(50).toArray(),
      ]);
      return {
        budgets: budgets.map((b) => ({ id: b._id, capMicroUsd: b.cap ?? null, spentMicroUsd: b.spent ?? 0, reservedMicroUsd: b.reserved ?? 0 })),
        pendingCount,
        pending: pending.map((p) => ({ at: p.at, reason: p.reason, path: p.path, plan: p.plan ?? null,
          reservedMicroUsd: p.reservedMicroUsd, chargedMicroUsd: p.chargedMicroUsd })),
      };
    },
  };
}

/** Mongo del proceso (mongoose ya conectado por api/db/connect.js); nunca abre conexión nueva. */
function processDb() {
  try {
    const mongoose = require('mongoose');
    return mongoose.connection?.readyState === 1 ? mongoose.connection.db : null;
  } catch {
    return null;
  }
}

/**
 * Servicio de control de gasto. Exporta la puerta `spendGate` para el módulo COMERCIAL.
 * cacheMs: lectura cacheada para no consultar la base en cada petición.
 */
function createSpendControl({ store, env = process.env, now = () => new Date(), cacheMs = 5000, fallback = createMemoryStore() } = {}) {
  let cached = null;
  let cachedAt = -Infinity;
  const ring = createRing(1000); // copia en memoria si la escritura durable falla
  const active = () => {
    if (store) return store;
    const preferMemory = env.HIGHLANDER_ADMIN_STORE === 'memory';
    if (!preferMemory && processDb()) return createMongoStore(processDb);
    return fallback;
  };
  async function getSettings({ fresh = false } = {}) {
    const t = now().getTime();
    if (!fresh && cached && t - cachedAt < cacheMs) return cached;
    try {
      cached = normalizeSettings(await active().loadSettings());
    } catch {
      // Base no disponible: falla cerrada (corte activo, topes 0).
      cached = normalizeSettings(null);
    }
    cachedAt = t;
    return cached;
  }
  async function record(type, { actor, method, details } = {}) {
    const event = buildAdminEvent({ type, actor, method, details, now: now() });
    if (!event) return null;
    ring.push(event);
    try { await active().appendEvent(event); } catch { /* el registro nunca rompe la petición */ }
    return event;
  }
  async function updateLimits(patch, { actor, operator }) {
    const current = await getSettings({ fresh: true });
    const { next, changes, raises } = applyLimitsPatch(current, patch, { actor, now: now() });
    if (raises && !operator) {
      await record('admin_change_denied', { actor, method: 'PUT', details: { code: 'admin_operator_required', changes } });
      throw Object.assign(new Error('admin_operator_required'), { code: 'admin_operator_required' });
    }
    if (!changes.length) return { settings: current, changes };
    next.version = await active().saveSettings(next, current.version);
    cached = normalizeSettings(next);
    cachedAt = now().getTime();
    await record('admin_limits_changed', { actor, method: 'PUT', details: { changes } });
    return { settings: cached, changes };
  }
  async function setKillSwitch(body, { actor, operator }) {
    const current = await getSettings({ fresh: true });
    let result;
    try {
      result = applyKillSwitch(current, { ...body, operator, actor, now: now() });
    } catch (error) {
      await record('admin_change_denied', { actor, method: 'POST', details: { code: error.code ?? 'admin_invalid_patch' } });
      throw error;
    }
    result.next.version = await active().saveSettings(result.next, current.version);
    cached = normalizeSettings(result.next);
    cachedAt = now().getTime();
    await record(body.active ? 'admin_kill_switch_on' : 'admin_kill_switch_off', {
      actor, method: 'POST', details: { reason: cached.killSwitch.reason },
    });
    return { settings: cached, changed: result.changed };
  }
  async function listEvents(query) {
    try {
      return { durable: active().durable, events: await active().listEvents(query) };
    } catch {
      return { durable: false, events: filterEvents(ring.list(), query) };
    }
  }
  async function listLedgerOps(days = 31) {
    try {
      return await active().listLedgerOps({ sinceIso: new Date(now().getTime() - days * 86400000).toISOString() });
    } catch {
      return null;
    }
  }
  async function listTransactions(days = 31) {
    try {
      return await active().listTransactions({ sinceIso: new Date(now().getTime() - days * 86400000).toISOString() });
    } catch {
      return null;
    }
  }
  /**
   * Para el middleware de chat de COMERCIAL: ¿está cortado todo gasto de API?
   * Solo se aplica si HIGHLANDER_SPEND_GATE_ENABLED=true (ver informe ADMIN-GASTOS).
   */
  async function spendBlocked() {
    if (env.HIGHLANDER_SPEND_KILL_SWITCH === 'true') return { blocked: true, reason: 'kill_switch_env' };
    const settings = await getSettings();
    return settings.killSwitch.active ? { blocked: true, reason: 'kill_switch' } : { blocked: false };
  }
  /** Para el módulo COMERCIAL: llamar ANTES de reservar en financeLedger o de cualquier llamada de pago. */
  async function spendGate({ plan, quoteMicroUsd }) {
    return spendDecision(await getSettings(), env, { plan, quoteMicroUsd });
  }
  async function budgetStatus() {
    try {
      const day = new Date(now().getTime() - 5 * 3600000).toISOString().slice(0, 10);
      return await active().budgetStatus({ day });
    } catch {
      return null;
    }
  }
    async function caps(plan) { return capsFor(await getSettings(), plan); }
  /** Topes en micro-USD + solicitudes por día del plan (null si el plan no existe). */
  async function planLimits(plan) {
    const settings = await getSettings();
    const planCaps = capsFor(settings, plan);
    return planCaps && { caps: planCaps, dailyRequests: settings.plans[plan].dailyRequests,
      killSwitch: settings.killSwitch.active || env.HIGHLANDER_SPEND_KILL_SWITCH === 'true' };
  }
  return { getSettings, record, updateLimits, setKillSwitch, listEvents, listLedgerOps, listTransactions, spendBlocked, spendGate, caps, planLimits,
    budgetStatus, storeKind: () => active().kind };
}

const spendControl = createSpendControl();

module.exports = {
  SETTINGS_COLLECTION, AUDIT_COLLECTION, LEDGER_COLLECTION,
  createMemoryStore, createMongoStore, createSpendControl, spendControl,
};
