import React, { useEffect, useState } from 'react';
import { Cloud, Layers, RotateCw } from 'lucide-react';
import { api } from '../../api/client';
import { StreamStatusInfo } from '../../types';
import { formatBytes } from '../../utils/format';

interface PlayerBufferingPopupProps {
  isBuffering: boolean;
  hasPlayedOnce: boolean;
  videoId: string;
  isCloudStream: boolean;
  playbackMode: 'direct' | 'hls';
  qualityLabel: string;
  bufferedPct: number;
  onRetry: () => void;
}

function formatCloudMeta(status: StreamStatusInfo | null): string {
  if (!status) return 'Connecting to Google Drive...';
  const parts: string[] = [];
  if (status.speed_mbs > 0) {
    parts.push(`${status.speed_mbs.toFixed(1)} MB/s`);
  } else if (status.speed_bytes_sec > 0) {
    parts.push(`${formatBytes(status.speed_bytes_sec)}/s`);
  }
  if (status.cached_bytes > 0) {
    parts.push(`${formatBytes(status.cached_bytes)} cached`);
  }
  if (status.active_workers > 1) {
    parts.push(`${status.active_workers} streams`);
  }
  return parts.length > 0 ? parts.join(' · ') : 'Connecting to Google Drive...';
}

export const PlayerBufferingPopup: React.FC<PlayerBufferingPopupProps> = ({
  isBuffering,
  hasPlayedOnce,
  videoId,
  isCloudStream,
  playbackMode,
  qualityLabel,
  bufferedPct,
  onRetry,
}) => {
  const [visible, setVisible] = useState(false);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [streamStatus, setStreamStatus] = useState<StreamStatusInfo | null>(null);

  useEffect(() => {
    if (!isBuffering) {
      setVisible(false);
      setElapsedSec(0);
      setStreamStatus(null);
      return;
    }
    if (!hasPlayedOnce) {
      setVisible(true);
      return;
    }
    const timer = window.setTimeout(() => setVisible(true), 250);
    return () => window.clearTimeout(timer);
  }, [isBuffering, hasPlayedOnce]);

  useEffect(() => {
    if (!isBuffering) return;
    const interval = window.setInterval(() => {
      setElapsedSec((prev) => prev + 1);
    }, 1000);
    return () => window.clearInterval(interval);
  }, [isBuffering]);

  useEffect(() => {
    if (!isBuffering || !isCloudStream || !videoId) return;
    let cancelled = false;
    let timeoutId: number | null = null;

    const poll = async () => {
      try {
        const res = await api.getStreamStatus(videoId);
        if (!cancelled) setStreamStatus(res);
      } catch {
        // ignore transient telemetry failure
      } finally {
        if (!cancelled) {
          timeoutId = window.setTimeout(poll, 1200);
        }
      }
    };

    poll();
    return () => {
      cancelled = true;
      if (timeoutId !== null) window.clearTimeout(timeoutId);
    };
  }, [isBuffering, isCloudStream, videoId]);

  if (!isBuffering || !visible) return null;

  const isHls = playbackMode === 'hls';
  const clampedBufPct = Math.max(0, Math.min(100, Math.round(bufferedPct || 0)));
  const cloudCachedPct =
    streamStatus && streamStatus.total_bytes > 0 && streamStatus.cached_bytes > 0
      ? Math.max(8, Math.min(100, Math.round((streamStatus.cached_bytes / streamStatus.total_bytes) * 100)))
      : 0;
  const barWidthPct = isCloudStream && !hasPlayedOnce && cloudCachedPct > 0 ? cloudCachedPct : clampedBufPct;

  const accentBarClass = isCloudStream
    ? 'from-transparent via-violet-400/70 to-transparent'
    : isHls
    ? 'from-transparent via-sky-400/70 to-transparent'
    : 'from-transparent via-white/50 to-transparent';

  const ringBorderClass = isCloudStream
    ? 'border-t-violet-400 border-r-violet-400/40'
    : isHls
    ? 'border-t-sky-400 border-r-sky-400/40'
    : 'border-t-white border-r-white/40';

  const fillBarClass = isCloudStream
    ? 'bg-gradient-to-r from-violet-500 to-fuchsia-400'
    : isHls
    ? 'bg-gradient-to-r from-sky-500 to-indigo-400'
    : 'bg-white';

  const badgeClass = isCloudStream
    ? 'bg-violet-500/15 text-violet-200 border-violet-400/30'
    : isHls
    ? 'bg-sky-500/15 text-sky-200 border-sky-400/30'
    : 'bg-white/10 text-neutral-200 border-white/15';

  const title = isCloudStream
    ? hasPlayedOnce
      ? 'Buffering from Drive'
      : 'Fetching from Drive'
    : isHls
    ? hasPlayedOnce
      ? 'Buffering Stream'
      : 'Starting Adaptive Stream'
    : hasPlayedOnce
    ? 'Buffering'
    : 'Loading Video';

  const badgeText = isCloudStream
    ? 'DRIVE'
    : isHls
    ? `HLS · ${(qualityLabel || 'auto').toUpperCase()}`
    : clampedBufPct > 0
    ? `${clampedBufPct}%`
    : '';

  const subtitle = isCloudStream
    ? formatCloudMeta(streamStatus)
    : isHls
    ? clampedBufPct > 0
      ? `${clampedBufPct}% buffered`
      : elapsedSec >= 3
      ? 'Transcoding video & audio...'
      : 'Preparing adaptive segments...'
    : clampedBufPct > 0
    ? `${clampedBufPct}% buffered`
    : 'Preparing playback...';

  return (
    <div
      role="status"
      aria-live="polite"
      className="pointer-events-none absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 z-20 px-4 w-full max-w-[330px]"
    >
      <div className="dc-buffer-card relative overflow-hidden rounded-2xl bg-[#141210]/[0.90] backdrop-blur-2xl border border-amber-400/20 px-4 py-3.5 shadow-[0_24px_60px_-15px_rgba(0,0,0,0.85)]">
        <div className={`absolute top-0 inset-x-0 h-[1px] bg-gradient-to-r ${accentBarClass}`} />

        <div className="flex items-center gap-3">
          <div className="relative w-9 h-9 shrink-0 flex items-center justify-center">
            <div className="absolute inset-0 rounded-full border-2 border-white/15" />
            <div className={`absolute inset-0 rounded-full border-2 border-transparent ${ringBorderClass} animate-spin`} />
            {isCloudStream ? (
              <Cloud className="w-3.5 h-3.5 text-violet-300" />
            ) : isHls ? (
              <Layers className="w-3.5 h-3.5 text-sky-300" />
            ) : (
              <span className="w-1.5 h-1.5 rounded-full bg-white/90" />
            )}
          </div>

          <div className="min-w-0 flex-1 space-y-1">
            <div className="flex items-center justify-between gap-2">
              <p className="text-[13px] font-semibold text-white truncate tracking-tight">{title}</p>
              {badgeText && (
                <span className={`shrink-0 px-1.5 py-0.5 rounded-md border text-[9.5px] font-mono font-semibold uppercase tracking-wider ${badgeClass}`}>
                  {badgeText}
                </span>
              )}
            </div>
            <p className="text-[11px] font-mono text-neutral-300 truncate">{subtitle}</p>
          </div>
        </div>

        <div className="mt-3 h-1 rounded-full bg-white/10 overflow-hidden relative">
          {barWidthPct > 0 && (
            <div
              className={`absolute inset-y-0 left-0 rounded-full transition-all duration-300 ${fillBarClass}`}
              style={{ width: `${barWidthPct}%` }}
            />
          )}
          <div className="dc-buffer-shimmer absolute inset-y-0 w-1/2 rounded-full bg-gradient-to-r from-transparent via-white/35 to-transparent" />
        </div>

        {elapsedSec >= 6 && (
          <div className="pointer-events-auto border-t border-white/10 pt-2.5 mt-2.5 flex items-center justify-between gap-3">
            <span className="text-[11px] text-neutral-400">Taking longer than usual</span>
            <button
              type="button"
              onClick={onRetry}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white/10 hover:bg-white/20 text-[11px] font-semibold text-white border border-white/15 transition"
            >
              <RotateCw className="w-3 h-3" />
              <span>Retry</span>
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
