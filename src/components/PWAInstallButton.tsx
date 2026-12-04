import { useState } from 'react';
import {
  Download,
  Smartphone,
  Share,
  MoreVertical,
  ExternalLink,
  CheckCircle2,
  X,
} from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';

interface PWAInstallButtonProps {
  variant?: 'header' | 'card';
}

export function PWAInstallButton({ variant = 'header' }: PWAInstallButtonProps) {
  const { isInstallable, isInstalled, isIOS, isAndroid, isEmbedded, install } = usePWAInstall();
  const [showGuideModal, setShowGuideModal] = useState(false);

  if (isInstalled) {
    if (variant === 'card') {
      return (
        <div className="rounded-2xl border border-[#F1DCE2] bg-[#FFF9FA] p-4 flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-emerald-50 text-emerald-700 flex items-center justify-center shrink-0">
            <CheckCircle2 className="w-5 h-5" />
          </div>
          <div>
            <p className="text-sm font-semibold text-[#1C1014]">TTU Connect App Installed</p>
            <p className="text-xs text-[#5C474E]">
              You are running TTU Connect in standalone app mode.
            </p>
          </div>
        </div>
      );
    }
    return null;
  }

  async function handleInstallClick() {
    if (isInstallable) {
      const outcome = await install();
      if (outcome !== 'unavailable') return;
    }
    setShowGuideModal(true);
  }

  return (
    <>
      {variant === 'header' ? (
        <button
          type="button"
          onClick={handleInstallClick}
          className="min-h-[38px] px-3 py-1.5 rounded-xl border border-[#E7C9D2] bg-[#FFF9FA] hover:border-[#7A1230] hover:bg-[#FCE7F3]/50 text-xs font-semibold text-[#7A1230] inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
          title="Install TTU Connect app on your phone or computer"
        >
          <Download className="w-3.5 h-3.5" />
          <span>Install App</span>
        </button>
      ) : (
        <div className="rounded-2xl border border-[#F1DCE2] bg-[#FFF9FA] p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <img
              src="/pwa-192x192.png"
              alt="TTU Connect App Icon"
              className="w-12 h-12 rounded-xl border border-[#F1DCE2] shrink-0 object-cover"
            />
            <div>
              <h3 className="text-sm font-semibold text-[#1C1014]">
                Install TTU Connect on Your Device
              </h3>
              <p className="text-xs text-[#5C474E] mt-0.5 leading-relaxed">
                Add TTU Connect to your Android, iPhone, or desktop home screen for full-screen app launch without a browser address bar.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={handleInstallClick}
            className="min-h-[44px] px-4 py-2.5 rounded-xl bg-[#7A1230] hover:bg-[#5E0D24] text-white text-xs font-semibold inline-flex items-center justify-center gap-2 whitespace-nowrap shrink-0 transition-colors"
          >
            <Download className="w-4 h-4" />
            <span>{isInstallable ? 'Install App Now' : 'Install App'}</span>
          </button>
        </div>
      )}

      {showGuideModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          aria-labelledby="pwa-install-title"
        >
          <div className="w-full max-w-md rounded-2xl bg-white border border-[#F1DCE2] p-5 sm:p-6 shadow-xl">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3">
                <img
                  src="/pwa-192x192.png"
                  alt="TTU Connect"
                  className="w-11 h-11 rounded-xl border border-[#F1DCE2] shrink-0"
                />
                <div>
                  <h3
                    id="pwa-install-title"
                    className="font-display text-lg font-bold text-[#1C1014]"
                  >
                    Install TTU Connect App
                  </h3>
                  <p className="text-xs text-[#5C474E]">
                    Meet. Connect. Discover.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowGuideModal(false)}
                aria-label="Close install instructions"
                className="min-h-[36px] min-w-[36px] rounded-lg text-[#5C474E] hover:bg-[#FFF9FA] flex items-center justify-center"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {isEmbedded && (
              <div className="mt-4 rounded-xl border border-[#E7C9D2] bg-[#FFF9FA] p-3.5 text-xs text-[#5C474E] space-y-2.5">
                <p className="font-semibold text-[#7A1230]">
                  Preview Frame Notice
                </p>
                <p>
                  Browsers block direct app installation inside an embedded preview frame. Open TTU Connect in a full browser tab to trigger one-tap installation on Android or Desktop.
                </p>
                <a
                  href={typeof window !== 'undefined' ? window.location.href : '/'}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="min-h-[40px] w-full rounded-xl bg-[#7A1230] hover:bg-[#5E0D24] text-white font-semibold inline-flex items-center justify-center gap-2 transition-colors"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  <span>Open App in Browser Tab</span>
                </a>
              </div>
            )}

            <div className="mt-4 space-y-3 text-xs text-[#5C474E]">
              {isIOS ? (
                <div className="rounded-xl border border-[#F1DCE2] bg-[#FFF9FA] p-3.5 space-y-2">
                  <p className="font-semibold text-[#1C1014] flex items-center gap-1.5">
                    <Share className="w-4 h-4 text-[#7A1230]" />
                    <span>Install on iPhone / iPad (Safari)</span>
                  </p>
                  <ol className="list-decimal list-inside space-y-1.5 leading-relaxed">
                    <li>
                      Tap the <strong>Share</strong> icon in Safari&apos;s toolbar.
                    </li>
                    <li>
                      Scroll down and tap <strong>Add to Home Screen</strong>.
                    </li>
                    <li>
                      Tap <strong>Add</strong> to place TTU Connect on your home screen.
                    </li>
                  </ol>
                </div>
              ) : (
                <>
                  <div className="rounded-xl border border-[#F1DCE2] bg-[#FFF9FA] p-3.5 space-y-2">
                    <p className="font-semibold text-[#1C1014] flex items-center gap-1.5">
                      <Smartphone className="w-4 h-4 text-[#7A1230]" />
                      <span>Android (Chrome / Edge / Samsung Internet)</span>
                    </p>
                    <ol className="list-decimal list-inside space-y-1 leading-relaxed">
                      <li>
                        Open TTU Connect in Chrome on your Android phone.
                      </li>
                      <li>
                        Tap the browser menu <MoreVertical className="w-3.5 h-3.5 inline text-[#7A1230]" /> in the top-right corner.
                      </li>
                      <li>
                        Select <strong>Install app</strong> or <strong>Add to Home screen</strong>.
                      </li>
                    </ol>
                  </div>

                  {!isAndroid && (
                    <div className="rounded-xl border border-[#F1DCE2] bg-white p-3.5 space-y-1.5">
                      <p className="font-semibold text-[#1C1014]">
                        iPhone / Desktop Browsers
                      </p>
                      <p className="leading-relaxed">
                        On <strong>iOS Safari</strong>, tap <strong>Share → Add to Home Screen</strong>. On <strong>Desktop Chrome / Edge</strong>, click the install icon in the right side of the address bar.
                      </p>
                    </div>
                  )}
                </>
              )}
            </div>

            <button
              type="button"
              onClick={() => setShowGuideModal(false)}
              className="mt-5 w-full min-h-[44px] rounded-xl border border-[#E7C9D2] bg-white hover:bg-[#FFF9FA] text-sm font-semibold text-[#1C1014] transition-colors"
            >
              Done
            </button>
          </div>
        </div>
      )}
    </>
  );
}
