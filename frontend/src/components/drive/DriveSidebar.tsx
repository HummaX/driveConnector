import React from 'react';
import {
  Clock,
  FolderKanban,
  FolderPlus,
  HardDrive,
  Layers,
  Loader2,
  PieChart,
  Star,
  Trash2,
  Upload,
  Users,
} from 'lucide-react';
import { formatBytes } from '../../utils/format';
import { DriveAccountSummary, DriveQuota, DriveViewMode } from './driveTypes';

interface DriveSidebarProps {
  accounts: DriveAccountSummary[];
  accountId: string;
  activeView: DriveViewMode;
  uploading: boolean;
  combinedQuota: DriveQuota | null;
  onSelectView: (view: DriveViewMode) => void;
  onSelectAccount: (acctId: string) => void;
  onTriggerUpload: () => void;
  onTriggerNewFolder: () => void;
  onOpenSettings: () => void;
}

const NAV_ITEMS: Array<{ id: DriveViewMode; label: string; Icon: React.ComponentType<{ className?: string }>; iconColor: string }> = [
  { id: 'my_drive', label: 'My Drive', Icon: HardDrive, iconColor: 'text-sky-400' },
  { id: 'recent', label: 'Recent', Icon: Clock, iconColor: 'text-cyan-400' },
  { id: 'starred', label: 'Starred', Icon: Star, iconColor: 'text-amber-400' },
  { id: 'shared_with_me', label: 'Shared with Me', Icon: Users, iconColor: 'text-indigo-400' },
  { id: 'shared_drives', label: 'Shared Drives', Icon: FolderKanban, iconColor: 'text-blue-400' },
  { id: 'trash', label: 'Trash', Icon: Trash2, iconColor: 'text-rose-400' },
  { id: 'insights', label: 'Storage Insights', Icon: PieChart, iconColor: 'text-violet-400' },
];

