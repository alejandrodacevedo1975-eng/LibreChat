import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiBaseUrl, request } from 'librechat-data-provider';
import { useAuthContext } from '~/hooks/AuthContext';

export type Tab = 'uso' | 'limites' | 'guard' | 'actividad' | 'respaldos';

export type KillSwitch = {
  active: boolean;
  reason: string | null;
  changedAt: string | null;
  changedBy: string | null;
};
export type PlanLimits = { userDayMicroUsd: number; userMonthMicroUsd: number; dailyRequests: number };
export type Tariff = { inputPerMTokMicroUsd: number; outputPerMTokMicroUsd: number } | null;
export type Settings = {
  version: number;
  killSwitch: KillSwitch;
  global: { platformDayMicroUsd: number; platformMonthMicroUsd: number };
  plans: Record<string, PlanLimits>;
  tariffs: Record<string, Tariff>;
  copPerUsd: number | null;
  freeBudget?: { dayMicroUsd: number; monthMicroUsd: number };
  operationCredits?: Record<string, number>;
  updatedAt: string | null;
  updatedBy: string | null;
};
export type CatalogItem = { id: string; label: string };
export type Overview = {
  operator: boolean;
  store: string;
  killSwitch: KillSwitch & { forcedByEnv: boolean; enforced: boolean };
  monitors: { security: boolean; usage: boolean; providerCosts: boolean };
  catalog: { plans: CatalogItem[]; modes: CatalogItem[]; eventTypes: CatalogItem[]; resumeConfirmation: string };
};
export type Money = { microUsd: number; cop: number | null };
export type UsageReport = {
  dayUtc: string | null;
  durable: boolean;
  ledgerState: string;
  transactionsState: string;
  copPerUsd: number | null;
  totals: {
    reportedToday: Money;
    ledger: Money;
    consumed: Money;
    estimatedToday: Money;
    inputTokens: number;
    outputTokens: number;
  };
  byUser: {
    user: string;
    planLabel: string;
    inputTokens: number;
    outputTokens: number;
    reportedMicroUsd: number;
    ledgerMicroUsd: number;
    ledgerReservedMicroUsd: number;
    consumedMicroUsd: number;
    requests: number;
  }[];
  byPlan: { plan: string; label: string; users: number; inputTokens: number; outputTokens: number; costMicroUsd: number }[];
  byMode: {
    mode: string;
    label: string;
    inputTokens: number;
    outputTokens: number;
    estimatedMicroUsd: number | null;
    ledgerMicroUsd: number;
    consumedMicroUsd: number;
    requests: number;
  }[];
  byDay: {
    day: string;
    operations: number;
    settledMicroUsd: number;
    reservedMicroUsd: number;
    consumedMicroUsd: number;
    requests: number;
    users: number;
    inputTokens: number;
    outputTokens: number;
  }[];
  notes: string[];
};
export type CommercialPlanLimits = {
  plan: string;
  label: string;
  limits: { messagesDay: number; creditsDay: number; photoEditsDay: number; storageMb: number; monthlyCredits: number };
};
export type LimitsResponse = {
  settings: Settings;
  operator: boolean;
  forcedByEnv: boolean;
  enforced: boolean;
  resumeConfirmation: string;
  commercialLimits: CommercialPlanLimits[] | null;
  budgets?: BudgetStatus | null;
};
export type BudgetStatus = {
  budgets: { id: string; capMicroUsd: number | null; spentMicroUsd: number; reservedMicroUsd: number }[];
  pendingCount: number;
  pending: { at: string; reason: string; path: string; plan: string | null; reservedMicroUsd: number; chargedMicroUsd: number }[];
};
export type ChangeDetail = { path: string; before: number | boolean | null; after: number | boolean | null };
export type AdminEvent = {
  type: string;
  label?: string;
  at: string;
  actor?: string;
  method?: string;
  details?: { changes?: ChangeDetail[]; reason?: string; export?: string; status?: number; code?: string };
};
export type GuardResponse = {
  securityEnabled: boolean;
  security: { windowStart?: string; windowSeconds?: number; counts?: Record<string, number>;
    alerts?: { type: string; count: number; threshold: number }[] } | null;
  incidents: AdminEvent[];
  note: string;
};
export type ActivityFilter = { type: string; from: string; to: string; actor: string };
export type ActivityResponse = { durable: boolean; events: AdminEvent[] };
export type BackupsResponse = {
  state: 'al_dia' | 'atrasado' | 'sin_configurar' | 'ilegible';
  last: {
    createdAt: string | null;
    database: string | null;
    archive: string | null;
    sha256: string | null;
    encrypted: boolean;
    collections: { name: string; count: number }[];
    restoreVerifiedAt: string | null;
  } | null;
  procedure: string[];
};
export type LimitsPatch = {
  global?: Partial<Settings['global']>;
  plans?: Record<string, Partial<PlanLimits>>;
  tariffs?: Record<string, Tariff>;
  copPerUsd?: number | null;
  freeBudget?: Partial<{ dayMicroUsd: number; monthMicroUsd: number }>;
  operationCredits?: Record<string, number>;
};
export type KillSwitchBody = { active: boolean; reason?: string; confirm?: string };

