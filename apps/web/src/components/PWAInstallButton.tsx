import { useEffect, useState } from 'react';
import { Download } from 'lucide-react';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

export function PWAInstallButton() {
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [isInstalled, setIsInstalled] = useState(false);
  const [isIOS, setIsIOS] = useState(false);
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  useEffect(() => {
    const isStandalone =
      window.matchMedia('(display-mode: standalone)').matches ||
      (window.navigator as unknown as { standalone?: boolean }).standalone === true;
    setIsInstalled(isStandalone);

    const ua = window.navigator.userAgent.toLowerCase();
    setIsIOS(/iphone|ipad|ipod/.test(ua));

    const handleBeforeInstall = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e as BeforeInstallPromptEvent);
    };
    const handleInstalled = () => {
      setIsInstalled(true);
      setDeferredPrompt(null);
    };

    window.addEventListener('beforeinstallprompt', handleBeforeInstall);
    window.addEventListener('appinstalled', handleInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', handleBeforeInstall);
      window.removeEventListener('appinstalled', handleInstalled);
    };
  }, []);

  if (isInstalled) return null;

  const handleInstall = async () => {
    if (!deferredPrompt) return;
    await deferredPrompt.prompt();
    const { outcome } = await deferredPrompt.userChoice;
    if (outcome === 'accepted') {
      setIsInstalled(true);
      setDeferredPrompt(null);
    }
  };

  if (deferredPrompt) {
    return (
      <button
        type="button"
        onClick={() => void handleInstall()}
        className="inline-flex min-h-11 items-center gap-1.5 rounded-[3px] border border-[var(--mint)]/60 bg-[var(--turf)] px-3 text-xs font-bold text-[var(--mint)] hover:border-[var(--mint)]"
      >
        <Download className="h-3.5 w-3.5" aria-hidden="true" />
        Install
      </button>
    );
  }

  if (isIOS) {
    return (
      <>
        <button
          type="button"
          onClick={() => setShowIOSGuide(true)}
          className="inline-flex min-h-11 items-center gap-1.5 rounded-[3px] border border-[var(--line)] px-3 text-xs font-medium text-[var(--chalk)] hover:border-[var(--mint)]"
        >
          <Download className="h-3.5 w-3.5" aria-hidden="true" />
          Install
        </button>

        {showIOSGuide && (
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="ios-install-title"
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
            onClick={(e) => {
              if (e.target === e.currentTarget) setShowIOSGuide(false);
            }}
          >
            <div className="w-full max-w-sm rounded-[3px] border border-[var(--line)] bg-[var(--turf)] p-5 text-left">
              <h3
                id="ios-install-title"
                className="font-display text-2xl font-extrabold uppercase text-[var(--chalk)]"
              >
                Install Krikbuzz Live
              </h3>
              <p className="mt-2 text-sm leading-relaxed text-[var(--mist)]">
                1. Tap <strong className="text-[var(--chalk)]">Share</strong> in Safari&apos;s toolbar.
                <br />
                2. Tap <strong className="text-[var(--chalk)]">Add to Home Screen</strong> to keep
                scorecards available offline.
              </p>
              <button
                type="button"
                onClick={() => setShowIOSGuide(false)}
                className="mt-4 min-h-11 w-full rounded-[3px] bg-[var(--mint)] font-bold text-[var(--on-light)] hover:bg-[#cbece0]"
              >
                Close
              </button>
            </div>
          </div>
        )}
      </>
    );
  }

  return null;
}
