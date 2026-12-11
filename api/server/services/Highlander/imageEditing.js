const EDITOR_TOOL = 'gemini_image_gen';
const CHAT_MODEL = 'google/gemini-3.1-flash-lite';
const EDITOR_MODELS = Object.freeze({
  economic: 'google/gemini-3.1-flash-lite-image',
  standard: 'google/gemini-3.1-flash-image',
  premium: 'openai/gpt-image-2.6-sunburst',
});
const EDITOR_MODEL = EDITOR_MODELS.economic;
function getEditorModel(env = process.env) {
  const tier = env.HIGHLANDER_IMAGE_TIER || 'economic';
  if (!Object.hasOwn(EDITOR_MODELS, tier)) {
    throw new Error('invalid_editor_tier');
  }
  return EDITOR_MODELS[tier];
}
const MAX_IMAGE_BYTES = 12 * 1024 * 1024;
const MAX_BASE64 = Math.ceil(MAX_IMAGE_BYTES / 3) * 4;
const BASE64_DATA = /^[A-Za-z0-9+/]+={0,2}$/;
const editRequests = new WeakSet();
const {admit:admitDemoImage,hasDemoImage}=require('./demoImage');
const {admit:admitDemoVideo,hasDemoVideo}=require('./demoVideo');

function configureImageEditing(req, endpoint, spec, appConfig = req.config, env = process.env) {
  if (endpoint === 'HIGHLANDER' && spec === 'highlander-general' && appConfig?.modelSpecs?.list?.some(item => item.name === spec && item.preset?.endpoint === endpoint) && (admitDemoImage(req, env) || admitDemoVideo(req, env))) {
    editRequests.add(req);
    return true;
  }
  if (
    env.HIGHLANDER_IMAGE_EDITING !== 'true' ||
    // Cupo diario del plan agotado (lo fija el middleware comercial antes del chat).
    req?.highlanderCommercial?.photoEditsRemaining === 0 ||
    !env.OPENROUTER_KEY?.trim() ||
    endpoint !== 'HIGHLANDER' ||
    spec !== 'highlander-general' ||
    !Array.isArray(req.body?.files) ||
    !req.body.files.some(
      (file) => typeof file?.type === 'string' && file.type.startsWith('image/'),
    ) ||
    !appConfig?.modelSpecs?.list?.some(
      (item) => item.name === spec && item.preset?.endpoint === endpoint,
    )
  ) {
    return false;
  }
  editRequests.add(req);
  return true;
}

function hasImageEditing(req) {
  return !!req && editRequests.has(req);
}

const editorInstructions = [
  'Puedes editar fotos con gemini_image_gen. Llámala solo si el usuario pide editar una foto.',
  'Usa el ID de la foto indicada o pide que la adjunte. No generes una foto desde cero.',
  'Pasa los cambios solicitados y conserva las caras, poses, fondo y encuadre salvo indicación del usuario.',
  'No digas que la edición terminó si la herramienta no devolvió una imagen.',
  'Para describir fotos o leer otros archivos, responde normalmente sin usar el editor.',
].join(' ');

async function requestImageEdit({ key, prompt, reference, signal, env = process.env, fetchImpl = fetch }) {
  if (
    !reference?.data ||
    reference.data.length > MAX_BASE64 ||
    !BASE64_DATA.test(reference.data) ||
    !['image/png', 'image/jpeg', 'image/webp'].includes(reference.mimeType)
  ) {
    throw new Error('invalid_reference');
  }

  const model = getEditorModel(env);
  const timeout = AbortSignal.timeout(110_000);
  const response = await fetchImpl('https://openrouter.ai/api/v1/images', {
    method: 'POST',
    redirect: 'error',
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model,
      prompt,
      n: 1,
      input_references: [
        {
          type: 'image_url',
          image_url: { url: 'data:' + reference.mimeType + ';base64,' + reference.data },
        },
      ],
    }),
  });
  if (!response.ok) {
    await response.body?.cancel().catch(() => {});
    throw new Error('provider_' + response.status);
  }

  const payload = await response.json();
  const data = payload.data?.[0]?.b64_json;
  if (typeof data !== 'string' || data.length > MAX_BASE64 || !BASE64_DATA.test(data)) {
    throw new Error('missing_image');
  }
  return { data, usage: payload.usage, model };
}

module.exports = {
  EDITOR_TOOL,
  CHAT_MODEL,
  EDITOR_MODEL,
  EDITOR_MODELS,
  getEditorModel,
  MAX_IMAGE_BYTES,
  configureImageEditing,
  hasImageEditing,
  hasDemoImage,
  hasDemoVideo,
  editorInstructions,
  requestImageEdit,
};
