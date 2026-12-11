import { useEffect, useRef, useState } from 'react';
import type { ActivityFilter, Tab } from './api';
import { useHighlanderAdmin } from './api';
import { errorText } from './format';
import Activity from './Activity';
import Backups from './Backups';
import Limits from './Limits';
import Guard from './Guard';
import Usage from './Usage';
import './admin.css';

const tabs: { id: Tab; label: string }[] = [
  { id: 'uso', label: 'Uso y costos' },
  { id: 'limites', label: 'Límites y presupuesto' },
  { id: 'guard', label: 'GUARD' },
  { id: 'actividad', label: 'Registros de actividad' },
  { id: 'respaldos', label: 'Respaldos' },
];

export default function AdminPanel({ onClose }: { onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [tab, setTab] = useState<Tab>('uso');
  const [filter, setFilter] = useState<ActivityFilter>({ type: '', from: '', to: '', actor: '' });
  const admin = useHighlanderAdmin(tab, filter);
  const overview = admin.overview.data;
  const kill = overview?.killSwitch;
  useEffect(() => { dialog.current?.showModal(); }, []);

  return (
    <dialog ref={dialog} className="highlander-admin" onClose={onClose} aria-labelledby="hl-admin-title">
      <header className="hla-head">
        <div>
          <p>HIGHLANDER</p>
          <h1 id="hl-admin-title">ADMINISTRACIÓN</h1>
          <span>Uso, gastos, seguridad y respaldos</span>
        </div>
        <button type="button" onClick={() => dialog.current?.close()}>Cerrar</button>
      </header>
      <div className={'hla-banner ' + (kill?.active || kill?.forcedByEnv ? 'hla-danger' : 'hla-ok')} aria-live="polite">
        <strong>
          {kill == null
            ? 'Estado de gasto desconocido'
            : kill.active || kill.forcedByEnv ? 'Gasto de API BLOQUEADO' : 'Gasto de API permitido dentro de los topes'}
        </strong>
        {kill?.forcedByEnv && <span>Forzado por el servidor (HIGHLANDER_SPEND_KILL_SWITCH)</span>}
        {kill && !kill.enforced && <span>Aviso: el corte aún no se aplica al chat (falta HIGHLANDER_SPEND_GATE_ENABLED en el servidor)</span>}
        {overview && <span>{overview.operator ? 'Operador autorizado' : 'Administrador (solo lectura de topes altos)'}</span>}
      </div>
      {admin.overview.isError && <p className="hla-error" role="alert">{errorText(admin.overview.error)}</p>}
      <nav className="hla-tabs" role="tablist" aria-label="Secciones del panel">
        {tabs.map((item) => (
          <button key={item.id} type="button" role="tab" aria-selected={tab === item.id} onClick={() => setTab(item.id)}>
            {item.label}
          </button>
        ))}
      </nav>
      <section className="hla-body" role="tabpanel">
        {tab === 'uso' && <Usage query={admin.usage} />}
        {tab === 'limites' && overview && (
          <Limits query={admin.limits} overview={overview} save={admin.saveLimits} killSwitch={admin.setKillSwitch} />
        )}
        {tab === 'guard' && <Guard query={admin.guard} />}
        {tab === 'actividad' && overview && (
          <Activity query={admin.activity} filter={filter} onFilter={setFilter}
            eventTypes={overview.catalog.eventTypes} csvPath={admin.activityCsvPath} />
        )}
        {tab === 'respaldos' && <Backups query={admin.backups} />}
      </section>
    </dialog>
  );
}
