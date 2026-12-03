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
    <div className="mt-5 flex items-center gap-3 rounded-2xl border border-border-light px-3 py-3">
      <img
        src="/assets/highlander-192.png"
        alt=""
        className="h-11 w-11 shrink-0 rounded-xl object-contain"
        width={44}
        height={44}
      />
      <span className="min-w-0 flex-1 text-sm font-semibold text-black dark:text-white">
        HIGHLANDER AI
      </span>
      <button
        type="button"
        onClick={install}
        aria-label="Instalar HIGHLANDER AI"
        className="min-h-10 shrink-0 rounded-full bg-black px-4 text-sm font-semibold text-white hover:opacity-80 dark:bg-white dark:text-black"
      >
        Instalar
      </button>
    </div>
  );
}
