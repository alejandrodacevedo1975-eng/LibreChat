import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiBaseUrl, request } from 'librechat-data-provider';
import { useLocalize } from '~/hooks';
import { useAuthContext } from '~/hooks/AuthContext';
import { HighlanderBuilderPreview } from './HighlanderBuilderPreview';
import { HighlanderBuilderCatalog } from './HighlanderBuilderCatalog';

type Status = 'planned' | 'building' | 'verifying' | 'completed' | 'failed' | 'cancelled';
type Job = { id: string; status: Status; scope: string; projectId?: string; revision?: number };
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
    mutationFn: (
      command: { instruction: string; id: string; parentId?: string; mode?: 'revise' | 'continue' },
    ): Promise<Result> => request.post(endpoint(), { ...command, scope }),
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

export function hasAutonomyFeedback(state: ReturnType<typeof useHighlanderAutonomy>) {
  return state.available && Boolean(state.job || state.start.isLoading || state.error);
}

export function HighlanderAutonomy({ state }: { state: ReturnType<typeof useHighlanderAutonomy> }) {
  const localize = useLocalize();
  const [showPreview, setShowPreview] = useState(false);
  const [downloadError, setDownloadError] = useState(false);
  const [selected, setSelected] = useState<string>();
  const latestId = state.job?.id;
  const versions = useQuery<{ versions: Job[] }>({
    queryKey: ['highlanderAutonomyVersions', state.key, latestId, state.job?.status],
    queryFn: ({ signal }) => request.get(endpoint() + '/' + latestId + '/versions', { signal }),
    enabled: state.available && !!state.job?.projectId && !active(state.job),
    retry: false,
    cacheTime: 0,
  });
  const current = versions.data?.versions.find((version) => version.id === selected) ?? state.job;
  const id = current?.id;
  const ready = state.available && current?.status === 'completed';
  const preview = useQuery<{ html: string }>({
    queryKey: ['highlanderAutonomyArtifact', state.key, id],
    queryFn: ({ signal }) => request.get(endpoint() + '/' + id + '/artifact', { signal }),
    enabled: ready && showPreview,
    retry: false,
    cacheTime: 0,
  });

  async function download(source = false) {
    if (!id) return;
    setDownloadError(false);
    try {
      const data = source
        ? new Blob([JSON.stringify(await request.get(endpoint() + '/' + id + '/files'), null, 2)], {
            type: 'application/json',
          })
        : await request.get<Blob>(endpoint() + '/' + id + '/artifact?download=1', {
            responseType: 'blob',
          });
      const href = URL.createObjectURL(data);
      const link = document.createElement('a');
      link.href = href;
      link.download = source ? 'highlander-project.json' : 'highlander-app.html';
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(href), 1000);
    } catch {
      setDownloadError(true);
    }
  }

  if (!hasAutonomyFeedback(state)) return null;
  return (
    <section className="w-full min-w-0 space-y-1 text-sm text-text-primary [overflow-wrap:anywhere]" aria-live="polite">
      {current && <p>{localize(statuses[current.status])}</p>}
      {(versions.data?.versions.length ?? 0) > 1 && (
        <label>
          {localize('com_ui_highlander_autonomy_version')}
          <select
            className="ms-2 rounded border bg-transparent"
            value={id}
            onChange={(event) => { setSelected(event.target.value); setShowPreview(false); }}
          >
            {versions.data?.versions.map((version) => (
              <option key={version.id} value={version.id}>{version.revision}</option>
            ))}
          </select>
        </label>
      )}
      {state.start.isLoading && <p>{localize(statuses.planned)}</p>}
      {(state.error || downloadError) && (
        <p role="alert">{localize('com_ui_highlander_autonomy_error')}</p>
      )}
      {latestId && active(state.job) && (
        <button type="button" className="underline" disabled={state.cancel.isLoading} onClick={() => state.cancel.mutate(latestId)}>
          {localize('com_ui_highlander_autonomy_cancel')}
        </button>
      )}
      {ready && (
        <div className="highlander-builder-actions">
          <button type="button" aria-haspopup="dialog" onClick={() => setShowPreview(true)}>
            {localize('com_ui_highlander_autonomy_preview')}
          </button>
          <button type="button" onClick={() => void download()}>
            {localize('com_ui_highlander_autonomy_download')}
          </button>
          {current?.projectId && (
            <button type="button" onClick={() => void download(true)}>
              {localize('com_ui_highlander_autonomy_files')}
            </button>
          )}
        </div>
      )}
      {ready && id && current?.projectId && (
        <HighlanderBuilderCatalog key={id} jobId={id} projectId={current.projectId} />
      )}
      {ready && showPreview && (
        <HighlanderBuilderPreview
          html={preview.data?.html}
          error={preview.isError}
          onClose={() => setShowPreview(false)}
        />
      )}
    </section>
  );
}
