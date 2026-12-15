import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  Download,
  Maximize2,
  Play,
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
  suspended?: boolean;
  onPlay: (video: VideoItem) => void;
  onDownloadDevice: (video: VideoItem) => void;
  onDelete: (videoId: string, title: string) => void;
}

export const VaultReelsView: React.FC<VaultViewProps> = ({
  videos,
  suspended = false,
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
  const [paused, setPaused] = useState(false);
  const [progressPct, setProgressPct] = useState(0);
  const reelVideoRef = useRef<HTMLVideoElement>(null);
  const touchStartYRef = useRef<number | null>(null);
  const suspendedRef = useRef(suspended);
  suspendedRef.current = suspended;

  useEffect(() => {
    setIndex((i) => (playable.length === 0 ? 0 : Math.min(i, playable.length - 1)));
  }, [playable.length]);

  const safeIdx = playable.length > 0 ? Math.min(index, playable.length - 1) : 0;
  const current = playable[safeIdx];

  useEffect(() => {
    setPaused(false);
    setProgressPct(0);
  }, [current?.video_id]);

  useEffect(() => {
    const vid = reelVideoRef.current;
    if (!vid) return;
    if (suspended || paused) {
      vid.pause();
    } else {
      vid.play().catch(() => {});
    }
  }, [suspended, paused, current?.video_id]);

  useEffect(() => {
    if (suspended) return;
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
  }, [playable.length, suspended]);

  useEffect(() => {
    if (suspended || !loungeMode || playable.length <= 1) return;
    const timer = window.setInterval(() => {
      setIndex((cur) => {
        const next = Math.floor(Math.random() * playable.length);
        return next === cur ? (cur + 1) % playable.length : next;
      });
    }, 15_000);
    return () => window.clearInterval(timer);
  }, [suspended, loungeMode, playable.length]);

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

      <div
        onTouchStart={(e) => {
          touchStartYRef.current = e.touches[0]?.clientY ?? null;
        }}
        onTouchEnd={(e) => {
          if (touchStartYRef.current == null || playable.length <= 1) return;
          const endY = e.changedTouches[0]?.clientY ?? touchStartYRef.current;
          const deltaY = touchStartYRef.current - endY;
          touchStartYRef.current = null;
          if (Math.abs(deltaY) < 48) return;
          if (deltaY > 0) {
            setIndex((i) => (i + 1) % playable.length);
          } else {
            setIndex((i) => (i - 1 + playable.length) % playable.length);
          }
        }}
        className="dc-theater-player relative rounded-2xl overflow-hidden bg-black border border-white/15 aspect-[9/14] max-h-[75vh] mx-auto flex items-center justify-center shadow-2xl"
      >
        <video
          ref={reelVideoRef}
          key={current.video_id}
          src={buildAuthStreamUrl(current.video_id)}
          poster={current.poster_url || undefined}
          autoPlay={!suspended}
          loop
          playsInline
          muted={muted}
          controls={false}
          onPlay={() => setPaused(false)}
          onPause={() => {
            if (!suspendedRef.current) setPaused(true);
          }}
          onTimeUpdate={(e) => {
            const vid = e.currentTarget;
            if (vid.duration && !Number.isNaN(vid.duration)) {
              setProgressPct(Math.min(100, (vid.currentTime / vid.duration) * 100));
            }
          }}
          onClick={(e) => {
            const vid = e.currentTarget;
            if (vid.paused) vid.play().catch(() => {});
            else vid.pause();
          }}
          className="w-full h-full object-contain cursor-pointer"
        />

        {paused && !suspended && (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
            <div className="w-12 h-12 rounded-full bg-black/70 border border-white/25 flex items-center justify-center text-white backdrop-blur-sm">
              <Play className="w-5 h-5 fill-current ml-0.5" />
            </div>
          </div>
        )}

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

        <div className="pointer-events-none absolute inset-x-0 bottom-0 h-1 bg-white/15">
          <div className="h-full bg-violet-400 transition-[width] duration-150" style={{ width: `${progressPct}%` }} />
        </div>
      </div>
    </div>
  );
};

export const VaultSplitWallView: React.FC<{
  videos: VideoItem[];
  suspended?: boolean;
  onPlay: (video: VideoItem) => void;
}> = ({ videos, suspended = false, onPlay }) => {
  const playable = useMemo(
    () =>
      videos.filter((v) => {
        const st = String(v.status || '').toUpperCase();
        return st === 'LOCAL_READY' || st === 'READY';
      }),
    [videos]
  );
  const [slotCount, setSlotCount] = useState<2 | 4>(() =>
    typeof window !== 'undefined' && window.innerWidth < 768 ? 2 : 4
  );
  const [slotSeed, setSlotSeed] = useState(0);
  const [activeAudioIdx, setActiveAudioIdx] = useState<number | null>(null);
  const wallRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setSlotSeed((s) => (playable.length === 0 ? 0 : s % playable.length));
  }, [playable.length]);

  useEffect(() => {
    const vids = wallRef.current?.querySelectorAll('video') || [];
    vids.forEach((vid) => {
      if (suspended) {
        vid.pause();
      } else if (vid.paused) {
        vid.play().catch(() => {});
      }
    });
  }, [suspended, slotSeed, slotCount, playable.length]);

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
          onClick={() =>
            setSlotSeed((s) => {
              if (playable.length <= 1) return 0;
              const step =
                playable.length <= slotCount
                  ? 1
                  : Math.max(1, Math.min(slotCount, playable.length - 1));
              return (s + step) % playable.length;
            })
          }
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-semibold text-neutral-200 transition"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          <span>Shuffle Wall</span>
        </button>
      </div>

      <div ref={wallRef} className="grid grid-cols-1 md:grid-cols-2 gap-3">
        {visibleSlots.map((v, idx) => {
          const tileMuted = suspended || activeAudioIdx !== idx;
          return (
            <div
              key={`${v.video_id}-${idx}`}
              className="dc-theater-player relative rounded-2xl overflow-hidden bg-black border border-white/15 aspect-video group"
            >
              <video
                src={buildAuthStreamUrl(v.video_id)}
                poster={v.poster_url || undefined}
                autoPlay={!suspended}
                loop
                muted={tileMuted}
                playsInline
                onClick={(e) => {
                  const vid = e.currentTarget;
                  if (vid.paused) vid.play().catch(() => {});
                  else vid.pause();
                }}
                className="w-full h-full object-cover cursor-pointer"
              />
              <div className="absolute inset-x-0 bottom-0 p-2.5 bg-gradient-to-t from-black/85 to-transparent flex items-center justify-between gap-2 opacity-90 group-hover:opacity-100 transition">
                <span className="text-xs font-semibold text-white truncate">
                  {formatDisplayTitle(v.title)}
                </span>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    aria-label={activeAudioIdx === idx ? 'Mute tile' : 'Unmute tile'}
                    onClick={() => setActiveAudioIdx((cur) => (cur === idx ? null : idx))}
                    className="p-1.5 rounded-lg bg-white/15 hover:bg-white/25 text-white shrink-0"
                  >
                    {activeAudioIdx === idx ? <Volume2 className="w-3 h-3" /> : <VolumeX className="w-3 h-3" />}
                  </button>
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
            </div>
          );
        })}
      </div>
    </div>
  );
};
