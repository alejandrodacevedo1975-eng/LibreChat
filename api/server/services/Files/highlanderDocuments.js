/**
 * HIGHLANDER: server-side document text extraction for chat attachments.
 *
 * The default chat modes run on engines that do not accept file parts, so a
 * PDF attached from the "Archivos y documentos (PDF)" button is converted to
 * text on the server (LibreChat's local `document_parser`, no external OCR,
 * no API spend) and enters the conversation as file context.
 *
 * Pure module: only Node built-ins, so it can be tested with `node --test`.
 */

const MB = 1024 * 1024;

/** Endpoints whose chat attachments are converted to text (case-insensitive). */
const DEFAULT_TEXT_EXTRACTION_ENDPOINTS = Object.freeze(['groq', 'highlander']);

/** Same families handled by the local document parser (`documentParserMimeTypes`). */
const EXTRACTABLE_MIME_TYPES = Object.freeze([
  /^application\/pdf$/,
  /^application\/vnd\.openxmlformats-officedocument\.wordprocessingml\.document$/,
  /^application\/vnd\.oasis\.opendocument\.text$/,
  /^application\/vnd\.oasis\.opendocument\.spreadsheet$/,
  /^application\/vnd\.openxmlformats-officedocument\.spreadsheetml\.sheet$/,
  /^application\/vnd\.ms-excel$/,
]);

const LIMITS = Object.freeze({
  maxMB: { def: 10, min: 1, max: 15 },
  maxPages: { def: 30, min: 1, max: 300 },
  maxChars: { def: 60000, min: 2000, max: 500000 },
});

/** Customer-facing messages (Spanish, without engine or provider names). */
const MESSAGES = Object.freeze({
  tooLarge: (maxMB) =>
    `El documento supera el tamaño máximo permitido (${maxMB} MB). Divide el archivo o envía una versión más liviana.`,
  noText:
    'No encontramos texto en este documento. Si es un PDF escaneado o una foto de un documento, envíalo como imagen con «Cámara» o «Fotos y galería» para que HIGHLANDER lo lea.',
  unreadable:
    'No pudimos abrir este documento. Puede estar dañado o protegido con contraseña. Intenta exportarlo de nuevo como PDF sin contraseña.',
  unsupported: 'Este tipo de archivo no se puede leer como documento. Envía un PDF.',
  generic: 'No pudimos procesar el documento. Inténtalo de nuevo en unos minutos.',
  truncatedChars:
    '[Nota de HIGHLANDER: el texto del documento era muy largo y se recortó. Pide al usuario la sección que necesita si falta información.]',
});

function boundedInt(raw, { def, min, max }) {
  const value = Number.parseInt(String(raw ?? ''), 10);
  if (!Number.isFinite(value)) return def;
  return Math.min(max, Math.max(min, value));
}

function parseEndpointList(raw) {
  if (typeof raw !== 'string' || !raw.trim()) return DEFAULT_TEXT_EXTRACTION_ENDPOINTS;
  return raw
    .split(',')
    .map((item) => item.trim().toLowerCase())
    .filter(Boolean);
}

/** Limits read from env with safe bounds. */
function getDocumentLimits(env = process.env) {
  const maxMB = boundedInt(env.HIGHLANDER_DOC_MAX_MB, LIMITS.maxMB);
  return {
    maxMB,
    maxBytes: maxMB * MB,
    maxPages: boundedInt(env.HIGHLANDER_DOC_MAX_PAGES, LIMITS.maxPages),
    maxChars: boundedInt(env.HIGHLANDER_DOC_MAX_CHARS, LIMITS.maxChars),
  };
}

function isExtractableMimeType(mimetype) {
  return typeof mimetype === 'string' && EXTRACTABLE_MIME_TYPES.some((re) => re.test(mimetype));
}

function isTruthyFlag(value) {
  return value === true || value === 'true';
}

/**
 * Decides whether a chat attachment must be converted to text.
 * Only plain chat attachments (no agent resources) on configured endpoints.
 */
function shouldExtractDocumentText({ metadata, mimetype, env = process.env }) {
  if (env.HIGHLANDER_DOC_TEXT_EXTRACTION === 'false') return false;
  if (!metadata || typeof metadata !== 'object') return false;
  if (!isTruthyFlag(metadata.message_file)) return false;
  if (metadata.tool_resource || metadata.agent_id) return false;
  if (!isExtractableMimeType(mimetype)) return false;
  const endpoint = typeof metadata.endpoint === 'string' ? metadata.endpoint.toLowerCase() : '';
  return parseEndpointList(env.HIGHLANDER_DOC_TEXT_ENDPOINTS).includes(endpoint);
}

/** Returns a Spanish error message when the file is too large, otherwise null. */
function checkDocumentSize(bytes, limits) {
  if (typeof bytes === 'number' && bytes > limits.maxBytes) {
    return MESSAGES.tooLarge(limits.maxMB);
  }
  return null;
}

/** Caps stored text; appends a model-facing note when truncated. */
function limitExtractedText(text, maxChars) {
  const value = typeof text === 'string' ? text : '';
  if (value.length <= maxChars) return { text: value, truncated: false };
  return { text: `${value.slice(0, maxChars)}\n\n${MESSAGES.truncatedChars}`, truncated: true };
}

/** Maps internal parser errors to a customer-facing Spanish message. */
function documentErrorMessage(error) {
  const message = String(error?.message ?? '');
  if (/no text found|image-based|requires an ocr/i.test(message)) return MESSAGES.noText;
  if (/exceeds|too large|limit/i.test(message)) return MESSAGES.tooLarge(LIMITS.maxMB.max);
  if (/password|invalid pdf|corrupt|malformed|unexpected|zip/i.test(message)) {
    return MESSAGES.unreadable;
  }
  if (/unsupported/i.test(message)) return MESSAGES.unsupported;
  return MESSAGES.generic;
}

module.exports = {
  MESSAGES,
  getDocumentLimits,
  isExtractableMimeType,
  shouldExtractDocumentText,
  checkDocumentSize,
  limitExtractedText,
  documentErrorMessage,
  DEFAULT_TEXT_EXTRACTION_ENDPOINTS,
};
