import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Download,
  ExternalLink,
  Share,
  Smartphone,
  WifiOff,
  X,
} from 'lucide-react';
import { useOnlineStatus, usePWAInstall } from '../hooks/usePWAInstall';
import { TranslationDictionary } from '../i18n/translations';

interface PWAInstallButtonProps {
  t: TranslationDictionary;
  variant?: 'compact' | 'card';
}

export const PWAInstallButton: React.FC<PWAInstallButtonProps> = ({
  t,
  variant = 'compact',
}) => {
  const { isInstallable, isInstalled, isIOS, isInIframe, install } =
    usePWAInstall();
  const [showInstallModal, setShowInstallModal] = useState(false);
  const [activePlatformTab, setActivePlatformTab] = useState<'android' | 'ios'>(
    'android'
  );

  useEffect(() => {
    if (isIOS) {
      setActivePlatformTab('ios');
    }
  }, [isIOS]);

  const handleOpenInstall = async () => {
    if (isInstallable) {
      const accepted = await install();
      if (accepted) return;
    }
    setActivePlatformTab(isIOS ? 'ios' : 'android');
    setShowInstallModal(true);
  };

  const renderInstallModal = () => {
    if (!showInstallModal) return null;
    return (
      <div
        data-testid="pwa-install-guide-modal"
        className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4"
        onClick={() => setShowInstallModal(false)}
      >
        <div
          onClick={(e) => e.stopPropagation()}
          className="w-full max-w-md rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 sm:p-6 shadow-xl space-y-4"
        >
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-xl bg-blue-50 dark:bg-blue-950/60 border border-blue-200 dark:border-blue-800 flex items-center justify-center text-blue-600 dark:text-blue-400 shrink-0">
                <Smartphone className="w-4 h-4" />
              </div>
              <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">
                {t.installModalTitle}
              </h3>
            </div>
            <button
              type="button"
              onClick={() => setShowInstallModal(false)}
              aria-label={t.cancel}
              className="p-1.5 text-slate-400 hover:text-slate-700 dark:hover:text-white rounded-lg cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {/* Android / iOS Platform Tabs */}
          <div className="grid grid-cols-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-slate-950 p-1">
            <button
              type="button"
              data-testid="pwa-tab-android"
              onClick={() => setActivePlatformTab('android')}
              className={`h-9 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                activePlatformTab === 'android'
                  ? 'bg-white dark:bg-slate-800 text-blue-600 dark:text-blue-400 shadow-2xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              {t.installTabAndroid}
            </button>
            <button
              type="button"
              data-testid="pwa-tab-ios"
              onClick={() => setActivePlatformTab('ios')}
              className={`h-9 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                activePlatformTab === 'ios'
                  ? 'bg-white dark:bg-slate-800 text-blue-600 dark:text-blue-400 shadow-2xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              {t.installTabIos}
            </button>
          </div>

          {activePlatformTab === 'android' ? (
            <div className="space-y-3">
              {isInstallable && (
                <button
                  type="button"
                  data-testid="pwa-native-install-now-btn"
                  onClick={async () => {
                    const ok = await install();
                    if (ok) setShowInstallModal(false);
                  }}
                  className="w-full h-10 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold inline-flex items-center justify-center gap-2 shadow-xs transition cursor-pointer"
                >
                  <Download className="w-4 h-4" />
                  <span>{t.installNativeNowButton}</span>
                </button>
              )}
              <div className="space-y-2.5 text-xs text-slate-600 dark:text-slate-300 leading-relaxed bg-slate-50 dark:bg-slate-950/70 rounded-xl p-3.5 border border-slate-200/80 dark:border-slate-800">
                <p>{t.androidInstallStep1}</p>
                <p>{t.androidInstallStep2}</p>
                <p>{t.androidInstallStep3}</p>
              </div>
            </div>
          ) : (
            <div className="space-y-2.5 text-xs text-slate-600 dark:text-slate-300 leading-relaxed bg-slate-50 dark:bg-slate-950/70 rounded-xl p-3.5 border border-slate-200/80 dark:border-slate-800">
              <div className="flex items-start gap-2">
                <Share className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0 mt-0.5" />
                <p>{t.iosInstallStep1}</p>
              </div>
              <p>{t.iosInstallStep2}</p>
              <p>{t.iosInstallStep3}</p>
            </div>
          )}

          {isInIframe && (
            <div className="flex items-start gap-2 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/70 px-3 py-2.5 text-[11px] text-amber-800 dark:text-amber-200 leading-relaxed">
              <ExternalLink className="w-3.5 h-3.5 shrink-0 mt-0.5" />
              <span>{t.installOpenInBrowserNote}</span>
            </div>
          )}

          <button
            type="button"
            onClick={() => setShowInstallModal(false)}
            className="w-full h-10 rounded-xl bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-xs font-semibold hover:opacity-90 transition cursor-pointer"
          >
            {t.cancel}
          </button>
        </div>
      </div>
    );
  };

  if (variant === 'compact') {
    if (isInstalled) return null;

    return (
      <>
        <button
          type="button"
          data-testid="header-install-pwa-btn"
          onClick={handleOpenInstall}
          aria-label={t.installAndroidIosButton}
          title={t.installAndroidIosButton}
          className={`h-8 w-8 sm:h-9 sm:w-9 xl:w-auto xl:px-2.5 rounded-lg border inline-flex items-center justify-center gap-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
            isInstallable
              ? 'border-blue-200 dark:border-blue-800 bg-blue-50 dark:bg-blue-950/60 text-blue-600 dark:text-blue-400 hover:bg-blue-100 dark:hover:bg-blue-900/60'
              : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
          }`}
        >
          {isInstallable ? (
            <Download className="w-4 h-4 shrink-0" />
          ) : (
            <Smartphone className="w-4 h-4 shrink-0 text-blue-600 dark:text-blue-400" />
          )}
          <span className="hidden xl:inline">{t.installAppButton}</span>
        </button>
        {renderInstallModal()}
      </>
    );
  }

  // Card variant for Settings & Private Publishing View
  return (
    <div className="flex flex-wrap items-center gap-2.5">
      {isInstalled ? (
        <div
          data-testid="pwa-installed-badge"
          className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300 text-xs font-semibold"
        >
          <CheckCircle2 className="w-4 h-4" />
          <span>{t.installedBadge}</span>
        </div>
      ) : (
        <>
          {isInstallable && (
            <button
              type="button"
              data-testid="settings-native-install-pwa-btn"
              onClick={install}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg text-xs font-semibold bg-blue-600 hover:bg-blue-500 text-white transition-colors shadow-xs cursor-pointer"
            >
              <Download className="w-4 h-4" />
              <span>{t.installNativeNowButton}</span>
            </button>
          )}
          <button
            type="button"
            data-testid="settings-install-pwa-guide-btn"
            onClick={() => {
              setActivePlatformTab(isIOS ? 'ios' : 'android');
              setShowInstallModal(true);
            }}
            className={`inline-flex items-center gap-2 px-4 py-2.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
              isInstallable
                ? 'border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
                : 'bg-blue-600 hover:bg-blue-500 text-white shadow-xs'
            }`}
          >
            <Smartphone className="w-4 h-4" />
            <span>{t.installAndroidIosButton}</span>
          </button>
        </>
      )}

      {renderInstallModal()}
    </div>
  );
};

export const OfflineIndicator: React.FC<{ t: TranslationDictionary }> = ({
  t,
}) => {
  const isOnline = useOnlineStatus();
  if (isOnline) return null;

  return (
    <div
      data-testid="offline-indicator"
      role="status"
      className="fixed bottom-16 lg:bottom-4 start-4 z-50 flex items-center gap-2 rounded-xl bg-amber-500 px-3.5 py-2 text-xs font-semibold text-white shadow-lg"
    >
      <WifiOff className="w-4 h-4 shrink-0" />
      <span>{t.offlineIndicatorText}</span>
    </div>
  );
};
