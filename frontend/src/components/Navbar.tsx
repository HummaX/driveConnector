import React from 'react';
import {
  Film,
  Cloud,
  Download,
  Upload,
  Activity,
  Sun,
  Moon,
  LogOut,
  User,
  Search,
  Settings,
} from 'lucide-react';
import { UserSession } from '../types';

interface NavbarProps {
  user: UserSession | null;
  theme: 'dark' | 'light';
  onToggleTheme: () => void;
  onOpenDrive: () => void;
  onOpenSources: () => void;
  onOpenUpload: () => void;
  onOpenTransfers: () => void;
  activeTransfersCount: number;
  isTransfersLive: boolean;
  searchQuery: string;
  onSearchChange: (q: string) => void;
  onLogout: () => void;
  onOpenAuth: () => void;
}

export const Navbar: React.FC<NavbarProps> = ({
  user,
  theme,
  onToggleTheme,
  onOpenDrive,
  onOpenSources,
  onOpenUpload,
  onOpenTransfers,
  activeTransfersCount,
  isTransfersLive,
  searchQuery,
  onSearchChange,
  onLogout,
  onOpenAuth,
}) => {
  return (
    <header className="sticky top-0 z-40 w-full backdrop-blur-xl bg-neutral-950/80 border-b border-neutral-800/80 transition-colors">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-4">
        {/* Brand */}
        <div className="flex items-center gap-3 shrink-0">
          <div className="w-9 h-9 rounded-xl bg-white text-neutral-950 flex items-center justify-center shadow-lg font-black tracking-tighter">
            <Film className="w-5 h-5 text-neutral-950" />
          </div>
          <div className="flex flex-col">
            <span className="font-bold text-sm tracking-tight text-neutral-100 flex items-center gap-1.5">
              driveConnector
              <span className="text-[10px] uppercase font-mono px-1.5 py-0.2 rounded bg-neutral-800 text-neutral-400 font-semibold border border-neutral-700/60">
                PRO
              </span>
            </span>
            <span className="text-[10px] text-neutral-400 font-medium">Hybrid Cloud Media</span>
          </div>
        </div>

        {/* Search Bar */}
        <div className="hidden md:flex flex-1 max-w-md mx-2 relative">
          <Search className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-neutral-500 pointer-events-none" />
          <input
            type="text"
            placeholder="Search movies, series, videos..."
            value={searchQuery}
            onChange={(e) => onSearchChange(e.target.value)}
            className="w-full pl-9 pr-4 py-2 text-xs rounded-xl bg-neutral-900/90 border border-neutral-800 text-neutral-200 placeholder-neutral-500 focus:outline-none focus:border-neutral-500 focus:ring-1 focus:ring-neutral-500 transition"
          />
        </div>

        {/* Action Buttons */}
        <div className="flex items-center gap-2 sm:gap-2.5">
          {/* Cloud Drive Sync */}
          <button
            onClick={onOpenDrive}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold bg-white text-neutral-950 hover:bg-neutral-200 transition shadow-sm"
            title="Cloud Drive Sync"
          >
            <Cloud className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Cloud Drive</span>
          </button>

          {/* Sources Download Modal */}
          <button
            onClick={onOpenSources}
            className="inline-flex items-center gap-1.5 px-2.5 py-2 rounded-xl text-xs font-medium bg-neutral-900 hover:bg-neutral-800 text-neutral-200 border border-neutral-800 transition"
            title="Add Video Link / Community Source"
          >
            <Download className="w-3.5 h-3.5 text-neutral-400" />
            <span className="hidden sm:inline">Add Link</span>
          </button>

          {/* Upload Button */}
          <button
            onClick={onOpenUpload}
            className="inline-flex items-center gap-1.5 px-2.5 py-2 rounded-xl text-xs font-medium bg-neutral-900 hover:bg-neutral-800 text-neutral-200 border border-neutral-800 transition"
            title="Upload Local Files"
          >
            <Upload className="w-3.5 h-3.5 text-neutral-400" />
            <span className="hidden md:inline">Upload</span>
          </button>

          {/* Live Transfers Indicator */}
          <button
            onClick={onOpenTransfers}
            className="relative inline-flex items-center gap-1.5 px-2.5 py-2 rounded-xl text-xs font-medium bg-neutral-900 hover:bg-neutral-800 text-neutral-200 border border-neutral-800 transition"
            title={isTransfersLive ? 'Live SSE Transfers' : 'Transfers'}
          >
            <Activity
              className={`w-3.5 h-3.5 ${
                activeTransfersCount > 0 ? 'text-white animate-pulse' : 'text-neutral-400'
              }`}
            />
            <span className="hidden sm:inline">Transfers</span>
            {activeTransfersCount > 0 && (
              <span className="px-1.5 py-0.5 text-[10px] font-bold rounded-full bg-white text-neutral-950">
                {activeTransfersCount}
              </span>
            )}
          </button>

          {/* Theme Toggle */}
          <button
            onClick={onToggleTheme}
            className="p-2 rounded-xl bg-neutral-900 hover:bg-neutral-800 text-neutral-200 border border-neutral-800 transition"
            title={`Switch to ${theme === 'dark' ? 'Light' : 'Dark'} mode`}
            aria-label="Toggle Theme"
          >
            {theme === 'dark' ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
          </button>

          {/* Admin link if user is admin */}
          {user?.is_admin && (
            <a
              href="/admin"
              className="p-2 rounded-xl bg-neutral-900 hover:bg-neutral-800 text-neutral-200 border border-neutral-800 transition"
              title="Admin Dashboard"
            >
              <Settings className="w-3.5 h-3.5" />
            </a>
          )}

          {/* User profile / auth */}
          {user ? (
            <div className="flex items-center gap-1.5 pl-1.5 py-1 rounded-xl bg-neutral-900/90 border border-neutral-800">
              <div className="w-6 h-6 rounded-lg bg-neutral-800 text-neutral-200 flex items-center justify-center text-[10px] font-bold border border-neutral-700/50">
                {user.display_name ? user.display_name[0].toUpperCase() : 'U'}
              </div>
              <span className="hidden lg:inline text-xs font-medium text-neutral-300 max-w-[90px] truncate pr-1">
                {user.display_name || user.username}
              </span>
              <button
                onClick={onLogout}
                className="p-1.5 rounded-lg text-neutral-400 hover:text-white hover:bg-neutral-800 transition"
                title="Sign Out"
                aria-label="Sign Out"
              >
                <LogOut className="w-3.5 h-3.5" />
              </button>
            </div>
          ) : (
            <button
              onClick={onOpenAuth}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold bg-neutral-900 hover:bg-neutral-800 text-neutral-100 border border-neutral-800 transition"
            >
              <User className="w-3.5 h-3.5" />
              <span>Sign In</span>
            </button>
          )}
        </div>
      </div>
    </header>
  );
};
