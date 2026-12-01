import React, { useEffect, useState } from 'react';
import {
  Activity,
  Cloud,
  Film,
  FolderSearch,
  Link2,
  LogOut,
  Moon,
  SlidersHorizontal,
  Sun,
  Upload,
} from 'lucide-react';
import { UserSession } from '../types';
import { Theme } from '../hooks/useTheme';

interface NavbarProps {
  user: UserSession | null;
  authRequired: boolean;
  theme: Theme;
  activeTransfersCount: number;
  isTransfersLive: boolean;
  onToggleTheme: (e: React.MouseEvent<HTMLElement>) => void;
  onOpenDrive: () => void;
  onOpenUpload: () => void;
  onOpenUrl: () => void;
  onScanLocal: () => void;
  onOpenTransfers: () => void;
  onNavigateAdmin?: () => void;
  onLogout: () => void;
}

export const Navbar: React.FC<NavbarProps> = ({
  user,
  authRequired,
  theme,
  activeTransfersCount,
  isTransfersLive,
  onToggleTheme,
  onOpenDrive,
  onOpenUpload,
  onOpenUrl,
  onScanLocal,
  onOpenTransfers,
  onNavigateAdmin,
  onLogout,
}) => {
  const [scrolled, setScrolled] = useState(false);
  const isAdmin = Boolean(user && user.role === 'admin');
  const displayLabel = (user?.display_name || user?.username || 'User').trim();
  const initial = displayLabel.charAt(0).toUpperCase() || 'U';

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 12);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  return (
    <>
      <header
        className={`sticky top-0 z-40 border-b border-white/10 bg-[#09090b]/85 backdrop-blur-xl ${
          scrolled ? 'dc-header-scrolled' : ''
        }`}
      >
        <div className="max-w-7xl mx-auto px-3 sm:px-6 lg:px-8">
          <div className="py-2.5 sm:py-3 flex flex-nowrap items-center justify-between gap-2">
            <a href="/" className="group flex items-center gap-2 sm:gap-2.5 focus:outline-none min-w-0">
              <div className="w-8 h-8 sm:w-9 sm:h-9 rounded-xl bg-white/5 border border-white/15 flex items-center justify-center shadow-lg transition-transform duration-300 group-hover:scale-105 shrink-0">
                <svg viewBox="0 0 64 64" className="w-5 h-5 sm:w-6 sm:h-6 text-white" fill="none" aria-hidden="true">
                  <circle cx="32" cy="32" r="22" stroke="currentColor" strokeOpacity="0.22" strokeWidth="2.5" />
                  <path
                    d="M16.5 18.5A22 22 0 0 1 46.5 16"
                    stroke="currentColor"
                    strokeOpacity="0.7"
                    strokeWidth="2.75"
                    strokeLinecap="round"
                  />
                  <path
                    d="M26 21.5C26 20.1 27.6 19.3 28.8 20.1L43.5 30.6C44.5 31.3 44.5 32.7 43.5 33.4L28.8 43.9C27.6 44.7 26 43.9 26 42.5Z"
                    fill="currentColor"
                  />
                  <circle cx="19.5" cy="32" r="2.6" fill="currentColor" />
                </svg>
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-1.5">
                  <span className="text-sm sm:text-base font-bold tracking-tight text-white truncate">
                    Cloud Cinema
                  </span>
                  <span className="hidden xs:inline-block sm:inline-block text-[10px] font-semibold uppercase tracking-wider px-1.5 py-0.5 rounded-md bg-white/10 text-accent border border-white/10 shrink-0">
                    Private
                  </span>
                </div>
                <p className="text-[11px] text-neutral-400 hidden sm:block">Personal Media &amp; Cloud Library</p>
              </div>
            </a>

            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={onOpenDrive}
                className="hidden sm:inline-flex btn-accent items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold transition shadow-lg"
              >
                <Cloud className="w-3.5 h-3.5" />
                <span>Google Drive</span>
              </button>

              <button
                type="button"
                onClick={onOpenUpload}
                aria-label="Upload video files"
                title="Upload Video Files"
                className="hidden sm:inline-flex items-center gap-1.5 px-2.5 py-2 rounded-xl text-xs font-medium bg-white/5 hover:bg-white/10 text-neutral-200 border border-white/10 transition"
              >
                <Upload className="w-3.5 h-3.5" />
                <span className="hidden md:inline">Upload</span>
              </button>

              <button
                type="button"
                onClick={onOpenUrl}
                aria-label="Add video link"
                title="Add Video Link"
                className="hidden sm:inline-flex items-center gap-1.5 px-2.5 py-2 rounded-xl text-xs font-medium bg-white/5 hover:bg-white/10 text-neutral-200 border border-white/10 transition"
              >
                <Link2 className="w-3.5 h-3.5" />
                <span className="hidden md:inline">Add Link</span>
              </button>

              {isAdmin && (
                <button
                  type="button"
                  onClick={onScanLocal}
                  aria-label="Scan local storage"
                  title="Scan Server Folder"
                  className="hidden sm:inline-flex items-center gap-1.5 px-2.5 py-2 rounded-xl text-xs font-medium bg-white/5 hover:bg-white/10 text-neutral-200 border border-white/10 transition"
                >
                  <FolderSearch className="w-3.5 h-3.5" />
                  <span className="hidden md:inline">Scan</span>
                </button>
              )}

              <button
                type="button"
                onClick={onOpenTransfers}
                aria-label="Open active transfers"
                title={isTransfersLive ? 'Transfers (Live Updates)' : 'Transfers'}
                className="hidden sm:inline-flex relative items-center gap-1.5 px-2.5 py-2 rounded-xl text-xs font-medium bg-white/5 hover:bg-white/10 text-neutral-200 border border-white/10 transition"
              >
                <Activity className="w-3.5 h-3.5" />
                {activeTransfersCount > 0 && (
                  <span className="px-1.5 py-0.5 text-[10px] font-bold rounded-full bg-white text-black">
                    {activeTransfersCount}
                  </span>
                )}
              </button>

              <button
                type="button"
                onClick={onToggleTheme}
                aria-label="Toggle dark or light mode"
                className="inline-flex items-center gap-1.5 min-h-[38px] bg-white/5 hover:bg-white/10 border border-white/10 rounded-xl px-2.5 py-2 text-xs text-neutral-200 transition"
              >
                {theme === 'dark' ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
                <span>{theme === 'dark' ? 'Light' : 'Dark'}</span>
              </button>

              {isAdmin && (
                <a
                  href="/admin"
                  title="Server Admin"
                  onClick={(e) => {
                    if (onNavigateAdmin && !e.metaKey && !e.ctrlKey && !e.shiftKey) {
                      e.preventDefault();
                      onNavigateAdmin();
                    }
                  }}
                  className="inline-flex items-center gap-1.5 min-h-[38px] px-2.5 py-2 rounded-xl text-xs font-medium bg-white/5 hover:bg-white/10 text-neutral-200 border border-white/10 transition"
                >
                  <SlidersHorizontal className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Admin</span>
                </a>
              )}

              {authRequired && user && (
                <div className="inline-flex items-center gap-1.5 pl-1.5 pr-1 py-1 rounded-xl bg-white/5 border border-white/10 text-xs">
                  <span className="w-6 h-6 rounded-lg bg-white/15 text-white font-bold flex items-center justify-center text-[11px]">
                    {initial}
                  </span>
                  <span className="hidden lg:inline font-medium text-neutral-200 max-w-[110px] truncate pr-1">
                    {displayLabel}
                  </span>
                  <button
                    type="button"
                    onClick={onLogout}
                    title="Sign Out"
                    aria-label="Sign Out"
                    className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-white/5 hover:bg-white/15 text-neutral-200 text-[11px] font-medium transition"
                  >
                    <LogOut className="w-3 h-3" />
                    <span className="hidden sm:inline">Sign Out</span>
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      </header>

      {/* Mobile Bottom Bar */}
      <nav className="sm:hidden fixed bottom-0 inset-x-0 z-40 dc-surface bg-[#07090f]/95 backdrop-blur-xl border-t border-white/10 px-1 pt-1.5 pb-[calc(0.45rem+env(safe-area-inset-bottom))] grid grid-cols-5 items-center text-[11px] font-medium text-neutral-300">
        <button
          type="button"
          onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })}
          className="flex flex-col items-center justify-center gap-0.5 min-h-[48px] px-1 rounded-xl active:bg-white/10"
        >
          <Film className="w-5 h-5" />
          <span>Library</span>
        </button>
        <button
          type="button"
          onClick={onOpenUpload}
          className="flex flex-col items-center justify-center gap-0.5 min-h-[48px] px-1 rounded-xl active:bg-white/10"
        >
          <Upload className="w-5 h-5" />
          <span>Upload</span>
        </button>
        <button
          type="button"
          onClick={onOpenUrl}
          className="flex flex-col items-center justify-center gap-0.5 min-h-[48px] px-1 rounded-xl active:bg-white/10"
        >
          <Link2 className="w-5 h-5" />
          <span>Link</span>
        </button>
        <button
          type="button"
          onClick={onOpenDrive}
          className="flex flex-col items-center justify-center gap-0.5 min-h-[48px] px-1 rounded-xl active:bg-white/10"
        >
          <Cloud className="w-5 h-5" />
          <span>Drive</span>
        </button>
        <button
          type="button"
          onClick={onOpenTransfers}
          className="relative flex flex-col items-center justify-center gap-0.5 min-h-[48px] px-1 rounded-xl active:bg-white/10"
        >
          <Activity className="w-5 h-5" />
          <span>Transfers</span>
          {activeTransfersCount > 0 && (
            <span className="absolute top-1 right-3 px-1.5 rounded-full bg-white text-black text-[10px] font-bold">
              {activeTransfersCount}
            </span>
          )}
        </button>
      </nav>
    </>
  );
};
