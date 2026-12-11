const express = require('express');
const { SystemRoles } = require('librechat-data-provider');
const { requireJwtAuth, checkBan } = require('~/server/middleware');
const denyRequest = require('~/server/middleware/denyRequest');
const { findBalanceByUser } = require('~/models');
const { getCommercialRuntime } = require('~/server/services/Highlander/commercialRuntime');
const { PLANS, priceCatalog, creditUnit } = require('~/server/services/Highlander/commercialPlans');

/**
 * HIGHLANDER comercial: límites diarios por plan, cuota de almacenamiento y plan del usuario.
 * Montaje (api/server/index.js):
 *   app.use('/api/agents/chat', routes.highlanderCommercial.chatLimits);   // antes de routes.agents
 *   app.use('/api/files', routes.highlanderCommercial.storageQuota);       // antes de routes.files
 *   app.use('/api/highlander/commercial', routes.highlanderCommercial.router);
 */
const USER_ID = /^[a-f0-9]{24}$/i;

/** POST /api/agents/chat[/:endpoint] — no aplica a /abort ni a GET de streams. */
const chatLimits = express.Router();
const SPEND_PAUSED = 'HIGHLANDER está en pausa de gasto por mantenimiento. Intenta de nuevo más tarde.';
/** Corte de gasto del panel admin y tope de la prueba IA de STAGING. Falla cerrado. */
const { spendPaused } = require('~/server/services/Highlander/spendPause');
const { runWithContext, providerBudgetInstalled } = require('~/server/services/Highlander/providerBudget');
const { freeModelAllowed } = require('~/server/services/Highlander/planModels');
const FREE_MODEL_DENIED = 'Ese modo está disponible en los planes pagos. En el plan Gratis usa HIGHLANDER Rápido o Visual.';
async function enforceChatLimits(req, res, next) {
  try {
    if (await spendPaused()) return await denyRequest(req, res, SPEND_PAUSED);
    // Con la reserva por llamada instalada, el cupo de mensajes se descuenta solo cuando el
    // mensaje llega al proveedor (ver providerBudget). Sin ella, se descuenta aquí (comportamiento previo).
    const deferMessageClaim = providerBudgetInstalled();
    const decision = await getCommercialRuntime().limits.checkChat({
      userId: req.user?.id, text: req.body?.text, body: req.body, deferMessageClaim,
    });
    if (!decision.allowed) return await denyRequest(req, res, decision.message);
    const plan = decision.plan ?? 'free';
    if (plan === 'free' && !freeModelAllowed(req.body)) return await denyRequest(req, res, FREE_MODEL_DENIED);
    req.highlanderCommercial = { plan, photoEditsRemaining: decision.photoEditsRemaining };
    // Contexto para la reserva atómica de presupuesto en cada llamada al proveedor.
    const ctx = { plan, userId: String(req.user?.id ?? '') };
    if (deferMessageClaim && typeof decision.claimMessage === 'function') ctx.claimMessage = decision.claimMessage;
    return runWithContext(ctx, () => next());
  } catch (error) {
    return next(error);
  }
}
chatLimits.post('/', requireJwtAuth, enforceChatLimits);
chatLimits.post('/:endpoint', (req, _res, next) => (req.params.endpoint === 'abort' ? next('router') : next()),
  requireJwtAuth, enforceChatLimits);

/** POST de subida de archivos: compara uso actual + Content-Length con la cuota del plan. */
const storageQuota = express.Router();
storageQuota.post(['/', '/images'], requireJwtAuth, async (req, res, next) => {
  try {
    const len = Number(req.get('content-length'));
    const decision = await getCommercialRuntime().limits.checkStorage({
      userId: req.user?.id, incomingBytes: Number.isSafeInteger(len) ? len : 0,
    });
    if (!decision.allowed) return res.status(413).json({ message: decision.message, reason: decision.reason });
    return next();
  } catch (error) {
    return next(error);
  }
});

const router = express.Router();
router.use((_req, res, next) => {
  res.setHeader('Cache-Control', 'private, no-store');
  next();
});
router.use(requireJwtAuth, checkBan);

/** GET /api/highlander/commercial/me — plan, límites, uso de hoy, saldo y catálogo. */
router.get('/me', async (req, res) => {
  try {
    const { limits } = getCommercialRuntime();
    const summary = await limits.summary(req.user.id);
    const balance = await findBalanceByUser(req.user.id);
    const unit = creditUnit();
    res.json({
      ...summary,
      credits: balance ? Math.floor((balance.tokenCredits ?? 0) / unit) : null,
      creditUnitUsd: unit / 1_000_000,
      prices: priceCatalog(),
    });
  } catch {
    res.status(503).json({ message: 'No pudimos consultar tu plan en este momento.' });
  }
});

/** GET /api/highlander/commercial/prices — catálogo (pendiente de aprobación si no se aprobó). */
router.get('/prices', (_req, res) => res.json(priceCatalog()));

/**
 * POST /api/highlander/commercial/admin/plan — solo ADMIN. Asigna plan manual (sin cobro ni créditos).
 * body: { userId, plan, days }
 */
router.post('/admin/plan', async (req, res) => {
  if (req.user?.role !== SystemRoles.ADMIN) {
    return res.status(403).json({ message: 'Solo un administrador puede asignar planes.' });
  }
  const { userId, plan } = req.body ?? {};
  const days = Number(req.body?.days ?? 30);
  if (!USER_ID.test(String(userId ?? '')) || !PLANS.includes(plan) ||
      !Number.isInteger(days) || days < 1 || days > 366) {
    return res.status(400).json({ message: 'Datos no válidos: userId, plan (free/basic/plus/pro/business/manual) y days (1-366).' });
  }
  try {
    const now = Date.now();
    await getCommercialRuntime().store.setEntitlement(String(userId), {
      plan, startsAt: now, expiresAt: now + days * 86400000, source: 'admin_manual',
      assignedBy: String(req.user.id), lastOrderId: null,
    });
    return res.json({ ok: true, userId: String(userId), plan, days });
  } catch {
    return res.status(503).json({ message: 'No se pudo asignar el plan.' });
  }
});

module.exports = { router, chatLimits, storageQuota, spendPaused };
