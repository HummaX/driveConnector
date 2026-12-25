import React, { useEffect, useRef, useState } from 'react';
import {
  Activity,
  ChevronDown,
  Cloud,
  Compass,
  Download,
  Film,
  FolderSearch,
  Home,
  Link2,
  LogOut,
  Moon,
  Plus,
  Search,
  SlidersHorizontal,
  Smartphone,
  Sparkles,
  Sun,
  Upload,
  X,
} from 'lucide-react';
import { UserSession } from '../types';
import { canAccessFeature } from '../utils/permissions';
import { Theme } from '../hooks/useTheme';
import { useTransfersActions, useTransfersState } from '../contexts/TransfersContext';
import { BrandLogo } from './BrandLogo';
import { ANDROID_APK_DOWNLOAD_URL, isMobileBrowser } from './MobileAppBanner';

export type NavTab = 'home' | 'library' | 'discover';

const TopbarActivityBtn: React.FC = React.memo(() => {
  const { activeCount, isLive } = useTransfersState();
  const { openTransfers } = useTransfersActions();
  return (
    <button
      type="button"
      onClick={openTransfers}
      aria-label="Open transfer queue"
      title={isLive ? 'Activity Queue (Live)' : 'Activity Queue'}
      className={`inline-flex items-center gap-2 h-9 px-3 rounded-full text-xs font-semibold border transition ${
        activeCount > 0
          ? 'bg-sky-400/15 border-sky-300/40 text-sky-200'
          : 'bg-white/[0.04] hover:bg-white/[0.08] border-white/10 text-zinc-300 hover:text-white'
      }`}
    >
      <Activity className={`w-3.5 h-3.5 dc-icon-pop ${activeCount > 0 ? 'animate-pulse text-sky-300' : 'text-cyan-400/80'}`} />
      <span className="hidden lg:inline">Queue</span>
      {activeCount > 0 && (
        <span className="inline-flex items-center justify-center min-w-[18px] h-[18px] px-1 rounded-full bg-zinc-100 text-[#090a0c] font-mono text-[10px] font-extrabold">
          {activeCount}
        </span>
      )}
    </button>
  );
});

const MobileTransfersIconBtn: React.FC = React.memo(() => {
  const { activeCount } = useTransfersState();
  const { openTransfers } = useTransfersActions();
  return (
    <button
      type="button"
      onClick={openTransfers}
      aria-label="Open transfer queue"
      className={`relative w-9 h-9 rounded-full flex items-center justify-center border transition ${
        activeCount > 0
          ? 'bg-sky-400/15 border-sky-300/40 text-sky-300'
          : 'bg-white/[0.05] border-white/10 text-zinc-300'
      }`}
    >
      <Activity className={`w-4 h-4 ${activeCount > 0 ? 'animate-pulse text-sky-300' : 'text-cyan-400/85'}`} />
      {activeCount > 0 && (
        <span className="absolute -top-1 -right-1 min-w-[16px] h-4 px-1 rounded-full bg-zinc-100 text-[#090a0c] font-mono text-[9px] font-extrabold flex items-center justify-center">
          {activeCount}
        </span>
      )}
    </button>
  );
});

const MobileMiniTransferBar: React.FC = React.memo(() => {
  const { activeSummary, isOpen } = useTransfersState();
  const { openTransfers } = useTransfersActions();
  if (!activeSummary || isOpen) return null;
  return (
    <button
      type="button"
      onClick={openTransfers}
      className="md:hidden fixed bottom-[calc(5.2rem+env(safe-area-inset-bottom))] inset-x-4 z-40 dc-surface bg-[#131519]/95 backdrop-blur-2xl border border-white/20 rounded-2xl px-4 py-2.5 text-left shadow-2xl space-y-1.5"
    >
      <div className="flex items-center justify-between gap-2 text-[11px]">
        <span className="font-semibold text-white truncate">{activeSummary.title}</span>
        <span className="font-mono text-zinc-300 shrink-0">
          {Math.round(activeSummary.pct)}%
          {activeSummary.speedText ? ` · ${activeSummary.speedText}` : ''}
        </span>
      </div>
      <div className="h-1 rounded-full bg-white/15 overflow-hidden">
        <div
          className="h-full bg-accent-fill transition-all duration-300"
          style={{ width: `${Math.min(100, Math.max(0, activeSummary.pct))}%` }}
        />
      </div>
    </button>
  );
});

