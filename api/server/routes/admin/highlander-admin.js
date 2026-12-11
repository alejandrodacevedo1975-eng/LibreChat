/**
 * HIGHLANDER ADMIN-GASTOS: rutas del panel administrativo.
 * Montaje propuesto (api/server/index.js, junto a highlander-guard):
 *   app.use('/api/admin/highlander-admin', require('./routes/admin/highlander-admin'));
 * Protección: requireJwtAuth + capacidad ACCESS_ADMIN + rol ADMIN sin tenant (patrón highlanderGuard).
 * Subir topes o reanudar gasto exige además estar en HIGHLANDER_SECURITY_OPERATOR_IDS.
 * Opt-in: HIGHLANDER_ADMIN_PANEL=true (si no, 404).
 */
const express = require('express');
const { readFile } = require('node:fs/promises');
const { SystemCapabilities } = require('@librechat/data-schemas');
const { requireJwtAuth } = require('~/server/middleware');
const { requireCapability } = require('~/server/middleware/roles/capabilities');
const { monitor, recordSecurityEvent } = require('~/server/services/Highlander/securityRuntime');
const { usageMonitor } = require('~/server/services/Highlander/usageRuntime');
const { providerCostMonitor } = require('~/server/services/Highlander/providerCostRuntime');
const { spendControl } = require('./highlander-adminStore');
const { authorize, createHandlers } = require('./highlander-adminHandlers');
const { createAccessThrottle } = require('./highlander-adminCore');

/** Consumo opcional de los exports de COMERCIAL (si su módulo no está, el panel sigue sin plan por usuario). */
function commercialAdapters(env) {
  let runtime = null;
  let plans = null;
  try {
    runtime = require('~/server/services/Highlander/commercialRuntime');
    plans = require('~/server/services/Highlander/commercialPlans');
  } catch {
    return {};
  }
  return {
    resolvePlan: (id) => runtime.getCommercialRuntime().limits.resolvePlan(id),
    commercialLimits: () => plans.PLANS.map((plan) => ({ plan, label: plans.PLAN_NAMES[plan] ?? plan,
      limits: plans.planLimits(plan, env) })),
  };
}

function createHighlanderAdminRouter({
  control = spendControl, env = process.env, resolvePlan, commercialLimits,
  auth = [requireJwtAuth, requireCapability(SystemCapabilities.ACCESS_ADMIN)],
} = {}) {
  const router = express.Router();
  const throttle = createAccessThrottle();
  const commercial = resolvePlan || commercialLimits ? {} : commercialAdapters(env);
  const handlers = createHandlers({
    control, env, readFile,
    resolvePlan: resolvePlan ?? commercial.resolvePlan,
    commercialLimits: commercialLimits ?? commercial.commercialLimits,
    monitors: { security: () => monitor.snapshot(), usage: () => usageMonitor.snapshot(),
      providerCosts: () => providerCostMonitor.snapshot() },
  });
  router.use((_req, res, next) => {
    res.setHeader('Cache-Control', 'private, no-store');
    return next();
  });
  router.use((_req, res, next) => (env.HIGHLANDER_ADMIN_PANEL === 'true' ? next() : res.sendStatus(404)));
  router.use(...auth, async (req, res, next) => {
    const decision = authorize(req.user, env);
    if (!decision.ok) {
      if (decision.status === 403) {
        // Se contará en GUARD cuando securityEvents incluya este tipo (parche en el informe ADMIN-GASTOS).
        recordSecurityEvent('admin_access_denied', req.method);
        await control.record('admin_access_denied', { actor: decision.id, method: req.method, details: { status: 403 } });
      }
      return res.sendStatus(decision.status);
    }
    req.highlanderAdmin = decision;
    if (throttle(decision.id)) await control.record('admin_access', { actor: decision.id, method: req.method });
    return next();
  });
  const mutation = (req, res, next) => {
    if (!req.is('application/json')) return res.sendStatus(415);
    if (req.get('Sec-Fetch-Site') === 'cross-site') {
      recordSecurityEvent('browser_origin_denied', req.method);
      return res.sendStatus(403);
    }
    return next();
  };
  const send = (name) => async (req, res) => {
    try {
      const result = await handlers[name]({ auth: req.highlanderAdmin, body: req.body, query: req.query });
      if (result.csv != null) {
        res.setHeader('Content-Type', 'text/csv; charset=utf-8');
        res.setHeader('Content-Disposition', 'attachment; filename="' + result.filename.replace(/[^\w.-]/g, '_') + '"');
        return res.status(result.status).send(result.csv);
      }
      return res.status(result.status).json(result.body);
    } catch {
      return res.sendStatus(503);
    }
  };
  router.get('/overview', send('overview'));
  router.get('/usage', send('usage'));
  router.get('/usage.csv', send('usageCsv'));
  router.get('/limits', send('limits'));
  router.put('/limits', express.json({ limit: '32kb' }), mutation, send('updateLimits'));
  router.post('/kill-switch', express.json({ limit: '4kb' }), mutation, send('killSwitch'));
  router.get('/guard', send('guard'));
  router.get('/activity', send('activity'));
  router.get('/activity.csv', send('activityCsv'));
  router.get('/backups', send('backups'));
  return router;
}

module.exports = createHighlanderAdminRouter();
module.exports.createHighlanderAdminRouter = createHighlanderAdminRouter;
