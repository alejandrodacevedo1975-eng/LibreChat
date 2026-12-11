'use strict';
/**
 * HIGHLANDER: los clientes que no son ADMIN nunca ven nombres reales de proveedores ni modelos.
 *
 * - Salida (respuestas JSON y eventos SSE de /api/*, salvo /api/admin): cada cadena JSON exactamente
 *   igual a un nombre real se sustituye por su alias comercial ("groq" → "highlander-texto",
 *   "openai/gpt-oss-20b" → "highlander-motor-rapido", …). Incluye claves de objeto (/api/endpoints,
 *   /api/models), presets de modelSpecs (/api/config), conversaciones, mensajes y eventos del chat.
 *   El texto escrito por el usuario o la IA no se toca: dentro de un texto las comillas van escapadas.
 * - Entrada (todas las peticiones): los alias de los campos `endpoint` y `model` y el segmento de
 *   /api/agents/chat/<endpoint> se traducen de vuelta al nombre real antes de cualquier validación,
 *   así el selector, la selección automática, los límites y el envío funcionan igual. Traducir es
 *   idempotente: un nombre real (p. ej. de un ADMIN) queda igual.
 * - Desactivable solo de forma explícita con HIGHLANDER_PUBLIC_ALIASES=false (solo la salida).
 *
 * Sin dependencias: se prueba con `node --test` (qa/publicAliases.node.cjs).
 */

const ENDPOINT_ALIASES = Object.freeze({ groq: 'highlander-texto' });
const MODEL_ALIASES = Object.freeze({
  'openai/gpt-oss-20b': 'highlander-motor-rapido',
  'openai/gpt-oss-120b': 'highlander-motor-pro',
  'openrouter/free': 'highlander-motor-visual',
});
/** Solo de salida: el cliente usa este valor para elegir su esquema de parámetros; 'custom' es el genérico. */
const OUTBOUND_ONLY = Object.freeze({ openrouter: 'custom' });

const OUTBOUND = Object.freeze({ ...ENDPOINT_ALIASES, ...MODEL_ALIASES, ...OUTBOUND_ONLY });
const INBOUND = Object.freeze(Object.fromEntries(
  Object.entries({ ...ENDPOINT_ALIASES, ...MODEL_ALIASES }).map(([real, alias]) => [alias, real]),
));
const INBOUND_KEYS = new Set(['endpoint', 'model']);
const MAX_DEPTH = 4;

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
const TOKEN_RE = new RegExp('"(' + Object.keys(OUTBOUND).map(escapeRe).join('|') + ')"', 'g');
const MASKABLE_TYPE = /json|event-stream|text\/plain/i;
const CHAT_PREFIX = '/api/agents/chat/';

function outboundEnabled(env = process.env) {
  return String(env.HIGHLANDER_PUBLIC_ALIASES ?? 'true').toLowerCase() !== 'false';
}

function isAdmin(user) {
  return user?.role === 'ADMIN';
}

/** Sustituye cadenas JSON completas iguales a un nombre real por su alias. */
function maskJsonText(text) {
  if (typeof text !== 'string' || text.indexOf('"') === -1) return text;
  return text.replace(TOKEN_RE, (_m, real) => '"' + OUTBOUND[real] + '"');
}

function toReal(value) {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(INBOUND, value) ? INBOUND[value] : value;
}

/** Traduce alias → real en los campos `endpoint`/`model` (también anidados, profundidad acotada). */
function unmaskBody(body, depth = 0) {
  if (!body || typeof body !== 'object' || depth > MAX_DEPTH) return body;
  if (Array.isArray(body)) {
    body.forEach((item) => unmaskBody(item, depth + 1));
    return body;
  }
  for (const key of Object.keys(body)) {
    const v = body[key];
    if (INBOUND_KEYS.has(key)) body[key] = toReal(v);
    else if (v && typeof v === 'object') unmaskBody(v, depth + 1);
  }
  return body;
}

