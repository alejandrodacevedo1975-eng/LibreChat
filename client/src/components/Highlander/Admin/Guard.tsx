import type { UseQueryResult } from '@tanstack/react-query';
import type { GuardResponse } from './api';
import { errorText, formatDate, formatInt, shortId } from './format';

const securityLabels: Record<string, string> = {
  browser_origin_denied: 'Solicitudes de origen no permitido',
  generation_access_denied: 'Accesos denegados a generaciones',
  finance_budget_denied: 'Gastos rechazados por presupuesto',
  two_factor_rate_limited: 'Intentos de 2FA limitados',
  finance_reconciliation_pending: 'Conciliaciones financieras pendientes',
};

export default function Guard({ query }: { query: UseQueryResult<GuardResponse> }) {
  const data = query.data;
  if (query.isLoading) return <p className="hla-muted">Cargando GUARD…</p>;
  if (query.isError || !data) return <p className="hla-error" role="alert">{errorText(query.error)}</p>;
  const counts = data.security?.counts ?? {};
  const alerts = data.security?.alerts ?? [];

  return (
    <div className="hla-stack">
      <h2>GUARD — seguridad</h2>
      {!data.securityEnabled && (
        <p className="hla-notes">El monitor de seguridad está apagado (HIGHLANDER_SECURITY_MONITOR≠true). No se muestran contadores ficticios.</p>
      )}
      {data.securityEnabled && (
        <>
          <p className="hla-muted">Ventana actual: {formatDate(data.security?.windowStart)} ({data.security?.windowSeconds ?? 60} s)</p>
          <div className="hla-cards">
            {Object.keys(securityLabels).map((type) => (
              <article key={type} className={alerts.some((a) => a.type === type) ? 'hla-danger' : ''}>
                <small>{securityLabels[type]}</small><strong>{formatInt(counts[type] ?? 0)}</strong>
                {alerts.some((a) => a.type === type) && <span>Umbral alcanzado</span>}
              </article>
            ))}
          </div>
        </>
      )}
      <h3>Incidentes administrativos recientes</h3>
      <div className="hla-table"><table>
        <thead><tr><th>Fecha</th><th>Evento</th><th>Administrador</th><th>Detalle</th></tr></thead>
        <tbody>{data.incidents.length === 0 ? <tr><td colSpan={4}>Sin incidentes registrados.</td></tr> : data.incidents.map((e) => (
          <tr key={e.at + e.type + (e.actor ?? '')}><td>{formatDate(e.at)}</td>
            <td>{e.type === 'admin_access_denied' ? 'Acceso denegado' : 'Cambio rechazado'}</td>
            <td title={e.actor}>{shortId(e.actor)}</td><td>{e.details?.code ?? (e.details?.status ? 'HTTP ' + e.details.status : '')}</td></tr>
        ))}</tbody>
      </table></div>
      <p className="hla-muted">{data.note}</p>
    </div>
  );
}
