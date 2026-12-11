import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiBaseUrl, request } from 'librechat-data-provider';
import { useAuthContext } from '~/hooks/AuthContext';

export type StudioTextKind = 'historia' | 'novela' | 'guion';
export type StudioTextLength = 'corta' | 'media' | 'larga';
type Capability = { label: string; available: boolean; cost: number };
export type StudioStatus = {
  enabled: boolean;
  credits?: { remaining: number; daily: number };
  capabilities?: {
    image: Capability;
    video: Capability & { seconds: number; audio: boolean };
    text: { label: string; available: boolean; costs: Record<StudioTextLength, number> };
  };
};
export type StudioImage = { image: { label: string; mime: string; data: string } };
export type StudioVideoJob = { video: { id: string; label: string; seconds: number; audio: boolean } };
export type StudioStory = {
  story: { label: string; kind: StudioTextKind; length: StudioTextLength; title: string; text: string; credits: number };
};
export type StudioVideoState = { state: string } | { url: string };

export const studioEndpoint = () => apiBaseUrl() + '/api/highlander/studio';

export const studioErrors: Record<string, string> = {
  sin_creditos: 'No tienes créditos de STUDIO suficientes hoy.',
  cupo_global_agotado: 'El cupo de esta función está agotado por ahora.',
  no_disponible: 'Esta función no está habilitada para tu cuenta.',
  prompt_invalido: 'Escribe una descripción de 3 a 2000 caracteres.',
  solicitud_invalida: 'Revisa el tipo, la longitud y la premisa (máximo 1000 caracteres).',
  ocupado: 'Ya hay una generación en curso. Espera a que termine.',
  servicio_no_disponible: 'El servicio no respondió. No se reintentó automáticamente.',
};

export function studioErrorText(error: unknown) {
  const code = (error as { response?: { data?: { error?: string } } })?.response?.data?.error;
  return (code && studioErrors[code]) || 'No se pudo completar la solicitud.';
}

export function useStudio() {
  const { user, token } = useAuthContext();
  const available = Boolean(user?.id && token);
  const queryClient = useQueryClient();
  const key = ['highlanderStudio', user?.id, user?.tenantId];
  const status = useQuery<StudioStatus>({
    queryKey: key,
    queryFn: ({ signal }) => request.get(studioEndpoint() + '/status', { signal }),
    enabled: available,
    retry: false,
  });
  const refresh = () => void queryClient.invalidateQueries(key);
  const image = useMutation({
    mutationFn: (prompt: string): Promise<StudioImage> => request.post(studioEndpoint() + '/image', { prompt }),
    onSettled: refresh,
  });
  const video = useMutation({
    mutationFn: (prompt: string): Promise<StudioVideoJob> => request.post(studioEndpoint() + '/video', { prompt }),
    onSettled: refresh,
  });
  const text = useMutation({
    mutationFn: (input: { kind: StudioTextKind; length: StudioTextLength; premise: string }): Promise<StudioStory> =>
      request.post(studioEndpoint() + '/text', input),
    onSettled: refresh,
  });
  return { status, image, video, text };
}

/** One status read. Returns an object URL when the MP4 is ready. Never creates a new job. */
export async function readStudioVideo(id: string): Promise<StudioVideoState> {
  const blob = await request.get<Blob>(studioEndpoint() + '/video/' + encodeURIComponent(id), {
    responseType: 'blob',
  });
  if (blob.type === 'video/mp4') return { url: URL.createObjectURL(blob) };
  const parsed = JSON.parse(await blob.text()) as { state?: string };
  return { state: parsed.state ?? 'desconocido' };
}
