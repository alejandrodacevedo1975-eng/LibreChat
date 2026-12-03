const EDITOR_TOOL = 'gemini_image_gen';
const CHAT_MODEL = 'google/gemini-3.1-flash-lite';
const EDITOR_MODEL = 'google/gemini-2.5-flash-image';
const MAX_IMAGE_BYTES = 12 * 1024 * 1024;
const MAX_BASE64 = Math.ceil(MAX_IMAGE_BYTES / 3) * 4;
const IMAGE_DATA = /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/]+={0,2})$/;
const editRequests = new WeakSet();

function configureImageEditing(req, endpoint, spec, appConfig = req.config, env = process.env) {
  if (
    env.HIGHLANDER_IMAGE_EDITING !== 'true' ||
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

async function requestImageEdit({ key, prompt, reference, signal, fetchImpl = fetch }) {
  if (
    !reference?.data ||
    reference.data.length > MAX_BASE64 ||
    !['image/png', 'image/jpeg', 'image/webp'].includes(reference.mimeType)
  ) {
    throw new Error('invalid_reference');
  }

  const timeout = AbortSignal.timeout(110_000);
  const response = await fetchImpl('https://openrouter.ai/api/v1/chat/completions', {
    method: 'POST',
    redirect: 'error',
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: EDITOR_MODEL,
      modalities: ['image', 'text'],
      stream: false,
      messages: [
        {
          role: 'user',
          content: [
            { type: 'text', text: prompt },
            {
              type: 'image_url',
              image_url: { url: 'data:' + reference.mimeType + ';base64,' + reference.data },
            },
          ],
        },
      ],
    }),
  });
  if (!response.ok) {
    await response.body?.cancel().catch(() => {});
    throw new Error('provider_' + response.status);
  }

  const payload = await response.json();
  const url = payload.choices?.[0]?.message?.images?.[0]?.image_url?.url;
  const match = typeof url === 'string' && url.length <= MAX_BASE64 + 32 && IMAGE_DATA.exec(url);
  if (!match) {
    throw new Error('missing_image');
  }
  return { data: match[2], usage: payload.usage };
}

module.exports = {
  EDITOR_TOOL,
  CHAT_MODEL,
  EDITOR_MODEL,
  MAX_IMAGE_BYTES,
  configureImageEditing,
  hasImageEditing,
  editorInstructions,
  requestImageEdit,
};
