/**
 * Saldo único de créditos para operaciones de pago fuera del chat (editar foto, imagen, video).
 * El costo fijo por operación se edita en el panel admin (Mongo, con auditoría); la variable
 * HIGHLANDER_CREDITS_<OPERACION> solo da el valor inicial. Costo 0 o sin definir = BLOQUEADO.
 */
const NOT_PRICED = 'Esta función está desactivada hasta que el administrador defina su costo en créditos.';

async function operationCost(kind, loadSettings) {
  const settings = await loadSettings();
  const n = settings?.operationCredits?.[kind];
  return Number.isSafeInteger(n) && n >= 0 ? n : null;
}

async function chargeUnified(
  userId,
  kind,
  _env = process.env,
  runtime = () => require('./commercialRuntime').getCommercialRuntime(),
  loadSettings = () => require('~/server/routes/admin/highlander-adminStore').spendControl.getSettings(),
) {
  let credits;
  try { credits = await operationCost(kind, loadSettings); } catch { credits = null; }
  if (credits === null) return { allowed: false, reason: 'unavailable', charged: 0, message: 'No pudimos verificar el costo de esta operación. Intenta más tarde.' };
  if (credits === 0) return { allowed: false, reason: 'not_priced', charged: 0, message: NOT_PRICED };
  return runtime().limits.chargeOperation({ userId, kind, credits });
}

module.exports = { chargeUnified, NOT_PRICED };
