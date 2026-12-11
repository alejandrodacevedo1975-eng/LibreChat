/**
 * HIGHLANDER: el cliente nunca ve el catálogo real de modelos.
 *
 * `GET /api/models` de LibreChat devuelve, además de los modos comerciales, las
 * listas por defecto de OpenAI/Google/etc. (decenas de nombres reales) aunque
 * esos proveedores no tengan clave. Para usuarios que no son ADMIN, este filtro
 * deja solo los endpoints y modelos que usan los modos comerciales definidos en
 * `modelSpecs` (HIGHLANDER Rápido, Pro, Imágenes…), que es lo mínimo que el
 * selector necesita para funcionar. Los administradores ven la lista completa.
 *
 * Sin dependencias: se prueba con `node --test` (qa/publicModels.node.cjs).
 * Desactivable solo de forma explícita con HIGHLANDER_PUBLIC_MODELS_FILTER=false.
 */

const ADMIN_ROLE = 'ADMIN';
const PUBLIC_SENDER = 'HIGHLANDER';

function filterEnabled(env = process.env) {
  return String(env.HIGHLANDER_PUBLIC_MODELS_FILTER ?? 'true').toLowerCase() !== 'false';
}

function isAdmin(user) {
  return user?.role === ADMIN_ROLE;
}

/** endpoint -> Set(modelos) a partir de los presets de modelSpecs. */
function allowedFromSpecs(modelSpecs) {
  const allowed = new Map();
  const list = Array.isArray(modelSpecs?.list) ? modelSpecs.list : [];
  for (const spec of list) {
    const endpoint = spec?.preset?.endpoint;
    const model = spec?.preset?.model;
    if (typeof endpoint !== 'string' || !endpoint) {
      continue;
    }
    if (!allowed.has(endpoint)) {
      allowed.set(endpoint, new Set());
    }
    if (typeof model === 'string' && model) {
      allowed.get(endpoint).add(model);
    }
  }
  return allowed;
}

/**
 * @param {Record<string, string[]>} modelsConfig respuesta original de loadModels
 * @param {{ modelSpecs?: { list?: Array<{ preset?: { endpoint?: string, model?: string } }> } }} appConfig
 * @param {{ role?: string }} user
 * @param {Record<string, string|undefined>} [env]
 * @returns {Record<string, string[]>}
 */
function filterModelsForClient(modelsConfig, appConfig, user, env = process.env) {
  if (!modelsConfig || typeof modelsConfig !== 'object') {
    return {};
  }
  if (!filterEnabled(env) || isAdmin(user)) {
    return modelsConfig;
  }
  const allowed = allowedFromSpecs(appConfig?.modelSpecs);
  // Sin modos comerciales configurados no hay nada seguro que mostrar.
  if (allowed.size === 0) {
    return {};
  }
  const out = {};
  for (const [endpoint, models] of allowed) {
    const available = Array.isArray(modelsConfig[endpoint]) ? modelsConfig[endpoint] : [];
    // Solo modelos de los modos comerciales; si el proveedor aún no listó el
    // modelo (sin clave o caído) se conserva el del preset para no romper el selector.
    const keep = available.filter((m) => models.has(m));
    for (const m of models) {
      if (!keep.includes(m)) {
        keep.push(m);
      }
    }
    out[endpoint] = keep;
  }
  return out;
}

const PROVIDER_SENDER = new RegExp(
  '\\b(' +
    [
      'gpt', 'chatgpt', 'openai', 'o\\d', 'claude', 'anthropic', 'gemini', 'google', 'llama',
      'meta', 'mistral', 'mixtral', 'deepseek', 'kimi', 'moonshot', 'qwen', 'grok', 'groq',
      'openrouter',
    ].join('|') +
    ')\\b',
  'i',
);

/** Nombre del remitente que ve el cliente en mensajes de error/negación. */
function publicSender(sender, env = process.env) {
  if (!filterEnabled(env)) {
    return sender;
  }
  if (typeof sender !== 'string' || !sender.trim() || PROVIDER_SENDER.test(sender)) {
    return PUBLIC_SENDER;
  }
  return sender;
}

module.exports = {
  filterModelsForClient,
  allowedFromSpecs,
  publicSender,
  filterEnabled,
  PUBLIC_SENDER,
};
