import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiBaseUrl, request } from 'librechat-data-provider';
import { useLocalize } from '~/hooks';
import { useAuthContext } from '~/hooks/AuthContext';

type Status = 'planned' | 'building' | 'verifying' | 'completed' | 'failed' | 'cancelled';
type Job = { id: string; status: Status; scope: string };
type Result = { job: Job | null };

const endpoint = () => apiBaseUrl() + '/api/agents/autonomy';
const active = (job: Job | null | undefined) =>
  job != null && ['planned', 'building', 'verifying'].includes(job.status);

export function useHighlanderAutonomy(enabled: boolean, scope: string) {
  const { user, token } = useAuthContext();
  const available = enabled && Boolean(user?.id && token);
  const queryClient = useQueryClient();
  const key = ['highlanderAutonomy', user?.id, user?.tenantId, scope];
  const query = useQuery<Result>({
    queryKey: key,
    queryFn: ({ signal }) => request.get(endpoint() + '?scope=' + encodeURIComponent(scope), { signal }),
    enabled: available,
    refetchInterval: (result) => active(result?.job) ? 1000 : false,
    retry: false,
  });

  const start = useMutation({
    mutationFn: ({ instruction, id }: { instruction: string; id: string }): Promise<Result> =>
      request.post(endpoint(), { scope, instruction, id }),
    onSuccess: (result) => queryClient.setQueryData(key, result),
  });
  const cancel = useMutation({
    mutationFn: (id: string): Promise<Result> => request.post(endpoint() + '/' + id + '/cancel', {}),
    onSuccess: (result) => queryClient.setQueryData(key, result),
  });

  return {
    key: JSON.stringify(key),
    available,
    job: query.data?.job,
    start,
    cancel,
    error: query.isError || start.isError || cancel.isError,
  };
}

const statuses = {
  planned: 'com_ui_highlander_autonomy_planned',
  building: 'com_ui_highlander_autonomy_building',
  verifying: 'com_ui_highlander_autonomy_verifying',
  completed: 'com_ui_highlander_autonomy_completed',
  failed: 'com_ui_highlander_autonomy_failed',
  cancelled: 'com_ui_highlander_autonomy_cancelled',
} as const;

export function HighlanderAutonomy({ state }: { state: ReturnType<typeof useHighlanderAutonomy> }) {
  const localize = useLocalize();
  const [showPreview, setShowPreview] = useState(false);
  const [downloadError, setDownloadError] = useState(false);
  const id = state.job?.id;
  const ready = state.available && state.job?.status === 'completed';
  const preview = useQuery<{ html: string }>({
    queryKey: ['highlanderAutonomyArtifact', state.key, id],
    queryFn: ({ signal }) => request.get(endpoint() + '/' + id + '/artifact', { signal }),
    enabled: ready && showPreview,
    retry: false,
    cacheTime: 0,
  });

  async function download() {
    if (!id) return;
    setDownloadError(false);
    try {
      const data = await request.get<Blob>(endpoint() + '/' + id + '/artifact?download=1', {
        responseType: 'blob',
      });
      const href = URL.createObjectURL(data);
      const link = document.createElement('a');
      link.href = href;
      link.download = 'highlander-app.html';
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(href), 1000);
    } catch {
      setDownloadError(true);
    }
  }

  if (!state.available || (!state.job && !state.start.isLoading && !state.error)) return null;
  return (
    <section className="w-full text-sm text-text-primary" aria-live="polite">
      {state.job && <p>{localize(statuses[state.job.status])}</p>}
      {state.start.isLoading && <p>{localize(statuses.planned)}</p>}
      {(state.error || preview.isError || downloadError) && (
        <p role="alert">{localize('com_ui_highlander_autonomy_error')}</p>
      )}
      {id && active(state.job) && (
        <button type="button" className="underline" disabled={state.cancel.isLoading} onClick={() => state.cancel.mutate(id)}>
          {localize('com_ui_highlander_autonomy_cancel')}
        </button>
      )}
      {ready && (
        <div className="flex gap-4">
          <button type="button" className="underline" aria-expanded={showPreview} onClick={() => setShowPreview(!showPreview)}>
            {localize('com_ui_highlander_autonomy_preview')}
          </button>
          <button type="button" className="underline" onClick={() => void download()}>
            {localize('com_ui_highlander_autonomy_download')}
          </button>
        </div>
      )}
      {ready && showPreview && preview.data && (
        <iframe
          className="h-56 w-full rounded border"
          title={localize('com_ui_highlander_autonomy_preview')}
          sandbox="allow-scripts"
          referrerPolicy="no-referrer"
          srcDoc={preview.data.html}
        />
      )}
    </section>
  );
}
