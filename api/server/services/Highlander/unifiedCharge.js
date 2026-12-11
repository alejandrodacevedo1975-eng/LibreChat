/**
 * Saldo único de créditos para operaciones de pago fuera del chat (editar foto, imagen, video).
 * Con costo 0 (por defecto) no toca la base de datos ni el saldo.
 */
const { operationCredits } = require('./commercialLimits');

async function chargeUnified(userId, kind, env = process.env, runtime = () => require('./commercialRuntime').getCommercialRuntime()) {
  const credits = operationCredits(kind, env);
  if (credits === 0) return { allowed: true, charged: 0 };
  if (credits === null) return { allowed: false, reason: 'unavailable', charged: 0 };
  return runtime().limits.chargeOperation({ userId, kind });
}

module.exports = { chargeUnified };
