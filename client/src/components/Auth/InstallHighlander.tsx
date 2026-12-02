import { useEffect, useState } from 'react';

interface InstallPromptEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

type InstallWindow = Window & { __highlanderInstallPrompt?: InstallPromptEvent | null };

const installWindow = () => window as InstallWindow;

function getPrompt() {
  return installWindow().__highlanderInstallPrompt ?? null;
}

function isInstalled() {
  return (
    window.matchMedia('(display-mode: standalone)').matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  );
}

export default function InstallHighlander() {
  const [installed, setInstalled] = useState(isInstalled);
  const [prompt, setPrompt] = useState(getPrompt);

  useEffect(() => {
    const sync = () => setPrompt(getPrompt());
    const onInstalled = () => {
      installWindow().__highlanderInstallPrompt = null;
      setInstalled(true);
      setPrompt(null);
    };
    const displayMode = window.matchMedia('(display-mode: standalone)');
    const onDisplayMode = () => setInstalled(isInstalled());
    window.addEventListener('highlander-install-change', sync);
    window.addEventListener('appinstalled', onInstalled);
    displayMode.addEventListener('change', onDisplayMode);
    sync();
    return () => {
      window.removeEventListener('highlander-install-change', sync);
      window.removeEventListener('appinstalled', onInstalled);
      displayMode.removeEventListener('change', onDisplayMode);
    };
  }, []);

  async function install() {
    const nativePrompt = getPrompt();
    if (!nativePrompt) {
      setPrompt(null);
      return;
    }
    installWindow().__highlanderInstallPrompt = null;
    window.dispatchEvent(new Event('highlander-install-change'));
    try {
      await nativePrompt.prompt();
      await nativePrompt.userChoice;
    } catch {
      // Chrome controls when another native installation prompt is available.
    }
  }

  if (installed || !prompt) {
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
    </div>
  );
}
