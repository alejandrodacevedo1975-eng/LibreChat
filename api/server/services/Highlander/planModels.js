'use strict';
/**
 * HIGHLANDER: modelos por plan. El plan Gratis solo usa motores económicos;
 * CORE no sube a un gratuito al modo Pro aunque la consulta sea compleja.
 * Lista configurable con HIGHLANDER_FREE_MODELS (separada por comas).
 */
const DEFAULT_FREE_MODELS = Object.freeze(['openai/gpt-oss-20b', 'openrouter/free']);
const PREMIUM_SPECS = Object.freeze(['highlander-pro']);

function freeModels(env = process.env) {
  const list = String(env.HIGHLANDER_FREE_MODELS ?? '').split(',').map((m) => m.trim()).filter(Boolean);
  return list.length ? list : DEFAULT_FREE_MODELS;
}

/** ¿Puede un usuario Gratis enviar este chat? Sin modelo explícito decide el preset (no Pro). */
function freeModelAllowed(body, env = process.env) {
  if (!body || typeof body !== 'object') return true;
  if (typeof body.spec === 'string' && PREMIUM_SPECS.includes(body.spec)) return false;
  if (typeof body.model === 'string' && body.model && !freeModels(env).includes(body.model)) return false;
  return true;
}

/** Ruta CORE ajustada al plan: un gratuito nunca recibe un modelo fuera de su lista. */
function routeForPlan(route, plan, env = process.env) {
  if (!route) return route;
  if ((plan ?? 'free') !== 'free') return route;
  return freeModels(env).includes(route.model) && !PREMIUM_SPECS.includes(route.spec) ? route : null;
}

module.exports = { freeModels, freeModelAllowed, routeForPlan, DEFAULT_FREE_MODELS };
