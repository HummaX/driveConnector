import React, { useEffect, useMemo, useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  Download,
  Maximize2,
  RefreshCw,
  Shuffle,
  Trash2,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { api, getAuthToken } from '../api/client';
import { VideoItem } from '../types';
import { formatBytes, formatDisplayTitle, formatDuration } from '../utils/format';

export type VaultViewMode = 'grid' | 'reels' | 'wall';

function buildAuthStreamUrl(videoId: string): string {
  const base = api.getStreamUrl(videoId);
  const tok = getAuthToken();
  return tok ? `${base}?token=${encodeURIComponent(tok)}` : base;
}

interface VaultViewProps {
  videos: VideoItem[];
  onPlay: (video: VideoItem) => void;
  onDownloadDevice: (video: VideoItem) => void;
  onDelete: (videoId: string, title: string) => void;
}

export const VaultReelsView: React.FC<VaultViewProps> = ({
  videos,
  onPlay,
  onDownloadDevice,
  onDelete,
}) => {
  const playable = useMemo(
    () =>
      videos.filter((v) => {
        const st = String(v.status || '').toUpperCase();
        return st === 'LOCAL_READY' || st === 'READY' || st === 'REMOTE_ONLY';
      }),
    [videos]
  );
  const [index, setIndex] = useState(0);
  const [muted, setMuted] = useState(true);
  const [loungeMode, setLoungeMode] = useState(false);

  const safeIdx = playable.length > 0 ? Math.min(index, playable.length - 1) : 0;
  const current = playable[safeIdx];

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (document.activeElement?.tagName || '').toUpperCase();
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;
      if (e.key === 'ArrowDown' || e.key === 'j') {
        e.preventDefault();
        setIndex((i) => (playable.length ? (i + 1) % playable.length : 0));
      } else if (e.key === 'ArrowUp' || e.key === 'k') {
        e.preventDefault();
        setIndex((i) => (playable.length ? (i - 1 + playable.length) % playable.length : 0));
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [playable.length]);

  useEffect(() => {
    if (!loungeMode || playable.length <= 1) return;
    const timer = window.setInterval(() => {
      setIndex((cur) => {
        const next = Math.floor(Math.random() * playable.length);
        return next === cur ? (cur + 1) % playable.length : next;
      });
    }, 15_000);
    return () => window.clearInterval(timer);
  }, [loungeMode, playable.length]);

  if (!current) {
    return (
      <div className="rounded-2xl border border-white/10 bg-white/[0.02] p-10 text-center text-sm text-neutral-400">
        No playable vault items for Reels view yet.
      </div>
    );
  }

  const title = formatDisplayTitle(current.title);

  return (
    <div className="max-w-xl mx-auto space-y-3">
      <div className="flex items-center justify-between gap-2 text-xs">
        <span className="text-neutral-400 font-medium">
          Clip {safeIdx + 1} of {playable.length}
        </span>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setLoungeMode((v) => !v)}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border text-xs font-semibold transition ${
              loungeMode
                ? 'bg-violet-500/20 border-violet-400/50 text-violet-200'
                : 'bg-white/5 border-white/10 text-neutral-300 hover:bg-white/10'
            }`}
          >
            <Shuffle className="w-3.5 h-3.5" />
            <span>{loungeMode ? 'Lounge ON (15s)' : 'Auto-Shuffle Lounge'}</span>
          </button>
          <button
            type="button"
            onClick={() => setMuted((m) => !m)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-semibold text-neutral-200 transition"
          >
            {muted ? <VolumeX className="w-3.5 h-3.5 text-rose-300" /> : <Volume2 className="w-3.5 h-3.5" />}
            <span>{muted ? 'Muted' : 'Sound'}</span>
          </button>
        </div>
      </div>

      <div className="relative rounded-2xl overflow-hidden bg-black border border-white/15 aspect-[9/14] max-h-[75vh] mx-auto flex items-center justify-center shadow-2xl">
        <video
          key={current.video_id}
          src={buildAuthStreamUrl(current.video_id)}
          poster={current.poster_url || undefined}
          autoPlay
          loop
          playsInline
          muted={muted}
          controls={false}
          onClick={(e) => {
            const vid = e.currentTarget;
            if (vid.paused) vid.play().catch(() => {});
            else vid.pause();
          }}
          className="w-full h-full object-contain cursor-pointer"
        />

        <div className="absolute right-3 top-1/2 -translate-y-1/2 flex flex-col gap-2">
          <button
            type="button"
            aria-label="Previous clip"
            onClick={() => setIndex((i) => (i - 1 + playable.length) % playable.length)}
            className="p-2.5 rounded-full bg-black/65 hover:bg-black/90 border border-white/15 text-white transition"
          >
            <ChevronUp className="w-4 h-4" />
          </button>
          <button
            type="button"
            aria-label="Next clip"
            onClick={() => setIndex((i) => (i + 1) % playable.length)}
            className="p-2.5 rounded-full bg-black/65 hover:bg-black/90 border border-white/15 text-white transition"
          >
            <ChevronDown className="w-4 h-4" />
          </button>
        </div>

        <div className="absolute inset-x-0 bottom-0 p-4 bg-gradient-to-t from-black/90 via-black/45 to-transparent flex items-end justify-between gap-3">
          <div className="min-w-0">
            <p className="text-sm font-bold text-white truncate">{title}</p>
            <p className="text-[11px] text-neutral-300">
              {[
                current.resolution_tag,
                formatDuration(current.duration_seconds),
                formatBytes(current.file_size_bytes),
              ]
                .filter(Boolean)
                .join(' · ')}
            </p>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => onPlay(current)}
              title="Open full player"
              className="p-2 rounded-xl bg-white/15 hover:bg-white/25 text-white transition"
            >
              <Maximize2 className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => onDownloadDevice(current)}
              title="Download"
              className="p-2 rounded-xl bg-white/15 hover:bg-white/25 text-white transition"
            >
              <Download className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => onDelete(current.video_id, title)}
              title="Delete"
              className="p-2 rounded-xl bg-rose-500/20 hover:bg-rose-500/35 text-rose-200 transition"
            >
              <Trash2 className="w-4 h-4" />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

export const VaultSplitWallView: React.FC<{
  videos: VideoItem[];
  onPlay: (video: VideoItem) => void;
}> = ({ videos, onPlay }) => {
  const playable = useMemo(
    () =>
      videos.filter((v) => {
        const st = String(v.status || '').toUpperCase();
        return st === 'LOCAL_READY' || st === 'READY';
      }),
    [videos]
  );
  const [slotCount, setSlotCount] = useState<2 | 4>(4);
  const [slotSeed, setSlotSeed] = useState(0);

  const visibleSlots = useMemo(() => {
    if (playable.length === 0) return [];
    const count = Math.min(slotCount, playable.length);
    const picked: VideoItem[] = [];
    for (let i = 0; i < count; i++) {
      picked.push(playable[(slotSeed + i) % playable.length]);
    }
    return picked;
  }, [playable, slotCount, slotSeed]);

  if (playable.length === 0) {
    return (
      <div className="rounded-2xl border border-white/10 bg-white/[0.02] p-10 text-center text-sm text-neutral-400">
        Split Wall requires downloaded/ready Vault videos.
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-xs">
          <button
            type="button"
            onClick={() => setSlotCount(2)}
            className={`px-3 py-1.5 rounded-xl border font-semibold transition ${
              slotCount === 2
                ? 'bg-violet-500/25 border-violet-400/50 text-white'
                : 'bg-white/5 border-white/10 text-neutral-400 hover:text-white'
            }`}
          >
            2-Up Split
          </button>
          <button
            type="button"
            onClick={() => setSlotCount(4)}
            className={`px-3 py-1.5 rounded-xl border font-semibold transition ${
              slotCount === 4
                ? 'bg-violet-500/25 border-violet-400/50 text-white'
                : 'bg-white/5 border-white/10 text-neutral-400 hover:text-white'
            }`}
          >
            2×2 Wall
          </button>
        </div>

        <button
          type="button"
          onClick={() => setSlotSeed((s) => s + Math.max(1, Math.min(slotCount, playable.length)))}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-semibold text-neutral-200 transition"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          <span>Shuffle Wall</span>
        </button>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        {visibleSlots.map((v, idx) => (
          <div
            key={`${v.video_id}-${idx}`}
            className="relative rounded-2xl overflow-hidden bg-black border border-white/15 aspect-video group"
          >
            <video
              src={buildAuthStreamUrl(v.video_id)}
              poster={v.poster_url || undefined}
              autoPlay
              loop
              muted
              playsInline
              className="w-full h-full object-cover"
            />
            <div className="absolute inset-x-0 bottom-0 p-2.5 bg-gradient-to-t from-black/85 to-transparent flex items-center justify-between gap-2 opacity-90 group-hover:opacity-100 transition">
              <span className="text-xs font-semibold text-white truncate">
                {formatDisplayTitle(v.title)}
              </span>
              <button
                type="button"
                onClick={() => onPlay(v)}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white/15 hover:bg-white/25 text-[11px] font-bold text-white shrink-0"
              >
                <Maximize2 className="w-3 h-3" />
                <span>Expand</span>
              </button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
};
