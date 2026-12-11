import { useEffect, useState } from 'react';
import type { UseMutationResult, UseQueryResult } from '@tanstack/react-query';
import type { KillSwitchBody, LimitsPatch, LimitsResponse, Overview, PlanLimits, Settings } from './api';
import { errorText, formatDate, microToUsdText, shortId, usdToMicro } from './format';

type Form = {
  global: Record<string, string>;
  plans: Record<string, Record<string, string>>;
  tariffs: Record<string, { input: string; output: string }>;
  copPerUsd: string;
};
type SaveMutation = UseMutationResult<{ settings: Settings }, unknown, LimitsPatch>;
type KillMutation = UseMutationResult<{ settings: Settings }, unknown, KillSwitchBody>;

function toForm(settings: Settings): Form {
  const plans: Form['plans'] = {};
  for (const [plan, values] of Object.entries(settings.plans)) {
    plans[plan] = {
      userDayMicroUsd: microToUsdText(values.userDayMicroUsd),
      userMonthMicroUsd: microToUsdText(values.userMonthMicroUsd),
      dailyRequests: String(values.dailyRequests),
    };
  }
  const tariffs: Form['tariffs'] = {};
  for (const [mode, tariff] of Object.entries(settings.tariffs)) {
    tariffs[mode] = tariff
      ? { input: microToUsdText(tariff.inputPerMTokMicroUsd), output: microToUsdText(tariff.outputPerMTokMicroUsd) }
      : { input: '', output: '' };
  }
  return {
    global: {
      platformDayMicroUsd: microToUsdText(settings.global.platformDayMicroUsd),
      platformMonthMicroUsd: microToUsdText(settings.global.platformMonthMicroUsd),
    },
    plans, tariffs, copPerUsd: settings.copPerUsd == null ? '' : String(settings.copPerUsd),
  };
}

/** Construye solo los cambios; devuelve un texto de error si algún campo es inválido. */
function buildPatch(form: Form, settings: Settings): LimitsPatch | string {
  const patch: LimitsPatch = {};
  for (const [key, text] of Object.entries(form.global)) {
    const value = usdToMicro(text);
    if (value == null) return 'Revisa los topes globales (USD con hasta 6 decimales).';
    if (value !== settings.global[key as keyof Settings['global']]) patch.global = { ...patch.global, [key]: value } as Partial<Settings['global']>;
  }
  for (const [plan, values] of Object.entries(form.plans)) {
    for (const [key, text] of Object.entries(values)) {
      const value = key === 'dailyRequests' ? (/^\d+$/.test(text.trim()) ? Number(text.trim()) : null) : usdToMicro(text);
      if (value == null) return 'Revisa los topes del plan ' + plan + '.';
      if (value !== settings.plans[plan][key as keyof Settings['plans'][string]]) {
        const planPatch = { ...patch.plans?.[plan], [key]: value } as Partial<PlanLimits>;
        patch.plans = { ...patch.plans, [plan]: planPatch };
      }
    }
  }
  for (const [mode, t] of Object.entries(form.tariffs)) {
    const empty = !t.input.trim() && !t.output.trim();
    const input = usdToMicro(t.input);
    const output = usdToMicro(t.output);
    if (!empty && (input == null || output == null)) return 'Revisa las tarifas de referencia (ambos valores o ninguno).';
    const next = empty ? null : { inputPerMTokMicroUsd: input as number, outputPerMTokMicroUsd: output as number };
    if (JSON.stringify(next) !== JSON.stringify(settings.tariffs[mode])) patch.tariffs = { ...patch.tariffs, [mode]: next };
  }
  const fx = form.copPerUsd.trim();
  const rate = fx ? (/^\d+$/.test(fx) ? Number(fx) : NaN) : null;
  if (Number.isNaN(rate)) return 'La tasa COP/USD debe ser un número entero.';
  if (rate !== settings.copPerUsd) patch.copPerUsd = rate;
  return patch;
}

