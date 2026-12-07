import { Link, useLocation } from 'react-router-dom';
import { ArrowLeft, Image, Video } from 'lucide-react';
import { useRecoilValue } from 'recoil';
import { useAuthContext, useNewConvo } from '~/hooks';
import { useGetStartupConfig } from '~/data-provider';
import { getModelSpecPreset } from '~/utils';
import { OpenSidebar } from '~/components/Chat/Menus';
import store from '~/store';

// Internal workspace in the authenticated Root layout. No iframe, second
// login, external redirect, simulated balance or paid generation request.
export default function StudioRoute() {
  const { isAuthenticated } = useAuthContext();
  const { data: startupConfig } = useGetStartupConfig();
  const { newConversation } = useNewConvo();
  const isSubmitting = useRecoilValue(store.isSubmittingFamily(0));
  const location = useLocation();
  const previous = location.state?.returnTo;
  const returnTo = typeof previous === 'string' && /^\/c\/[A-Za-z0-9_-]+$/.test(previous)
    ? previous
    : '/c/new';
  const visual = startupConfig?.modelSpecs?.list?.find((spec) => spec.name === 'highlander-general');

  if (!isAuthenticated) return null;

  return (
    <div className="flex h-full min-w-0 flex-col overflow-y-auto bg-presentation text-text-primary">
      <header className="flex min-h-[52px] items-center gap-2 border-b border-border-light px-3">
        <OpenSidebar className="shrink-0 md:hidden" />
        <Link to={returnTo} className="flex items-center gap-2 rounded-lg p-2 hover:bg-surface-hover">
          <ArrowLeft className="h-4 w-4" aria-hidden="true" /> Chat
        </Link>
        <h1 className="min-w-0 truncate text-sm font-semibold">HIGHLANDER STUDIO</h1>
      </header>
      <main className="mx-auto w-full max-w-3xl space-y-4 p-4 sm:p-8">
        <h2 className="text-2xl font-semibold">Espacio creativo</h2>
        <p className="text-sm text-text-secondary">Vista previa de la integración. Usa tu cuenta actual de HIGHLANDER.</p>
        <section className="space-y-3 rounded-xl border border-border-light p-4">
          <Image className="h-6 w-6" aria-hidden="true" />
          <h3 className="font-semibold">Analizar fotografías</h3>
          <p className="text-sm text-text-secondary">Abre una conversación nueva con el modo visual existente. Adjunta tu fotografía desde el chat.</p>
          <button type="button" disabled={!visual || isSubmitting} onClick={() => {
            if (visual && !isSubmitting) newConversation({ preset: getModelSpecPreset(visual) });
          }} className="rounded-lg border border-border-light px-4 py-2 text-sm hover:bg-surface-hover disabled:opacity-50">
            Abrir chat visual
          </button>
        </section>
        <section className="space-y-3 rounded-xl border border-border-light p-4">
          <Video className="h-6 w-6" aria-hidden="true" />
          <h3 className="font-semibold">Generar imágenes y videos</h3>
          <p className="text-sm text-text-secondary">Conexión con STUDIO pendiente de habilitación. No se realizan generaciones ni se descuentan créditos desde esta vista.</p>
        </section>
      </main>
    </div>
  );
}
