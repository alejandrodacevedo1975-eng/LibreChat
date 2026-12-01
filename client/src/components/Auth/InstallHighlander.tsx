import { useEffect, useState } from 'react';

interface InstallPromptEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

function isInstalled() {
  return (
    window.matchMedia('(display-mode: standalone)').matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  );
}

export default function InstallHighlander() {
  const [installed, setInstalled] = useState(isInstalled);
  const [prompt, setPrompt] = useState<InstallPromptEvent | null>(null);
  const [instructions, setInstructions] = useState(false);

  useEffect(() => {
    const onPrompt = (event: Event) => {
      event.preventDefault();
      setPrompt(event as InstallPromptEvent);
    };
    const onInstalled = () => {
      setInstalled(true);
      setPrompt(null);
      setInstructions(false);
    };
    const displayMode = window.matchMedia('(display-mode: standalone)');
    const onDisplayMode = () => setInstalled(isInstalled());
    window.addEventListener('beforeinstallprompt', onPrompt);
    window.addEventListener('appinstalled', onInstalled);
    displayMode.addEventListener('change', onDisplayMode);
    return () => {
      window.removeEventListener('beforeinstallprompt', onPrompt);
      window.removeEventListener('appinstalled', onInstalled);
      displayMode.removeEventListener('change', onDisplayMode);
    };
  }, []);

  async function install() {
    if (!prompt) {
      setInstructions((value) => !value);
      return;
    }
    setPrompt(null);
    try {
      await prompt.prompt();
      const choice = await prompt.userChoice;
      if (choice.outcome === 'accepted') {
        setInstructions(false);
      }
    } catch {
      setInstructions(true);
    }
  }

  if (installed) {
    return null;
  }

  return (
    <div className="mt-5 border-t border-border-light pt-4 text-center">
      <button
        type="button"
        onClick={install}
        className="flex min-h-12 w-full items-center justify-center gap-2 rounded-2xl border border-current px-3 py-3 text-sm font-semibold text-black hover:opacity-80 dark:text-white"
      >
        <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4" />
        </svg>
        Instalar HIGHLANDER AI
      </button>
      <p className="mt-2 text-xs text-text-secondary">Instala la aplicación gratis en tu celular.</p>
      {instructions && (
        <div role="status" className="mt-3 rounded-xl border border-border-light p-3 text-left text-xs text-text-primary">
          {!window.isSecureContext ? (
            <p>Para instalar, abre HIGHLANDER desde una conexión segura (HTTPS).</p>
          ) : (
            <>
              <p>Android: abre el menú de Chrome (⋮) y elige Instalar aplicación o Añadir a pantalla de inicio.</p>
              <p className="mt-2">iPhone: abre Safari, pulsa Compartir y selecciona Añadir a pantalla de inicio.</p>
              <p className="mt-2">Si ya está instalada, ábrela desde el icono de HIGHLANDER.</p>
            </>
          )}
        </div>
      )}
    </div>
  );
}
