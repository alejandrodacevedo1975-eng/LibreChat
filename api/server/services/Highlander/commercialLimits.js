'use strict';
/**
 * HIGHLANDER: límites diarios por usuario y por plan.
 * Persistencia inyectada (store). Falla cerrado: si no se puede verificar el cupo, bloquea.
 * Día comercial = medianoche en Colombia (UTC-5) por defecto; HIGHLANDER_LIMITS_TZ_OFFSET_MIN.
 * Los créditos diarios se miden con el consumo REAL registrado por LibreChat (transacciones
 * spendTokens con tokenValue negativo), no con estimaciones del cliente.
 */
const { normalizePlan, planLimits, creditUnit, PLAN_NAMES, intFromEnv } = require('./commercialPlans');

const USER_ID = /^[a-f0-9]{24}$/i;
const EDIT_INTENT = /\b(edita\w*|editar|retoca\w*|cambia\w*|quita\w*|elimina\w*|borra\w*|agrega\w*|anade\w*|ponle|pon|reemplaza\w*|mejora\w*|convierte\w*|transforma\w*|recorta\w*|colorea\w*|fondo|edit|remove|replace|change)\b/u;

function limitsEnabled(env = process.env) {
  // Activo por defecto (conservador). Solo se apaga con HIGHLANDER_LIMITS_ENABLED=false.
  return env.HIGHLANDER_LIMITS_ENABLED !== 'false';
}

function tzOffsetMs(env = process.env) {
  const raw = env.HIGHLANDER_LIMITS_TZ_OFFSET_MIN;
  const n = raw == null || raw === '' ? -300 : Number(raw);
  return (Number.isInteger(n) && n >= -840 && n <= 840 ? n : -300) * 60000;
}

function dayKey(nowMs, env = process.env) {
  return new Date(nowMs + tzOffsetMs(env)).toISOString().slice(0, 10);
}

function monthStart(nowMs, env = process.env) {
  const off = tzOffsetMs(env);
  const local = new Date(nowMs + off);
  local.setUTCDate(1);
  local.setUTCHours(0, 0, 0, 0);
  return new Date(local.getTime() - off);
}

function dayStart(nowMs, env = process.env) {
  const off = tzOffsetMs(env);
  const local = new Date(nowMs + off);
  local.setUTCHours(0, 0, 0, 0);
  return new Date(local.getTime() - off);
}

function hasEditIntent(text) {
  const t = String(text ?? '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
  return t.length > 0 && t.length <= 20000 && EDIT_INTENT.test(t);
}

function hasImageFiles(body) {
  return Array.isArray(body?.files) &&
    body.files.some((f) => typeof f?.type === 'string' && f.type.startsWith('image/'));
}

function globalEditCap(env = process.env) {
  // Mismo tope global que imageEditQuota.js (por defecto 3, máximo 50).
  const raw = env.HIGHLANDER_IMAGE_EDIT_DAILY_LIMIT;
  if (raw == null || raw === '') return 3;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 0) return 0;
  return Math.min(n, 50);
}

const MESSAGES = Object.freeze({
  messages: (p, l) => `Alcanzaste el límite diario de mensajes de tu plan ${p} (${l.messagesDay} por día). Vuelve mañana o mejora tu plan.`,
  credits: (p) => `Alcanzaste el límite diario de créditos de tu plan ${p}. Vuelve mañana o mejora tu plan.`,
  photo_edits: (p, l, cap) => cap === 0
    ? `Tu plan ${p} no incluye edición de fotos. Mejora tu plan para usarla.`
    : `Alcanzaste el límite diario de ediciones de fotos de tu plan ${p} (${cap} por día). Vuelve mañana.`,
  storage: (p, l) => `Superaste el almacenamiento de tu plan ${p} (${l.storageMb} MB). Elimina archivos o mejora tu plan.`,
  unavailable: () => 'No pudimos verificar tu cupo en este momento. Intenta de nuevo en unos minutos.',
  balance: () => 'No tienes créditos suficientes para esta operación.',
});

