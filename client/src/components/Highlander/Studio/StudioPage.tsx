import { useEffect, useRef, useState } from 'react';
import { useRecoilValue } from 'recoil';
import { Link, useLocation } from 'react-router-dom';
import { ArrowLeft, Image, Video, BookOpen } from 'lucide-react';
import type { StudioTextKind, StudioTextLength } from './useStudio';
import { useStudio, readStudioVideo, studioErrorText } from './useStudio';
import { useAuthContext, useNewConvo } from '~/hooks';
import { OpenSidebar } from '~/components/Chat/Menus';
import { useGetStartupConfig } from '~/data-provider';
import { getModelSpecPreset } from '~/utils';
import store from '~/store';
import './studio.css';

type Tab = 'imagen' | 'video' | 'historias';
const kinds: { value: StudioTextKind; label: string }[] = [
  { value: 'historia', label: 'Historia (cuento)' },
  { value: 'novela', label: 'Capítulo de novela' },
  { value: 'guion', label: 'Guion de película' },
];
const lengths: { value: StudioTextLength; label: string }[] = [
  { value: 'corta', label: 'Corta' },
  { value: 'media', label: 'Media' },
  { value: 'larga', label: 'Larga' },
];
const videoStates: Record<string, string> = {
  pending: 'En cola…', in_progress: 'Generando…', failed: 'La generación falló.',
  cancelled: 'La generación fue cancelada.', expired: 'El video expiró.',
};

/**
 * HIGHLANDER STUDIO nativo dentro de la sesión actual (sin iframe ni segundo inicio de sesión).
 * Imagen y video reales a través del servidor, con créditos diarios; historias, novelas y
 * guiones con el modelo de texto de HIGHLANDER. Si una función está apagada, se informa:
 * nunca se sustituye un video por una animación.
 */
