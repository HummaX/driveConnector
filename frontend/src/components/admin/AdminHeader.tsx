import React from 'react';
import { ArrowLeft, Moon, RefreshCw, Sun } from 'lucide-react';
import { BrandLogo } from '../BrandLogo';
import { Theme } from '../../hooks/useTheme';

interface AdminHeaderProps {
  theme: Theme;
  onToggleTheme: (e: React.MouseEvent<HTMLElement>) => void;
  onBackToCinema: () => void;
  onRefresh: () => void;
}

export const AdminHeader: React.FC<AdminHeaderProps> = ({
  theme,
  onToggleTheme,
  onBackToCinema,
  onRefresh,
}) => (
  <header className="sticky top-0 z-40 dc-topbar">
    <div className="max-w-7xl mx-auto px-3 sm:px-6 lg:px-8 py-2.5 sm:py-3 flex flex-nowrap items-center justify-between gap-2">
      <div className="flex items-center gap-2.5 min-w-0">
        <a
          href="/"
          onClick={(e) => {
            e.preventDefault();
            onBackToCinema();
          }}
          className="group flex items-center gap-2.5 focus:outline-none min-w-0"
        >
          <div className="w-8 h-8 sm:w-9 sm:h-9 rounded-xl bg-amber-400/15 border border-amber-400/35 flex items-center justify-center shadow-lg shrink-0">
            <BrandLogo className="w-5 h-5 sm:w-6 sm:h-6" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <span className="font-display text-base sm:text-lg font-bold tracking-tight text-white truncate">
                Lumio
              </span>
              <span className="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full bg-amber-400/15 text-amber-200 border border-amber-400/35 font-mono shrink-0">
                Studio Admin
              </span>
            </div>
            <p className="text-[11px] text-stone-400 hidden sm:block">Telemetry, Permissions, VPN &amp; Storage</p>
          </div>
        </a>
      </div>

      <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
        <a
          href="/"
          onClick={(e) => {
            e.preventDefault();
            onBackToCinema();
          }}
          aria-label="Back to Showcase"
          className="inline-flex items-center gap-1.5 min-h-[38px] px-3 py-1.5 rounded-full text-xs font-semibold bg-white/5 hover:bg-white/10 text-stone-200 border border-white/10 transition"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          <span className="hidden sm:inline">Showcase</span>
        </a>
        <button
          type="button"
          onClick={onRefresh}
          aria-label="Refresh telemetry"
          className="inline-flex items-center gap-1.5 min-h-[38px] px-3 py-1.5 rounded-full text-xs font-medium bg-white/5 hover:bg-white/10 text-stone-200 border border-white/10 transition"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          <span className="hidden sm:inline">Sync</span>
        </button>
        <button
          type="button"
          onClick={onToggleTheme}
          aria-label="Toggle dark or light mode"
          className="inline-flex items-center gap-1.5 min-h-[38px] bg-white/5 hover:bg-white/10 border border-white/10 rounded-full px-3 py-1.5 text-xs text-stone-200 transition"
        >
          {theme === 'dark' ? <Sun className="w-3.5 h-3.5 text-amber-300" /> : <Moon className="w-3.5 h-3.5 text-amber-700" />}
          <span>{theme === 'dark' ? 'Paper' : 'Obsidian'}</span>
        </button>
      </div>
    </div>
  </header>
);