export default function Limits({ query, overview, save, killSwitch }: {
  query: UseQueryResult<LimitsResponse>;
  overview: Overview;
  save: SaveMutation;
  killSwitch: KillMutation;
}) {
  const settings = query.data?.settings;
  const [form, setForm] = useState<Form | null>(null);
  const [message, setMessage] = useState('');
  const [reason, setReason] = useState('');
  const [confirm, setConfirm] = useState('');
  useEffect(() => { if (settings) setForm(toForm(settings)); }, [settings]);

  if (query.isLoading || (!form && !query.isError)) return <p className="hla-muted">Cargando límites…</p>;
  if (query.isError || !settings || !form) return <p className="hla-error" role="alert">{errorText(query.error)}</p>;
  const operator = query.data?.operator === true;
  const phrase = query.data?.resumeConfirmation ?? overview.catalog.resumeConfirmation;
  const kill = settings.killSwitch;
  const forced = query.data?.forcedByEnv === true;
  const labelOf = (list: { id: string; label: string }[], id: string) => list.find((i) => i.id === id)?.label ?? id;

  const submit = () => {
    setMessage('');
    const patch = buildPatch(form, settings);
    if (typeof patch === 'string') return setMessage(patch);
    if (Object.keys(patch).length === 0) return setMessage('No hay cambios para guardar.');
    save.mutate(patch, {
      onSuccess: () => setMessage('Límites guardados y registrados en la actividad.'),
      onError: (error) => setMessage(errorText(error)),
    });
  };
  const toggle = (active: boolean) => {
    setMessage('');
    killSwitch.mutate(active ? { active, reason } : { active, confirm, reason }, {
      onSuccess: () => { setConfirm(''); setReason(''); setMessage(active ? 'Corte de gasto ACTIVADO.' : 'Gasto reanudado dentro de los topes.'); },
      onError: (error) => setMessage(errorText(error)),
    });
  };
  const setGlobal = (key: string, value: string) => setForm({ ...form, global: { ...form.global, [key]: value } });
  const setPlan = (plan: string, key: string, value: string) =>
    setForm({ ...form, plans: { ...form.plans, [plan]: { ...form.plans[plan], [key]: value } } });
  const setTariff = (mode: string, key: 'input' | 'output', value: string) =>
    setForm({ ...form, tariffs: { ...form.tariffs, [mode]: { ...form.tariffs[mode], [key]: value } } });

  return (
    <div className="hla-stack">
      <article className={'hla-kill ' + (kill.active || forced ? 'hla-danger' : 'hla-ok')}>
        <div>
          <h2>Interruptor de corte de gasto</h2>
          <p><strong>{kill.active || forced ? 'ACTIVO: todo gasto de API está bloqueado.' : 'Desactivado: el gasto se permite dentro de los topes.'}</strong></p>
          <p className="hla-muted">
            {forced ? 'Forzado por el servidor (HIGHLANDER_SPEND_KILL_SWITCH=true); no se puede desactivar desde aquí. ' : ''}
            {query.data?.enforced ? '' : 'Aún NO se aplica al chat: falta HIGHLANDER_SPEND_GATE_ENABLED=true en el servidor. '}
            {kill.reason ? 'Motivo: ' + kill.reason + '. ' : ''}Último cambio: {formatDate(kill.changedAt)}
            {kill.changedBy ? ' por ' + shortId(kill.changedBy) : ''}
          </p>
        </div>
        <label>Motivo (opcional)
          <input value={reason} maxLength={200} onChange={(e) => setReason(e.target.value)} />
        </label>
        {!kill.active && (
          <button type="button" className="hla-btn-danger" disabled={killSwitch.isLoading} onClick={() => toggle(true)}>
            Activar corte de gasto
          </button>
        )}
        {kill.active && (
          <div className="hla-resume">
            <label>Para reanudar escribe <code>{phrase}</code>
              <input value={confirm} onChange={(e) => setConfirm(e.target.value)} disabled={!operator} />
            </label>
            <button type="button" disabled={!operator || confirm !== phrase || killSwitch.isLoading} onClick={() => toggle(false)}>
              Reanudar gasto
            </button>
            {!operator && <small>Solo un operador autorizado puede reanudar el gasto.</small>}
          </div>
        )}
      </article>

      <h2>Topes globales de la plataforma (USD)</h2>
      <div className="hla-grid">
        <label>Tope diario<input inputMode="decimal" value={form.global.platformDayMicroUsd} onChange={(e) => setGlobal('platformDayMicroUsd', e.target.value)} /></label>
        <label>Tope mensual<input inputMode="decimal" value={form.global.platformMonthMicroUsd} onChange={(e) => setGlobal('platformMonthMicroUsd', e.target.value)} /></label>
        <label>Tasa de referencia COP por USD<input inputMode="numeric" value={form.copPerUsd} placeholder="Sin tasa" onChange={(e) => setForm({ ...form, copPerUsd: e.target.value })} /></label>
      </div>

      <h2>Topes por plan (por usuario)</h2>
      <div className="hla-table"><table>
        <thead><tr><th>Plan</th><th>Diario (USD)</th><th>Mensual (USD)</th><th>Solicitudes con gasto por día (reservado)</th></tr></thead>
        <tbody>{Object.keys(form.plans).map((plan) => (
          <tr key={plan}><td>{labelOf(overview.catalog.plans, plan)}</td>
            <td><input aria-label={'Tope diario ' + plan} inputMode="decimal" value={form.plans[plan].userDayMicroUsd} onChange={(e) => setPlan(plan, 'userDayMicroUsd', e.target.value)} /></td>
            <td><input aria-label={'Tope mensual ' + plan} inputMode="decimal" value={form.plans[plan].userMonthMicroUsd} onChange={(e) => setPlan(plan, 'userMonthMicroUsd', e.target.value)} /></td>
            <td><input aria-label={'Solicitudes por día ' + plan} inputMode="numeric" value={form.plans[plan].dailyRequests} onChange={(e) => setPlan(plan, 'dailyRequests', e.target.value)} /></td>
          </tr>
        ))}</tbody>
      </table></div>

      {query.data?.commercialLimits && (
        <>
          <h2>Límites diarios del módulo comercial (solo lectura)</h2>
          <div className="hla-table"><table>
            <thead><tr><th>Plan</th><th>Mensajes/día</th><th>Créditos/día</th><th>Ediciones de foto/día</th><th>Almacenamiento (MB)</th><th>Créditos mensuales</th></tr></thead>
            <tbody>{query.data.commercialLimits.map((c) => (
              <tr key={c.plan}><td>{c.label}</td><td>{c.limits.messagesDay}</td><td>{c.limits.creditsDay}</td>
                <td>{c.limits.photoEditsDay}</td><td>{c.limits.storageMb}</td><td>{c.limits.monthlyCredits}</td></tr>
            ))}</tbody>
          </table></div>
          <p className="hla-muted">Se configuran con variables HIGHLANDER_LIMIT_&lt;PLAN&gt;_&lt;CLAVE&gt; en el servidor.</p>
        </>
      )}

      <h2>Tarifas de referencia por modo (USD por millón de tokens)</h2>
      <div className="hla-table"><table>
        <thead><tr><th>Modo</th><th>Entrada</th><th>Salida</th></tr></thead>
        <tbody>{Object.keys(form.tariffs).map((mode) => (
          <tr key={mode}><td>{labelOf(overview.catalog.modes, mode)}</td>
            <td><input aria-label={'Tarifa entrada ' + mode} inputMode="decimal" placeholder="Sin tarifa" value={form.tariffs[mode].input} onChange={(e) => setTariff(mode, 'input', e.target.value)} /></td>
            <td><input aria-label={'Tarifa salida ' + mode} inputMode="decimal" placeholder="Sin tarifa" value={form.tariffs[mode].output} onChange={(e) => setTariff(mode, 'output', e.target.value)} /></td>
          </tr>
        ))}</tbody>
      </table></div>

      <div className="hla-row">
        <p className="hla-muted">
          {operator ? 'Puedes subir y bajar topes.' : 'Puedes bajar topes; subirlos requiere un operador autorizado.'} Gasto 0 por defecto: un tope en 0 bloquea ese gasto.
          Última actualización: {formatDate(settings.updatedAt)}.
        </p>
        <button type="button" disabled={save.isLoading} onClick={submit}>Guardar límites</button>
      </div>
      {message && <p className="hla-message" role="status">{message}</p>}
    </div>
  );
}