export default function StudioPage() {
  const { isAuthenticated } = useAuthContext();
  const { data: startupConfig } = useGetStartupConfig();
  const { newConversation } = useNewConvo();
  const isSubmitting = useRecoilValue(store.isSubmittingFamily(0));
  const location = useLocation();
  const previous = (location.state as { returnTo?: unknown } | null)?.returnTo;
  const returnTo = typeof previous === 'string' && /^\/c\/[A-Za-z0-9_-]+$/.test(previous) ? previous : '/c/new';
  const visual = startupConfig?.modelSpecs?.list?.find((spec) => spec.name === 'highlander-general');
  const { status, image, video, text } = useStudio();
  const [tab, setTab] = useState<Tab>('imagen');
  const [prompt, setPrompt] = useState('');
  const [premise, setPremise] = useState('');
  const [kind, setKind] = useState<StudioTextKind>('historia');
  const [length, setLength] = useState<StudioTextLength>('corta');
  const [videoState, setVideoState] = useState('');
  const [videoUrl, setVideoUrl] = useState('');
  const polls = useRef(0);

  const jobId = video.data?.video.id;
  useEffect(() => {
    if (!jobId) return undefined;
    polls.current = 0;
    let stopped = false;
    let timer: number | undefined;
    const check = async () => {
      if (stopped) return;
      polls.current += 1;
      try {
        const result = await readStudioVideo(jobId);
        if ('url' in result) {
          setVideoUrl(result.url);
          setVideoState('');
          return;
        }
        setVideoState(videoStates[result.state] ?? 'Estado desconocido.');
        if (['pending', 'in_progress'].includes(result.state) && polls.current < 60) {
          timer = window.setTimeout(() => void check(), 5000);
        }
      } catch {
        setVideoState('No se pudo consultar el video. Inténtalo más tarde.');
      }
    };
    void check();
    return () => {
      stopped = true;
      window.clearTimeout(timer);
    };
  }, [jobId]);
  useEffect(() => () => { if (videoUrl) URL.revokeObjectURL(videoUrl); }, [videoUrl]);

  if (!isAuthenticated) return null;
  const data = status.data;
  const caps = data?.capabilities;
  const story = text.data?.story;
  const busy = image.isLoading || video.isLoading || text.isLoading;

  function download(content: string, name: string) {
    const href = URL.createObjectURL(new Blob([content], { type: 'text/plain;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = href;
    link.download = name;
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(href), 1000);
  }

  return (
    <div className="highlander-studio">
      <header className="studio-head">
        <OpenSidebar className="shrink-0 md:hidden" />
        <Link to={returnTo} className="studio-back">
          <ArrowLeft className="h-4 w-4" aria-hidden="true" /> Chat
        </Link>
        <h1>HIGHLANDER STUDIO</h1>
        {data?.enabled && data.credits && (
          <span className="studio-credits" aria-live="polite">
            Créditos hoy: <strong>{data.credits.remaining}</strong> / {data.credits.daily}
          </span>
        )}
      </header>
      <main className="studio-main">
        {status.isLoading && <p>Cargando…</p>}
        {(status.isError || (data && !data.enabled)) && (
          <p className="studio-note" role="status">
            STUDIO no está activado en esta cuenta. No se realizan generaciones ni se descuentan créditos.
          </p>
        )}
        <nav className="studio-tabs" aria-label="Herramientas de STUDIO">
          {(['imagen', 'video', 'historias'] as Tab[]).map((item) => (
            <button key={item} type="button" aria-pressed={tab === item} onClick={() => setTab(item)}>
              {item === 'imagen' && <Image className="h-4 w-4" aria-hidden="true" />}
              {item === 'video' && <Video className="h-4 w-4" aria-hidden="true" />}
              {item === 'historias' && <BookOpen className="h-4 w-4" aria-hidden="true" />}
              {item === 'imagen' ? 'Imagen' : item === 'video' ? 'Video' : 'Historias'}
            </button>
          ))}
        </nav>

        {tab !== 'historias' && (
          <section className="studio-panel">
            <h2>{tab === 'imagen' ? caps?.image.label ?? 'HIGHLANDER Imagen' : caps?.video.label ?? 'HIGHLANDER Video'}</h2>
            <p className="studio-muted">
              {tab === 'imagen'
                ? `Describe la imagen que quieres crear. Costo: ${caps?.image.cost ?? 5} créditos.`
                : `Video real de ${caps?.video.seconds ?? 5} segundos, sin audio. Costo: ${caps?.video.cost ?? 20} créditos.`}
            </p>
            <textarea
              value={prompt}
              maxLength={2000}
              rows={4}
              placeholder={tab === 'imagen' ? 'Una mesa de dominó hexagonal en madera, luz cálida…' : 'Cámara lenta alrededor de una joya dorada…'}
              onChange={(event) => setPrompt(event.target.value)}
            />
            <button
              type="button"
              disabled={busy || prompt.trim().length < 3 || !(tab === 'imagen' ? caps?.image.available : caps?.video.available)}
              onClick={() => (tab === 'imagen' ? image.mutate(prompt) : video.mutate(prompt))}
            >
              {tab === 'imagen' ? 'Crear imagen' : 'Crear video'}
            </button>
            {!(tab === 'imagen' ? caps?.image.available : caps?.video.available) && data?.enabled && (
              <p className="studio-muted">Esta función no está habilitada para tu cuenta.</p>
            )}
            {(tab === 'imagen' ? image : video).isLoading && <p aria-live="polite">Enviando…</p>}
            {(tab === 'imagen' ? image : video).isError && (
              <p role="alert">{studioErrorText((tab === 'imagen' ? image : video).error)}</p>
            )}
            {tab === 'imagen' && image.data && (
              <figure className="studio-result">
                <img src={`data:${image.data.image.mime};base64,${image.data.image.data}`} alt={prompt || 'Imagen creada'} />
                <a href={`data:${image.data.image.mime};base64,${image.data.image.data}`} download="highlander-imagen">
                  Descargar imagen
                </a>
              </figure>
            )}
            {tab === 'video' && jobId && (
              <div className="studio-result" aria-live="polite">
                {videoState && <p>{videoState}</p>}
                {videoUrl && (
                  <>
                    <video src={videoUrl} controls playsInline muted />
                    <a href={videoUrl} download="highlander-video.mp4">Descargar video</a>
                  </>
                )}
              </div>
            )}
          </section>
        )}

        {tab === 'historias' && (
          <section className="studio-panel">
            <h2>{caps?.text.label ?? 'HIGHLANDER Historias'}</h2>
            <p className="studio-muted">Cuentos, capítulos de novela y guiones de película originales en español.</p>
            <div className="studio-row">
              <label>
                Tipo
                <select value={kind} onChange={(event) => setKind(event.target.value as StudioTextKind)}>
                  {kinds.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
                </select>
              </label>
              <label>
                Longitud
                <select value={length} onChange={(event) => setLength(event.target.value as StudioTextLength)}>
                  {lengths.map((item) => (
                    <option key={item.value} value={item.value}>
                      {item.label} ({caps?.text.costs[item.value] ?? '—'} créditos)
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <textarea
              value={premise}
              maxLength={1000}
              rows={4}
              placeholder="Premisa: un carpintero de Cali construye una mesa que cambia la suerte de quien juega en ella…"
              onChange={(event) => setPremise(event.target.value)}
            />
            <button
              type="button"
              disabled={busy || premise.trim().length < 3 || !caps?.text.available}
              onClick={() => text.mutate({ kind, length, premise })}
            >
              Escribir
            </button>
            {!caps?.text.available && data?.enabled && (
              <p className="studio-muted">Esta función no está habilitada para tu cuenta.</p>
            )}
            {text.isLoading && <p aria-live="polite">Escribiendo…</p>}
            {text.isError && <p role="alert">{studioErrorText(text.error)}</p>}
            {story && (
              <article className="studio-story">
                {story.title && <h3>{story.title}</h3>}
                <pre>{story.text}</pre>
                <button
                  type="button"
                  onClick={() => download((story.title ? story.title + '\n\n' : '') + story.text, 'highlander-historia.txt')}
                >
                  Descargar texto
                </button>
              </article>
            )}
          </section>
        )}

        <section className="studio-panel">
          <h2>Analizar fotografías</h2>
          <p className="studio-muted">Abre una conversación nueva con el modo visual. Adjunta tu fotografía desde el chat.</p>
          <button
            type="button"
            disabled={!visual || isSubmitting}
            onClick={() => { if (visual && !isSubmitting) newConversation({ preset: getModelSpecPreset(visual) }); }}
          >
            Abrir chat visual
          </button>
        </section>
      </main>
    </div>
  );
}
