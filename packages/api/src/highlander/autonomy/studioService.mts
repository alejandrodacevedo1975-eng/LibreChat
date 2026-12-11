import type { StudioCost } from './studioQuota.mts';
import type { TextProvider } from './studioText.mts';
import type { createStudioQuota } from './studioQuota.mts';
import { studioCosts } from './studioQuota.mts';
import {
  buildTextPrompt, shapeText, studioTextKinds, studioTextLengths, validateTextRequest,
} from './studioText.mts';

/**
 * HIGHLANDER STUDIO service: image and video through the existing demo modules
 * (demoImage/demoVideo: allowlist, global lifetime cap, one provider call per admission)
 * and stories/novels/scripts through the economical text model. Every generation first
 * claims daily credits. Everything is off unless the operator enables it. Responses use
 * HIGHLANDER commercial names only; provider model names never leave the server.
 * There is no animated-template fallback: if real video is unavailable, the answer says so.
 */

export interface StudioRequest { user?: { id?: unknown; _id?: unknown; tenantId?: unknown } }
interface ImageModule<R> {
  available: (req: R) => boolean;
  admit: (req: R, prompt: string) => boolean;
  generate: (input: { req: R; prompt: string; signal?: AbortSignal }) => Promise<{ data: string }>;
}
interface VideoModule<R> {
  available: (req: R) => boolean;
  admit: (req: R, prompt: string) => boolean;
  submit: (input: { req: R; prompt: string; signal?: AbortSignal }) => Promise<{ id: string }>;
  get: (input: { req: R; id: string }) => Promise<{ status: string; data?: Buffer }>;
}
export interface StudioServiceOptions<R extends StudioRequest> {
  enabled: boolean;
  textEnabled: boolean;
  /** Users allowed to use STUDIO generation (IDs). Image/video also need the demo allowlist. */
  users: ReadonlySet<string>;
  quota: ReturnType<typeof createStudioQuota>;
  textProvider: TextProvider | null;
  image: ImageModule<R>;
  video: VideoModule<R>;
  onUsage?: (event: { kind: string; user: string; credits: number; outcome: string }) => void;
}

export const studioLabels = Object.freeze({
  image: 'HIGHLANDER Imagen', video: 'HIGHLANDER Video', text: 'HIGHLANDER Historias',
});

const pendingErrors = new Set(['demo_limit', 'demo_not_authorized', 'invalid_prompt', 'demo_invalid_prompt', 'demo_aborted']);
const errorCode = (error: unknown) => (error instanceof Error ? error.message : '');

export function detectImageMime(base64: string) {
  if (base64.startsWith('iVBORw0KGgo')) return 'image/png';
  if (base64.startsWith('/9j/')) return 'image/jpeg';
  if (base64.startsWith('UklGR')) return 'image/webp';
  return null;
}

function validPrompt(prompt: unknown): prompt is string {
  return typeof prompt === 'string' && prompt.trim().length >= 3 && prompt.length <= 2000;
}

