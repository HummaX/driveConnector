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
    <div className="max-w-[1440px] mx-auto px-3 sm:px-6 lg:px-8 h-16 flex flex-nowrap items-center justify-between gap-2">
      <a
        href="/"
        onClick={(e) => {
          e.preventDefault();
          onBackToCinema();
        }}
        className="group flex items-center gap-3 focus:outline-none min-w-0"
      >
        <div className="w-9 h-9 rounded-xl bg-green-300/12 border border-green-300/35 flex items-center justify-center shrink-0">
          <BrandLogo className="w-5 h-5" />
        </div>
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span className="font-display text-base sm:text-lg font-bold tracking-tight text-white truncate">
              Lumio
            </span>
            <span className="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full bg-green-300/15 text-green-300 border border-green-300/35 font-mono shrink-0">
              Admin
            </span>
          </div>
          <p className="text-[11px] text-zinc-400 hidden sm:block">System Control, Access &amp; Telemetry</p>
        </div>
      </a>

      <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
        <a
          href="/"
          onClick={(e) => {
            e.preventDefault();
            onBackToCinema();
          }}
          aria-label="Back to App"
          className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-full text-xs font-semibold bg-white/[0.05] hover:bg-white/[0.1] text-zinc-200 border border-white/10 transition"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          <span className="hidden sm:inline">Back to App</span>
        </a>
        <button
          type="button"
          onClick={onRefresh}
          aria-label="Sync telemetry"
          className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-full text-xs font-semibold bg-green-300/12 hover:bg-green-300/20 text-green-200 border border-green-300/35 transition"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          <span className="hidden sm:inline">Sync</span>
        </button>
        <button
          type="button"
          onClick={onToggleTheme}
          aria-label="Toggle theme"
          className="inline-flex items-center gap-1.5 h-9 px-3 rounded-full bg-white/[0.05] hover:bg-white/[0.1] border border-white/10 text-xs font-medium text-zinc-200 transition"
        >
          {theme === 'dark' ? <Sun className="w-3.5 h-3.5 text-green-300" /> : <Moon className="w-3.5 h-3.5 text-green-700" />}
          <span className="hidden sm:inline">{theme === 'dark' ? 'Light' : 'Dark'}</span>
        </button>
      </div>
    </div>
  </header>
);
