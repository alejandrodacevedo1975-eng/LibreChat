/**
 * Corte global de gasto del panel admin, para llamadas de pago (chat, editor de fotos, demos).
 * Solo actúa con HIGHLANDER_SPEND_GATE_ENABLED=true; falla cerrado.
 *
 * Prueba con IA real en STAGING (HIGHLANDER_STAGING_AI_TEST=true): además exige un tope
 * HIGHLANDER_STAGING_AI_BUDGET_USD (0 < tope ≤ 0.20) y bloquea toda llamada en cuanto el gasto
 * acumulado del día (UTC) lo alcanza. El gasto se estima de forma conservadora: el mayor entre
 * los créditos descontados (1.000.000 = 1 USD) y los tokens a una tarifa techo.
 */
const STAGING_MAX_BUDGET_USD = 0.2;
const CEILING_USD_PER_TOKEN = { prompt: 0.2 / 1e6, completion: 0.8 / 1e6 };

function stagingBudgetUsd(env) {
  const n = Number(env.HIGHLANDER_STAGING_AI_BUDGET_USD);
  return Number.isFinite(n) && n > 0 && n <= STAGING_MAX_BUDGET_USD ? n : null;
}

function spentUsd(rows, day) {
  return (rows ?? [])
    .filter((r) => !day || r.day >= day)
    .reduce((sum, r) => {
      const byCredits = Math.max(0, Number(r.spentCredits) || 0) / 1e6;
      const byTokens =
        (Number(r.promptTokens) || 0) * CEILING_USD_PER_TOKEN.prompt +
        (Number(r.completionTokens) || 0) * CEILING_USD_PER_TOKEN.completion;
      return sum + Math.max(byCredits, byTokens);
    }, 0);
}

async function stagingBudgetExceeded(env, store, now = () => new Date()) {
  if (env.HIGHLANDER_STAGING_AI_TEST !== 'true') return false;
  const budget = stagingBudgetUsd(env);
  if (budget === null) return true;
  const rows = await store.spendControl.listTransactions(1);
  if (!Array.isArray(rows)) return true;
  return spentUsd(rows, now().toISOString().slice(0, 10)) >= budget;
}

async function spendPaused(env = process.env, load = () => require('~/server/routes/admin/highlander-adminStore')) {
  const gate = env.HIGHLANDER_SPEND_GATE_ENABLED === 'true';
  if (!gate && env.HIGHLANDER_STAGING_AI_TEST !== 'true') return false;
  try {
    const store = load();
    if (await stagingBudgetExceeded(env, store)) return true;
    if (!gate) return false;
    return (await store.spendControl.spendBlocked()).blocked === true;
  } catch {
    return true;
  }
}

module.exports = { spendPaused, stagingBudgetExceeded, spentUsd, stagingBudgetUsd, STAGING_MAX_BUDGET_USD };
