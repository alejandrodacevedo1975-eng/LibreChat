import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiBaseUrl, request } from 'librechat-data-provider';
import { useLocalize } from '~/hooks';
import { useAuthContext } from '~/hooks/AuthContext';

const statuses = {
  planned: 'com_ui_highlander_autonomy_planned',
  building: 'com_ui_highlander_autonomy_building',
  completed: 'com_ui_highlander_autonomy_completed',
  failed: 'com_ui_highlander_autonomy_failed',
  cancelled: 'com_ui_highlander_autonomy_cancelled',
} as const;
type Ticket = { id: string; status: keyof typeof statuses };
type Response = { job: Ticket | null };
const active = (ticket?: Ticket | null) => ticket?.status === 'planned' || ticket?.status === 'building';
const endpoint = () => apiBaseUrl() + '/api/agents/autonomy/engineering';

export function useEngineeringQueue(enabled: boolean, scope: string) {
  const { user, token } = useAuthContext();
  const available = enabled && !!user?.id && !!token;
  const key = ['highlanderEngineeringQueue', user?.id, user?.tenantId, scope];
  const client = useQueryClient();
  const latest = useQuery<Response>({
    queryKey: key, enabled: available, retry: false,
    queryFn: ({ signal }) => request.get(endpoint() + '?scope=' + encodeURIComponent(scope), { signal }),
    refetchInterval: (data) => active(data?.job) ? 1500 : false,
  });
  const send = useMutation({
    mutationFn: (instruction: string): Promise<Response> =>
      request.post(endpoint(), { instruction, scope, id: crypto.randomUUID() }),
    onSuccess: (response) => client.setQueryData(key, response),
  });
  const cancel = useMutation({
    mutationFn: (id: string) => request.post(endpoint() + '/' + id + '/cancel', {}),
    onSuccess: () => client.invalidateQueries({ queryKey: key }),
  });
  return { available, ticket: latest.data?.job, send, cancel, failed: latest.isError || send.isError || cancel.isError };
}

export function EngineeringQueue({ state }: { state: ReturnType<typeof useEngineeringQueue> }) {
  const t = useLocalize();
  if (!state.available || (!state.ticket && !state.failed && !state.send.isLoading)) return null;
  const ticket = state.ticket;
  return (
    <section className="w-full text-sm text-text-primary" aria-live="polite">
      {ticket && <p>ENGINEERING · {t(statuses[ticket.status])}</p>}
      {state.failed && <p role="alert">{t('com_ui_highlander_autonomy_error')}</p>}
      {ticket && active(ticket) && (
        <button type="button" className="underline" disabled={state.cancel.isLoading}
          onClick={() => state.cancel.mutate(ticket.id)}>
          {t('com_ui_highlander_autonomy_cancel')}
        </button>
      )}
    </section>
  );
}
