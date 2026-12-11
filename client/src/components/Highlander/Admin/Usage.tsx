import { useState } from 'react';
import type { UseQueryResult } from '@tanstack/react-query';
import type { UsageReport } from './api';
import { copFromMicro, errorText, formatCop, formatInt, formatUsd, shortId } from './format';
import { downloadCsv } from './api';

export default function Usage({ query }: { query: UseQueryResult<UsageReport> }) {
  const [exportError, setExportError] = useState('');
  const report = query.data;
  if (query.isLoading) return <p className="hla-muted">Cargando uso y costos…</p>;
  if (query.isError || !report) return <p className="hla-error" role="alert">{errorText(query.error)}</p>;
  const rate = report.copPerUsd;
  const exportCsv = () => {
    setExportError('');
    downloadCsv('/usage.csv', 'highlander-uso-' + (report.dayUtc ?? 'sin-fecha') + '.csv')
      .catch((error: unknown) => setExportError(errorText(error)));
  };

  return (
    <div className="hla-stack">
      <div className="hla-row">
        <h2>Uso y costos {report.dayUtc ? '— ' + report.dayUtc + ' (UTC)' : ''}</h2>
        <button type="button" onClick={exportCsv}>Exportar CSV</button>
      </div>
      {exportError && <p className="hla-error" role="alert">{exportError}</p>}
      <div className="hla-cards">
        <article><small>Costo reportado hoy</small><strong>{formatUsd(report.totals.reportedToday.microUsd)}</strong>
          <span>{formatCop(report.totals.reportedToday.cop)}</span></article>
        <article><small>Costo estimado hoy (tarifas de referencia)</small><strong>{formatUsd(report.totals.estimatedToday.microUsd)}</strong>
          <span>{formatCop(report.totals.estimatedToday.cop)}</span></article>
        <article><small>Consumo saldo nativo (31 días)</small><strong>{formatUsd(report.totals.consumed.microUsd)}</strong>
          <span>{formatCop(report.totals.consumed.cop)}</span></article>
        <article><small>Reservas liquidadas (libro, 31 días)</small><strong>{formatUsd(report.totals.ledger.microUsd)}</strong>
          <span>{formatCop(report.totals.ledger.cop)}</span></article>
        <article><small>Tokens hoy (entrada / salida)</small>
          <strong>{formatInt(report.totals.inputTokens)} / {formatInt(report.totals.outputTokens)}</strong>
          <span>{rate ? 'Tasa de referencia: ' + formatInt(rate) + ' COP/USD' : 'Sin tasa COP configurada'}</span></article>
      </div>
      {report.notes.length > 0 && (
        <ul className="hla-notes">{report.notes.map((note) => <li key={note}>{note}</li>)}</ul>
      )}
      <h3>Por modo comercial</h3>
      <div className="hla-table"><table>
        <thead><tr><th>Modo</th><th>Tokens hoy (entrada / salida)</th><th>Estimado hoy</th><th>Consumo 31 días</th><th>Transacciones</th><th>Liquidado (libro)</th></tr></thead>
        <tbody>{report.byMode.map((m) => (
          <tr key={m.mode}><td>{m.label}</td><td>{formatInt(m.inputTokens)} / {formatInt(m.outputTokens)}</td>
            <td>{m.estimatedMicroUsd == null ? 'Sin tarifa' : formatUsd(m.estimatedMicroUsd)}</td>
            <td>{formatUsd(m.consumedMicroUsd)}</td><td>{formatInt(m.requests)}</td>
            <td>{formatUsd(m.ledgerMicroUsd)}</td></tr>
        ))}</tbody>
      </table></div>
      <h3>Por plan</h3>
      <div className="hla-table"><table>
        <thead><tr><th>Plan</th><th>Usuarios</th><th>Tokens entrada</th><th>Tokens salida</th><th>Costo (USD)</th><th>Costo (COP ref.)</th></tr></thead>
        <tbody>{report.byPlan.length === 0 ? <tr><td colSpan={6}>Sin consumo registrado.</td></tr> : report.byPlan.map((p) => (
          <tr key={p.plan}><td>{p.label}</td><td>{formatInt(p.users)}</td><td>{formatInt(p.inputTokens)}</td>
            <td>{formatInt(p.outputTokens)}</td><td>{formatUsd(p.costMicroUsd)}</td><td>{copFromMicro(p.costMicroUsd, rate)}</td></tr>
        ))}</tbody>
      </table></div>
      <h3>Por usuario</h3>
      <div className="hla-table"><table>
        <thead><tr><th>Usuario</th><th>Plan</th><th>Tokens hoy (entrada / salida)</th><th>Consumo 31 días</th><th>Transacciones</th><th>Reportado hoy</th><th>Liquidado</th><th>Reservado</th></tr></thead>
        <tbody>{report.byUser.length === 0 ? <tr><td colSpan={8}>Sin consumo registrado.</td></tr> : report.byUser.slice(0, 200).map((u) => (
          <tr key={u.user}><td title={u.user}>{shortId(u.user)}</td><td>{u.planLabel}</td>
            <td>{formatInt(u.inputTokens)} / {formatInt(u.outputTokens)}</td><td>{formatUsd(u.consumedMicroUsd)}</td>
            <td>{formatInt(u.requests)}</td><td>{formatUsd(u.reportedMicroUsd)}</td><td>{formatUsd(u.ledgerMicroUsd)}</td>
            <td>{formatUsd(u.ledgerReservedMicroUsd)}</td></tr>
        ))}</tbody>
      </table></div>
      <h3>Por día (últimos 31 días)</h3>
      <div className="hla-table"><table>
        <thead><tr><th>Día (UTC)</th><th>Usuarios</th><th>Transacciones</th><th>Tokens (entrada / salida)</th><th>Consumo</th><th>Consumo (COP ref.)</th><th>Liquidado (libro)</th><th>Reservado</th></tr></thead>
        <tbody>{report.byDay.length === 0 ? <tr><td colSpan={8}>Sin histórico de consumo en los últimos 31 días.</td></tr> : report.byDay.map((d) => (
          <tr key={d.day}><td>{d.day}</td><td>{formatInt(d.users)}</td><td>{formatInt(d.requests)}</td>
            <td>{formatInt(d.inputTokens)} / {formatInt(d.outputTokens)}</td><td>{formatUsd(d.consumedMicroUsd)}</td>
            <td>{copFromMicro(d.consumedMicroUsd, rate)}</td><td>{formatUsd(d.settledMicroUsd)}</td>
            <td>{formatUsd(d.reservedMicroUsd)}</td></tr>
        ))}</tbody>
      </table></div>
      <p className="hla-muted">Los datos de hoy son observaciones del proceso (no durables, se reinician al reiniciar el servidor). El histórico proviene del saldo nativo (transacciones de tokens; 1.000.000 tokenCredits = 1 USD) y del libro de reservas. Los valores en COP usan la tasa de referencia configurada, no una tasa oficial.</p>
    </div>
  );
}
