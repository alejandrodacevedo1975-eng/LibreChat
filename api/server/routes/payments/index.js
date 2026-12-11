const express = require('express');
const { requireJwtAuth, checkBan } = require('~/server/middleware');
const { getCommercialRuntime } = require('~/server/services/Highlander/commercialRuntime');
const { PaymentError } = require('~/server/services/Highlander/paymentService');

/**
 * HIGHLANDER pagos (APAGADOS por defecto, sandbox, sin cobros).
 * Montaje (api/server/index.js):
 *   // ANTES de express.json(): los webhooks necesitan el cuerpo crudo para la firma.
 *   app.use('/api/payments/webhooks', express.raw({ type: () => true, limit: '256kb' }), routes.payments.webhooks);
 *   app.use('/api/payments', routes.payments.router);
 */
const router = express.Router();
router.use((_req, res, next) => {
  res.setHeader('Cache-Control', 'private, no-store');
  next();
});

/** GET /api/payments/status — estado de pasarelas (sin secretos). Público. */
router.get('/status', (_req, res) => res.json(getCommercialRuntime().payments.status()));

/** POST /api/payments/checkout { provider, plan, country } — crea orden y URL de pago sandbox. */
router.post('/checkout', requireJwtAuth, checkBan, async (req, res) => {
  const { provider, plan, country } = req.body ?? {};
  try {
    const baseUrl = process.env.DOMAIN_SERVER || process.env.DOMAIN_CLIENT;
    const result = await getCommercialRuntime().payments.createCheckout({
      userId: req.user?.id, provider, plan, country, baseUrl,
    });
    return res.json(result);
  } catch (error) {
    if (error instanceof PaymentError) {
      return res.status(error.status).json({ message: error.userMessage, code: error.code });
    }
    return res.status(500).json({ message: 'No se pudo iniciar el pago. No se realizó ningún cobro.' });
  }
});

/** POST /api/payments/webhooks/:provider (mercadopago | paddle | wompi). */
const webhooks = express.Router();
webhooks.post('/:provider', async (req, res) => {
  try {
    const out = await getCommercialRuntime().payments.handleWebhook(req.params.provider, {
      headers: req.headers, query: req.query, rawBody: req.body,
    });
    return res.status(out.status).json({ result: out.result });
  } catch {
    // 500 => la pasarela reintenta; el procesamiento es idempotente.
    return res.status(500).json({ result: 'error' });
  }
});

module.exports = { router, webhooks };
