import type { UseQueryResult } from '@tanstack/react-query';
import type { BackupsResponse } from './api';
import { errorText, formatDate, formatInt } from './format';

const states: Record<BackupsResponse['state'], string> = {
  al_dia: 'Al día (último respaldo hace 26 h o menos)',
  atrasado: 'ATRASADO: el último respaldo tiene más de 26 h',
  sin_configurar: 'Sin configurar: no hay archivo de estado de respaldos (HIGHLANDER_BACKUP_STATUS_FILE)',
  ilegible: 'Archivo de estado ilegible',
};

export default function Backups({ query }: { query: UseQueryResult<BackupsResponse> }) {
  const data = query.data;
  if (query.isLoading) return <p className="hla-muted">Cargando respaldos…</p>;
  if (query.isError || !data) return <p className="hla-error" role="alert">{errorText(query.error)}</p>;
  const last = data.last;
  const total = last?.collections.reduce((sum, c) => sum + c.count, 0) ?? 0;

  return (
    <div className="hla-stack">
      <h2>Respaldos de la base de datos</h2>
      <article className={'hla-kill ' + (data.state === 'al_dia' ? 'hla-ok' : 'hla-danger')}>
        <strong>{states[data.state]}</strong>
      </article>
      {last && (
        <dl className="hla-dl">
          <dt>Fecha</dt><dd>{formatDate(last.createdAt)}</dd>
          <dt>Base</dt><dd>{last.database ?? 'Sin dato'}</dd>
          <dt>Archivo</dt><dd>{last.archive ?? 'Sin dato'}</dd>
          <dt>Cifrado</dt><dd>{last.encrypted ? 'Sí (GPG)' : 'No'}</dd>
          <dt>Huella sha256</dt><dd><code>{last.sha256 ?? 'Sin dato'}</code></dd>
          <dt>Colecciones / documentos</dt><dd>{formatInt(last.collections.length)} / {formatInt(total)}</dd>
          <dt>Restauración verificada</dt><dd>{last.restoreVerifiedAt ? formatDate(last.restoreVerifiedAt) : 'Nunca: falta un simulacro de restauración'}</dd>
        </dl>
      )}
      <h3>Procedimiento</h3>
      <ol className="hla-steps">{data.procedure.map((step) => <li key={step}>{step}</li>)}</ol>
      <p className="hla-muted">El panel solo muestra el estado. Los respaldos se ejecutan en el servidor con los scripts; la conexión nunca se muestra aquí.</p>
    </div>
  );
}
