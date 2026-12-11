import { useEffect, useRef, useState } from 'react';
import { useLocalize } from '~/hooks';
import type { TranslationKeys } from '~/hooks/useLocalize';
import type { MissionAgent } from './command';
import { missionAgents, useCommand } from './command';
import { CityExecutor } from './CityExecutor';
import './city.css';

const registry = [
  ['core', 'CO', 'coordinated'], ['command', 'CM', 'coordinated'],
  ['engineering', 'EN', 'scheduled'], ['builder', 'BU', 'scheduled'],
  ['studio', 'ST', 'coordinated'], ['finance', 'FI', 'coordinated'],
  ['marketing', 'MK', 'scheduled'], ['business', 'BZ', 'pending'],
  ['research', 'RE', 'scheduled'], ['labs', 'LA', 'pending'],
  ['guard', 'GU', 'coordinated'], ['qa', 'QA', 'coordinated'],
  ['support', 'SU', 'pending'], ['memory', 'ME', 'coordinated'],
] as const;
const labels: Record<string, TranslationKeys> = {
  working: 'com_ui_city_working', active: 'com_ui_city_active', available: 'com_ui_city_available',
  finished: 'com_ui_city_finished', blocked: 'com_ui_city_blocked', pending: 'com_ui_city_pending',
  coordinated: 'com_ui_city_integrated', unknown: 'com_ui_city_unknown',
  planned: 'com_ui_city_planned', building: 'com_ui_city_active', completed: 'com_ui_city_finished',
  failed: 'com_ui_city_failed', cancelled: 'com_ui_city_cancelled',
  offline: 'com_ui_city_offline', simulation: 'com_ui_city_simulation',
};

