import React, { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  ChevronDown,
  ChevronUp,
  Minus,
  Play,
  Plus,
  Pause,
  Radio,
  Trash2,
  X,
} from 'lucide-react';
import { TransferItem } from '../types';
import { formatBytes, formatDisplayTitle, formatEta } from '../utils/format';
import { compileTransferPacks } from '../utils/transferGrouping';

interface TransfersDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  transfers: TransferItem[];
  localTransfers: TransferItem[];
  isLive: boolean;
  compactBottom?: boolean;
  onClearFinished: () => void;
  onDismissLocal?: (videoId: string) => void;
  onPause: (videoId: string) => void;
  onResume: (videoId: string) => void;
  onCancel: (videoId: string) => void;
  onPauseMany?: (videoIds: string[]) => void;
  onResumeMany?: (videoIds: string[]) => void;
  onCancelMany?: (videoIds: string[]) => void;
}

function sanitizeStageText(raw?: string): string {
  if (!raw) return '';
  return raw
    .replace(/\b(?:qbittorrent|stremio|torrentio)\b/gi, '')
    .replace(/\(\s*\)/g, '')
    .replace(/\s*·\s*(?=$|\))/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

export const TransfersDrawer: React.FC<TransfersDrawerProps> = ({
  isOpen,
  onClose,
  transfers,
  localTransfers,
  isLive,
  compactBottom = false,
  onClearFinished,
  onDismissLocal,
  onPause,
  onResume,
  onCancel,
  onPauseMany,
  onResumeMany,
  onCancelMany,
}) => {
  const [minimized, setMinimized] = useState(false);
  const [expandedPacks, setExpandedPacks] = useState<Record<string, boolean>>({});

  useEffect(() => {
    if (isOpen) setMinimized(false);
  }, [isOpen]);

  const combined = useMemo(() => [...localTransfers, ...transfers], [localTransfers, transfers]);
  const compiled = useMemo(() => compileTransferPacks(combined), [combined]);

  if (!isOpen) return null;

  return (
    <aside
      className={`dc-drawer-spring dc-surface fixed ${
        compactBottom
          ? 'bottom-[calc(1rem+env(safe-area-inset-bottom))]'
          : 'bottom-[calc(4.5rem+env(safe-area-inset-bottom))] sm:bottom-5'
      } inset-x-3 sm:inset-x-auto sm:right-4 z-50 sm:w-80 max-w-full rounded-2xl bg-[#141210]/95 backdrop-blur-2xl border border-amber-400/25 shadow-2xl overflow-hidden flex flex-col`}
    >
      <div className="px-3.5 py-2.5 border-b border-amber-400/15 flex items-center justify-between bg-amber-500/[0.05]">
        <div className="flex items-center gap-2">
          <Activity className="w-3.5 h-3.5 text-accent" />
          <h2 className="text-xs font-semibold text-white">Active Transfers</h2>
          {isLive && (
            <span
              title="Real-time updates active"
              className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-white/10 text-[9px] font-mono text-neutral-200"
            >
              <Radio className="w-2.5 h-2.5 animate-pulse" />
              <span>LIVE</span>
            </span>
          )}
        </div>

        <div className="flex items-center gap-1">
          {combined.length > 0 && (
            <button
              type="button"
              onClick={onClearFinished}
              title="Clear finished & failed"
              className="px-1.5 py-0.5 rounded-md hover:bg-white/10 text-[10px] font-mono text-neutral-400 hover:text-white transition"
            >
              Clear
            </button>
          )}
          <button
            type="button"
            onClick={() => setMinimized((m) => !m)}
            aria-label={minimized ? 'Expand transfers window' : 'Minimize transfers window'}
            className="p-1 rounded-lg hover:bg-white/10 text-neutral-400 hover:text-white"
          >
            {minimized ? <Plus className="w-3.5 h-3.5" /> : <Minus className="w-3.5 h-3.5" />}
          </button>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close transfers window"
            className="p-1 rounded-lg hover:bg-white/10 text-neutral-400 hover:text-white"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {!minimized && (
        <div className="max-h-72 overflow-y-auto p-2.5 space-y-2">
          {compiled.length === 0 ? (
            <p className="text-[11px] text-neutral-500 text-center py-4">No active transfers.</p>
          ) : (
            compiled.map((t) => {
              const id = t.id;
              const pct = Math.min(100, Math.max(0, Number(t.percentage || 0)));
              const isPaused = t.status === 'PAUSED';
              const isDone = t.status === 'LOCAL_READY';
              const isFailed = t.status === 'FAILED' || t.status === 'CANCELLED';
              const isTorrent = t.isTorrent;
              const seedsCount = Math.max(0, Number(t.seeds ?? 0));
              const leechersCount = Math.max(
                0,
                Number(t.leechers ?? Math.max(0, Number(t.peers ?? 0) - seedsCount))
              );
              const speedMb =
                Number(t.speed_mbs || 0) > 0
                  ? `${Number(t.speed_mbs).toFixed(2)} MB/s`
                  : Number(t.speed_bytes_sec || 0) > 0
                  ? `${(Number(t.speed_bytes_sec) / (1024 * 1024)).toFixed(2)} MB/s`
                  : '';
              const actionableIds = t.videoIds.filter((vid) => vid && !vid.startsWith('local-'));
              const activeChildIds = t.children
                .filter((c) => ['DOWNLOADING', 'PROCESSING', 'UPLOADING', 'PAUSED'].includes(c.status))
                .map((c) => c.video_id || c.id || '')
                .filter((vid) => vid && !vid.startsWith('local-'));
              const isExpanded = Boolean(expandedPacks[id]);

              return (
                <div key={id} className="p-2.5 rounded-xl bg-white/[0.04] border border-white/10 space-y-1.5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <p className="text-xs font-semibold text-white truncate">
                          {formatDisplayTitle(t.title || id)}
                        </p>
                        {t.isPack && (
                          <button
                            type="button"
                            onClick={() => setExpandedPacks((prev) => ({ ...prev, [id]: !prev[id] }))}
                            className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-sky-500/20 border border-sky-400/35 text-[9px] font-mono font-bold text-sky-200 shrink-0"
                          >
                            <span>{t.children.length} eps</span>
                            {isExpanded ? <ChevronUp className="w-2.5 h-2.5" /> : <ChevronDown className="w-2.5 h-2.5" />}
                          </button>
                        )}
                      </div>
                      <p className="text-[10px] font-mono text-neutral-400 truncate">
                        {t.owner_username && t.owner_username !== 'admin' ? `@${t.owner_username} • ` : ''}
                        {sanitizeStageText(t.stage) || t.status}
                      </p>
                    </div>
                    <span className="text-[10px] font-mono font-bold text-white shrink-0">
                      {pct.toFixed(0)}%
                    </span>
                  </div>

                  <div className="h-1.5 rounded-full bg-white/10 overflow-hidden">
                    <div
                      className="h-full bg-accent-fill transition-all duration-300"
                      style={{ width: `${pct}%` }}
                    />
                  </div>

                  <div className="flex items-center justify-between gap-2 flex-wrap text-[10px] font-mono text-neutral-400">
                    <span className="whitespace-nowrap shrink-0">
                      {t.total_bytes ? `${formatBytes(t.downloaded_bytes)} / ${formatBytes(t.total_bytes)}` : ''}
                    </span>
                    <div className="flex items-center gap-1.5 flex-wrap justify-end">
                      {isTorrent && (
                        <>
                          <span
                            title="Seeders"
                            className={`px-1.5 py-0.5 rounded font-semibold ${
                              seedsCount > 0 ? 'dc-torrent-seed' : 'dc-torrent-leech'
                            }`}
                          >
                            ▲ {seedsCount}
                          </span>
                          <span title="Leechers" className="px-1.5 py-0.5 rounded font-semibold dc-torrent-leech">
                            ▼ {leechersCount}
                          </span>
                        </>
                      )}
                      <span>{[speedMb, formatEta(t.eta_seconds)].filter(Boolean).join(' · ')}</span>
                    </div>
                  </div>

                  {t.isPack && isExpanded && (
                    <div className="pt-1 space-y-1 border-t border-white/10">
                      {t.children.map((ep) => {
                        const epId = ep.video_id || ep.id || '';
                        const epPct = Math.round(Math.min(100, Math.max(0, Number(ep.percentage || 0))));
                        return (
                          <div key={epId} className="flex items-center justify-between gap-2 text-[10px] font-mono text-neutral-300">
                            <span className="truncate">{formatDisplayTitle(ep.title || epId)}</span>
                            <span className="shrink-0 text-neutral-400">
                              {ep.status === 'LOCAL_READY' ? 'Ready' : ep.status === 'FAILED' ? 'Failed' : `${epPct}%`}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {t.error && (
                    <p className="text-[10px] text-neutral-300 bg-white/5 border border-white/15 rounded-lg p-1.5 break-words">
                      {t.error}
                    </p>
                  )}

                  {!isDone && (actionableIds.length > 0 || (isFailed && t.videoIds.some((v) => v.startsWith('local-')))) && (
                    <div className="flex items-center justify-end gap-1 pt-0.5">
                      {isTorrent && !isFailed && activeChildIds.length > 0 && (
                        isPaused ? (
                          <button
                            type="button"
                            onClick={() =>
                              onResumeMany ? onResumeMany(activeChildIds) : activeChildIds.forEach((vid) => onResume(vid))
                            }
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-white/10 hover:bg-white/20 text-[10px] text-white"
                          >
                            <Play className="w-2.5 h-2.5" />
                            <span>Resume</span>
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() =>
                              onPauseMany ? onPauseMany(activeChildIds) : activeChildIds.forEach((vid) => onPause(vid))
                            }
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-white/10 hover:bg-white/20 text-[10px] text-white"
                          >
                            <Pause className="w-2.5 h-2.5" />
                            <span>Pause</span>
                          </button>
                        )
                      )}
                      {actionableIds.length > 0 ? (
                        <button
                          type="button"
                          onClick={() => {
                            const targetIds = activeChildIds.length > 0 ? activeChildIds : actionableIds;
                            if (onCancelMany) onCancelMany(targetIds);
                            else targetIds.forEach((vid) => onCancel(vid));
                          }}
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-white/5 hover:bg-white/15 text-[10px] text-neutral-300"
                        >
                          <Trash2 className="w-2.5 h-2.5" />
                          <span>{isFailed ? 'Dismiss' : 'Cancel'}</span>
                        </button>
                      ) : (
                        onDismissLocal && (
                          <button
                            type="button"
                            onClick={() => {
                              t.videoIds.filter((v) => v.startsWith('local-')).forEach((vid) => onDismissLocal(vid));
                            }}
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-white/5 hover:bg-white/15 text-[10px] text-neutral-300"
                          >
                            <Trash2 className="w-2.5 h-2.5" />
                            <span>Dismiss</span>
                          </button>
                        )
                      )}
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      )}
    </aside>
  );
};