const OPERATION_ENV = Object.freeze({
  photo_edit: 'HIGHLANDER_CREDITS_PHOTO_EDIT',
  demo_image: 'HIGHLANDER_CREDITS_DEMO_IMAGE',
  demo_video: 'HIGHLANDER_CREDITS_DEMO_VIDEO',
});

/** Créditos fijos por operación; null si la operación no existe o el valor es inválido. */
function operationCredits(kind, env = process.env) {
  const name = OPERATION_ENV[kind];
  if (!name) return null;
  const raw = env[name];
  if (raw == null || raw === '') return 0;
  const n = Number(raw);
  return Number.isSafeInteger(n) && n >= 0 && n <= 100000 ? n : null;
}

function deny(reason, plan, limits, extra) {
  const name = PLAN_NAMES[plan] ?? PLAN_NAMES.free;
  return { allowed: false, reason, plan, message: MESSAGES[reason](name, limits, extra) };
}

function createCommercialLimits({ store, env = process.env, now = Date.now } = {}) {
  if (!store) throw new Error('commercial_store_required');

  async function resolvePlan(userId) {
    const ent = await store.getEntitlement(userId);
    const t = now();
    if (ent && Number.isSafeInteger(ent.expiresAt) && ent.expiresAt > t &&
        (!Number.isSafeInteger(ent.startsAt) || ent.startsAt <= t)) {
      return normalizePlan(ent.plan);
    }
    return 'free';
  }

  /**
   * Antes de enviar un mensaje al chat. Cuenta el mensaje de forma atómica.
   * Devuelve photoEditsRemaining para que imageEditing desactive el editor si es 0.
   */
  async function checkChat({ userId, text, body, deferMessageClaim = false }) {
    if (!limitsEnabled(env)) return { allowed: true, enforced: false };
    const id = String(userId ?? '');
    if (!USER_ID.test(id)) return deny('unavailable', 'free', planLimits('free', env));
    let plan = 'free';
    let limits = planLimits(plan, env);
    try {
      plan = await resolvePlan(id);
      limits = planLimits(plan, env);
      const t = now();
      const since = dayStart(t, env);
      const spent = await store.creditsSpentSince(id, since);
      if (!Number.isFinite(spent) || spent < 0) return deny('unavailable', plan, limits);
      if (spent >= limits.creditsDay * creditUnit(env)) return deny('credits', plan, limits);

      const cap = Math.min(limits.photoEditsDay, globalEditCap(env));
      let photoEditsRemaining = 0;
      const wantsEdit = hasImageFiles(body) && hasEditIntent(text ?? body?.text);
      if (cap > 0) {
        const used = await store.photoEditsSince(id, since);
        photoEditsRemaining = Math.max(0, cap - (Number.isSafeInteger(used) ? used : cap));
      }
      if (wantsEdit && photoEditsRemaining === 0) return deny('photo_edits', plan, limits, cap);

      const key = JSON.stringify(['messages', id, dayKey(t, env)]);
      if (deferMessageClaim) {
        // Solo cuentan los mensajes que LLEGAN al proveedor: aquí solo se verifica el cupo;
        // el contador se incrementa (atómico, una vez por mensaje) justo antes de la llamada
        // HTTP al proveedor, desde providerBudget. Bloqueos previos no consumen cupo.
        const used = await store.getDailyCounter(key);
        if (!Number.isSafeInteger(used) || used < 0) return deny('unavailable', plan, limits);
        if (!(limits.messagesDay > 0) || used >= limits.messagesDay) return deny('messages', plan, limits);
        let claim = null;
        const claimMessage = () => {
          if (!claim) claim = store.incrementDailyCounter(key, limits.messagesDay).catch(() => false);
          return claim;
        };
        return { allowed: true, enforced: true, plan, limits, photoEditsRemaining, claimMessage };
      }
      const claimed = await store.incrementDailyCounter(key, limits.messagesDay);
      if (!claimed) return deny('messages', plan, limits);
      return { allowed: true, enforced: true, plan, limits, photoEditsRemaining };
    } catch {
      return deny('unavailable', plan, limits);
    }
  }

  /** Antes de subir un archivo. incomingBytes = Content-Length declarado (tope superior). */
  async function checkStorage({ userId, incomingBytes }) {
    if (!limitsEnabled(env)) return { allowed: true, enforced: false };
    const id = String(userId ?? '');
    let plan = 'free';
    let limits = planLimits(plan, env);
    if (!USER_ID.test(id)) return deny('unavailable', plan, limits);
    try {
      plan = await resolvePlan(id);
      limits = planLimits(plan, env);
      const used = await store.storageBytes(id);
      const incoming = Number.isSafeInteger(incomingBytes) && incomingBytes > 0 ? incomingBytes : 0;
      if (!Number.isSafeInteger(used) || used < 0) return deny('unavailable', plan, limits);
      if (used + incoming > limits.storageMb * 1024 * 1024) return deny('storage', plan, limits);
      return { allowed: true, enforced: true, plan, usedBytes: used };
    } catch {
      return deny('unavailable', plan, limits);
    }
  }

  /** Resumen para GET /api/highlander/commercial/me. */
  async function summary(userId) {
    const id = String(userId ?? '');
    if (!USER_ID.test(id)) throw new Error('invalid_user');
    const plan = await resolvePlan(id);
    const limits = planLimits(plan, env);
    const t = now();
    const since = dayStart(t, env);
    const [spent, monthSpent, edits, messages, storage] = await Promise.all([
      store.creditsSpentSince(id, since),
      store.creditsSpentSince(id, monthStart(t, env)),
      store.photoEditsSince(id, since),
      store.getDailyCounter(JSON.stringify(['messages', id, dayKey(t, env)])),
      store.storageBytes(id),
    ]);
    const unit = creditUnit(env);
    return {
      enforced: limitsEnabled(env), plan, planName: PLAN_NAMES[plan], day: dayKey(t, env), limits,
      photoEditsCapToday: Math.min(limits.photoEditsDay, globalEditCap(env)),
      usage: { messages, creditsSpent: Math.ceil(spent / unit), creditsSpentMonth: Math.ceil(monthSpent / unit),
        photoEdits: edits, storageBytes: storage },
    };
  }

  /**
   * Saldo único: edición de fotos, imagen y video descuentan del mismo saldo de créditos que el chat
   * (1 crédito = creditUnit tokenCredits) y cuentan contra creditsDay del plan. Costo fijo por
   * operación desde el panel admin (valor inicial HIGHLANDER_CREDITS_<OPERACION>); 0 = BLOQUEADO.
   */
  async function chargeOperation({ userId, kind, credits: fixed }) {
    const credits = fixed ?? operationCredits(kind, env);
    if (credits === null || !Number.isSafeInteger(credits) || credits < 0) {
      return { allowed: false, reason: 'unavailable', charged: 0 };
    }
    if (credits === 0) return { allowed: false, reason: 'not_priced', charged: 0 };
    const id = String(userId ?? '');
    let plan = 'free';
    let limits = planLimits(plan, env);
    try {
      if (!USER_ID.test(id)) return deny('unavailable', plan, limits);
      plan = await resolvePlan(id);
      limits = planLimits(plan, env);
      const unit = creditUnit(env);
      const amount = credits * unit;
      const spent = await store.creditsSpentSince(id, dayStart(now(), env));
      if (!Number.isFinite(spent) || spent < 0) return deny('unavailable', plan, limits);
      if (limitsEnabled(env) && spent + amount > limits.creditsDay * unit) return deny('credits', plan, limits);
      if (!(await store.debitCredits(id, amount, { kind, credits }))) return deny('balance', plan, limits);
      return { allowed: true, charged: credits, plan };
    } catch {
      return deny('unavailable', plan, limits);
    }
  }

  return { resolvePlan, checkChat, checkStorage, summary, chargeOperation };
}

module.exports = {
  createCommercialLimits, limitsEnabled, dayKey, dayStart, monthStart, hasEditIntent, hasImageFiles,
  globalEditCap, MESSAGES, intFromEnv, operationCredits, OPERATION_ENV,
};
