/**
 * HIGHLANDER ADMIN-GASTOS: manejadores puros (sin express) para poder probarlos con `node --test`.
 * Cada manejador recibe un contexto y devuelve { status, body } o { status, csv, filename }.
 */
const { isAbsolute } = require('node:path');
const { isSecurityOperator } = require('../../services/Highlander/securityMonitor');
const {
  PLANS, PLAN_LABELS, MODES, ADMIN_EVENT_TYPES, EVENT_LABELS, RESUME_CONFIRMATION,
  aggregateUsage, usageCsv, activityCsv, parseQuery, isId,
} = require('./highlander-adminCore');

const ERROR_STATUS = {
  admin_invalid_patch: 400, admin_invalid_limit: 400, admin_invalid_plan: 400, admin_invalid_mode: 400,
  admin_invalid_tariff: 400, admin_invalid_fx: 400, admin_confirmation_required: 400,
  admin_operator_required: 403, admin_settings_conflict: 409, admin_store_unavailable: 503,
};
const ERROR_MESSAGES = {
  admin_invalid_patch: 'Solicitud inválida.', admin_invalid_limit: 'Tope inválido (entero ≥ 0 en micro-USD).',
  admin_invalid_plan: 'Plan desconocido.', admin_invalid_mode: 'Modo comercial desconocido.',
  admin_invalid_tariff: 'Tarifa inválida.', admin_invalid_fx: 'Tasa COP/USD inválida (entero 1–100000).',
  admin_confirmation_required: 'Para reanudar el gasto escribe exactamente: ' + RESUME_CONFIRMATION,
  admin_operator_required: 'Solo un operador autorizado puede subir topes o reanudar el gasto.',
  admin_settings_conflict: 'Otro administrador cambió los ajustes; recarga e inténtalo de nuevo.',
  admin_store_unavailable: 'Base de datos no disponible.',
};

function userId(user) { return String(user?.id ?? user?._id ?? ''); }

/** Decide el acceso tras requireJwtAuth + ACCESS_ADMIN: rol ADMIN, sin tenant, ID válido. */
function authorize(user, env = process.env) {
  if (env.HIGHLANDER_ADMIN_PANEL !== 'true') return { ok: false, status: 404 };
  const id = userId(user);
  if (!user || user.role !== 'ADMIN' || !isId(id) || user.tenantId != null) return { ok: false, status: 403, id };
  return { ok: true, id, operator: isSecurityOperator({ id, tenantId: user.tenantId }, env.HIGHLANDER_SECURITY_OPERATOR_IDS) };
}

function errorResult(error) {
  const code = error?.code ?? error?.message;
  if (Object.hasOwn(ERROR_STATUS, code)) return { status: ERROR_STATUS[code], body: { error: code, message: ERROR_MESSAGES[code] } };
  return { status: 503, body: { error: 'admin_unavailable', message: 'Servicio no disponible.' } };
}

/**
 * @param resolvePlan  async (userId) => plan (COMERCIAL: getCommercialRuntime().limits.resolvePlan)
 * @param commercialLimits  () => [{ plan, label, limits }] límites efectivos de COMERCIAL (solo lectura)
 */
