import React, { useState } from 'react';
import { Download, X } from 'lucide-react';
import { BrandLogo } from './BrandLogo';

export const ANDROID_APK_DOWNLOAD_URL =
  'https://github.com/HummaX/driveConnector/releases/download/android-latest/CloudCinema-Android.apk';

export function isMobileBrowser(): boolean {
  if (typeof navigator === 'undefined') return false;
  if (/Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini|Mobile/i.test(navigator.userAgent)) {
    return true;
  }
  if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
    return window.matchMedia('(max-width: 768px)').matches && navigator.maxTouchPoints > 0;
  }
  return false;
}

export const MobileAppBanner: React.FC = () => {
  const [dismissed, setDismissed] = useState<boolean>(() => {
    try {
      return sessionStorage.getItem('cc_hide_app_banner') === '1';
    } catch {
      return false;
    }
  });

  if (dismissed || !isMobileBrowser()) return null;

  return (
    <div className="bg-[#111114] border-b border-white/10 px-3 sm:px-6 py-2.5">
      <div className="max-w-7xl mx-auto flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-8 h-8 rounded-xl bg-white/10 border border-white/15 flex items-center justify-center shrink-0">
            <BrandLogo className="w-5 h-5 text-white" />
          </div>
          <div className="min-w-0">
            <p className="text-xs font-bold text-white truncate">Cloud Cinema App</p>
            <p className="text-[11px] text-neutral-400 truncate">
              Faster playback, offline downloads &amp; alerts
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <a
            href={ANDROID_APK_DOWNLOAD_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="btn-accent inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Download App</span>
          </a>
          <button
            type="button"
            aria-label="Dismiss app download banner"
            onClick={() => {
              setDismissed(true);
              try {
                sessionStorage.setItem('cc_hide_app_banner', '1');
              } catch {
                // ignore
              }
            }}
            className="p-1.5 rounded-full hover:bg-white/10 text-neutral-400 hover:text-white transition"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
    </div>
  );
};
