import React, { useMemo } from 'react';
import { Activity } from 'lucide-react';
import { api } from '../../api/client';
import { TransferItem } from '../../types';
import { formatBytes, formatDisplayTitle, formatEta } from '../../utils/format';

interface AdminTransfersSectionProps {
  transfers: TransferItem[];
  onRefresh: () => void;
}

const renderTransferCard = (t: TransferItem) => {
  const id = t.video_id || t.id || '';
  const pct = Math.min(100, Math.max(0, Number(t.percentage || 0)));
  const isTorrent =
    t.source === 'TORRENT' ||
    t.source === 'DISCOVER_VPN' ||
    t.source === 'STREMIO_VPN' ||
    t.seeds !== undefined ||
    t.leechers !== undefined;
  const seedsCount = Math.max(0, Number(t.seeds ?? 0));
  const leechersCount = Math.max(0, Number(t.leechers ?? Math.max(0, Number(t.peers ?? 0) - seedsCount)));
  const speedMb = Number(t.speed_mbs || 0) > 0 ? `${Number(t.speed_mbs).toFixed(2)} MB/s` : `${pct.toFixed(0)}%`;

  return (
    <div
      key={id}
      className={`p-3.5 rounded-xl bg-white/[0.04] border border-white/10 space-y-2 ${
        isTorrent ? (seedsCount > 0 ? 'dc-torrent-row-ok' : 'dc-torrent-row-dead') : ''
      }`}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="font-semibold text-white truncate">{formatDisplayTitle(t.title || id)}</span>
        <div className="flex items-center gap-1.5 shrink-0">
          {isTorrent && (
            <>
              <span
                title="Seeders"
                className={`text-[10px] font-mono px-1.5 py-0.5 rounded font-semibold ${
                  seedsCount > 0 ? 'dc-torrent-seed' : 'dc-torrent-leech'
                }`}
              >
                ▲ {seedsCount}
              </span>
              <span
                title="Leechers"
                className="text-[10px] font-mono px-1.5 py-0.5 rounded font-semibold dc-torrent-leech"
              >
                ▼ {leechersCount}
              </span>
            </>
          )}
          {t.owner_username && (
            <span className="text-[10px] font-mono px-1.5 py-0.5 rounded-md bg-sky-500/15 border border-sky-400/30 text-sky-200 font-semibold">
              @{t.owner_username}
            </span>
          )}
          <span
            className={`text-[10px] font-mono px-1.5 py-0.5 rounded-md border font-semibold ${
              t.status === 'LOCAL_READY' || t.status === 'READY'
                ? 'bg-emerald-500/15 border-emerald-400/35 text-emerald-300'
                : t.status === 'FAILED'
                ? 'bg-rose-500/15 border-rose-400/35 text-rose-300'
                : t.status === 'QUEUED'
                ? 'bg-amber-500/15 border-amber-400/35 text-amber-200'
                : 'bg-cyan-500/15 border-cyan-400/35 text-cyan-200'
            }`}
          >
            {t.status}
          </span>
        </div>
      </div>
      <p className="text-[11px] text-neutral-300 truncate">{t.stage || t.status}</p>
      <div className="h-1.5 rounded-full bg-white/10 overflow-hidden">
        <div className="h-full bg-accent-fill transition-all" style={{ width: `${pct}%` }} />
      </div>
      <div className="flex items-center justify-between text-[10px] font-mono text-neutral-400">
        <span>{t.total_bytes ? `${formatBytes(t.downloaded_bytes)} / ${formatBytes(t.total_bytes)}` : ''}</span>
        <span className="text-white">{[speedMb, formatEta(t.eta_seconds)].filter(Boolean).join(' · ')}</span>
      </div>
    </div>
  );
};

export const AdminTransfersSection: React.FC<AdminTransfersSectionProps> = ({
  transfers,
  onRefresh,
}) => {
  const { activeTransfersList, finishedTransfersList } = useMemo(() => {
    const active: TransferItem[] = [];
    const finished: TransferItem[] = [];
    for (const t of transfers) {
      if (['DOWNLOADING', 'PROCESSING', 'PAUSED', 'UPLOADING', 'QUEUED'].includes(t.status)) {
        active.push(t);
      } else {
        finished.push(t);
      }
    }
    return { activeTransfersList: active, finishedTransfersList: finished };
  }, [transfers]);

  return (
    <section className="dc-bento-card rounded-2xl p-4 sm:p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 pb-3.5 border-b border-white/10">
        <div className="flex items-center gap-2.5">
          <span className="w-8 h-8 rounded-xl bg-gradient-to-br from-cyan-500/25 via-sky-500/20 to-indigo-500/20 border border-cyan-400/35 flex items-center justify-center shrink-0">
            <Activity className="w-4 h-4 text-cyan-400" />
          </span>
          <h2 className="text-sm font-bold text-white">Active Transfers (All Users)</h2>
          <span className="px-2.5 py-0.5 rounded-full bg-cyan-500/15 border border-cyan-400/35 text-[10.5px] font-mono font-bold text-cyan-200">
            {activeTransfersList.length}
          </span>
        </div>
        <button
          type="button"
          onClick={async () => {
            await api.clearFinishedTransfers().catch(() => {});
            onRefresh();
          }}
          className="px-3 py-1 rounded-lg bg-white/10 hover:bg-white/15 text-[11px] font-mono text-neutral-200 border border-white/10 transition"
        >
          Clear Finished
        </button>
      </div>

      {transfers.length === 0 ? (
        <p className="text-xs text-neutral-400 font-mono">No active or recent server transfers.</p>
      ) : (
        <div className="space-y-4">
          {activeTransfersList.length === 0 ? (
            <p className="text-xs text-neutral-400 font-mono">No active downloads in progress.</p>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
              {activeTransfersList.map((t) => renderTransferCard(t))}
            </div>
          )}

          {finishedTransfersList.length > 0 && (
            <div className="space-y-2 pt-2 border-t border-white/10">
              <p className="text-[10px] font-mono uppercase tracking-wider text-neutral-400">
                Recent Completed ({finishedTransfersList.length})
              </p>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                {finishedTransfersList.map((t) => renderTransferCard(t))}
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
};