export const DriveSidebar: React.FC<DriveSidebarProps> = ({
  accounts,
  accountId,
  activeView,
  uploading,
  combinedQuota,
  onSelectView,
  onSelectAccount,
  onTriggerUpload,
  onTriggerNewFolder,
  onOpenSettings,
}) => {
  const isUnified = accountId === 'all';
  const activeAcct = accounts.find((a) => a.account_id === accountId);
  const displayQuota = isUnified ? combinedQuota : activeAcct?.quota || combinedQuota;
  const pct = Math.min(100, Math.max(0, Number(displayQuota?.percent_used || 0)));

  return (
    <aside className="hidden lg:flex lg:col-span-3 xl:col-span-2 dc-bento-card rounded-3xl p-3.5 flex-col gap-3.5 sticky top-20">
      {/* Primary Creation Actions */}
      <div className="space-y-2">
        <button
          type="button"
          disabled={uploading || isUnified || activeView === 'trash'}
          onClick={onTriggerUpload}
          title={isUnified ? 'Pick a specific account to upload' : 'Upload files to current folder'}
          className="btn-cinema w-full h-10 px-3.5 rounded-2xl inline-flex items-center justify-center gap-2 text-xs font-bold disabled:opacity-45"
        >
          {uploading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Upload className="w-4 h-4" />}
          <span>{uploading ? 'Uploading...' : 'Upload Files'}</span>
        </button>
        <button
          type="button"
          disabled={isUnified || activeView === 'trash'}
          onClick={onTriggerNewFolder}
          title={isUnified ? 'Pick a specific account to create a folder' : 'Create new folder (N)'}
          className="w-full h-9 px-3.5 rounded-2xl bg-white/[0.05] hover:bg-white/[0.1] border border-white/10 inline-flex items-center justify-center gap-2 text-xs font-semibold text-zinc-100 transition disabled:opacity-45"
        >
          <FolderPlus className="w-3.5 h-3.5 text-amber-400 dc-icon-pop" />
          <span>New Folder</span>
        </button>
      </div>

      {/* Core Google Drive Views */}
      <nav aria-label="Drive sections" className="pt-2 border-t border-white/[0.08] space-y-0.5">
        {NAV_ITEMS.map(({ id, label, Icon, iconColor }) => {
          const active = activeView === id;
          return (
            <button
              key={id}
              type="button"
              onClick={() => onSelectView(id)}
              className={`group w-full px-3 py-2 rounded-xl text-left text-xs font-semibold flex items-center gap-2.5 border transition ${
                active
                  ? 'bg-white/12 border-white/25 text-white'
                  : 'border-transparent text-zinc-400 hover:text-white hover:bg-white/[0.05]'
              }`}
            >
              <Icon className={`w-3.5 h-3.5 shrink-0 dc-icon-pop ${iconColor}`} />
              <span className="truncate">{label}</span>
            </button>
          );
        })}
      </nav>

      {/* Multi-Account Switcher (with Unified All Accounts Superpower) */}
      <div className="pt-2 border-t border-white/[0.08] space-y-1">
        <div className="px-2 pb-1 flex items-center justify-between">
          <p className="text-[10px] font-mono uppercase tracking-[0.16em] text-zinc-500">Accounts</p>
          <button
            type="button"
            onClick={onOpenSettings}
            className="text-[10px] font-mono text-sky-400 hover:underline"
          >
            + Manage
          </button>
        </div>

        {accounts.length > 1 && (
          <button
            type="button"
            onClick={() => onSelectAccount('all')}
            className={`group w-full px-3 py-2 rounded-xl text-left text-xs flex items-center gap-2 border transition ${
              isUnified
                ? 'bg-white/12 border-white/25 text-white font-bold'
                : 'border-transparent text-zinc-300 hover:text-white hover:bg-white/[0.05]'
            }`}
          >
            <Layers className="w-3.5 h-3.5 text-indigo-400 dc-icon-pop shrink-0" />
            <span className="truncate">All Accounts ({accounts.length})</span>
          </button>
        )}

        {accounts.map((a) => {
          const active = accountId === a.account_id;
          return (
            <button
              key={a.account_id}
              type="button"
              onClick={() => onSelectAccount(a.account_id)}
              className={`w-full px-3 py-2 rounded-xl text-left text-xs border transition space-y-1 ${
                active
                  ? 'bg-white/[0.08] border-white/25 text-white font-semibold'
                  : 'border-transparent text-zinc-400 hover:text-white hover:bg-white/[0.04]'
              }`}
            >
              <p className="truncate">{a.email || a.display_name}</p>
              {a.quota && a.quota.limit_bytes > 0 && (
                <div className="flex items-center gap-1.5">
                  <div className="flex-1 h-1 rounded-full bg-white/10 overflow-hidden">
                    <div
                      className={`h-full rounded-full ${
                        a.quota.percent_used >= 90 ? 'bg-rose-400' : 'bg-sky-400'
                      }`}
                      style={{ width: `${Math.min(100, a.quota.percent_used)}%` }}
                    />
                  </div>
                  <span className="text-[9px] font-mono text-zinc-500">{a.quota.percent_used}%</span>
                </div>
              )}
            </button>
          );
        })}
      </div>

      {/* Live Storage Quota Widget */}
      {displayQuota && displayQuota.limit_bytes > 0 && (
        <button
          type="button"
          onClick={() => onSelectView('insights')}
          className="mt-auto p-3 rounded-2xl bg-[#0d0f11]/90 border border-white/10 hover:border-white/25 text-left space-y-2 transition"
        >
          <div className="flex items-center justify-between text-[11px]">
            <span className="font-semibold text-zinc-200">
              {isUnified ? 'Combined Storage' : 'Storage'}
            </span>
            <span className="font-mono text-sky-400">{pct.toFixed(0)}%</span>
          </div>
          <div className="h-1.5 rounded-full bg-white/10 overflow-hidden">
            <div
              className={`h-full rounded-full transition-all ${pct >= 90 ? 'bg-rose-400' : 'bg-accent-fill'}`}
              style={{ width: `${pct}%` }}
            />
          </div>
          <p className="text-[10px] font-mono text-zinc-400">
            {formatBytes(displayQuota.usage_bytes)} of {formatBytes(displayQuota.limit_bytes)} used
          </p>
        </button>
      )}
    </aside>
  );
};
