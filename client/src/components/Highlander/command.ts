import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiBaseUrl, request } from 'librechat-data-provider';
import { useAuthContext } from '~/hooks/AuthContext';

export const missionAgents = ['builder', 'engineering', 'marketing', 'research'] as const;
export type MissionAgent = (typeof missionAgents)[number];
export type MissionDraft = { action: 'mission'; instruction: string; agents: MissionAgent[] };
export type Draft = MissionDraft | { action: 'propose'; domain: string; summary: string; quoteMicroUsd: 0 };
type Decision = { id: string; domain: string; summary: string; status: string };
type State = { paused: boolean; pending: number; decisions?: Decision[];
  workers: { agent: string; worker?: string; status: string;
    lastCheckpointAt?: number | null }[] | null };
export type Mission = { id: string; status: string; instruction: string; diagnosis?: string;
  mission: { agents: MissionAgent[]; verified: number; total: number; currentAgent?: MissionAgent;
    costMicroUsd: number; results: { agent: string; evidence: string; provenance: string }[] } };
export type Report = { missions: number | null; failedMissions: number | null; missionUsers: number | null;
  revenuesMicroUsd: number | null; expensesMicroUsd: number | null; observations: {
    usage: { observedUsers: number; providers: { reportedInputTokens: number; reportedOutputTokens: number }[] } | null;
    securityWindow: { alerts: { type: string }[] } | null;
  } };
const endpoint = () => apiBaseUrl() + '/api/admin/highlander-guard/command';

export function useCommand(enabled: boolean, visible = false, day = '') {
  const { user, token } = useAuthContext();
  const available = enabled && !!user?.id && !!token;
  const key = ['highlanderCommand', user?.id, user?.tenantId];
  const cache = useQueryClient();
  const query = useQuery<State>({
    queryKey: [...key, 'state'], enabled: available && visible, retry: false,
    refetchInterval: 5000,
    queryFn: ({ signal }) => request.get(endpoint(), { signal }),
  });
  const missions = useQuery<{ missions: Mission[] | null }>({
    queryKey: [...key, 'missions'], enabled: available && visible, retry: false,
    refetchInterval: 5000, queryFn: ({ signal }) => request.get(endpoint() + '/missions', { signal }),
  });
  const report = useQuery<Report>({
    queryKey: [...key, 'report', day], enabled: available && visible && !!day, retry: false,
    refetchInterval: 15000,
    queryFn: ({ signal }) => request.get(endpoint() + '/reports/' + encodeURIComponent(day), { signal }),
  });
  const refresh = () => cache.invalidateQueries({ queryKey: key });
  const preview = useMutation({
    mutationFn: (instruction: string): Promise<Draft> =>
      request.post(endpoint() + '/interpret', { instruction }),
  });
  const submit = useMutation({
    mutationFn: (draft: Draft | { action: 'decide'; id: string; approved: boolean }) =>
      draft.action === 'mission'
        ? request.post(endpoint() + '/missions', { ...draft, id: crypto.randomUUID() })
        : request.post(endpoint(), draft),
    onSuccess: refresh,
  });
  const cancel = useMutation({
    mutationFn: (id: string) => request.post(endpoint() + '/missions/' + encodeURIComponent(id) + '/cancel', {}),
    onSuccess: refresh,
  });
  return { available, query, missions, report, preview, submit, cancel };
}
