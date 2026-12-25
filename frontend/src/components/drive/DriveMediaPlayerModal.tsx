import React, { useEffect, useRef, useState } from 'react';
import {
  Activity,
  Captions,
  Download,
  Gauge,
  HardDriveDownload,
  Loader2,
  Lock,
  RotateCcw,
  X,
} from 'lucide-react';
import { api } from '../../api/client';
import { formatBytes, formatDuration } from '../../utils/format';
import { GeneratedSubtitleTrack, GenerateSubtitlesModal } from '../GenerateSubtitlesModal';
import {
  DriveBrowserItem,
  DriveStreamTelemetry,
  isDriveAudio,
  isDriveImage,
  isDriveVideo,
} from './driveTypes';

interface DriveMediaPlayerModalProps {
  accountId: string;
  item: DriveBrowserItem | null;
  canVault?: boolean;
  onImportToServer?: (item: DriveBrowserItem, isHidden?: boolean) => void;
  onClose: () => void;
}

const SPEED_OPTIONS = [0.75, 1, 1.25, 1.5, 2];

export const DriveMediaPlayerModal: React.FC<DriveMediaPlayerModalProps> = ({
  accountId,
  item,
  canVault = false,
  onImportToServer,
  onClose,
}) => {
  const [urls, setUrls] = useState<{
    stream_url: string;
    download_url: string;
    thumbnail_url: string;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [telemetry, setTelemetry] = useState<DriveStreamTelemetry | null>(null);
  const [resumePos, setResumePos] = useState<number>(0);
  const [resumedBanner, setResumedBanner] = useState<string | null>(null);
  const [speed, setSpeed] = useState<number>(1);
  const [subTracks, setSubTracks] = useState<GeneratedSubtitleTrack[]>([]);
  const [activeSubId, setActiveSubId] = useState<string>('');
  const [subModalOpen, setSubModalOpen] = useState(false);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const lastSavedRef = useRef<number>(0);
  const bannerTimerRef = useRef<number | null>(null);

  const progressItemId = item ? `drive:${accountId}:${item.id}` : '';
  const isVid = item ? isDriveVideo(item) : false;
  const isImg = item ? isDriveImage(item) : false;
  const isAud = item ? isDriveAudio(item) : false;

  useEffect(() => {
    if (bannerTimerRef.current !== null) {
      window.clearTimeout(bannerTimerRef.current);
      bannerTimerRef.current = null;
    }
    if (!item || !accountId) {
      setUrls(null);
      setError(null);
      setTelemetry(null);
      setResumePos(0);
      setResumedBanner(null);
      setSpeed(1);
      setSubTracks([]);
      setActiveSubId('');
      setSubModalOpen(false);
      return;
    }
    let alive = true;
    setUrls(null);
    setError(null);
    setTelemetry(null);
    setResumePos(0);
    setResumedBanner(null);
    setSubTracks([]);
    setActiveSubId('');
    setSubModalOpen(false);
    lastSavedRef.current = 0;

    // Parallel: prewarm head+EOF blocks in RAM + fetch signed URLs + look up saved resume position
    if (isDriveVideo(item)) {
      api.prewarmDriveFile(accountId, item.id).catch(() => {});
      api
        .listSubtitles('drive', item.id)
        .then((res) => {
          if (!alive) return;
          const list = res.tracks || [];
          setSubTracks(list);
          setActiveSubId(list[0]?.track_id || '');
        })
        .catch(() => {
          if (alive) {
            setSubTracks([]);
            setActiveSubId('');
          }
        });
      api
        .getContinueWatching()
        .then((cw) => {
          if (!alive) return;
          const hit = (cw || []).find((c) => c.item_id === `drive:${accountId}:${item.id}`);
          if (hit && Number(hit.position_seconds || 0) > 8) {
            setResumePos(Number(hit.position_seconds));
          }
        })
        .catch(() => {});
    }

    api
      .getDriveFileSignedUrls(accountId, item.id)
      .then((res) => {
        if (alive) setUrls(res);
      })
      .catch((err) => {
        if (alive) setError(err instanceof Error ? err.message : 'Unable to prepare Drive stream');
      });

    return () => {
      alive = false;
      if (bannerTimerRef.current !== null) {
        window.clearTimeout(bannerTimerRef.current);
        bannerTimerRef.current = null;
      }
    };
  }, [accountId, item]);

  // Explicitly sync dynamic <track> visibility mode when activeSubId changes
  useEffect(() => {
    const v = videoRef.current;
    if (!v || !v.textTracks) return;
    for (let i = 0; i < v.textTracks.length; i += 1) {
      v.textTracks[i].mode = activeSubId && i === v.textTracks.length - 1 ? 'showing' : 'hidden';
    }
  }, [activeSubId, subTracks, urls?.stream_url]);

  // Live buffer/speed/RAM-cache telemetry polling while streaming video
  useEffect(() => {
    if (!item || !accountId || !urls || !isVid) return;
    let alive = true;
    const poll = () => {
      api
        .getDriveFileTelemetry(accountId, item.id)
        .then((t) => {
          if (alive) setTelemetry(t);
        })
        .catch(() => {});
    };
    poll();
    const id = window.setInterval(poll, 1400);
    return () => {
      alive = false;
      window.clearInterval(id);
    };
  }, [accountId, item, urls, isVid]);

  // Keyboard shortcuts for cinema-grade playback
  useEffect(() => {
    if (!item) return;
    const onKey = (e: KeyboardEvent) => {
      if (subModalOpen) {
        if (e.key === 'Escape') {
          e.stopPropagation();
          setSubModalOpen(false);
        }
        return;
      }
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT')) {
        return;
      }
      if (e.key === 'Escape') {
        handleClose();
        return;
      }
      const v = videoRef.current;
      if (!v) return;
      if (e.key === ' ' || e.key.toLowerCase() === 'k') {
        e.preventDefault();
        if (v.paused) v.play().catch(() => {});
        else v.pause();
      } else if (e.key === 'ArrowRight' || e.key.toLowerCase() === 'l') {
        e.preventDefault();
        v.currentTime = Math.min(v.duration || v.currentTime + 10, v.currentTime + 10);
      } else if (e.key === 'ArrowLeft' || e.key.toLowerCase() === 'j') {
        e.preventDefault();
        v.currentTime = Math.max(0, v.currentTime - 10);
      } else if (e.key.toLowerCase() === 'm') {
        v.muted = !v.muted;
      } else if (e.key.toLowerCase() === 'f') {
        if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
        else v.requestFullscreen?.().catch(() => {});
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [item, subModalOpen, onClose]);

  const persistProgress = (force = false, keepalive = false) => {
    const v = videoRef.current;
    if (!v || !item || !isVid || !progressItemId) return;
    const pos = Math.floor(v.currentTime || 0);
    const dur = Math.floor(v.duration || (item.duration_ms ? item.duration_ms / 1000 : 0) || 0);
    if (pos < 5) return;
    if (!force && Math.abs(pos - lastSavedRef.current) < 6) return;
    lastSavedRef.current = pos;
    api
      .saveContinueWatching(
        {
          item_id: progressItemId,
          title: item.name,
          position_seconds: pos,
          duration_seconds: dur,
          poster_url: item.thumbnail_url || undefined,
          source_type: 'drive',
        },
        { keepalive }
      )
      .catch(() => {});
  };

  const handleClose = () => {
    persistProgress(true, true);
    onClose();
  };

  const cycleSpeed = () => {
    const next = SPEED_OPTIONS[(SPEED_OPTIONS.indexOf(speed) + 1) % SPEED_OPTIONS.length];
    setSpeed(next);
    if (videoRef.current) videoRef.current.playbackRate = next;
  };

  if (!item) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={item.name}
      className="dc-theater-player dc-on-dark fixed inset-0 z-[85] bg-black/92 backdrop-blur-md flex flex-col"
      onClick={(e) => {
        if (e.target === e.currentTarget) handleClose();
      }}
    >
      <div className="px-4 sm:px-6 h-14 border-b border-white/10 bg-[#090a0b]/95 flex items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2 min-w-0">
            <h2 className="text-sm font-bold text-white truncate">{item.name}</h2>
            {isVid && telemetry && (telemetry.cached_bytes > 0 || telemetry.speed_mbs > 0) && (
              <span className="hidden md:inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-sky-400/15 border border-white/18 text-[10px] font-mono text-sky-200 shrink-0">
                <Activity className="w-3 h-3 text-sky-300" />
                <span>
                  {telemetry.speed_mbs > 0 ? `${telemetry.speed_mbs.toFixed(1)} MB/s` : 'Cached'}
                  {telemetry.cached_bytes > 0 ? ` · ${formatBytes(telemetry.cached_bytes)} RAM` : ''}
                  {telemetry.active_workers > 0 ? ` · ${telemetry.active_workers}x` : ''}
                </span>
              </span>
            )}
          </div>
          <p className="text-[11px] font-mono text-zinc-400 truncate">
            {formatBytes(item.size)} · {item.mime_type}
            {item.width && item.height ? ` · ${item.width}×${item.height}` : ''}
            {item.account_email ? ` · ${item.account_email}` : ''}
          </p>
        </div>
        <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
          {isVid && (
            <button
              type="button"
              onClick={() => setSubModalOpen(true)}
              title="Generate or manage GPU subtitles"
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border text-xs font-semibold transition ${
                activeSubId
                  ? 'bg-sky-400/18 border-white/25 text-sky-200'
                  : 'bg-white/10 hover:bg-white/15 border-white/15 text-white'
              }`}
            >
              <Captions className="w-3.5 h-3.5 text-sky-300" />
              <span className="hidden sm:inline">{subTracks.length > 0 ? `CC (${subTracks.length})` : 'Subtitles'}</span>
            </button>
          )}
          {isVid && subTracks.length > 0 && (
            <select
              value={activeSubId}
              onChange={(e) => setActiveSubId(e.target.value)}
              aria-label="Select subtitle track"
              className="hidden md:block px-2 py-1.5 rounded-xl bg-white/10 border border-white/15 text-[11px] font-mono text-white focus:outline-none"
            >
              <option value="" className="bg-[#121416]">CC Off</option>
              {subTracks.map((tr) => (
                <option key={tr.track_id} value={tr.track_id} className="bg-[#121416]">
                  {tr.label}
                </option>
              ))}
            </select>
          )}
          {isVid && (
            <button
              type="button"
              onClick={cycleSpeed}
              title="Change playback speed"
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-white/10 hover:bg-white/15 border border-white/15 text-xs font-mono font-bold text-sky-200 transition"
            >
              <Gauge className="w-3.5 h-3.5 text-sky-300" />
              <span>{speed}×</span>
            </button>
          )}
          {isVid && onImportToServer && (
            <button
              type="button"
              onClick={() => onImportToServer(item, false)}
              title="Save to Lumio Server Library"
              className="hidden sm:inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white/10 hover:bg-white/15 border border-white/15 text-xs font-semibold text-white transition"
            >
              <HardDriveDownload className="w-3.5 h-3.5 text-sky-300" />
              <span>Save to Server</span>
            </button>
          )}
          {isVid && canVault && onImportToServer && (
            <button
              type="button"
              onClick={() => onImportToServer(item, true)}
              title="Save to Private Vault"
              className="hidden md:inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-violet-500/20 hover:bg-violet-500/30 border border-violet-400/35 text-xs font-semibold text-violet-200 transition"
            >
              <Lock className="w-3.5 h-3.5" />
              <span>Vault</span>
            </button>
          )}
          {urls?.download_url && (
            <a
              href={urls.download_url}
              download={item.name}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white/10 hover:bg-white/15 border border-white/15 text-xs font-semibold text-white transition"
            >
              <Download className="w-3.5 h-3.5 text-sky-300" />
              <span className="hidden sm:inline">Download</span>
            </a>
          )}
          <button
            type="button"
            onClick={handleClose}
            aria-label="Close Drive player"
            className="p-2 rounded-xl bg-white/10 hover:bg-white/15 text-white transition"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      <div className="relative flex-1 flex items-center justify-center p-4 overflow-hidden">
        {resumedBanner && (
          <div className="absolute top-6 left-1/2 -translate-x-1/2 z-20 inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-[#121416]/95 border border-white/22 text-xs text-sky-200 shadow-xl">
            <span>{resumedBanner}</span>
            <button
              type="button"
              onClick={() => {
                if (videoRef.current) videoRef.current.currentTime = 0;
                setResumedBanner(null);
              }}
              className="inline-flex items-center gap-1 text-[11px] font-bold text-white hover:underline"
            >
              <RotateCcw className="w-3 h-3" />
              <span>Restart</span>
            </button>
          </div>
        )}

        {error ? (
          <div className="max-w-md rounded-2xl border border-rose-500/30 bg-rose-500/10 p-6 text-center space-y-2">
            <p className="text-sm font-semibold text-white">Playback Error</p>
            <p className="text-xs text-rose-200">{error}</p>
          </div>
        ) : !urls ? (
          <div className="flex items-center gap-2.5 text-xs font-mono text-zinc-300">
            <Loader2 className="w-5 h-5 animate-spin text-sky-300" />
            <span>Prewarming Google Drive stream (4× parallel prefetch)...</span>
          </div>
        ) : isVid ? (
          <video
            ref={videoRef}
            key={urls.stream_url}
            src={urls.stream_url}
            poster={item.thumbnail_url || urls.thumbnail_url}
            controls
            autoPlay
            playsInline
            onLoadedMetadata={(e) => {
              const v = e.currentTarget;
              v.playbackRate = speed;
              if (resumePos > 8 && (!v.duration || resumePos < v.duration - 15)) {
                v.currentTime = resumePos;
                setResumedBanner(`Resumed at ${formatDuration(resumePos)}`);
                if (bannerTimerRef.current !== null) window.clearTimeout(bannerTimerRef.current);
                bannerTimerRef.current = window.setTimeout(() => {
                  bannerTimerRef.current = null;
                  setResumedBanner(null);
                }, 5000);
              }
            }}
            onTimeUpdate={() => persistProgress(false)}
            onPause={() => persistProgress(true)}
            crossOrigin="use-credentials"
            className="max-w-full max-h-[calc(100vh-5.5rem)] rounded-2xl bg-black shadow-2xl border border-white/10"
          >
            {activeSubId && subTracks.find((t) => t.track_id === activeSubId)?.vtt_url && (
              <track
                key={activeSubId}
                kind="subtitles"
                label={subTracks.find((t) => t.track_id === activeSubId)?.label || 'Subtitles'}
                src={subTracks.find((t) => t.track_id === activeSubId)?.vtt_url}
                default
              />
            )}
          </video>
        ) : isImg ? (
          <img
            src={urls.stream_url}
            alt={item.name}
            className="max-w-full max-h-[calc(100vh-5.5rem)] object-contain rounded-2xl shadow-2xl"
          />
        ) : isAud ? (
          <div className="w-full max-w-md rounded-2xl bg-[#121416] border border-white/15 p-6 space-y-4 text-center">
            <p className="text-sm font-bold text-white truncate">{item.name}</p>
            <audio src={urls.stream_url} controls autoPlay className="w-full" />
          </div>
        ) : (
          <div className="max-w-md rounded-2xl bg-[#121416] border border-white/15 p-6 text-center space-y-3">
            <p className="text-sm font-semibold text-white">Preview not available for this file type</p>
            <a
              href={urls.download_url}
              download={item.name}
              className="btn-accent inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-semibold"
            >
              <Download className="w-4 h-4" />
              <span>Download File</span>
            </a>
          </div>
        )}
      </div>

      <GenerateSubtitlesModal
        isOpen={subModalOpen}
        sourceType="drive"
        sourceId={item.id}
        accountId={accountId}
        title={item.name}
        onClose={() => setSubModalOpen(false)}
        onTrackReady={(next) => {
          setSubTracks(next);
          if (next.length > 0 && !activeSubId) setActiveSubId(next[0].track_id);
        }}
      />
    </div>
  );
};
