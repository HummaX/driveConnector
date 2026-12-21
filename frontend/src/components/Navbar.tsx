import React, { useEffect, useRef, useState } from 'react';
import {
  Activity,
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
  Settings,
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

const NavbarTransfersButton: React.FC = React.memo(() => {
  const { activeCount, isLive } = useTransfersState();
  const { openTransfers } = useTransfersActions();
  return (
    <button
      type="button"
      onClick={openTransfers}
      aria-label="Open active transfers"
      title={isLive ? 'Transfers (Live)' : 'Transfers'}
      className={`relative inline-flex items-center gap-1.5 min-h-[38px] px-2.5 rounded-xl text-xs font-medium border transition ${
        activeCount > 0
          ? 'bg-cyan-400/15 border-cyan-400/40 text-cyan-100 shadow-sm shadow-cyan-500/20'
          : 'bg-slate-900/60 hover:bg-slate-800/80 border-slate-700/50 text-slate-200'
      }`}
    >
      <Activity className={`w-4 h-4 sm:w-3.5 sm:h-3.5 ${activeCount > 0 ? 'animate-pulse text-cyan-300' : ''}`} />
      {activeCount > 0 && (
        <span className="px-1.5 py-0.5 text-[10px] font-mono font-bold rounded-full bg-cyan-400 text-slate-950">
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
      className="sm:hidden fixed bottom-[calc(4.15rem+env(safe-area-inset-bottom))] inset-x-3 z-40 dc-surface bg-[#0b1124]/95 backdrop-blur-2xl border border-cyan-400/25 rounded-2xl px-3.5 py-2.5 text-left shadow-2xl space-y-1.5"
    >
      <div className="flex items-center justify-between gap-2 text-[11px]">
        <span className="font-semibold text-white truncate">{activeSummary.title}</span>
        <span className="font-mono text-neutral-300 shrink-0">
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
  const [scrolled, setScrolled] = useState(false);
  const [addMenuOpen, setAddMenuOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [mobileAddOpen, setMobileAddOpen] = useState(false);

  const addMenuRef = useRef<HTMLDivElement>(null);
  const settingsRef = useRef<HTMLDivElement>(null);

  const isAdmin = Boolean(user && user.role === 'admin');
  const canDiscover = !user || canAccessFeature(user, 'discover');
  const canDownloads = !user || canAccessFeature(user, 'downloads');
  const canUploads = !user || canAccessFeature(user, 'uploads');
  const canDrive = !user || canAccessFeature(user, 'drive');
  const canAddAnything = canUploads || canDrive || isAdmin;
  const displayLabel = (user?.display_name || user?.username || 'User').trim();
  const initial = displayLabel.charAt(0).toUpperCase() || 'U';

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 12);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      const target = e.target as Node | null;
      if (addMenuOpen && addMenuRef.current && target && !addMenuRef.current.contains(target)) {
        setAddMenuOpen(false);
      }
      if (settingsOpen && settingsRef.current && target && !settingsRef.current.contains(target)) {
        setSettingsOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setAddMenuOpen(false);
        setSettingsOpen(false);
        setMobileAddOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    window.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDocClick);
      window.removeEventListener('keydown', onKey);
    };
  }, [addMenuOpen, settingsOpen]);

  const tabItems: Array<{ id: NavTab; label: string; Icon: typeof Home; activeColor: string }> = [
    { id: 'home', label: 'Home', Icon: Home, activeColor: 'text-cyan-300' },
    { id: 'library', label: 'Library', Icon: Film, activeColor: 'text-indigo-300' },
    ...(canDiscover ? [{ id: 'discover' as NavTab, label: 'Discover', Icon: Compass, activeColor: 'text-sky-300' }] : []),
  ];

  return (
    <>
      <header
        className={`sticky top-0 z-40 overflow-x-clip border-b border-cyan-400/10 bg-[#050814]/82 backdrop-blur-2xl ${
          scrolled ? 'dc-header-scrolled border-cyan-400/20' : ''
        }`}
      >
        <div className="max-w-7xl mx-auto px-3 sm:px-6 lg:px-8">
          <div className="py-2.5 sm:py-3 flex flex-nowrap items-center justify-between gap-2.5">
            {/* Left: Brand + Tab Switcher */}
            <div className="flex items-center gap-3 sm:gap-5 min-w-0">
              <a
                href="/"
                onClick={(e) => {
                  e.preventDefault();
                  onSelectTab('home');
                }}
                className="group flex items-center gap-2.5 focus:outline-none min-w-0 shrink-0"
              >
                <div className="w-8 h-8 sm:w-9 sm:h-9 rounded-xl bg-gradient-to-br from-cyan-400/20 via-sky-500/15 to-indigo-500/25 border border-cyan-300/35 flex items-center justify-center shadow-lg shadow-cyan-500/15 transition-transform duration-300 group-hover:scale-105 shrink-0">
                  <BrandLogo className="w-5 h-5 sm:w-6 sm:h-6" />
                </div>
                <span className="text-sm sm:text-base font-extrabold tracking-tight text-white truncate">
                  Lumio
                </span>
              </a>

              <nav
                aria-label="Primary sections"
                className="hidden sm:inline-flex items-center p-1 rounded-2xl bg-slate-900/70 border border-slate-700/50 shrink-0"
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
                      className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl text-xs transition ${
                        isActive
                          ? 'bg-gradient-to-r from-cyan-500/20 to-indigo-500/25 text-white border border-cyan-400/35 font-semibold shadow-sm shadow-cyan-500/10'
                          : 'font-medium text-slate-400 hover:text-white border border-transparent'
                      }`}
                    >
                      <TabIcon className={`w-3.5 h-3.5 ${isActive ? tab.activeColor : 'text-slate-400'}`} />
                      <span>{tab.label}</span>
                    </button>
                  );
                })}
              </nav>
            </div>

            {/* Center: Unified Spotlight Search */}
            <div className="hidden md:flex flex-1 min-w-0 max-w-xs lg:max-w-sm mx-2">
              <button
                type="button"
                onClick={onOpenSearch}
                aria-label="Open Spotlight Search"
                className="w-full h-9 px-3.5 rounded-2xl bg-slate-900/65 hover:bg-slate-800/75 border border-slate-700/50 hover:border-cyan-400/35 flex items-center justify-between gap-2 text-xs text-slate-400 transition"
              >
                <span className="inline-flex items-center gap-2 truncate">
                  <Search className="w-3.5 h-3.5 text-cyan-400/80 shrink-0" />
                  <span className="truncate">Search library &amp; movies...</span>
                </span>
                <kbd className="px-1.5 py-0.5 rounded-md bg-slate-800/90 border border-slate-700/70 text-[10px] font-mono text-cyan-200/80 shrink-0">
                  ⌘K
                </kbd>
              </button>
            </div>

            {/* Right: 3 Calm Controls (+ Add, Activity, Settings) */}
            <div className="flex items-center gap-1.5 shrink-0">
              {/* Compact search icon for small/mobile screens */}
              <button
                type="button"
                onClick={onOpenSearch}
                aria-label="Search library and movies"
                className="md:hidden min-h-[38px] min-w-[38px] inline-flex items-center justify-center rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-neutral-200 transition"
              >
                <Search className="w-4 h-4" />
              </button>

              {/* Desktop + Add Dropdown */}
              {canAddAnything && (
              <div ref={addMenuRef} className="relative hidden sm:block">
                <button
                  type="button"
                  aria-expanded={addMenuOpen}
                  aria-haspopup="menu"
                  onClick={() => {
                    setAddMenuOpen((o) => !o);
                    setSettingsOpen(false);
                  }}
                  className="btn-cinema inline-flex items-center gap-1.5 h-9 px-3.5 rounded-xl text-xs font-semibold transition"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Add</span>
                </button>

                {addMenuOpen && (
                  <div
                    role="menu"
                    className="dc-glass-popover dc-modal-panel absolute right-0 mt-2 w-64 rounded-2xl p-1.5 shadow-2xl space-y-0.5 z-50"
                  >
                    {canUploads && (
                      <>
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            setAddMenuOpen(false);
                            onOpenUpload();
                          }}
                          className="w-full px-2.5 py-2 rounded-xl hover:bg-white/10 text-left flex items-center gap-2.5 text-xs font-medium text-neutral-100 transition"
                        >
                          <span className="w-6 h-6 rounded-lg bg-emerald-500/15 border border-emerald-400/25 flex items-center justify-center shrink-0">
                            <Upload className="w-3.5 h-3.5 text-emerald-400" />
                          </span>
                          <span>Upload Video Files</span>
                        </button>
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            setAddMenuOpen(false);
                            onOpenUrl();
                          }}
                          className="w-full px-2.5 py-2 rounded-xl hover:bg-white/10 text-left flex items-center gap-2.5 text-xs font-medium text-neutral-100 transition"
                        >
                          <span className="w-6 h-6 rounded-lg bg-amber-500/15 border border-amber-400/25 flex items-center justify-center shrink-0">
                            <Link2 className="w-3.5 h-3.5 text-amber-400" />
                          </span>
                          <span>Paste Video or Magnet Link</span>
                        </button>
                      </>
                    )}
                    {canDrive && (
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setAddMenuOpen(false);
                          onOpenDrive();
                        }}
                        className="w-full px-2.5 py-2 rounded-xl hover:bg-white/10 text-left flex items-center gap-2.5 text-xs font-medium text-neutral-100 transition"
                      >
                        <span className="w-6 h-6 rounded-lg bg-sky-500/15 border border-sky-400/25 flex items-center justify-center shrink-0">
                          <Cloud className="w-3.5 h-3.5 text-sky-400" />
                        </span>
                        <span>Google Drive Sync</span>
                      </button>
                    )}
                    {canUploads && onEnrichLibrary && (
                      <button
                        type="button"
                        role="menuitem"
                        disabled={enrichingLibrary}
                        onClick={() => {
                          setAddMenuOpen(false);
                          onEnrichLibrary();
                        }}
                        className="w-full px-2.5 py-2 rounded-xl hover:bg-white/10 text-left flex items-center gap-2.5 text-xs font-medium text-neutral-100 transition disabled:opacity-50"
                      >
                        <span className="w-6 h-6 rounded-lg bg-fuchsia-500/15 border border-fuchsia-400/25 flex items-center justify-center shrink-0">
                          <Sparkles className="w-3.5 h-3.5 text-fuchsia-400" />
                        </span>
                        <span>{enrichingLibrary ? 'Matching Posters...' : 'Auto-Match Posters'}</span>
                      </button>
                    )}

                    {isAdmin && (
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setAddMenuOpen(false);
                          onScanLocal();
                        }}
                        className="w-full px-2.5 py-2 rounded-xl hover:bg-white/10 text-left flex items-center gap-2.5 text-xs font-medium text-neutral-100 transition"
                      >
                        <span className="w-6 h-6 rounded-lg bg-indigo-500/15 border border-indigo-400/25 flex items-center justify-center shrink-0">
                          <FolderSearch className="w-3.5 h-3.5 text-indigo-400" />
                        </span>
                        <span>Scan Server Folder</span>
                      </button>
                    )}
                  </div>
                )}
              </div>
              )}

              {/* Activity / Transfers Button */}
              {canDownloads && <NavbarTransfersButton />}

              {/* Settings Popover (Theme, Admin Console, User / Sign Out) */}
              <div ref={settingsRef} className="relative">
                <button
                  type="button"
                  aria-label="Open settings menu"
                  aria-expanded={settingsOpen}
                  aria-haspopup="menu"
                  onClick={() => {
                    setSettingsOpen((o) => !o);
                    setAddMenuOpen(false);
                  }}
                  className="min-h-[38px] min-w-[38px] inline-flex items-center justify-center rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-neutral-200 transition"
                >
                  <Settings className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
                </button>

                {settingsOpen && (
                  <div
                    role="menu"
                    className="dc-glass-popover dc-modal-panel absolute right-0 mt-2 w-56 rounded-2xl p-1.5 shadow-2xl space-y-0.5 z-50"
                  >
                    {user && (
                      <div className="px-3 py-2 border-b border-white/10 mb-1 flex items-center gap-2">
                        <span className="w-6 h-6 rounded-lg bg-white/15 text-white font-bold flex items-center justify-center text-[11px] shrink-0">
                          {initial}
                        </span>
                        <div className="min-w-0">
                          <p className="text-xs font-semibold text-white truncate">{displayLabel}</p>
                          <p className="text-[10px] font-mono text-neutral-400 uppercase">{user.role}</p>
                        </div>
                      </div>
                    )}

                    <button
                      type="button"
                      role="menuitem"
                      onClick={(e) => {
                        setSettingsOpen(false);
                        onToggleTheme(e);
                      }}
                      className="w-full px-2.5 py-2 rounded-xl hover:bg-white/10 text-left flex items-center justify-between gap-2 text-xs font-medium text-neutral-100 transition"
                    >
                      <span className="inline-flex items-center gap-2.5">
                        <span className="w-6 h-6 rounded-lg bg-amber-500/15 border border-amber-400/25 flex items-center justify-center shrink-0">
                          {theme === 'dark' ? (
                            <Sun className="w-3.5 h-3.5 text-amber-300" />
                          ) : (
                            <Moon className="w-3.5 h-3.5 text-indigo-400" />
                          )}
                        </span>
                        <span>{theme === 'dark' ? 'Switch to Light' : 'Switch to Dark'}</span>
                      </span>
                    </button>

                    {onOpenDevices && (
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setSettingsOpen(false);
                          onOpenDevices();
                        }}
                        className="w-full px-2.5 py-2 rounded-xl hover:bg-white/10 text-left flex items-center gap-2.5 text-xs font-medium text-neutral-100 transition"
                      >
                        <span className="w-6 h-6 rounded-lg bg-violet-500/15 border border-violet-400/25 flex items-center justify-center shrink-0">
                          <Smartphone className="w-3.5 h-3.5 text-violet-400" />
                        </span>
                        <span>Devices &amp; Playback</span>
                      </button>
                    )}

                    {isMobileBrowser() && (
                      <a
                        href={ANDROID_APK_DOWNLOAD_URL}
                        target="_blank"
                        rel="noopener noreferrer"
                        role="menuitem"
                        onClick={() => setSettingsOpen(false)}
                        className="w-full px-2.5 py-2 rounded-xl hover:bg-white/10 text-left flex items-center gap-2.5 text-xs font-medium text-neutral-100 transition"
                      >
                        <span className="w-6 h-6 rounded-lg bg-sky-500/15 border border-sky-400/25 flex items-center justify-center shrink-0">
                          <Download className="w-3.5 h-3.5 text-sky-400" />
                        </span>
                        <span>Download App</span>
                      </a>
                    )}

                    {isAdmin && (
                      <a
                        href="/admin"
                        role="menuitem"
                        onClick={(e) => {
                          setSettingsOpen(false);
                          if (onNavigateAdmin && !e.metaKey && !e.ctrlKey && !e.shiftKey) {
                            e.preventDefault();
                            onNavigateAdmin();
                          }
                        }}
                        className="w-full px-2.5 py-2 rounded-xl hover:bg-white/10 text-left flex items-center gap-2.5 text-xs font-medium text-neutral-100 transition"
                      >
                        <span className="w-6 h-6 rounded-lg bg-indigo-500/15 border border-indigo-400/25 flex items-center justify-center shrink-0">
                          <SlidersHorizontal className="w-3.5 h-3.5 text-indigo-400" />
                        </span>
                        <span>Server Admin</span>
                      </a>
                    )}

                    {authRequired && user && (
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setSettingsOpen(false);
                          onLogout();
                        }}
                        className="w-full px-2.5 py-2 rounded-xl hover:bg-rose-500/10 text-left flex items-center gap-2.5 text-xs font-medium text-rose-200 transition"
                      >
                        <span className="w-6 h-6 rounded-lg bg-rose-500/15 border border-rose-400/25 flex items-center justify-center shrink-0">
                          <LogOut className="w-3.5 h-3.5 text-rose-400" />
                        </span>
                        <span>Sign Out</span>
                      </button>
                    )}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      </header>

      {/* Mobile Slim Mini-Transfer Bar above bottom tab bar */}
      <MobileMiniTransferBar />

      {/* Mobile + Add Bottom Sheet */}
      {mobileAddOpen && (
        <div
          className="sm:hidden fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-end dc-backdrop"
          onClick={(e) => {
            if (e.target === e.currentTarget) setMobileAddOpen(false);
          }}
        >
          <div className="dc-modal-panel dc-surface w-full rounded-t-3xl bg-[#0b1124] border-t border-cyan-400/20 p-4 pb-[calc(1.25rem+env(safe-area-inset-bottom))] space-y-2">
            <div className="flex items-center justify-between pb-2 border-b border-white/10">
              <span className="text-sm font-bold text-white">Add to Lumio</span>
              <button
                type="button"
                aria-label="Close add menu"
                onClick={() => setMobileAddOpen(false)}
                className="p-1.5 rounded-lg bg-white/5 text-neutral-300"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            {canUploads && (
              <>
                <button
                  type="button"
                  onClick={() => {
                    setMobileAddOpen(false);
                    onOpenUpload();
                  }}
                  className="w-full min-h-[44px] px-3.5 rounded-xl bg-white/5 text-left flex items-center gap-3 text-sm font-medium text-white"
                >
                  <Upload className="w-4 h-4 text-neutral-300" />
                  <span>Upload Video Files</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMobileAddOpen(false);
                    onOpenUrl();
                  }}
                  className="w-full min-h-[44px] px-3.5 rounded-xl bg-white/5 text-left flex items-center gap-3 text-sm font-medium text-white"
                >
                  <Link2 className="w-4 h-4 text-neutral-300" />
                  <span>Paste Video or Magnet Link</span>
                </button>
              </>
            )}
            {canDrive && (
              <button
                type="button"
                onClick={() => {
                  setMobileAddOpen(false);
                  onOpenDrive();
                }}
                className="w-full min-h-[44px] px-3.5 rounded-xl bg-white/5 text-left flex items-center gap-3 text-sm font-medium text-white"
              >
                <Cloud className="w-4 h-4 text-neutral-300" />
                <span>Google Drive Sync</span>
              </button>
            )}
            {canUploads && onEnrichLibrary && (
              <button
                type="button"
                onClick={() => {
                  setMobileAddOpen(false);
                  onEnrichLibrary();
                }}
                className="w-full min-h-[44px] px-3.5 rounded-xl bg-white/5 text-left flex items-center gap-3 text-sm font-medium text-white"
              >
                <Sparkles className="w-4 h-4 text-neutral-300" />
                <span>Auto-Match Posters &amp; Info</span>
              </button>
            )}
            {isAdmin && (
              <button
                type="button"
                onClick={() => {
                  setMobileAddOpen(false);
                  onScanLocal();
                }}
                className="w-full min-h-[44px] px-3.5 rounded-xl bg-white/5 text-left flex items-center gap-3 text-sm font-medium text-white"
              >
                <FolderSearch className="w-4 h-4 text-neutral-300" />
                <span>Scan Server Folder</span>
              </button>
            )}
          </div>
        </div>
      )}

      {/* Mobile Bottom Tab Bar */}
      <nav
        aria-label="Mobile navigation"
        className="sm:hidden fixed bottom-0 inset-x-0 z-40 dc-surface bg-[#050918]/92 backdrop-blur-2xl border-t border-cyan-400/15 px-2 pt-1 pb-[calc(0.35rem+env(safe-area-inset-bottom))] flex items-center justify-around text-[11px] font-medium text-slate-400"
      >
        <button
          type="button"
          onClick={() => onSelectTab('home')}
          className={`flex-1 flex flex-col items-center justify-center gap-0.5 min-h-[48px] rounded-xl transition ${
            activeTab === 'home' ? 'text-cyan-200 font-semibold' : ''
          }`}
        >
          <Home className={`w-5 h-5 ${activeTab === 'home' ? 'text-cyan-400' : ''}`} />
          <span>Home</span>
        </button>
        <button
          type="button"
          onClick={() => onSelectTab('library')}
          className={`flex-1 flex flex-col items-center justify-center gap-0.5 min-h-[48px] rounded-xl transition ${
            activeTab === 'library' ? 'text-indigo-200 font-semibold' : ''
          }`}
        >
          <Film className={`w-5 h-5 ${activeTab === 'library' ? 'text-indigo-400' : ''}`} />
          <span>Library</span>
        </button>
        {canDiscover && (
          <button
            type="button"
            onClick={() => onSelectTab('discover')}
            className={`flex-1 flex flex-col items-center justify-center gap-0.5 min-h-[48px] rounded-xl transition ${
              activeTab === 'discover' ? 'text-sky-200 font-semibold' : ''
            }`}
          >
            <Compass className={`w-5 h-5 ${activeTab === 'discover' ? 'text-sky-400' : ''}`} />
            <span>Discover</span>
          </button>
        )}
        {canAddAnything && (
          <button
            type="button"
            onClick={() => setMobileAddOpen(true)}
            className="flex-1 flex flex-col items-center justify-center gap-0.5 min-h-[48px] rounded-xl text-slate-200"
          >
            <span className="w-8 h-5 rounded-full bg-gradient-to-r from-cyan-400 to-indigo-500 flex items-center justify-center text-white shadow-md shadow-cyan-500/30">
              <Plus className="w-4 h-4" />
            </span>
            <span>Add</span>
          </button>
        )}
      </nav>
    </>
  );
});