/** /api/agents/chat/<alias>[?…] → /api/agents/chat/<real>[?…] */
function unmaskUrl(url) {
  if (typeof url !== 'string' || !url.startsWith(CHAT_PREFIX)) return url;
  const rest = url.slice(CHAT_PREFIX.length);
  const cut = rest.search(/[/?#]/);
  const segment = cut === -1 ? rest : rest.slice(0, cut);
  let decoded = segment;
  try { decoded = decodeURIComponent(segment); } catch { decoded = segment; }
  const real = toReal(decoded);
  if (real === decoded) return url;
  return CHAT_PREFIX + encodeURIComponent(real) + (cut === -1 ? '' : rest.slice(cut));
}

const TYPE_SEEN = Symbol('highlanderContentType');
function contentTypeOf(res) {
  const t = (typeof res.getHeader === 'function' ? res.getHeader('content-type') : undefined) ?? res[TYPE_SEEN];
  return Array.isArray(t) ? t.join(';') : String(t ?? '');
}
/** writeHead(code, [msg], headers) no deja el tipo visible en getHeader: se recuerda aquí. */
function rememberType(res, args) {
  const headers = args.find((a) => a && typeof a === 'object' && !Array.isArray(a));
  if (!headers) return;
  const key = Object.keys(headers).find((k) => k.toLowerCase() === 'content-type');
  if (key) res[TYPE_SEEN] = headers[key];
}

function maskChunk(chunk, res, allowUntyped) {
  const type = contentTypeOf(res);
  if (typeof chunk === 'string') {
    return type && !MASKABLE_TYPE.test(type) && !/html/i.test(type) ? chunk : maskJsonText(chunk);
  }
  if (Buffer.isBuffer(chunk) && (MASKABLE_TYPE.test(type) || (!type && allowUntyped))) {
    const text = chunk.toString('utf8');
    const masked = maskJsonText(text);
    return masked === text ? chunk : Buffer.from(masked, 'utf8');
  }
  return chunk;
}

/** Envuelve res.send y res.write; decide en el momento de enviar (ya hay req.user). */
function wrapResponse(req, res, env) {
  const send = res.send;
  const write = res.write;
  const writeHead = res.writeHead;
  res.writeHead = function highlanderWriteHead(...args) {
    rememberType(res, args);
    return writeHead.apply(this, args);
  };
  const shouldMask = () => outboundEnabled(env) && !isAdmin(req.user);
  res.send = function highlanderSend(body) {
    if (shouldMask() && (typeof body === 'string' || Buffer.isBuffer(body))) {
      return send.call(this, maskChunk(body, res, false));
    }
    return send.call(this, body);
  };
  res.write = function highlanderWrite(chunk, ...rest) {
    if (shouldMask() && /event-stream|json/i.test(contentTypeOf(res))) {
      return write.call(this, maskChunk(chunk, res, false), ...rest);
    }
    return write.call(this, chunk, ...rest);
  };
}

/**
 * Middleware de aplicación. Montaje en api/server/index.js: después de express.json y de
 * compression (para ver el JSON sin comprimir) y antes de las rutas.
 */
function createPublicAliasesMiddleware(env = process.env) {
  return function highlanderPublicAliases(req, res, next) {
    const path = req.originalUrl || req.url || '';
    if (!path.startsWith('/api/')) return next();
    req.url = unmaskUrl(req.url);
    if (req.body && typeof req.body === 'object') unmaskBody(req.body);
    if (!path.startsWith('/api/admin')) wrapResponse(req, res, env);
    return next();
  };
}

/** Para rutas que llenan req.body más tarde (multipart con multer). */
function unmaskBodyMiddleware(req, _res, next) {
  if (req.body && typeof req.body === 'object') unmaskBody(req.body);
  next();
}

module.exports = {
  ENDPOINT_ALIASES, MODEL_ALIASES, OUTBOUND, INBOUND,
  maskJsonText, unmaskBody, unmaskUrl, toReal, createPublicAliasesMiddleware, unmaskBodyMiddleware,
  outboundEnabled,
};
