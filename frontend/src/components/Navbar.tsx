import React, { useEffect, useState } from 'react';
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

const SidebarTransfersRow: React.FC = React.memo(() => {
  const { activeCount, isLive } = useTransfersState();
  const { openTransfers } = useTransfersActions();
  return (
    <button
      type="button"
      onClick={openTransfers}
      aria-label="Open active transfers"
      title={isLive ? 'Transfers (Live)' : 'Transfers'}
      className={`group w-full flex items-center justify-center xl:justify-between gap-2.5 h-10 px-3 rounded-xl text-[13px] font-medium transition border ${
        activeCount > 0
          ? 'bg-cyan-400/15 border-cyan-400/35 text-cyan-200'
          : 'border-transparent text-slate-300 hover:text-white hover:bg-white/[0.06]'
      }`}
    >
      <span className="flex items-center gap-3 min-w-0">
        <Activity className={`w-4 h-4 shrink-0 ${activeCount > 0 ? 'animate-pulse text-cyan-300' : 'text-slate-400 group-hover:text-cyan-300'}`} />
        <span className="hidden xl:inline truncate">Transfers</span>
      </span>
      {activeCount > 0 && (
        <span className="hidden xl:inline-flex items-center justify-center min-w-[20px] h-5 px-1.5 rounded-full bg-cyan-400 text-slate-950 font-mono text-[10px] font-bold">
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
      aria-label="Open active transfers"
      className={`relative w-9 h-9 rounded-full flex items-center justify-center border transition ${
        activeCount > 0
          ? 'bg-cyan-400/15 border-cyan-400/40 text-cyan-300'
          : 'bg-white/[0.05] border-white/10 text-slate-300'
      }`}
    >
      <Activity className={`w-4 h-4 ${activeCount > 0 ? 'animate-pulse' : ''}`} />
      {activeCount > 0 && (
        <span className="absolute -top-1 -right-1 min-w-[16px] h-4 px-1 rounded-full bg-cyan-400 text-slate-950 font-mono text-[9px] font-bold flex items-center justify-center">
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
      className="md:hidden fixed bottom-[calc(5.2rem+env(safe-area-inset-bottom))] inset-x-4 z-40 dc-surface bg-[#0b1124]/95 backdrop-blur-2xl border border-cyan-400/25 rounded-2xl px-4 py-2.5 text-left shadow-2xl space-y-1.5"
    >
      <div className="flex items-center justify-between gap-2 text-[11px]">
        <span className="font-semibold text-white truncate">{activeSummary.title}</span>
        <span className="font-mono text-slate-300 shrink-0">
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
  const [mobileAddOpen, setMobileAddOpen] = useState(false);
  const [mobileAccountOpen, setMobileAccountOpen] = useState(false);

  const isAdmin = Boolean(user && user.role === 'admin');
  const canDiscover = !user || canAccessFeature(user, 'discover');
  const canDownloads = !user || canAccessFeature(user, 'downloads');
  const canUploads = !user || canAccessFeature(user, 'uploads');
  const canDrive = !user || canAccessFeature(user, 'drive');
  const canAddAnything = canUploads || canDrive || isAdmin;
  const displayLabel = (user?.display_name || user?.username || 'User').trim();
  const initial = displayLabel.charAt(0).toUpperCase() || 'U';

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setMobileAddOpen(false);
        setMobileAccountOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const tabItems: Array<{ id: NavTab; label: string; Icon: typeof Home }> = [
    { id: 'home', label: 'Home', Icon: Home },
    { id: 'library', label: 'Library', Icon: Film },
    ...(canDiscover ? [{ id: 'discover' as NavTab, label: 'Discover', Icon: Compass }] : []),
  ];

  return (
    <>
      {/* ─── DESKTOP STUDIO LEFT SIDEBAR RAIL (md+) ─── */}
      <aside
        aria-label="Primary sidebar navigation"
        className="hidden md:flex fixed inset-y-0 left-0 z-40 w-[78px] xl:w-[248px] dc-sidebar flex-col justify-between py-5 px-3 xl:px-4 select-none"
      >
        <div className="space-y-6 overflow-y-auto no-scrollbar">
          {/* Brand Lockup */}
          <a
            href="/"
            onClick={(e) => {
              e.preventDefault();
              onSelectTab('home');
            }}
            className="group flex items-center justify-center xl:justify-start gap-3 px-1 focus:outline-none"
          >
            <div className="w-10 h-10 rounded-2xl bg-gradient-to-br from-cyan-400/20 via-sky-500/15 to-indigo-500/25 border border-cyan-300/35 flex items-center justify-center shadow-lg shadow-cyan-500/15 group-hover:scale-105 transition shrink-0">
              <BrandLogo className="w-6 h-6" />
            </div>
            <div className="hidden xl:flex flex-col min-w-0">
              <span className="font-display text-lg font-extrabold tracking-tight text-white leading-none">
                Lumio
              </span>
              <span className="text-[10px] font-mono uppercase tracking-[0.2em] text-cyan-300/80 mt-1">
                Cinema Studio
              </span>
            </div>
          </a>

          {/* Embedded Sidebar Search Trigger */}
          <button
            type="button"
            onClick={onOpenSearch}
            aria-label="Open Spotlight Search"
            className="w-full h-10 px-2.5 xl:px-3.5 rounded-xl bg-white/[0.04] hover:bg-white/[0.08] border border-white/10 hover:border-cyan-400/35 flex items-center justify-center xl:justify-between gap-2 text-xs text-slate-400 transition"
          >
            <span className="inline-flex items-center gap-2.5 min-w-0">
              <Search className="w-4 h-4 text-cyan-400 shrink-0" />
              <span className="hidden xl:inline truncate">Quick search...</span>
            </span>
            <kbd className="hidden xl:inline px-1.5 py-0.5 rounded-md bg-slate-800/90 border border-slate-700/70 text-[10px] font-mono text-slate-300 shrink-0">
              ⌘K
            </kbd>
          </button>

          {/* Browse Navigation Group */}
          <nav aria-label="Primary sections" className="space-y-1">
            <p className="hidden xl:block px-3 pb-1.5 text-[10px] font-mono uppercase tracking-[0.18em] text-slate-500">
              Browse
            </p>
            {tabItems.map((tab) => {
              const isActive = activeTab === tab.id;
              const TabIcon = tab.Icon;
              return (
                <button
                  key={tab.id}
                  type="button"
                  aria-current={isActive ? 'page' : undefined}
                  title={tab.label}
                  onClick={() => onSelectTab(tab.id)}
                  className={`relative w-full h-11 px-3 rounded-xl flex items-center justify-center xl:justify-start gap-3 text-[13.5px] transition ${
                    isActive
                      ? 'bg-gradient-to-r from-cyan-500/18 to-indigo-500/15 text-white font-semibold border border-cyan-400/30 shadow-sm shadow-cyan-500/10'
                      : 'text-slate-400 hover:text-white hover:bg-white/[0.05] font-medium border border-transparent'
                  }`}
                >
                  {isActive && (
                    <span className="absolute left-0 top-2.5 bottom-2.5 w-[3px] rounded-r-full bg-cyan-400" />
                  )}
                  <TabIcon className={`w-[18px] h-[18px] shrink-0 ${isActive ? 'text-cyan-300' : ''}`} />
                  <span className="hidden xl:inline truncate">{tab.label}</span>
                </button>
              );
            })}
          </nav>

          {/* Direct One-Click Media Actions Group */}
          {(canAddAnything || canDownloads) && (
            <div className="space-y-1 pt-2 border-t border-white/[0.07]">
              <p className="hidden xl:block px-3 pb-1.5 text-[10px] font-mono uppercase tracking-[0.18em] text-slate-500">
                Workspace
              </p>
              {canUploads && (
                <button
                  type="button"
                  onClick={onOpenUpload}
                  title="Upload Video Files"
                  className="group w-full h-10 px-3 rounded-xl flex items-center justify-center xl:justify-start gap-3 text-[13px] font-medium text-slate-300 hover:text-white hover:bg-white/[0.06] transition"
                >
                  <Upload className="w-4 h-4 shrink-0 text-slate-400 group-hover:text-cyan-300" />
                  <span className="hidden xl:inline truncate">Upload Files</span>
                </button>
              )}
              {canDownloads && (
                <button
                  type="button"
                  onClick={onOpenUrl}
                  title="Paste Video or Magnet Link"
                  className="group w-full h-10 px-3 rounded-xl flex items-center justify-center xl:justify-start gap-3 text-[13px] font-medium text-slate-300 hover:text-white hover:bg-white/[0.06] transition"
                >
                  <Link2 className="w-4 h-4 shrink-0 text-slate-400 group-hover:text-cyan-300" />
                  <span className="hidden xl:inline truncate">Paste Link / Magnet</span>
                </button>
              )}
              {canDrive && (
                <a
                  href="/drive"
                  onClick={(e) => {
                    e.preventDefault();
                    onOpenDrive();
                  }}
                  title="Open Google Drive Workspace (/drive)"
                  className="group w-full h-10 px-3 rounded-xl flex items-center justify-center xl:justify-start gap-3 text-[13px] font-medium text-slate-300 hover:text-white hover:bg-white/[0.06] transition"
                >
                  <Cloud className="w-4 h-4 shrink-0 text-sky-400 group-hover:text-cyan-300" />
                  <span className="hidden xl:inline truncate">Google Drive</span>
                </a>
              )}
              {canDownloads && <SidebarTransfersRow />}
              {canUploads && onEnrichLibrary && (
                <button
                  type="button"
                  onClick={onEnrichLibrary}
                  disabled={enrichingLibrary}
                  title="Auto-Match Posters & Info"
                  className="group w-full h-10 px-3 rounded-xl flex items-center justify-center xl:justify-start gap-3 text-[13px] font-medium text-slate-300 hover:text-white hover:bg-white/[0.06] disabled:opacity-50 transition"
                >
                  <Sparkles className="w-4 h-4 shrink-0 text-slate-400 group-hover:text-cyan-300" />
                  <span className="hidden xl:inline truncate">
                    {enrichingLibrary ? 'Matching Posters...' : 'Auto-Match Info'}
                  </span>
                </button>
              )}
              {isAdmin && (
                <button
                  type="button"
                  onClick={onScanLocal}
                  title="Scan Server Folder"
                  className="group w-full h-10 px-3 rounded-xl flex items-center justify-center xl:justify-start gap-3 text-[13px] font-medium text-slate-300 hover:text-white hover:bg-white/[0.06] transition"
                >
                  <FolderSearch className="w-4 h-4 shrink-0 text-slate-400 group-hover:text-cyan-300" />
                  <span className="hidden xl:inline truncate">Scan Folder</span>
                </button>
              )}
            </div>
          )}
        </div>

        {/* Bottom System & Profile Dock */}
        <div className="pt-3 border-t border-white/[0.08] space-y-2">
          <div className="flex flex-col xl:flex-row items-center gap-1.5">
            <button
              type="button"
              onClick={onToggleTheme}
              aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
              title={theme === 'dark' ? 'Switch to Light Mode' : 'Switch to Dark Mode'}
              className="w-full xl:flex-1 h-9 px-2.5 rounded-xl bg-white/[0.04] hover:bg-white/[0.09] border border-white/10 flex items-center justify-center gap-2 text-xs font-medium text-slate-300 hover:text-white transition"
            >
              {theme === 'dark' ? <Sun className="w-3.5 h-3.5 text-amber-300" /> : <Moon className="w-3.5 h-3.5 text-indigo-400" />}
              <span className="hidden xl:inline">{theme === 'dark' ? 'Light' : 'Dark'}</span>
            </button>
            {onOpenDevices && (
              <button
                type="button"
                onClick={onOpenDevices}
                aria-label="Devices and Playback"
                title="Devices & Playback"
                className="w-full xl:w-9 h-9 rounded-xl bg-white/[0.04] hover:bg-white/[0.09] border border-white/10 flex items-center justify-center text-slate-300 hover:text-white transition"
              >
                <Smartphone className="w-3.5 h-3.5" />
              </button>
            )}
            {isAdmin && onNavigateAdmin && (
              <button
                type="button"
                onClick={onNavigateAdmin}
                aria-label="Admin Console"
                title="Admin Console"
                className="w-full xl:w-9 h-9 rounded-xl bg-white/[0.04] hover:bg-white/[0.09] border border-white/10 flex items-center justify-center text-slate-300 hover:text-cyan-300 transition"
              >
                <SlidersHorizontal className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          {user && (
            <div className="flex items-center justify-center xl:justify-between gap-2.5 p-2 rounded-xl bg-white/[0.03] border border-white/[0.07]">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-8 h-8 rounded-lg bg-gradient-to-br from-cyan-400/25 to-indigo-500/30 border border-cyan-400/35 flex items-center justify-center text-xs font-bold text-white shrink-0">
                  {initial}
                </div>
                <div className="hidden xl:block min-w-0">
                  <p className="text-xs font-semibold text-white truncate">{displayLabel}</p>
                  <p className="text-[10px] font-mono uppercase tracking-wider text-slate-400 truncate">
                    {user.role || 'member'}
                  </p>
                </div>
              </div>
              {authRequired && (
                <button
                  type="button"
                  onClick={onLogout}
                  aria-label="Sign Out"
                  title="Sign Out"
                  className="hidden xl:flex w-8 h-8 rounded-lg hover:bg-rose-500/15 text-slate-400 hover:text-rose-300 items-center justify-center transition shrink-0"
                >
                  <LogOut className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          )}
        </div>
      </aside>

      {/* ─── MOBILE MINIMAL TOP STRIP (< md) ─── */}
      <header className="md:hidden sticky top-0 z-40 border-b border-cyan-400/10 bg-[#050814]/[0.85] backdrop-blur-2xl">
        <div className="px-4 h-14 flex items-center justify-between gap-3">
          <a
            href="/"
            onClick={(e) => {
              e.preventDefault();
              onSelectTab('home');
            }}
            className="flex items-center gap-2.5 min-w-0"
          >
            <div className="w-8 h-8 rounded-xl bg-gradient-to-br from-cyan-400/20 to-indigo-500/25 border border-cyan-300/35 flex items-center justify-center shrink-0">
              <BrandLogo className="w-5 h-5" />
            </div>
            <span className="font-display text-base font-extrabold tracking-tight text-white">Lumio</span>
          </a>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={onOpenSearch}
              aria-label="Search"
              className="w-9 h-9 rounded-full bg-white/[0.05] border border-white/10 flex items-center justify-center text-slate-200"
            >
              <Search className="w-4 h-4" />
            </button>
            {canDownloads && <MobileTransfersIconBtn />}
            <button
              type="button"
              onClick={() => setMobileAccountOpen(true)}
              aria-label="Account and settings"
              className="w-9 h-9 rounded-full bg-gradient-to-br from-cyan-400/20 to-indigo-500/25 border border-cyan-400/35 flex items-center justify-center text-xs font-bold text-white"
            >
              {initial}
            </button>
          </div>
        </div>
      </header>

      {/* Mobile Slim Mini-Transfer Bar */}
      <MobileMiniTransferBar />

      {/* Mobile Account Drawer */}
      {mobileAccountOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Account and settings"
          className="md:hidden fixed inset-0 z-[70] bg-black/80 backdrop-blur-sm flex items-end dc-backdrop"
          onClick={(e) => {
            if (e.target === e.currentTarget) setMobileAccountOpen(false);
          }}
        >
          <div className="dc-modal-panel dc-surface w-full rounded-t-3xl bg-[#090f22] border-t border-cyan-400/25 p-5 pb-[calc(1.4rem+env(safe-area-inset-bottom))] space-y-2.5 shadow-2xl">
            <div className="flex items-center justify-between pb-3 border-b border-white/10">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-cyan-400/20 to-indigo-500/25 border border-cyan-400/35 flex items-center justify-center text-sm font-bold text-white">
                  {initial}
                </div>
                <div>
                  <p className="text-sm font-bold text-white">{displayLabel}</p>
                  <p className="text-[11px] font-mono uppercase tracking-wider text-slate-400">
                    {user?.role || 'member'}
                  </p>
                </div>
              </div>
              <button
                type="button"
                aria-label="Close account menu"
                onClick={() => setMobileAccountOpen(false)}
                className="p-2 rounded-xl bg-white/5 text-slate-300"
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
                {theme === 'dark' ? <Sun className="w-4 h-4 text-amber-300" /> : <Moon className="w-4 h-4 text-indigo-400" />}
                <span>{theme === 'dark' ? 'Switch to Light Mode' : 'Switch to Dark Mode'}</span>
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
                <Smartphone className="w-4 h-4 text-cyan-300" />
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
                <SlidersHorizontal className="w-4 h-4 text-indigo-300" />
                <span>Admin Console</span>
              </button>
            )}

            {isMobileBrowser() && (
              <a
                href={ANDROID_APK_DOWNLOAD_URL}
                download
                onClick={() => setMobileAccountOpen(false)}
                className="w-full min-h-[46px] px-3.5 rounded-xl bg-cyan-400/10 border border-cyan-400/25 text-left flex items-center gap-3 text-sm font-medium text-cyan-200"
              >
                <Download className="w-4 h-4" />
                <span>Download Android App</span>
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
          aria-label="Add to Lumio"
          className="md:hidden fixed inset-0 z-[70] bg-black/80 backdrop-blur-sm flex items-end dc-backdrop"
          onClick={(e) => {
            if (e.target === e.currentTarget) setMobileAddOpen(false);
          }}
        >
          <div className="dc-modal-panel dc-surface w-full rounded-t-3xl bg-[#090f22] border-t border-cyan-400/25 p-5 pb-[calc(1.4rem+env(safe-area-inset-bottom))] space-y-2.5 shadow-2xl">
            <div className="flex items-center justify-between pb-2.5 border-b border-white/10">
              <span className="font-display text-base font-bold text-white">Add to Studio</span>
              <button
                type="button"
                aria-label="Close add menu"
                onClick={() => setMobileAddOpen(false)}
                className="p-2 rounded-xl bg-white/5 text-slate-300"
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
                <Upload className="w-4 h-4 text-cyan-300" />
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
                <Link2 className="w-4 h-4 text-sky-300" />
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
                <Cloud className="w-4 h-4 text-sky-300" />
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
                <FolderSearch className="w-4 h-4 text-slate-300" />
                <span>Scan Server Folder</span>
              </button>
            )}
          </div>
        </div>
      )}

      {/* ─── MOBILE FLOATING CAPSULE DOCK (< md) ─── */}
      <nav
        aria-label="Mobile navigation"
        className="md:hidden fixed bottom-[calc(0.75rem+env(safe-area-inset-bottom))] inset-x-4 z-40 dc-floating-dock rounded-full px-2 py-1.5 flex items-center justify-around gap-1 text-[11px] font-medium text-slate-400"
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
                  ? 'bg-gradient-to-r from-cyan-500/20 to-indigo-500/20 text-cyan-200 border border-cyan-400/35 font-semibold'
                  : 'hover:text-white'
              }`}
            >
              <TabIcon className={`w-[18px] h-[18px] ${isActive ? 'text-cyan-300' : ''}`} />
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
            aria-label="Open Google Drive"
            className="flex-1 flex items-center justify-center gap-1.5 h-11 rounded-full hover:text-white transition"
          >
            <Cloud className="w-[18px] h-[18px] text-sky-300" />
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