function createHandlers({ control, monitors = {}, resolvePlan, commercialLimits, env = process.env, readFile, now = () => new Date() }) {
  const snap = (flag, getter) => {
    if (env[flag] !== 'true' || typeof getter !== 'function') return null;
    try { return getter(); } catch { return null; }
  };
  async function usageReport() {
    const settings = await control.getSettings();
    const usageSnapshot = snap('HIGHLANDER_USAGE_MONITOR', monitors.usage);
    const costSnapshot = snap('HIGHLANDER_PROVIDER_COST_MONITOR', monitors.providerCosts);
    const [ledgerOps, transactions] = await Promise.all([control.listLedgerOps(31), control.listTransactions(31)]);
    // Plan por usuario resuelto antes de agregar (máx. 300 usuarios, en paralelo acotado).
    const ids = new Set();
    for (const r of [...(usageSnapshot?.rows ?? []), ...(costSnapshot?.rows ?? []), ...(ledgerOps ?? []), ...(transactions ?? [])]) {
      const id = String(r?.user ?? '');
      if (isId(id) && ids.size < 300) ids.add(id);
    }
    const plans = new Map();
    if (typeof resolvePlan === 'function') {
      const list = [...ids];
      for (let i = 0; i < list.length; i += 20) {
        await Promise.all(list.slice(i, i + 20).map(async (id) => {
          let timer;
          try {
            const timeout = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('timeout')), 2000); });
            plans.set(id, await Promise.race([resolvePlan(id), timeout]));
          } catch { /* sin dato de plan */ } finally { clearTimeout(timer); }
        }));
      }
    }
    return aggregateUsage({ usageSnapshot, costSnapshot, ledgerOps, transactions, planOf: (id) => plans.get(id), settings });
  }
  return {
    async overview({ auth }) {
      const settings = await control.getSettings();
      return { status: 200, body: {
        operator: auth.operator, store: control.storeKind(),
        killSwitch: { ...settings.killSwitch, forcedByEnv: env.HIGHLANDER_SPEND_KILL_SWITCH === 'true',
          enforced: env.HIGHLANDER_SPEND_GATE_ENABLED === 'true' || env.HIGHLANDER_SPEND_KILL_SWITCH === 'true' },
        monitors: {
          security: env.HIGHLANDER_SECURITY_MONITOR === 'true', usage: env.HIGHLANDER_USAGE_MONITOR === 'true',
          providerCosts: env.HIGHLANDER_PROVIDER_COST_MONITOR === 'true',
        },
        catalog: { plans: PLANS.map((p) => ({ id: p, label: PLAN_LABELS[p] })),
          modes: Object.entries(MODES).map(([id, label]) => ({ id, label })),
          eventTypes: ADMIN_EVENT_TYPES.map((id) => ({ id, label: EVENT_LABELS[id] })),
          resumeConfirmation: RESUME_CONFIRMATION },
      } };
    },
    async usage() { return { status: 200, body: await usageReport() }; },
    async usageCsv({ auth }) {
      const report = await usageReport();
      await control.record('admin_export', { actor: auth.id, method: 'GET', details: { export: 'usage' } });
      return { status: 200, csv: usageCsv(report), filename: 'highlander-uso-' + (report.dayUtc ?? 'sin-fecha') + '.csv' };
    },
    async limits({ auth }) {
      const settings = await control.getSettings({ fresh: true });
      return { status: 200, body: { settings, operator: auth.operator,
        forcedByEnv: env.HIGHLANDER_SPEND_KILL_SWITCH === 'true', resumeConfirmation: RESUME_CONFIRMATION,
        enforced: env.HIGHLANDER_SPEND_GATE_ENABLED === 'true' || env.HIGHLANDER_SPEND_KILL_SWITCH === 'true',
        commercialLimits: (() => { try { return typeof commercialLimits === 'function' ? commercialLimits() : null; } catch { return null; } })(),
        budgets: typeof control.budgetStatus === 'function' ? await control.budgetStatus() : null } };
    },
    async updateLimits({ auth, body }) {
      try {
        const { settings, changes } = await control.updateLimits(body, { actor: auth.id, operator: auth.operator });
        return { status: 200, body: { settings, changes } };
      } catch (error) { return errorResult(error); }
    },
    async killSwitch({ auth, body }) {
      try {
        const { settings, changed } = await control.setKillSwitch({
          active: body?.active, reason: body?.reason, confirm: body?.confirm,
        }, { actor: auth.id, operator: auth.operator });
        return { status: 200, body: { settings, changed, forcedByEnv: env.HIGHLANDER_SPEND_KILL_SWITCH === 'true' } };
      } catch (error) { return errorResult(error); }
    },
    async guard() {
      const security = snap('HIGHLANDER_SECURITY_MONITOR', monitors.security);
      const denied = await control.listEvents({ type: 'admin_access_denied', limit: 50 });
      const rejected = await control.listEvents({ type: 'admin_change_denied', limit: 50 });
      return { status: 200, body: {
        security, securityEnabled: security !== null,
        incidents: [...denied.events, ...rejected.events].sort((a, b) => (a.at < b.at ? 1 : -1)).slice(0, 50),
        note: 'Los contadores de seguridad son ventanas de 60 s por proceso (no durables). Los incidentes administrativos se guardan en el registro.',
      } };
    },
    async activity({ query }) {
      const q = parseQuery(query);
      const { durable, events } = await control.listEvents(q);
      return { status: 200, body: { durable, query: q, events: events.map((e) => ({ ...e, label: EVENT_LABELS[e.type] ?? e.type })) } };
    },
    async activityCsv({ auth, query }) {
      const q = parseQuery({ ...query, limit: query?.limit ?? 1000 });
      const { events } = await control.listEvents(q);
      await control.record('admin_export', { actor: auth.id, method: 'GET', details: { export: 'activity' } });
      return { status: 200, csv: activityCsv(events), filename: 'highlander-actividad-' + now().toISOString().slice(0, 10) + '.csv' };
    },
    async backups() {
      const file = env.HIGHLANDER_BACKUP_STATUS_FILE;
      let last = null;
      let state = 'sin_configurar';
      if (file && isAbsolute(file) && typeof readFile === 'function') {
        try {
          const m = JSON.parse(await readFile(file, 'utf8'));
          // Solo campos conocidos; el manifiesto nunca contiene la URI.
          last = {
            createdAt: typeof m.createdAt === 'string' ? m.createdAt : null,
            database: typeof m.database === 'string' ? m.database.slice(0, 64) : null,
            archive: typeof m.archive === 'string' ? m.archive.split('/').pop().slice(0, 200) : null,
            sha256: typeof m.sha256 === 'string' && /^[a-f0-9]{64}$/.test(m.sha256) ? m.sha256 : null,
            encrypted: m.encrypted === true,
            collections: Array.isArray(m.collections) ? m.collections.slice(0, 500).filter((c) =>
              typeof c?.name === 'string' && Number.isSafeInteger(c.count)).map((c) => ({ name: c.name.slice(0, 120), count: c.count })) : [],
            restoreVerifiedAt: typeof m.restoreVerifiedAt === 'string' ? m.restoreVerifiedAt : null,
          };
          const ageH = last.createdAt ? (now().getTime() - Date.parse(last.createdAt)) / 3600000 : Infinity;
          state = ageH <= 26 ? 'al_dia' : 'atrasado';
        } catch { state = 'ilegible'; }
      }
      return { status: 200, body: { state, last, procedure: [
        'Respaldo: MONGO_URI en el entorno (nunca en archivos) y ejecutar bash scripts/highlander/backup-mongo.sh --out <carpeta>.',
        'El script genera archivo .archive.gz, manifiesto con conteos por colección y sha256.',
        'Restauración de prueba: bash scripts/highlander/restore-mongo.sh --archive <archivo> (restaura en una base NUEVA <base>_restore_<fecha>).',
        'Sobrescribir la base original solo con --target-db <base> --confirm "SOBRESCRIBIR <base>" y autorización del propietario.',
        'Documento completo: docs/highlander-respaldo-recuperacion.md.',
      ] } };
    },
  };
}

module.exports = { authorize, createHandlers, errorResult, ERROR_STATUS };
