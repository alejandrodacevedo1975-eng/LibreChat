import { useQuery } from '@tanstack/react-query';
import { apiBaseUrl, request } from 'librechat-data-provider';

type CommercialMe = {
  credits: number | null;
  usage?: { creditsSpent?: number; creditsSpentMonth?: number };
};

const format = (n: number) => new Intl.NumberFormat('es-CO').format(Math.max(0, Math.round(n)));

/** Saldo único HIGHLANDER: créditos disponibles y consumidos hoy / este mes. */
export default function HighlanderCredits({ enabled }: { enabled: boolean }) {
  const query = useQuery<CommercialMe>({
    queryKey: ['highlanderCommercialMe'],
    queryFn: () => request.get(apiBaseUrl() + '/api/highlander/commercial/me'),
    enabled,
    staleTime: 30_000,
    refetchOnWindowFocus: true,
  });
  const data = query.data;
  if (!enabled || data == null || data.credits == null) {
    return null;
  }
  return (
    <div className="text-token-text-secondary ml-3 mr-2 py-2 text-sm" role="note">
      <div>Créditos disponibles: {format(data.credits)}</div>
      <div>
        Consumidos hoy: {format(data.usage?.creditsSpent ?? 0)} · Este mes:{' '}
        {format(data.usage?.creditsSpentMonth ?? 0)}
      </div>
    </div>
  );
}
