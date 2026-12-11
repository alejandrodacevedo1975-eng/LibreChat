import { useState } from 'react';
import type { UseQueryResult } from '@tanstack/react-query';
import type { ActivityFilter, ActivityResponse, AdminEvent, CatalogItem } from './api';
import { errorText, formatDate, shortId } from './format';
import { downloadCsv } from './api';

function detail(event: AdminEvent): string {
  const d = event.details;
  if (!d) return '';
  const parts: string[] = [];
  if (d.changes?.length) {
    parts.push(d.changes.map((c) => c.path + ': ' + String(c.before) + ' → ' + String(c.after)).join('; '));
  }
  if (d.reason) parts.push('Motivo: ' + d.reason);
  if (d.export) parts.push('Exportó: ' + (d.export === 'usage' ? 'uso' : 'actividad'));
  if (d.code) parts.push('Código: ' + d.code);
  if (d.status) parts.push('HTTP ' + d.status);
  return parts.join(' · ');
}

export default function Activity({ query, filter, onFilter, eventTypes, csvPath }: {
  query: UseQueryResult<ActivityResponse>;
  filter: ActivityFilter;
  onFilter: (filter: ActivityFilter) => void;
  eventTypes: CatalogItem[];
  csvPath: string;
}) {
  const [draft, setDraft] = useState<ActivityFilter>(filter);
  const [exportError, setExportError] = useState('');
  const events = query.data?.events ?? [];
  const exportCsv = () => {
    setExportError('');
    downloadCsv(csvPath, 'highlander-actividad.csv').catch((error: unknown) => setExportError(errorText(error)));
  };

  return (
    <div className="hla-stack">
      <div className="hla-row">
        <h2>Registros de actividad</h2>
        <button type="button" onClick={exportCsv}>Exportar CSV</button>
      </div>
      <div className="hla-grid">
        <label>Tipo
          <select value={draft.type} onChange={(e) => setDraft({ ...draft, type: e.target.value })}>
            <option value="">Todos</option>
            {eventTypes.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}
          </select>
        </label>
        <label>Desde<input type="date" value={draft.from} onChange={(e) => setDraft({ ...draft, from: e.target.value })} /></label>
        <label>Hasta<input type="date" value={draft.to} onChange={(e) => setDraft({ ...draft, to: e.target.value })} /></label>
        <label>ID de administrador<input value={draft.actor} maxLength={24} placeholder="24 caracteres" onChange={(e) => setDraft({ ...draft, actor: e.target.value.trim() })} /></label>
      </div>
      <div className="hla-row">
        <button type="button" onClick={() => onFilter(draft)}>Aplicar filtros</button>
        <button type="button" onClick={() => { const empty = { type: '', from: '', to: '', actor: '' }; setDraft(empty); onFilter(empty); }}>Limpiar</button>
      </div>
      {exportError && <p className="hla-error" role="alert">{exportError}</p>}
      {query.isLoading && <p className="hla-muted">Cargando actividad…</p>}
      {query.isError && <p className="hla-error" role="alert">{errorText(query.error)}</p>}
      {query.data && !query.data.durable && (
        <p className="hla-notes">Registro en memoria del proceso (base de datos no disponible): se pierde al reiniciar.</p>
      )}
      <div className="hla-table"><table>
        <thead><tr><th>Fecha</th><th>Evento</th><th>Administrador</th><th>Método</th><th>Detalle</th></tr></thead>
        <tbody>{events.length === 0 ? <tr><td colSpan={5}>Sin eventos para estos filtros.</td></tr> : events.map((e) => (
          <tr key={e.at + e.type + (e.actor ?? '')}><td>{formatDate(e.at)}</td><td>{e.label ?? e.type}</td>
            <td title={e.actor}>{shortId(e.actor)}</td><td>{e.method ?? ''}</td><td>{detail(e)}</td></tr>
        ))}</tbody>
      </table></div>
    </div>
  );
}