export function City({ onClose }: { onClose: () => void }) {
  const t = useLocalize();
  const dialog = useRef<HTMLDialogElement>(null);
  const [day, setDay] = useState(() => new Date().toISOString().slice(0, 10));
  const [focused, setFocused] = useState('core');
  const [selected, setSelected] = useState<MissionAgent[]>([]);
  const [instruction, setInstruction] = useState('');
  const [confirmation, setConfirmation] = useState<{ id: string; approved: boolean } | null>(null);
  const state = useCommand(true, true, day);
  const command = state.query.isError ? undefined : state.query.data;
  const queue = state.missions.isError ? null : state.missions.data?.missions;
  const report = state.report.isError ? undefined : state.report.data;
  const worker = command?.workers?.find((item) => item.agent === focused && !item.worker);
  const selectedAgent = registry.find(([agent]) => agent === focused);
  const job = queue?.find((item) => item.mission.currentAgent === focused) ??
    queue?.find((item) => item.mission.agents.some((agent) => agent === focused));
  const missing = t('com_ui_city_unknown');
  const canAssign = !!command && !command.paused && Array.isArray(queue);
  const error = state.query.isError || state.missions.isError || state.report.isError ||
    state.submit.isError || state.cancel.isError;
  const number = (value?: number | null) => value == null ? missing : String(value);
  useEffect(() => { dialog.current?.showModal(); }, []);

  return (
    <dialog ref={dialog} className="highlander-city" onClose={onClose} aria-labelledby="city-title">
      <header className="city-head">
        <div><p>HIGHLANDER</p><h1 id="city-title">CITY</h1><span>{t('com_ui_city_operations')}</span></div>
        <button type="button" onClick={() => dialog.current?.close()}>{t('com_ui_city_close')}</button>
      </header>
      <div className="city-banner" aria-live="polite">
        <span>{command ? t(command.paused ? 'com_ui_city_paused' : 'com_ui_city_connected') : missing}</span>
        <span>{t('com_ui_city_decisions')} <strong>{number(command?.pending)}</strong></span>
      </div>
      {error && <p className="city-error" role="alert">{t('com_ui_city_error')}</p>}
      <div className="city-layout">
        <section aria-label={t('com_ui_city_agents')} className="city-panel">
          <h2>{t('com_ui_city_agents')}</h2>
          <div className="city-grid">
            {registry.map(([agent, mark, kind]) => {
              const actual = command?.workers?.find((item) => item.agent === agent && !item.worker);
              const status = actual?.status ?? (kind === 'scheduled' ? 'unknown' : kind);
              return (
                <button type="button" key={agent} className={`city-agent city-${status}`}
                  aria-pressed={focused === agent} onClick={() => setFocused(agent)}>
                  <span aria-hidden="true" className="city-mark">{mark}</span>
                  <strong>{agent.toUpperCase()}</strong><small>{t(labels[status] ?? labels.unknown)}</small>
                </button>
              );
            })}
          </div>
        </section>
        <section className="city-panel city-detail" aria-label={t('com_ui_city_detail')}>
          <h2>{focused.toUpperCase()}</h2>
          <p>{t(labels[worker?.status ?? (selectedAgent?.[2] === 'scheduled' ? 'unknown' : selectedAgent?.[2] ?? 'unknown')] ?? labels.unknown)}</p>
          <dl>
            <dt>{t('com_ui_city_last_checkpoint')}</dt>
            <dd>{worker?.lastCheckpointAt == null ? missing :
              <time dateTime={new Date(worker.lastCheckpointAt).toISOString()}>
                {new Date(worker.lastCheckpointAt).toLocaleString()}
              </time>}</dd>
            <dt>{t('com_ui_city_mission')}</dt><dd>{job?.instruction ?? missing}</dd>
            <dt>{t('com_ui_city_progress')}</dt><dd>{job ? `${job.mission.verified}/${job.mission.total}` : missing}</dd>
            <dt>{t('com_ui_city_cost')}</dt><dd>{job ? `USD ${job.mission.costMicroUsd / 1_000_000}` : missing}</dd>
            <dt>{t('com_ui_city_errors')}</dt><dd>{job?.status === 'failed' ? job.diagnosis ?? missing : missing}</dd>
          </dl>
          <h3>{t('com_ui_city_results')}</h3>
          {job?.mission.results.filter((result) => result.agent === focused).map((result) =>
            <p key={result.evidence}><code>{result.evidence}</code> · {t(labels[result.provenance] ?? labels.unknown)}</p>)}
          {!job?.mission.results.some((result) => result.agent === focused) && <p>{missing}</p>}
        </section>
        <section className="city-panel">
          <h2>{t('com_ui_city_assign')}</h2>
          <div className="city-options">
            {missionAgents.map((agent) => (
              <label key={agent}><input type="checkbox" checked={selected.includes(agent)}
                onChange={(event) => setSelected(event.target.checked
                  ? [...selected, agent] : selected.filter((value) => value !== agent))} /> {agent.toUpperCase()}</label>
            ))}
          </div>
          <label htmlFor="city-instruction">{t('com_ui_city_instruction')}</label>
          <textarea id="city-instruction" value={instruction} maxLength={500}
            onChange={(event) => setInstruction(event.target.value)} />
          <button type="button" disabled={!canAssign || !selected.length || !instruction.trim() || state.submit.isLoading}
            onClick={() => state.submit.mutate({ action: 'mission', agents: selected, instruction: instruction.trim() },
              { onSuccess: () => setInstruction('') })}>{t('com_ui_city_assign')}</button>
          <ul>
            {queue?.map((mission) => (<li key={mission.id}>
              <strong>{mission.instruction}</strong> · {t(labels[mission.status] ?? labels.unknown)}
              {' · '}{mission.mission.verified}/{mission.mission.total}
              {['planned', 'building'].includes(mission.status) && (
                <button type="button" disabled={state.cancel.isLoading}
                  onClick={() => state.cancel.mutate(mission.id)}>{t('com_ui_city_cancel')}</button>
              )}
            </li>))}
          </ul>
          {Array.isArray(queue) && queue.length === 0 && <p>{t('com_ui_city_no_missions')}</p>}
        </section>
        <CityExecutor paused={command?.paused} />
        <section className="city-panel">
          <h2>{t('com_ui_city_decisions')}</h2>
          {command?.pending === 0 && <p>{t('com_ui_city_no_decisions')}</p>}
          {command?.decisions?.filter((item) => item.status === 'pending').map((item) => (
            <div key={item.id} className="city-decision">
              <strong>{item.domain}</strong><p>{item.summary}</p>
              {confirmation?.id === item.id ? (
                <button type="button" disabled={state.submit.isLoading}
                  onClick={() => state.submit.mutate({ action: 'decide', ...confirmation },
                    { onSuccess: () => setConfirmation(null) })}>
                  {t(confirmation.approved ? 'com_ui_city_confirm_approval' : 'com_ui_city_confirm_rejection')}
                </button>
              ) : (
                <>
                  <button type="button" onClick={() => setConfirmation({ id: item.id, approved: true })}>{t('com_ui_city_approve')}</button>
                  <button type="button" onClick={() => setConfirmation({ id: item.id, approved: false })}>{t('com_ui_city_reject')}</button>
                </>
              )}
            </div>
          ))}
        </section>
        <section className="city-panel">
          <h2>{t('com_ui_city_report')}</h2>
          <input aria-label={t('com_ui_city_report')} type="date" value={day}
            onChange={(event) => setDay(event.target.value)} />
          <dl>
            <dt>{t('com_ui_city_missions')}</dt><dd>{number(report?.missions)}</dd>
            <dt>{t('com_ui_city_errors')}</dt><dd>{number(report?.failedMissions)}</dd>
            <dt>{t('com_ui_city_participants')}</dt><dd>{number(report?.missionUsers)}</dd>
            <dt>{t('com_ui_city_observed_users')}</dt><dd>{number(report?.observations.usage?.observedUsers)}</dd>
            <dt>{t('com_ui_city_tokens')}</dt><dd>{number(report?.observations.usage?.providers.reduce(
              (sum, item) => sum + item.reportedInputTokens + item.reportedOutputTokens, 0,
            ))}</dd>
            <dt>{t('com_ui_city_income')}</dt><dd>{number(report?.revenuesMicroUsd)}</dd>
            <dt>{t('com_ui_city_expense')}</dt><dd>{number(report?.expensesMicroUsd)}</dd>
          </dl>
          <h3>{t('com_ui_city_alerts')}</h3>
          {report?.observations.securityWindow
            ? report.observations.securityWindow.alerts.map((alert) => <p key={alert.type}>{alert.type}</p>)
            : <p>{missing}</p>}
          {report?.observations.securityWindow?.alerts.length === 0 && <p>{t('com_ui_city_no_alerts')}</p>}
        </section>
      </div>
    </dialog>
  );
}