const base = () => apiBaseUrl() + '/api/admin/highlander-admin';

function query(filter: ActivityFilter): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(filter)) {
    if (value) params.set(key, value);
  }
  const text = params.toString();
  return text ? '?' + text : '';
}

/** Descarga CSV con la sesión actual (cabecera Authorization global de axios). */
export async function downloadCsv(path: string, fallbackName: string): Promise<void> {
  const blob = await request.get<Blob>(base() + path, { responseType: 'blob' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fallbackName;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

export function useHighlanderAdmin(tab: Tab, filter: ActivityFilter) {
  const { user, token } = useAuthContext();
  const enabled = user?.role === 'ADMIN' && !!token;
  const key = ['highlanderAdmin', user?.id];
  const cache = useQueryClient();
  const overview = useQuery<Overview>({
    queryKey: [...key, 'overview'], enabled, retry: false, refetchInterval: 15000,
    queryFn: ({ signal }) => request.get(base() + '/overview', { signal }),
  });
  const usage = useQuery<UsageReport>({
    queryKey: [...key, 'usage'], enabled: enabled && tab === 'uso', retry: false, refetchInterval: 30000,
    queryFn: ({ signal }) => request.get(base() + '/usage', { signal }),
  });
  const limits = useQuery<LimitsResponse>({
    queryKey: [...key, 'limits'], enabled: enabled && tab === 'limites', retry: false,
    queryFn: ({ signal }) => request.get(base() + '/limits', { signal }),
  });
  const guard = useQuery<GuardResponse>({
    queryKey: [...key, 'guard'], enabled: enabled && tab === 'guard', retry: false, refetchInterval: 15000,
    queryFn: ({ signal }) => request.get(base() + '/guard', { signal }),
  });
  const activity = useQuery<ActivityResponse>({
    queryKey: [...key, 'activity', filter], enabled: enabled && tab === 'actividad', retry: false,
    queryFn: ({ signal }) => request.get(base() + '/activity' + query(filter), { signal }),
  });
  const backups = useQuery<BackupsResponse>({
    queryKey: [...key, 'backups'], enabled: enabled && tab === 'respaldos', retry: false,
    queryFn: ({ signal }) => request.get(base() + '/backups', { signal }),
  });
  const refresh = () => cache.invalidateQueries({ queryKey: key });
  const saveLimits = useMutation({
    mutationFn: (patch: LimitsPatch): Promise<{ settings: Settings }> => request.put(base() + '/limits', patch),
    onSuccess: refresh,
  });
  const setKillSwitch = useMutation({
    mutationFn: (body: KillSwitchBody): Promise<{ settings: Settings }> => request.post(base() + '/kill-switch', body),
    onSuccess: refresh,
  });
  const activityCsvPath = '/activity.csv' + query(filter);
  return { enabled, overview, usage, limits, guard, activity, backups, saveLimits, setKillSwitch, activityCsvPath };
}
