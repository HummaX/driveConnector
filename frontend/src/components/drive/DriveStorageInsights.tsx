import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  CopyCheck,
  Film,
  HardDrive,
  Loader2,
  Play,
  RefreshCw,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { api } from '../../api/client';
import { formatBytes } from '../../utils/format';
import {
  DriveBrowserItem,
  DriveStorageInsightsData,
  formatDriveDate,
  isDriveImage,
  isDriveVideo,
} from './driveTypes';

interface DriveStorageInsightsProps {
  accountScope: string;
  onPlayItem: (item: DriveBrowserItem) => void;
  onTrashItem: (item: DriveBrowserItem) => Promise<void>;
  onNotify: (msg: string, type?: 'info' | 'success' | 'error') => void;
}

const CAT_COLORS: Record<string, string> = {
  videos: 'bg-sky-400',
  images: 'bg-emerald-400',
  audio: 'bg-violet-400',
  documents: 'bg-sky-400',
  other: 'bg-zinc-500',
};

export const DriveStorageInsights: React.FC<DriveStorageInsightsProps> = ({
  accountScope,
  onPlayItem,
  onTrashItem,
  onNotify,
}) => {
  const [data, setData] = useState<DriveStorageInsightsData | null>(null);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState<'largest' | 'duplicates'>('largest');
  const seqRef = useRef(0);

  const load = useCallback(async () => {
    const seq = ++seqRef.current;
    setLoading(true);
    try {
      const res = await api.getDriveStorageInsights(accountScope || 'all');
      if (seq !== seqRef.current) return;
      setData(res);
    } catch (err) {
      if (seq !== seqRef.current) return;
      onNotify(err instanceof Error ? err.message : 'Unable to analyze Drive storage', 'error');
    } finally {
      if (seq === seqRef.current) setLoading(false);
    }
  }, [accountScope, onNotify]);

  useEffect(() => {
    load();
  }, [load]);

  const handleTrashAndReload = async (item: DriveBrowserItem) => {
    await onTrashItem(item);
    load();
  };

  if (loading && !data) {
    return (
      <div className="py-20 flex flex-col items-center justify-center gap-3 text-xs text-zinc-400">
        <Loader2 className="w-6 h-6 animate-spin text-sky-300" />
        <span>Scanning connected Google Drives for large files &amp; exact duplicates...</span>
      </div>
    );
  }

  if (!data) return null;

  const cq = data.combined_quota;
  const totalCatBytes = Math.max(1, data.categories.reduce((s, c) => s + Number(c.bytes || 0), 0));

  return (
    <div className="space-y-5">
      {/* Top KPI Row */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
        <div className="dc-bento-card rounded-3xl p-4 space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-mono uppercase tracking-wider text-zinc-400">Combined Usage</span>
            <HardDrive className="w-4 h-4 text-sky-300" />
          </div>
          <p className="font-display text-2xl font-extrabold text-white">
            {formatBytes(cq.usage_bytes)}
          </p>
          <p className="text-[11px] font-mono text-zinc-400">
            of {formatBytes(cq.limit_bytes)} · {formatBytes(cq.free_bytes)} free ({cq.percent_used}%)
          </p>
          <div className="h-1.5 rounded-full bg-white/10 overflow-hidden">
            <div className="h-full bg-sky-400 rounded-full" style={{ width: `${Math.min(100, cq.percent_used)}%` }} />
          </div>
        </div>

        <div className="dc-bento-card rounded-3xl p-4 space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-mono uppercase tracking-wider text-zinc-400">Reclaimable Duplicates</span>
            <CopyCheck className="w-4 h-4 text-amber-300" />
          </div>
          <p className="font-display text-2xl font-extrabold text-amber-200">
            {formatBytes(data.duplicate_reclaimable_bytes)}
          </p>
          <p className="text-[11px] font-mono text-zinc-400">
            {data.duplicate_groups.length} duplicate {data.duplicate_groups.length === 1 ? 'group' : 'groups'} found
          </p>
        </div>

        <div className="dc-bento-card rounded-3xl p-4 space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-mono uppercase tracking-wider text-zinc-400">In Trash</span>
            <Sparkles className="w-4 h-4 text-sky-300" />
          </div>
          <p className="font-display text-2xl font-extrabold text-white">
            {formatBytes(cq.usage_in_trash_bytes)}
          </p>
          <div className="flex items-center justify-between">
            <p className="text-[11px] font-mono text-zinc-400">
              {data.scanned_files_total} files analyzed
            </p>
            <button
              type="button"
              onClick={load}
              disabled={loading}
              className="inline-flex items-center gap-1 text-[11px] font-mono text-sky-300 hover:underline"
            >
              <RefreshCw className={`w-3 h-3 ${loading ? 'animate-spin' : ''}`} />
              <span>Rescan</span>
            </button>
          </div>
        </div>
      </div>

      {/* Category Storage Bar */}
      <div className="dc-bento-card rounded-3xl p-4 space-y-3">
        <h3 className="text-xs font-bold uppercase tracking-wider text-zinc-200">Storage by Media Category</h3>
        <div className="h-3 rounded-full bg-white/10 overflow-hidden flex">
          {data.categories
            .filter((c) => c.bytes > 0)
            .map((c) => (
              <div
                key={c.category}
                className={`${CAT_COLORS[c.category] || 'bg-zinc-500'} h-full`}
                style={{ width: `${Math.max(2, (c.bytes / totalCatBytes) * 100)}%` }}
                title={`${c.category}: ${formatBytes(c.bytes)}`}
              />
            ))}
        </div>
        <div className="flex flex-wrap gap-3 text-xs">
          {data.categories.map((c) => (
            <div key={c.category} className="inline-flex items-center gap-1.5">
              <span className={`w-2.5 h-2.5 rounded-full ${CAT_COLORS[c.category] || 'bg-zinc-500'}`} />
              <span className="capitalize text-zinc-300 font-medium">{c.category}</span>
              <span className="font-mono text-zinc-500">
                {formatBytes(c.bytes)} ({c.count})
              </span>
            </div>
          ))}
        </div>
      </div>

      {/* Per-Account Quotas (when multiple linked) */}
      {data.accounts.length > 1 && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {data.accounts.map((acct) => (
            <div key={acct.account_id} className="rounded-2xl bg-[#121416] border border-white/10 p-3.5 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-semibold text-white truncate">{acct.email || acct.display_name}</p>
                <span className="text-[10px] font-mono text-sky-300 shrink-0">
                  {acct.quota.percent_used}%
                </span>
              </div>
              <div className="h-1.5 rounded-full bg-white/10 overflow-hidden">
                <div
                  className={`h-full rounded-full ${acct.quota.percent_used >= 90 ? 'bg-rose-400' : 'bg-sky-400'}`}
                  style={{ width: `${Math.min(100, acct.quota.percent_used)}%` }}
                />
              </div>
              <p className="text-[10px] font-mono text-zinc-400">
                {formatBytes(acct.quota.usage_bytes)} / {formatBytes(acct.quota.limit_bytes)} · {acct.scanned_files} files
              </p>
            </div>
          ))}
        </div>
      )}

      {/* Largest Files vs Duplicate Finder Tabs */}
      <div className="space-y-3">
        <div className="inline-flex items-center gap-1 p-1 rounded-2xl bg-[#121416] border border-white/10">
          <button
            type="button"
            onClick={() => setTab('largest')}
            className={`px-4 py-1.5 rounded-xl text-xs font-bold transition ${
              tab === 'largest' ? 'btn-cinema' : 'text-zinc-400 hover:text-white'
            }`}
          >
            Largest Files ({data.largest_files.length})
          </button>
          <button
            type="button"
            onClick={() => setTab('duplicates')}
            className={`px-4 py-1.5 rounded-xl text-xs font-bold transition ${
              tab === 'duplicates' ? 'btn-cinema' : 'text-zinc-400 hover:text-white'
            }`}
          >
            Duplicate Finder ({data.duplicate_groups.length})
          </button>
        </div>

        {tab === 'largest' ? (
          <div className="rounded-2xl border border-white/10 bg-[#121416]/85 divide-y divide-white/[0.06] overflow-hidden">
            {data.largest_files.length === 0 ? (
              <p className="p-8 text-center text-xs text-zinc-400">No files found.</p>
            ) : (
              data.largest_files.map((item) => {
                const playable = isDriveVideo(item) || isDriveImage(item);
                return (
                  <div
                    key={`${item.account_id}-${item.id}`}
                    className="px-4 py-3 flex items-center justify-between gap-3 hover:bg-white/[0.03] transition"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="w-11 h-8 rounded-lg bg-[#090a0b] border border-white/10 overflow-hidden flex items-center justify-center shrink-0">
                        {item.thumbnail_url ? (
                          <img src={item.thumbnail_url} alt={item.name} className="w-full h-full object-cover" />
                        ) : (
                          <Film className="w-4 h-4 text-sky-300" />
                        )}
                      </div>
                      <div className="min-w-0">
                        <p className="text-xs font-semibold text-white truncate">{item.name}</p>
                        <p className="text-[10px] font-mono text-zinc-400 truncate">
                          {formatBytes(item.size)} · {formatDriveDate(item.modified_time)}
                          {item.account_email ? ` · ${item.account_email}` : ''}
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      {playable && (
                        <button
                          type="button"
                          onClick={() => onPlayItem(item)}
                          className="p-2 rounded-lg bg-sky-400/15 hover:bg-sky-400/25 text-sky-300 transition"
                          title="Play"
                        >
                          <Play className="w-3.5 h-3.5 fill-current" />
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => handleTrashAndReload(item)}
                        className="p-2 rounded-lg bg-rose-500/10 hover:bg-rose-500/20 text-rose-300 transition"
                        title="Move to Trash"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        ) : data.duplicate_groups.length === 0 ? (
          <div className="rounded-2xl border border-white/10 bg-[#121416]/85 p-10 text-center space-y-1">
            <p className="text-sm font-semibold text-white">No exact duplicates detected</p>
            <p className="text-xs text-zinc-400">Your connected Google Drives are clean.</p>
          </div>
        ) : (
          <div className="space-y-3">
            {data.duplicate_groups.map((grp) => (
              <div
                key={grp.signature}
                className="rounded-2xl border border-amber-300/20 bg-[#121416]/90 overflow-hidden"
              >
                <div className="px-4 py-2.5 bg-amber-300/[0.06] border-b border-white/10 flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-xs font-bold text-white truncate">{grp.name}</p>
                    <p className="text-[10px] font-mono text-amber-200">
                      {grp.count} copies · {formatBytes(grp.unit_size_bytes)} each · Reclaim {formatBytes(grp.reclaimable_bytes)}
                    </p>
                  </div>
                </div>
                <div className="divide-y divide-white/[0.06]">
                  {grp.items.map((copy, idx) => (
                    <div key={`${copy.account_id}-${copy.id}`} className="px-4 py-2.5 flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span
                            className={`px-2 py-0.5 rounded-full text-[9px] font-mono font-bold ${
                              idx === 0
                                ? 'bg-sky-400/15 text-sky-300 border border-white/18'
                                : 'bg-amber-300/15 text-amber-200 border border-amber-300/30'
                            }`}
                          >
                            {idx === 0 ? 'KEEP LATEST' : `COPY #${idx + 1}`}
                          </span>
                          <span className="text-xs text-zinc-200 truncate">{copy.name}</span>
                        </div>
                        <p className="text-[10px] font-mono text-zinc-500 mt-0.5">
                          {copy.account_email || copy.account_id} · Modified {formatDriveDate(copy.modified_time)}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleTrashAndReload(copy)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-rose-500/10 hover:bg-rose-500/20 border border-rose-400/25 text-[11px] font-semibold text-rose-300 shrink-0"
                      >
                        <Trash2 className="w-3 h-3" />
                        <span>Trash</span>
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
