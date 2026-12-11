import { useState } from 'react';
import { useLocalize } from '~/hooks';
import type { TranslationKeys } from '~/hooks/useLocalize';
import type { ExecutorAgent } from './command';
import { executorAgents, useCommandExecutor } from './command';

const statusLabels: Record<string, TranslationKeys> = {
  queued: 'com_ui_city_exec_queued', running: 'com_ui_city_active',
  awaiting_spend_authorization: 'com_ui_city_exec_awaiting_spend', completed: 'com_ui_city_finished',
  failed: 'com_ui_city_failed', cancelled: 'com_ui_city_cancelled',
  pending: 'com_ui_city_pending', done: 'com_ui_city_finished',
};
const modeLabels: Record<string, TranslationKeys> = {
  running: 'com_ui_city_exec_mode_running', standby: 'com_ui_city_exec_mode_standby',
  stopped: 'com_ui_city_exec_mode_stopped',
};
const usd = (micro: number) => `USD ${(micro / 1_000_000).toFixed(2)}`;

/** Ejecutor real de COMMAND/CITY dentro del servidor: tareas, mensajes internos y control de gastos. */
export function CityExecutor({ paused }: { paused: boolean | undefined }) {
  const t = useLocalize();
  const executor = useCommandExecutor(true);
  const state = executor.state.isError ? undefined : executor.state.data;
  const [agents, setAgents] = useState<ExecutorAgent[]>([]);
  const [instruction, setInstruction] = useState('');
  const [taskId, setTaskId] = useState<string | null>(null);
  const missing = t('com_ui_city_unknown');
  const error = executor.state.isError || executor.create.isError || executor.spend.isError ||
    executor.cancel.isError || executor.tick.isError || executor.pause.isError;
  const focused = state?.tasks.find((task) => task.id === taskId) ?? state?.tasks[0];
  const messages = state?.messages.filter((message) => message.taskId === focused?.id) ?? [];
  const busy = executor.create.isLoading || executor.spend.isLoading || executor.cancel.isLoading;

  return (
    <section className="city-panel city-executor" aria-label={t('com_ui_city_exec_title')}>
      <h2>{t('com_ui_city_exec_title')}</h2>
      {error && <p className="city-error" role="alert">{t('com_ui_city_error')}</p>}
      <dl>
        <dt>{t('com_ui_city_exec_mode')}</dt>
        <dd>{state ? t(state.enabled ? modeLabels[state.mode] : 'com_ui_city_exec_disabled') : missing}</dd>
        <dt>{t('com_ui_city_last_checkpoint')}</dt>
        <dd>{state?.heartbeat ? `${new Date(state.heartbeat.at).toLocaleString()} · ${state.heartbeat.outcome}` : missing}</dd>
        <dt>{t('com_ui_city_exec_budget_day')}</dt>
        <dd>{state ? `${usd(state.budgets.daySpentMicroUsd)} / ${usd(state.budgets.dayMicroUsd)}` : missing}</dd>
        <dt>{t('com_ui_city_exec_budget_global')}</dt>
        <dd>{state ? `${usd(state.budgets.globalSpentMicroUsd)} / ${usd(state.budgets.globalMicroUsd)}` : missing}</dd>
        <dt>{t('com_ui_city_exec_budget_task')}</dt>
        <dd>{state ? usd(state.budgets.taskMicroUsd) : missing}</dd>
      </dl>
      <div className="city-actions">
        <button type="button" disabled={paused === undefined || executor.pause.isLoading}
          onClick={() => executor.pause.mutate(!paused)}>
          {t(paused ? 'com_ui_city_exec_resume' : 'com_ui_city_exec_pause')}
        </button>
        <button type="button" disabled={!state?.enabled || !!paused || executor.tick.isLoading}
          onClick={() => executor.tick.mutate()}>{t('com_ui_city_exec_run_now')}</button>
      </div>

      <h3>{t('com_ui_city_exec_new_task')}</h3>
      <div className="city-options">
        {executorAgents.map((agent) => {
          const info = state?.agents.find((item) => item.agent === agent);
          return (
            <label key={agent}>
              <input type="checkbox" checked={agents.includes(agent)}
                onChange={(event) => setAgents(event.target.checked
                  ? [...agents, agent] : agents.filter((value) => value !== agent))} />
              {' '}{agent.toUpperCase()}
              {info?.requiresAi && <small>{' · '}{t('com_ui_city_exec_requires_spend')}</small>}
            </label>
          );
        })}
      </div>
      <label htmlFor="city-exec-instruction">{t('com_ui_city_instruction')}</label>
      <textarea id="city-exec-instruction" value={instruction} maxLength={500}
        onChange={(event) => setInstruction(event.target.value)} />
      <button type="button" disabled={!state || !!paused || !agents.length || !instruction.trim() || busy}
        onClick={() => executor.create.mutate({ agents, instruction: instruction.trim() },
          { onSuccess: () => { setInstruction(''); setAgents([]); } })}>{t('com_ui_city_assign')}</button>

      <h3>{t('com_ui_city_exec_tasks')}</h3>
      {state?.tasks.length === 0 && <p>{t('com_ui_city_no_missions')}</p>}
      <ul>
        {state?.tasks.map((task) => (
          <li key={task.id}>
            <button type="button" aria-pressed={focused?.id === task.id} onClick={() => setTaskId(task.id)}>
              <strong>{task.instruction}</strong>
            </button>
            {' · '}{t(statusLabels[task.status] ?? 'com_ui_city_unknown')}
            {' · '}{task.progress.done}/{task.progress.total}
            {' · '}{usd(task.spentMicroUsd)}
            {task.diagnosis && <>{' · '}<code>{task.diagnosis}</code></>}
            {task.status === 'awaiting_spend_authorization' && (
              <>
                {' '}<button type="button" disabled={busy}
                  onClick={() => executor.spend.mutate({ id: task.id, approved: true, maxMicroUsd: task.requiredMicroUsd })}>
                  {t('com_ui_city_exec_authorize')} {usd(task.requiredMicroUsd)}
                </button>
                <button type="button" disabled={busy}
                  onClick={() => executor.spend.mutate({ id: task.id, approved: false })}>{t('com_ui_city_reject')}</button>
              </>
            )}
            {['queued', 'running', 'awaiting_spend_authorization'].includes(task.status) && (
              <button type="button" disabled={busy} onClick={() => executor.cancel.mutate(task.id)}>
                {t('com_ui_city_cancel')}
              </button>
            )}
            {task.artifact && (
              <button type="button" onClick={() => void executor.download(task.id)}>{t('com_ui_city_exec_download')}</button>
            )}
          </li>
        ))}
      </ul>

      {focused && (
        <>
          <h3>{t('com_ui_city_results')}</h3>
          <ol>
            {focused.steps.map((step, index) => (
              <li key={step.agent + index}>
                <strong>{step.agent.toUpperCase()}</strong>{' · '}{t(statusLabels[step.status] ?? 'com_ui_city_unknown')}
                {step.summary && <>{' · '}{step.summary}</>}
              </li>
            ))}
          </ol>
          <h3>{t('com_ui_city_exec_messages')}</h3>
          <ul className="city-messages">
            {messages.map((message) => (
              <li key={message.id}>
                <code>{`${message.from.toUpperCase()} → ${message.to.toUpperCase()}`}</code>{' '}{message.body}
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
