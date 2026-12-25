import React from 'react';
import { Activity } from 'lucide-react';
import { PlaybackAnalyticsData } from '../../types';
import { formatBytes } from '../../utils/format';

interface AdminAnalyticsSectionProps {
  analytics: PlaybackAnalyticsData;
  onRefresh: () => void;
}

export const AdminAnalyticsSection: React.FC<AdminAnalyticsSectionProps> = ({
  analytics,
  onRefresh,
}) => (
  <section className="dc-surface rounded-2xl bg-white/[0.03] border border-white/10 p-4 sm:p-5 space-y-4">
    <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-white/10">
      <div className="flex items-center gap-2">
        <Activity className="w-4 h-4 text-accent" />
        <h2 className="text-sm font-bold text-white">Playback Health &amp; User Storage Quotas</h2>
      </div>
      <button
        type="button"
        onClick={onRefresh}
        className="px-3 py-1 rounded-lg bg-white/10 hover:bg-white/15 text-[11px] font-mono text-white border border-white/10 transition"
      >
        Refresh
      </button>
    </div>

    <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2.5 text-xs">
      <div className="p-3 rounded-xl bg-white/[0.04] border border-white/10">
        <p className="text-[10px] uppercase tracking-wider text-neutral-400">Avg Startup</p>
        <p className="text-sm font-bold text-white font-mono mt-0.5">{analytics.avg_startup_ms} ms</p>
      </div>
      <div className="p-3 rounded-xl bg-white/[0.04] border border-white/10">
        <p className="text-[10px] uppercase tracking-wider text-neutral-400">P95 Startup</p>
        <p className="text-sm font-bold text-white font-mono mt-0.5">{analytics.p95_startup_ms} ms</p>
      </div>
      <div className="p-3 rounded-xl bg-white/[0.04] border border-white/10">
        <p className="text-[10px] uppercase tracking-wider text-neutral-400">Total Plays</p>
        <p className="text-sm font-bold text-white font-mono mt-0.5">{analytics.total_plays}</p>
      </div>
      <div className="p-3 rounded-xl bg-white/[0.04] border border-white/10">
        <p className="text-[10px] uppercase tracking-wider text-neutral-400">Rebuffers</p>
        <p className="text-sm font-bold text-white font-mono mt-0.5">{analytics.total_rebuffers}</p>
      </div>
      <div className="p-3 rounded-xl bg-white/[0.04] border border-white/10">
        <p className="text-[10px] uppercase tracking-wider text-neutral-400">Errors</p>
        <p className="text-sm font-bold text-white font-mono mt-0.5">{analytics.total_errors}</p>
      </div>
      <div className="p-3 rounded-xl bg-white/[0.04] border border-white/10">
        <p className="text-[10px] uppercase tracking-wider text-neutral-400">Active Streams</p>
        <p className="text-sm font-bold text-white font-mono mt-0.5">{analytics.active_hls_streams}</p>
      </div>
      <div className="p-3 rounded-xl bg-white/[0.04] border border-white/10">
        <p className="text-[10px] uppercase tracking-wider text-neutral-400">Bandwidth</p>
        <p className="text-sm font-bold text-white font-mono mt-0.5">
          {Number(analytics.bandwidth_mbs || 0).toFixed(2)} MB/s
        </p>
      </div>
    </div>

    {analytics.user_storage.length > 0 && (
      <div className="space-y-2 pt-2">
        <p className="text-[11px] font-bold uppercase tracking-wider text-neutral-400">
          Per-User Storage Quotas
        </p>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
          {analytics.user_storage.map((u) => {
            const quota = Math.max(1, Number(u.quota_bytes || 1));
            const used = Number(u.total_bytes || 0);
            const pct = Math.min(100, (used / quota) * 100);
            return (
              <div
                key={u.username}
                className="p-3 rounded-xl bg-white/[0.04] border border-white/10 space-y-1.5 text-xs"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-white">@{u.username}</span>
                  <span className="font-mono text-[11px] text-neutral-300">
                    {formatBytes(used)} / {formatBytes(quota)} ({u.video_count} titles)
                  </span>
                </div>
                <div className="h-1.5 w-full rounded-full bg-white/10 overflow-hidden">
                  <div
                    className="h-full rounded-full bg-accent-fill transition-all"
                    style={{ width: `${Math.max(pct, used > 0 ? 3 : 0)}%` }}
                  />
                </div>
              </div>
            );
          })}
        </div>
      </div>
    )}
  </section>
);
