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

/** Ejecutor en proceso de COMMAND/CITY (solo propietario). */
export const executorAgents = ['builder', 'qa', 'guard', 'finance', 'memory', 'research', 'marketing', 'studio'] as const;
export type ExecutorAgent = (typeof executorAgents)[number];
export type ExecutorTask = {
  id: string; instruction: string; status: string; diagnosis: string | null; createdAt: number;
  progress: { done: number; total: number }; requiredMicroUsd: number; authorizedMicroUsd: number;
  spentMicroUsd: number; iterations: number;
  steps: { agent: ExecutorAgent; status: string; attempts: number; summary: string | null; spentMicroUsd: number }[];
  artifact: { sha256: string; bytes: number } | null;
};
export type ExecutorMessage = { id: string; at: number; taskId: string; from: string; to: string; kind: string; body: string };
export type ExecutorState = {
  enabled: boolean; mode: 'stopped' | 'running' | 'standby';
  heartbeat: { at: number; outcome: string; taskId?: string } | null;
  budgets: { taskMicroUsd: number; dayMicroUsd: number; globalMicroUsd: number; aiStepQuoteMicroUsd: number;
    daySpentMicroUsd: number; dayReservedMicroUsd: number; globalSpentMicroUsd: number; globalReservedMicroUsd: number };
  agents: { agent: ExecutorAgent; requiresAi: boolean; label: string; connected: boolean }[];
  tasks: ExecutorTask[]; messages: ExecutorMessage[];
};

export function useCommandExecutor(enabled: boolean) {
  const { user, token } = useAuthContext();
  const available = enabled && !!user?.id && !!token;
  const key = ['highlanderCommand', user?.id, user?.tenantId];
  const cache = useQueryClient();
  const base = () => endpoint() + '/executor';
  const refresh = () => cache.invalidateQueries({ queryKey: key });
  const state = useQuery<ExecutorState>({
    queryKey: [...key, 'executor'], enabled: available, retry: false, refetchInterval: 5000,
    queryFn: ({ signal }) => request.get(base(), { signal }),
  });
  const create = useMutation({
    mutationFn: (task: { instruction: string; agents: ExecutorAgent[] }) =>
      request.post(base() + '/tasks', { ...task, id: crypto.randomUUID() }),
    onSuccess: refresh,
  });
  const spend = useMutation({
    mutationFn: ({ id, approved, maxMicroUsd }: { id: string; approved: boolean; maxMicroUsd?: number }) =>
      request.post(base() + '/tasks/' + encodeURIComponent(id) + '/spend', { approved, maxMicroUsd }),
    onSuccess: refresh,
  });
  const cancel = useMutation({
    mutationFn: (id: string) => request.post(base() + '/tasks/' + encodeURIComponent(id) + '/cancel', {}),
    onSuccess: refresh,
  });
  const tick = useMutation({ mutationFn: () => request.post(base() + '/tick', {}), onSuccess: refresh });
  const pause = useMutation({
    mutationFn: (paused: boolean) => request.post(endpoint(), { action: 'pause', paused }),
    onSuccess: refresh,
  });
  const download = async (id: string) => {
    const html = await request.get<string>(base() + '/tasks/' + encodeURIComponent(id) + '/artifact',
      { responseType: 'text' });
    const link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob([html], { type: 'text/html' }));
    link.download = 'highlander-' + id + '.html';
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  };
  return { available, state, create, spend, cancel, tick, pause, download };
}
