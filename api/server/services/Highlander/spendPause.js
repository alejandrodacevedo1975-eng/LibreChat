/**
 * Corte global de gasto del panel admin, para llamadas de pago fuera del chat
 * (editor de fotos, demos). Solo actúa con HIGHLANDER_SPEND_GATE_ENABLED=true; falla cerrado.
 */
async function spendPaused(env = process.env, load = () => require('~/server/routes/admin/highlander-adminStore')) {
  if (env.HIGHLANDER_SPEND_GATE_ENABLED !== 'true') return false;
  try {
    return (await load().spendControl.spendBlocked()).blocked === true;
  } catch {
    return true;
  }
}
module.exports = { spendPaused };