export function createStudioService<R extends StudioRequest>(options: StudioServiceOptions<R>) {
  const { enabled, textEnabled, users, quota, textProvider, image, video, onUsage = () => undefined } = options;

  const who = (req: R) => {
    const account = req.user ?? {};
    const user = String(account.id ?? account._id ?? '');
    const tenant = account.tenantId == null ? null : String(account.tenantId);
    return { user, tenant };
  };
  const allowed = (req: R) => enabled && quota.usable && users.has(who(req).user);
  const textReady = (req: R) => allowed(req) && textEnabled && !!textProvider;

  async function charge(req: R, cost: StudioCost) {
    const { user, tenant } = who(req);
    return quota.claim(user, tenant, cost);
  }

  async function status(req: R) {
    const { user, tenant } = who(req);
    const open = allowed(req);
    return {
      enabled: open,
      credits: { remaining: open ? await quota.remaining(user, tenant) : 0, daily: open ? quota.dailyCredits : 0 },
      capabilities: {
        image: { label: studioLabels.image, available: open && image.available(req), cost: studioCosts.image },
        video: {
          label: studioLabels.video, available: open && video.available(req), cost: studioCosts.video,
          seconds: 5, audio: false,
        },
        text: {
          label: studioLabels.text, available: textReady(req), kinds: studioTextKinds, lengths: studioTextLengths,
          costs: { corta: studioCosts.text_short, media: studioCosts.text_medium, larga: studioCosts.text_long },
        },
      },
    };
  }

  async function generateImage(req: R, prompt: unknown, signal?: AbortSignal) {
    if (!validPrompt(prompt)) return { status: 400 as const, error: 'prompt_invalido' };
    if (!allowed(req) || !image.available(req)) return { status: 403 as const, error: 'no_disponible' };
    const release = await charge(req, 'image');
    if (!release) return { status: 429 as const, error: 'sin_creditos' };
    if (!image.admit(req, prompt)) {
      await release();
      return { status: 403 as const, error: 'no_disponible' };
    }
    try {
      const { data } = await image.generate({ req, prompt, signal });
      const mime = detectImageMime(data);
      onUsage({ kind: 'image', user: who(req).user, credits: studioCosts.image, outcome: mime ? 'ok' : 'invalid' });
      if (!mime) return { status: 502 as const, error: 'imagen_invalida' };
      return { status: 200 as const, image: { label: studioLabels.image, mime, data } };
    } catch (error) {
      const code = errorCode(error);
      if (pendingErrors.has(code)) await release();
      onUsage({ kind: 'image', user: who(req).user, credits: pendingErrors.has(code) ? 0 : studioCosts.image, outcome: code });
      return code === 'demo_limit'
        ? { status: 429 as const, error: 'cupo_global_agotado' }
        : { status: 502 as const, error: 'servicio_no_disponible' };
    }
  }

  async function generateVideo(req: R, prompt: unknown, signal?: AbortSignal) {
    if (!validPrompt(prompt)) return { status: 400 as const, error: 'prompt_invalido' };
    if (!allowed(req) || !video.available(req)) return { status: 403 as const, error: 'no_disponible' };
    const release = await charge(req, 'video');
    if (!release) return { status: 429 as const, error: 'sin_creditos' };
    if (!video.admit(req, prompt)) {
      await release();
      return { status: 403 as const, error: 'no_disponible' };
    }
    try {
      const { id } = await video.submit({ req, prompt, signal });
      onUsage({ kind: 'video', user: who(req).user, credits: studioCosts.video, outcome: 'submitted' });
      return { status: 202 as const, video: { id, label: studioLabels.video, seconds: 5, audio: false } };
    } catch (error) {
      const code = errorCode(error);
      if (pendingErrors.has(code)) await release();
      onUsage({ kind: 'video', user: who(req).user, credits: pendingErrors.has(code) ? 0 : studioCosts.video, outcome: code });
      return code === 'demo_limit'
        ? { status: 429 as const, error: 'cupo_global_agotado' }
        : { status: 502 as const, error: 'servicio_no_disponible' };
    }
  }

  /** Status/download of an owned video job. Never creates a new paid job. */
  async function videoStatus(req: R, id: unknown) {
    if (!allowed(req) || typeof id !== 'string') return { status: 404 as const };
    const result = await video.get({ req, id });
    if (result.status === 'not_found') return { status: 404 as const };
    if (result.status === 'completed' && result.data) return { status: 200 as const, mp4: result.data };
    return { status: 200 as const, state: result.status };
  }

  async function generateText(req: R, body: unknown, signal?: AbortSignal) {
    const request = validateTextRequest(body);
    if (!request) return { status: 400 as const, error: 'solicitud_invalida' };
    if (!textReady(req) || !textProvider) return { status: 403 as const, error: 'no_disponible' };
    const cost: StudioCost = request.length === 'larga' ? 'text_long' : request.length === 'media' ? 'text_medium' : 'text_short';
    const release = await charge(req, cost);
    if (!release) return { status: 429 as const, error: 'sin_creditos' };
    try {
      signal?.throwIfAborted();
    } catch {
      await release();
      return { status: 499 as const, error: 'cancelado' };
    }
    try {
      const completion = await textProvider({ ...buildTextPrompt(request), signal });
      const { title, body: text } = shapeText(completion.text);
      onUsage({ kind: 'text', user: who(req).user, credits: studioCosts[cost], outcome: 'ok' });
      if (!text) return { status: 502 as const, error: 'servicio_no_disponible' };
      return {
        status: 200 as const,
        story: { label: studioLabels.text, kind: request.kind, length: request.length, title, text, credits: studioCosts[cost] },
      };
    } catch {
      onUsage({ kind: 'text', user: who(req).user, credits: studioCosts[cost], outcome: 'error' });
      return { status: 502 as const, error: 'servicio_no_disponible' };
    }
  }

  return { status, generateImage, generateVideo, videoStatus, generateText };
}