interface NavbarProps {
  user: UserSession | null;
  authRequired: boolean;
  theme: Theme;
  activeTab: NavTab;
  onSelectTab: (tab: NavTab) => void;
  enrichingLibrary?: boolean;
  onOpenSearch: () => void;
  onToggleTheme: (e: React.MouseEvent<HTMLElement>) => void;
  onOpenDrive: () => void;
  onOpenUpload: () => void;
  onOpenUrl: () => void;
  onScanLocal: () => void;
  onEnrichLibrary?: () => void;
  onOpenDevices?: () => void;
  onNavigateAdmin?: () => void;
  onLogout: () => void;
}

export const Navbar: React.FC<NavbarProps> = React.memo(({
  user,
  authRequired,
  theme,
  activeTab,
  onSelectTab,
  enrichingLibrary = false,
  onOpenSearch,
  onToggleTheme,
  onOpenDrive,
  onOpenUpload,
  onOpenUrl,
  onScanLocal,
  onEnrichLibrary,
  onOpenDevices,
  onNavigateAdmin,
  onLogout,
}) => {
  const [addMenuOpen, setAddMenuOpen] = useState(false);
  const [accountMenuOpen, setAccountMenuOpen] = useState(false);
  const [mobileAddOpen, setMobileAddOpen] = useState(false);
  const [mobileAccountOpen, setMobileAccountOpen] = useState(false);
  const addMenuRef = useRef<HTMLDivElement>(null);
  const accountMenuRef = useRef<HTMLDivElement>(null);

  const isAdmin = Boolean(user && user.role === 'admin');
  const canDiscover = !user || canAccessFeature(user, 'discover');
  const canDownloads = !user || canAccessFeature(user, 'downloads');
  const canUploads = !user || canAccessFeature(user, 'uploads');
  const canDrive = !user || canAccessFeature(user, 'drive');
  const canAddAnything = canUploads || canDownloads || isAdmin;
  const displayLabel = (user?.display_name || user?.username || 'Member').trim();
  const initial = displayLabel.charAt(0).toUpperCase() || 'L';

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setAddMenuOpen(false);
        setAccountMenuOpen(false);
        setMobileAddOpen(false);
        setMobileAccountOpen(false);
      }
    };
    const onOutside = (e: MouseEvent) => {
      const target = e.target as Node;
      if (addMenuRef.current && !addMenuRef.current.contains(target)) setAddMenuOpen(false);
      if (accountMenuRef.current && !accountMenuRef.current.contains(target)) setAccountMenuOpen(false);
    };
    window.addEventListener('keydown', onKey);
    document.addEventListener('mousedown', onOutside);
    return () => {
      window.removeEventListener('keydown', onKey);
      document.removeEventListener('mousedown', onOutside);
    };
  }, []);

  const tabItems: Array<{ id: NavTab; label: string; Icon: typeof Home; iconColor: string }> = [
    { id: 'home', label: 'Showcase', Icon: Home, iconColor: 'text-sky-400' },
    { id: 'library', label: 'Catalog', Icon: Film, iconColor: 'text-amber-400' },
    ...(canDiscover ? [{ id: 'discover' as NavTab, label: 'Explore', Icon: Compass, iconColor: 'text-indigo-400' }] : []),
  ];

  return (
    <>
      {/* ─── DESKTOP ARCHITECTURAL TOP COMMAND BAR (md+) ─── */}
      <header className="hidden md:block sticky top-0 z-40 dc-topbar select-none">
        <div className="max-w-[1440px] mx-auto px-5 lg:px-8 h-16 flex items-center justify-between gap-4">
          {/* Left: Atelier Wordmark + Capsule Navigation */}
          <div className="flex items-center gap-5 min-w-0">
            <a
              href="/"
              onClick={(e) => {
                e.preventDefault();
                onSelectTab('home');
              }}
              className="group flex items-center gap-2.5 shrink-0 focus:outline-none"
            >
              <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-sky-400/18 via-indigo-400/18 to-rose-400/15 border border-white/20 flex items-center justify-center shadow-lg shadow-black/50 group-hover:scale-105 transition">
                <BrandLogo className="w-5 h-5" />
              </div>
              <div className="flex flex-col leading-none">
                <span className="font-display text-lg font-bold tracking-tight text-white">Lumio</span>
                <span className="text-[9px] font-mono uppercase tracking-[0.22em] text-zinc-400 mt-0.5">
                  Atelier
                </span>
              </div>
            </a>

            <nav aria-label="Primary navigation" className="flex items-center gap-1 p-1 rounded-full bg-white/[0.04] border border-white/[0.08]">
              {tabItems.map((tab) => {
                const isActive = activeTab === tab.id;
                const TabIcon = tab.Icon;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    aria-current={isActive ? 'page' : undefined}
                    onClick={() => onSelectTab(tab.id)}
                    className={`group h-8 px-3.5 rounded-full inline-flex items-center gap-2 text-xs font-semibold transition ${
                      isActive
                        ? 'btn-cinema shadow-sm'
                        : 'text-zinc-300 hover:text-white hover:bg-white/[0.06]'
                    }`}
                  >
                    <TabIcon className={`w-3.5 h-3.5 dc-icon-pop ${isActive ? 'text-[#090a0c]' : tab.iconColor}`} />
                    <span>{tab.label}</span>
                  </button>
                );
              })}
              {canDrive && (
                <a
                  href="/drive"
                  onClick={(e) => {
                    e.preventDefault();
                    onOpenDrive();
                  }}
                  className="group h-8 px-3.5 rounded-full inline-flex items-center gap-2 text-xs font-semibold text-zinc-300 hover:text-white hover:bg-white/[0.06] transition"
                >
                  <Cloud className="w-3.5 h-3.5 text-sky-400 dc-icon-pop" />
                  <span>Drive</span>
                </a>
              )}
            </nav>
          </div>

          {/* Center: Inline Command Search Pill */}
          <button
            type="button"
            onClick={onOpenSearch}
            aria-label="Open quick search"
            className="group hidden lg:flex flex-1 max-w-sm h-9 px-3.5 rounded-full bg-white/[0.04] hover:bg-white/[0.08] border border-white/10 hover:border-white/25 items-center justify-between gap-2 text-xs text-zinc-400 transition"
          >
            <span className="inline-flex items-center gap-2 min-w-0">
              <Search className="w-3.5 h-3.5 text-sky-400 dc-icon-pop shrink-0" />
              <span className="truncate">Find films, series, or actions...</span>
            </span>
            <kbd className="px-1.5 py-0.5 rounded-md bg-white/[0.07] border border-white/10 text-[10px] font-mono text-zinc-300 shrink-0">
              ⌘K
            </kbd>
          </button>

          {/* Right: Add Popover, Queue, Theme, Profile */}
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onOpenSearch}
              aria-label="Quick search"
              className="lg:hidden w-9 h-9 rounded-full bg-white/[0.04] hover:bg-white/[0.08] border border-white/10 flex items-center justify-center text-zinc-300 hover:text-white transition"
            >
              <Search className="w-4 h-4" />
            </button>

            {canAddAnything && (
              <div ref={addMenuRef} className="relative">
                <button
                  type="button"
                  onClick={() => {
                    setAddMenuOpen((v) => !v);
                    setAccountMenuOpen(false);
                  }}
                  aria-expanded={addMenuOpen}
                  className="btn-cinema h-9 px-3.5 rounded-full inline-flex items-center gap-1.5 text-xs font-bold transition"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Add Media</span>
                  <ChevronDown className="w-3 h-3 opacity-75" />
                </button>

                {addMenuOpen && (
                  <div className="dc-glass-popover absolute right-0 mt-2 w-60 rounded-2xl p-1.5 space-y-0.5 z-50">
                    {canUploads && (
                      <button
                        type="button"
                        onClick={() => {
                          setAddMenuOpen(false);
                          onOpenUpload();
                        }}
                        className="w-full px-3 py-2.5 rounded-xl hover:bg-white/[0.07] flex items-center gap-3 text-left text-xs font-medium text-white transition"
                      >
                        <Upload className="w-4 h-4 text-sky-400 shrink-0" />
                        <div>
                          <p className="font-semibold">Upload Files</p>
                          <p className="text-[10.5px] text-zinc-400">Stream directly to server</p>
                        </div>
                      </button>
                    )}
                    {canDownloads && (
                      <button
                        type="button"
                        onClick={() => {
                          setAddMenuOpen(false);
                          onOpenUrl();
                        }}
                        className="w-full px-3 py-2.5 rounded-xl hover:bg-white/[0.07] flex items-center gap-3 text-left text-xs font-medium text-white transition"
                      >
                        <Link2 className="w-4 h-4 text-sky-300 shrink-0" />
                        <div>
                          <p className="font-semibold">Paste Link or Magnet</p>
                          <p className="text-[10.5px] text-zinc-400">Direct URL, HLS, or torrent</p>
                        </div>
                      </button>
                    )}
                    {canUploads && onEnrichLibrary && (
                      <button
                        type="button"
                        disabled={enrichingLibrary}
                        onClick={() => {
                          setAddMenuOpen(false);
                          onEnrichLibrary();
                        }}
                        className="w-full px-3 py-2.5 rounded-xl hover:bg-white/[0.07] flex items-center gap-3 text-left text-xs font-medium text-white disabled:opacity-50 transition"
                      >
                        <Sparkles className="w-4 h-4 text-violet-400 shrink-0" />
                        <div>
                          <p className="font-semibold">{enrichingLibrary ? 'Matching Artwork...' : 'Refresh Artwork'}</p>
                          <p className="text-[10.5px] text-zinc-400">Auto-match posters &amp; ratings</p>
                        </div>
                      </button>
                    )}
                    {isAdmin && (
                      <button
                        type="button"
                        onClick={() => {
                          setAddMenuOpen(false);
                          onScanLocal();
                        }}
                        className="w-full px-3 py-2.5 rounded-xl hover:bg-white/[0.07] flex items-center gap-3 text-left text-xs font-medium text-white transition"
                      >
                        <FolderSearch className="w-4 h-4 text-amber-400 shrink-0" />
                        <div>
                          <p className="font-semibold">Scan Server Storage</p>
                          <p className="text-[10.5px] text-zinc-400">Index newly added local files</p>
                        </div>
                      </button>
                    )}
                  </div>
                )}
              </div>
            )}

            {(canDownloads || canUploads) && <TopbarActivityBtn />}

            <button
              type="button"
              onClick={onToggleTheme}
              aria-label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
              title={theme === 'dark' ? 'Light Paper Theme' : 'Warm Obsidian Theme'}
              className="group w-9 h-9 rounded-full bg-white/[0.04] hover:bg-white/[0.09] border border-white/10 flex items-center justify-center text-zinc-300 hover:text-white transition"
            >
              {theme === 'dark' ? <Sun className="w-4 h-4 text-amber-300 dc-icon-pop" /> : <Moon className="w-4 h-4 text-indigo-500 dc-icon-pop" />}
            </button>

            {user && (
              <div ref={accountMenuRef} className="relative">
                <button
                  type="button"
                  onClick={() => {
                    setAccountMenuOpen((v) => !v);
                    setAddMenuOpen(false);
                  }}
                  aria-expanded={accountMenuOpen}
                  aria-label="Account menu"
                  className="h-9 pl-1.5 pr-2.5 rounded-full bg-white/[0.04] hover:bg-white/[0.09] border border-white/10 inline-flex items-center gap-2 transition"
                >
                  <span className="w-6 h-6 rounded-full bg-gradient-to-br from-sky-400/25 via-indigo-400/25 to-violet-400/25 border border-white/25 flex items-center justify-center text-[11px] font-bold text-white">
                    {initial}
                  </span>
                  <span className="hidden xl:inline text-xs font-semibold text-white max-w-[90px] truncate">
                    {displayLabel}
                  </span>
                  <ChevronDown className="w-3 h-3 text-zinc-400" />
                </button>

                {accountMenuOpen && (
                  <div className="dc-glass-popover absolute right-0 mt-2 w-56 rounded-2xl p-1.5 space-y-0.5 z-50">
                    <div className="px-3 py-2 border-b border-white/10 mb-1">
                      <p className="text-xs font-bold text-white truncate">{displayLabel}</p>
                      <p className="text-[10px] font-mono uppercase tracking-wider text-sky-300/90">
                        {user.role || 'member'}
                      </p>
                    </div>
                    {onOpenDevices && (
                      <button
                        type="button"
                        onClick={() => {
                          setAccountMenuOpen(false);
                          onOpenDevices();
                        }}
                        className="w-full px-3 py-2 rounded-xl hover:bg-white/[0.07] flex items-center gap-2.5 text-xs font-medium text-zinc-200 hover:text-white transition"
                      >
                        <Smartphone className="w-3.5 h-3.5 text-cyan-400" />
                        <span>Devices &amp; Playback</span>
                      </button>
                    )}
                    {isAdmin && onNavigateAdmin && (
                      <button
                        type="button"
                        onClick={() => {
                          setAccountMenuOpen(false);
                          onNavigateAdmin();
                        }}
                        className="w-full px-3 py-2 rounded-xl hover:bg-white/[0.07] flex items-center gap-2.5 text-xs font-medium text-zinc-200 hover:text-white transition"
                      >
                        <SlidersHorizontal className="w-3.5 h-3.5 text-violet-400" />
                        <span>Admin Studio</span>
                      </button>
                    )}
                    {authRequired && (
                      <button
                        type="button"
                        onClick={() => {
                          setAccountMenuOpen(false);
                          onLogout();
                        }}
                        className="w-full px-3 py-2 rounded-xl hover:bg-rose-500/15 flex items-center gap-2.5 text-xs font-semibold text-rose-300 transition"
                      >
                        <LogOut className="w-3.5 h-3.5" />
                        <span>Sign Out</span>
                      </button>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </header>

      {/* ─── MOBILE MINIMAL TOP STRIP (< md) ─── */}
      <header className="md:hidden sticky top-0 z-40 dc-topbar">
        <div className="px-4 h-14 flex items-center justify-between gap-3">
          <a
            href="/"
            onClick={(e) => {
              e.preventDefault();
              onSelectTab('home');
            }}
            className="flex items-center gap-2.5 min-w-0"
          >
            <div className="w-8 h-8 rounded-xl bg-gradient-to-br from-sky-400/18 via-indigo-400/18 to-rose-400/15 border border-white/20 flex items-center justify-center shrink-0">
              <BrandLogo className="w-5 h-5" />
            </div>
            <span className="font-display text-base font-bold tracking-tight text-white">Lumio</span>
          </a>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={onOpenSearch}
              aria-label="Search"
              className="w-9 h-9 rounded-full bg-white/[0.05] border border-white/10 flex items-center justify-center text-zinc-200"
            >
              <Search className="w-4 h-4" />
            </button>
            {(canDownloads || canUploads) && <MobileTransfersIconBtn />}
            <button
              type="button"
              onClick={() => setMobileAccountOpen(true)}
              aria-label="Account and settings"
              className="w-9 h-9 rounded-full bg-gradient-to-br from-sky-400/20 to-indigo-400/20 border border-white/25 flex items-center justify-center text-xs font-bold text-white"
            >
              {initial}
            </button>
          </div>
        </div>
      </header>

      <MobileMiniTransferBar />

      {/* Mobile Account Action Sheet */}
      {mobileAccountOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Account & preferences"
          className="md:hidden fixed inset-0 z-[70] bg-black/80 backdrop-blur-sm flex items-end dc-backdrop"
          onClick={(e) => {
            if (e.target === e.currentTarget) setMobileAccountOpen(false);
          }}
        >
          <div className="dc-modal-panel dc-surface w-full rounded-t-3xl bg-[#131519] border-t border-white/15 p-5 pb-[calc(1.4rem+env(safe-area-inset-bottom))] space-y-2.5 shadow-2xl">
            <div className="flex items-center justify-between pb-2.5 border-b border-white/10">
              <div>
                <p className="font-display text-base font-bold text-white">{displayLabel}</p>
                <p className="text-[11px] font-mono uppercase tracking-wider text-sky-300/90">
                  {user?.role || 'member'}
                </p>
              </div>
              <button
                type="button"
                aria-label="Close account menu"
                onClick={() => setMobileAccountOpen(false)}
                className="p-2 rounded-xl bg-white/5 text-zinc-300"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <button
              type="button"
              onClick={(e) => {
                onToggleTheme(e);
                setMobileAccountOpen(false);
              }}
              className="w-full min-h-[46px] px-3.5 rounded-xl bg-white/5 text-left flex items-center justify-between text-sm font-medium text-white"
            >
              <span className="flex items-center gap-3">
                {theme === 'dark' ? <Sun className="w-4 h-4 text-amber-300" /> : <Moon className="w-4 h-4 text-indigo-500" />}
                <span>{theme === 'dark' ? 'Switch to Light Paper' : 'Switch to Obsidian Dark'}</span>
              </span>
            </button>

            {onOpenDevices && (
              <button
                type="button"
                onClick={() => {
                  setMobileAccountOpen(false);
                  onOpenDevices();
                }}
                className="w-full min-h-[46px] px-3.5 rounded-xl bg-white/5 text-left flex items-center gap-3 text-sm font-medium text-white"
              >
                <Smartphone className="w-4 h-4 text-cyan-400" />
                <span>Devices &amp; Playback</span>
              </button>
            )}

            {isAdmin && onNavigateAdmin && (
              <button
                type="button"
                onClick={() => {
                  setMobileAccountOpen(false);
                  onNavigateAdmin();
                }}
                className="w-full min-h-[46px] px-3.5 rounded-xl bg-white/5 text-left flex items-center gap-3 text-sm font-medium text-white"
              >
                <SlidersHorizontal className="w-4 h-4 text-violet-400" />
                <span>Admin Studio</span>
              </button>
            )}

            {isMobileBrowser() && (
              <a
                href={ANDROID_APK_DOWNLOAD_URL}
                target="_blank"
                rel="noopener noreferrer"
                onClick={() => setMobileAccountOpen(false)}
                className="w-full min-h-[46px] px-3.5 rounded-xl bg-white/[0.07] border border-white/20 text-left flex items-center gap-3 text-sm font-medium text-zinc-100"
              >
                <Download className="w-4 h-4 text-sky-400" />
                <span>Get the Android App</span>
              </a>
            )}

            {authRequired && user && (
              <button
                type="button"
                onClick={() => {
                  setMobileAccountOpen(false);
                  onLogout();
                }}
                className="w-full min-h-[46px] px-3.5 rounded-xl bg-rose-500/10 border border-rose-400/20 text-left flex items-center gap-3 text-sm font-semibold text-rose-300"
              >
                <LogOut className="w-4 h-4" />
                <span>Sign Out</span>
              </button>
            )}
          </div>
        </div>
      )}

      {/* Mobile + Add Action Sheet */}
      {mobileAddOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Add media to Lumio"
          className="md:hidden fixed inset-0 z-[70] bg-black/80 backdrop-blur-sm flex items-end dc-backdrop"
          onClick={(e) => {
            if (e.target === e.currentTarget) setMobileAddOpen(false);
          }}
        >
          <div className="dc-modal-panel dc-surface w-full rounded-t-3xl bg-[#131519] border-t border-white/15 p-5 pb-[calc(1.4rem+env(safe-area-inset-bottom))] space-y-2.5 shadow-2xl">
            <div className="flex items-center justify-between pb-2.5 border-b border-white/10">
              <span className="font-display text-base font-bold text-white">Add to Lumio</span>
              <button
                type="button"
                aria-label="Close add menu"
                onClick={() => setMobileAddOpen(false)}
                className="p-2 rounded-xl bg-white/5 text-zinc-300"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            {canUploads && (
              <button
                type="button"
                onClick={() => {
                  setMobileAddOpen(false);
                  onOpenUpload();
                }}
                className="w-full min-h-[46px] px-3.5 rounded-xl bg-white/5 text-left flex items-center gap-3 text-sm font-medium text-white"
              >
                <Upload className="w-4 h-4 text-sky-400" />
                <span>Upload Video Files</span>
              </button>
            )}
            {canDownloads && (
              <button
                type="button"
                onClick={() => {
                  setMobileAddOpen(false);
                  onOpenUrl();
                }}
                className="w-full min-h-[46px] px-3.5 rounded-xl bg-white/5 text-left flex items-center gap-3 text-sm font-medium text-white"
              >
                <Link2 className="w-4 h-4 text-indigo-400" />
                <span>Paste Video or Magnet Link</span>
              </button>
            )}
            {canDrive && (
              <button
                type="button"
                onClick={() => {
                  setMobileAddOpen(false);
                  onOpenDrive();
                }}
                className="w-full min-h-[46px] px-3.5 rounded-xl bg-white/5 text-left flex items-center gap-3 text-sm font-medium text-white"
              >
                <Cloud className="w-4 h-4 text-sky-400" />
                <span>Open Google Drive</span>
              </button>
            )}
            {isAdmin && (
              <button
                type="button"
                onClick={() => {
                  setMobileAddOpen(false);
                  onScanLocal();
                }}
                className="w-full min-h-[46px] px-3.5 rounded-xl bg-white/5 text-left flex items-center gap-3 text-sm font-medium text-white"
              >
                <FolderSearch className="w-4 h-4 text-amber-400" />
                <span>Scan Server Storage</span>
              </button>
            )}
          </div>
        </div>
      )}

      {/* ─── MOBILE FLOATING OBSIDIAN DOCK (< md) ─── */}
      <nav
        aria-label="Mobile navigation"
        className="md:hidden fixed bottom-[calc(0.75rem+env(safe-area-inset-bottom))] inset-x-3.5 z-40 dc-floating-dock rounded-full px-1.5 py-1.5 flex items-center justify-around gap-1 text-[11px] font-medium text-zinc-400"
      >
        {tabItems.map((tab) => {
          const isActive = activeTab === tab.id;
          const TabIcon = tab.Icon;
          return (
            <button
              key={tab.id}
              type="button"
              aria-current={isActive ? 'page' : undefined}
              onClick={() => onSelectTab(tab.id)}
              className={`flex-1 flex items-center justify-center gap-1.5 h-11 rounded-full transition ${
                isActive
                  ? 'bg-white/12 text-white border border-white/25 font-semibold shadow-sm'
                  : 'hover:text-white'
              }`}
            >
              <TabIcon className={`w-[17px] h-[17px] ${tab.iconColor}`} />
              <span className="truncate">{tab.label}</span>
            </button>
          );
        })}
        {canDrive && (
          <a
            href="/drive"
            onClick={(e) => {
              e.preventDefault();
              onOpenDrive();
            }}
            aria-label="Open Google Drive"
            className="flex-1 flex items-center justify-center gap-1.5 h-11 rounded-full hover:text-white transition"
          >
            <Cloud className="w-[17px] h-[17px] text-sky-400" />
            <span>Drive</span>
          </a>
        )}
        {canAddAnything && (
          <button
            type="button"
            onClick={() => setMobileAddOpen(true)}
            aria-label="Add media"
            className="btn-cinema w-11 h-11 rounded-full flex items-center justify-center shrink-0"
          >
            <Plus className="w-5 h-5" />
          </button>
        )}
      </nav>
    </>
  );
});
