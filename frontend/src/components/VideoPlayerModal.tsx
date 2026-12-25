import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Captions } from 'lucide-react';
import { api } from '../api/client';
import { useTransfersState } from '../contexts/TransfersContext';
import { GeneratedSubtitleTrack, GenerateSubtitlesModal } from './GenerateSubtitlesModal';
import { SignedMediaUrls, VideoItem } from '../types';
import { formatDisplayTitle } from '../utils/format';
import { DEFAULT_HLS_QUALITY_OPTIONS } from './player/vttSprites';
import { PlayerProgressSnapshot, useWebPlayerHls } from './player/useWebPlayerHls';
import { useWebPlayerMediaData } from './player/useWebPlayerMediaData';
import { useWebPlayerControls } from './player/useWebPlayerControls';
import { buildWebPlayerVideoEvents } from './player/useWebPlayerVideoEvents';
import { PlayerHeaderBar } from './player/PlayerHeaderBar';
import { PlayerOverlays } from './player/PlayerOverlays';
import { PlayerControlsBar } from './player/PlayerControlsBar';

interface VideoPlayerModalProps {
  video: VideoItem;
  resumeSeconds?: number;
  nextEpisode?: VideoItem | null;
  autoplayNext?: boolean;
  onPlayNext?: (video: VideoItem) => void;
  onClose: () => void;
  onVideoUpdated?: (video: VideoItem) => void;
  onDownloadDevice?: (video: VideoItem) => void;
  onDownloadLocal?: (videoId: string) => void;
  onNotify?: (message: string, type?: 'info' | 'success' | 'error') => void;
}

export const VideoPlayerModal: React.FC<VideoPlayerModalProps> = ({
  video,
  resumeSeconds = 0,
  nextEpisode = null,
  autoplayNext = true,
  onPlayNext,
  onClose,
  onDownloadDevice,
  onDownloadLocal,
  onNotify,
}) => {
  const [activeVideo, setActiveVideo] = useState<VideoItem>(video);
  const videoRef = useRef<HTMLVideoElement>(null);
  const audioRef = useRef<HTMLAudioElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const seekbarRef = useRef<HTMLDivElement>(null);
  const settingsRef = useRef<HTMLDivElement>(null);

  const [isPlaying, setIsPlaying] = useState(false);
  const [isBuffering, setIsBuffering] = useState(true);
  const [hasPlayedOnce, setHasPlayedOnce] = useState(false);
  const [playbackError, setPlaybackError] = useState<string | null>(null);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(Number(video.duration_seconds || 0));
  const [bufferedPct, setBufferedPct] = useState(0);
  const [volume, setVolume] = useState(1);
  const [isMuted, setIsMuted] = useState(false);
  const [playbackRate, setPlaybackRate] = useState(1);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [hoverPreview, setHoverPreview] = useState<{ sec: number; leftPx: number } | null>(null);
  const [retryNonce, setRetryNonce] = useState(0);
  const [hudVisible, setHudVisible] = useState(true);
  const [skipFeedback, setSkipFeedback] = useState<'left' | 'right' | null>(null);
  const [aiTracks, setAiTracks] = useState<GeneratedSubtitleTrack[]>([]);
  const [activeAiTrackId, setActiveAiTrackId] = useState<string>('');
  const [aiSubModalOpen, setAiSubModalOpen] = useState(false);

  const refreshAiSubtitles = useCallback(
    async (autoActivateNewest = false) => {
      const st = activeVideo.is_hidden ? 'vault' : 'local';
      try {
        const res = await api.listSubtitles(st, activeVideo.video_id);
        const list = res.tracks || [];
        setAiTracks(list);
        if (list.length > 0 && autoActivateNewest) {
          setActiveAiTrackId(list[0].track_id);
        } else if (list.length === 0) {
          setActiveAiTrackId('');
        }
      } catch {
        // ignore lookup failure
      }
    },
    [activeVideo.video_id, activeVideo.is_hidden]
  );

  useEffect(() => {
    let alive = true;
    // Immediately clear previous video's subtitles on episode/video switch
    setAiTracks([]);
    setActiveAiTrackId('');
    setAiSubModalOpen(false);
    const st = activeVideo.is_hidden ? 'vault' : 'local';
    api
      .listSubtitles(st, activeVideo.video_id)
      .then((res) => {
        if (!alive) return;
        const list = res.tracks || [];
        setAiTracks(list);
        if (list.length > 0) setActiveAiTrackId(list[0].track_id);
      })
      .catch(() => {
        if (alive) {
          setAiTracks([]);
          setActiveAiTrackId('');
        }
      });
    return () => {
      alive = false;
    };
  }, [activeVideo.video_id, activeVideo.is_hidden]);

  const { transfers: liveTransfers } = useTransfersState();
  const lastCompletedSubJobRef = useRef<string>('');
  useEffect(() => {
    const completed = liveTransfers.find(
      (t) =>
        t.source === 'SUBTITLE_AI' &&
        (t as any).source_id === activeVideo.video_id &&
        (t.status === 'LOCAL_READY' || t.status === 'READY')
    );
    const jobKey = completed ? `${completed.video_id || completed.id}:${completed.updated_at || ''}` : '';
    if (jobKey && jobKey !== lastCompletedSubJobRef.current) {
      lastCompletedSubJobRef.current = jobKey;
      refreshAiSubtitles(true);
    }
  }, [liveTransfers, activeVideo.video_id, refreshAiSubtitles]);

  const resumeAppliedRef = useRef(false);
  const lastTapRef = useRef<{ time: number; side: 'left' | 'right' | 'center' }>({ time: 0, side: 'center' });
  const tapTimerRef = useRef<number | null>(null);
  const skipFeedbackTimerRef = useRef<number | null>(null);
  const hudTimerRef = useRef<number | null>(null);
  const draggingSeekRef = useRef(false);
  const playStartRef = useRef<number>(Date.now());
  const startupReportedRef = useRef(false);
  const rebufferCountRef = useRef(0);

  const signedUrlsRef = useRef<SignedMediaUrls | null>(null);
  const signedReadyRef = useRef(false);
  const activeAudioTrackRef = useRef<number>(-1);
  const activeVideoRef = useRef<VideoItem>(activeVideo);
  activeVideoRef.current = activeVideo;
  const durationRef = useRef(duration);
  durationRef.current = duration;
  const resumeSecondsRef = useRef(resumeSeconds);
  resumeSecondsRef.current = resumeSeconds;
  const onNotifyRef = useRef(onNotify);
  onNotifyRef.current = onNotify;
  const isMutedRef = useRef(isMuted);
  isMutedRef.current = isMuted;
  const volumeRef = useRef(volume);
  volumeRef.current = volume;
  const playbackRateRef = useRef(playbackRate);
  playbackRateRef.current = playbackRate;

  const progressStateRef = useRef<PlayerProgressSnapshot>({
    videoId: video.video_id,
    title: video.title,
    posterUrl: video.poster_url || null,
    isHidden: Boolean(video.is_hidden),
    pos: 0,
    dur: Number(video.duration_seconds || 0),
  });

  const resetTapTimers = useCallback(() => {
    if (tapTimerRef.current) window.clearTimeout(tapTimerRef.current);
    if (skipFeedbackTimerRef.current) window.clearTimeout(skipFeedbackTimerRef.current);
  }, []);

  const hlsState = useWebPlayerHls({
    videoRef, audioRef, activeVideoRef, activeAudioTrackRef,
    isMutedRef, volumeRef, playbackRateRef, durationRef, resumeAppliedRef,
    progressStateRef, onNotifyRef, setPlaybackError, setIsBuffering,
    setIsPlaying, setCurrentTime, setDuration, setBufferedPct,
  });

  const mediaData = useWebPlayerMediaData({
    video, retryNonce, isPlaying, activeVideo, duration, currentTime, nextEpisode, autoplayNext, onPlayNext,
    videoRef, audioRef, signedUrlsRef, signedReadyRef, activeVideoRef, activeAudioTrackRef,
    playbackModeRef: hlsState.playbackModeRef, selectedQualityRef: hlsState.selectedQualityRef,
    isMutedRef, volumeRef, playbackRateRef, resumeSecondsRef,
    hlsOffsetRef: hlsState.hlsOffsetRef, hlsDurationRef: hlsState.hlsDurationRef,
    hlsFallbackAttemptedRef: hlsState.hlsFallbackAttemptedRef, pendingDirectSeekRef: hlsState.pendingDirectSeekRef,
    resumeAppliedRef, progressStateRef, teardownHls: hlsState.teardownHls, startHlsPlayback: hlsState.startHlsPlayback,
    setPlaybackMode: hlsState.setPlaybackMode, setPlaybackError, setIsPlaying, setIsBuffering, setHasPlayedOnce,
    setCurrentTime, setDuration, setBufferedPct, setHoverPreview, setSkipFeedback,
    setSettingsOpen, setActiveVideo, resetTapTimers,
    setSelectedQuality: hlsState.setSelectedQuality, setHlsQualityOptions: hlsState.setHlsQualityOptions,
  });

  const controls = useWebPlayerControls({
    videoRef, audioRef, containerRef, settingsRef, activeVideo, duration, volume, isMuted, isPlaying,
    settingsOpen, modalBlocked: aiSubModalOpen, activeAudioTrack: mediaData.activeAudioTrack, signedUrls: mediaData.signedUrls,
    activeVideoRef, activeAudioTrackRef, signedUrlsRef, playbackModeRef: hlsState.playbackModeRef,
    selectedQualityRef: hlsState.selectedQualityRef, isMutedRef, volumeRef, playbackRateRef, resumeAppliedRef,
    hlsFallbackAttemptedRef: hlsState.hlsFallbackAttemptedRef, pendingDirectSeekRef: hlsState.pendingDirectSeekRef,
    progressStateRef, tapTimerRef, skipFeedbackTimerRef, hudTimerRef, lastTapRef,
    setHudVisible, setIsFullscreen, setSettingsOpen, setActiveAudioTrack: mediaData.setActiveAudioTrack,
    setSelectedQuality: hlsState.setSelectedQuality, setPlaybackMode: hlsState.setPlaybackMode,
    setPlaybackError, setIsBuffering, setVolume, setIsMuted, setCurrentTime, setSkipFeedback,
    getAbsoluteTime: hlsState.getAbsoluteTime, teardownHls: hlsState.teardownHls,
    startHlsPlayback: hlsState.startHlsPlayback, seekHls: hlsState.seekHls, onClose,
  });

  const effectiveSubVal = useMemo(() => {
    if (mediaData.activeSubVal.startsWith('server:')) return mediaData.activeSubVal;
    if (activeAiTrackId) return `ai:${activeAiTrackId}`;
    return 'off';
  }, [mediaData.activeSubVal, activeAiTrackId]);

  const handleUnifiedSubChange = useCallback(
    (val: string) => {
      if (val === 'off') {
        setActiveAiTrackId('');
        mediaData.setActiveSubVal('off');
      } else if (val.startsWith('ai:')) {
        mediaData.setActiveSubVal('off');
        setActiveAiTrackId(val.slice(3));
      } else {
        setActiveAiTrackId('');
        mediaData.setActiveSubVal(val);
      }
    },
    [mediaData]
  );

  const activeTrackUrl = useMemo(() => {
    if (mediaData.activeSubVal.startsWith('server:')) {
      const idx = mediaData.activeSubVal.split(':')[1];
      return mediaData.signedUrls?.subtitle_urls?.[idx] || api.getSubtitleUrl(activeVideo.video_id, Number(idx));
    }
    if (activeAiTrackId) {
      return aiTracks.find((t) => t.track_id === activeAiTrackId)?.vtt_url || null;
    }
    return null;
  }, [mediaData.activeSubVal, mediaData.signedUrls, activeVideo.video_id, activeAiTrackId, aiTracks]);

  // Explicitly ensure ONLY the selected dynamic HTML5 <track> renders in 'showing' mode (no duplicate native tracks)
  useEffect(() => {
    const vid = videoRef.current;
    if (!vid || !vid.textTracks) return;
    const apply = () => {
      const tracksLen = vid.textTracks.length;
      for (let i = 0; i < tracksLen; i += 1) {
        vid.textTracks[i].mode = activeTrackUrl && i === tracksLen - 1 ? 'showing' : 'disabled';
      }
    };
    apply();
    const t = window.setTimeout(apply, 150);
    return () => window.clearTimeout(t);
  }, [activeTrackUrl]);

  const matchedCue = useMemo(() => {
    if (!hoverPreview || mediaData.spriteCues.length === 0) return null;
    return mediaData.spriteCues.find((c) => hoverPreview.sec >= c.start && hoverPreview.sec < c.end) || null;
  }, [hoverPreview, mediaData.spriteCues]);

  const effectivePct = duration > 0 ? Math.min(100, (currentTime / duration) * 100) : 0;
  const streamUrl = mediaData.signedReady ? mediaData.signedUrls?.stream_url || api.getStreamUrl(activeVideo.video_id) : undefined;
  const directVideoSrc = hlsState.playbackMode === 'direct' ? streamUrl : undefined;
  const startOffset = resumeSeconds > 0 ? resumeSeconds : Number(activeVideo.last_position_seconds || 0);
  const hasNonDefaultTrack = playbackRate !== 1 || mediaData.activeAudioTrack >= 0 || effectiveSubVal !== 'off' || hlsState.selectedQuality !== 'auto' || hlsState.playbackMode === 'hls';
  const activeQualityTag = hlsState.playbackMode === 'hls' ? hlsState.hlsSession?.quality || hlsState.selectedQuality : 'direct';
  const qualityOptionsList = hlsState.hlsQualityOptions.length > 0 ? hlsState.hlsQualityOptions : DEFAULT_HLS_QUALITY_OPTIONS;

  const videoEvents = buildWebPlayerVideoEvents({
    videoRef, audioRef, activeVideo, activeQualityTag, startOffset,
    activeVideoRef, activeAudioTrackRef, signedUrlsRef, signedReadyRef,
    playbackModeRef: hlsState.playbackModeRef, playbackRateRef, durationRef, resumeAppliedRef,
    hlsFallbackAttemptedRef: hlsState.hlsFallbackAttemptedRef, pendingDirectSeekRef: hlsState.pendingDirectSeekRef,
    hlsSeekTimerRef: hlsState.hlsSeekTimerRef, hlsOffsetRef: hlsState.hlsOffsetRef, hlsDurationRef: hlsState.hlsDurationRef,
    progressStateRef, startupReportedRef, rebufferCountRef, playStartRef, onNotifyRef,
    getAbsoluteTime: hlsState.getAbsoluteTime, startHlsPlayback: hlsState.startHlsPlayback,
    syncCompanionAudio: controls.syncCompanionAudio, persistProgress: mediaData.persistProgress,
    setIsBuffering, setIsPlaying, setHasPlayedOnce, setPlaybackError, setCurrentTime, setDuration, setBufferedPct,
  });

  return (
    <div
      ref={containerRef}
      role="dialog"
      aria-modal="true"
      aria-label={`Playing ${formatDisplayTitle(activeVideo.title)}`}
      onMouseMove={controls.wakeHud}
      onTouchStart={controls.wakeHud}
      className="dc-theater-player dc-backdrop fixed inset-0 z-[70] bg-black flex items-center justify-center overflow-hidden select-none"
    >
      <video
        ref={videoRef}
        src={directVideoSrc}
        className="w-full h-full object-contain"
        playsInline
        autoPlay
        preload="auto"
        disablePictureInPicture
        disableRemotePlayback
        onClick={controls.handleViewportTap}
        {...videoEvents}
      >
        {activeTrackUrl && <track key={activeTrackUrl} kind="subtitles" src={activeTrackUrl} default />}
      </video>
      <audio ref={audioRef} className="hidden" preload="none" />
      <PlayerHeaderBar
        activeVideo={activeVideo} hudVisible={hudVisible}
        playbackMode={hlsState.playbackMode} hlsQuality={hlsState.hlsSession?.quality}
        selectedQuality={hlsState.selectedQuality} signedUrls={mediaData.signedUrls}
        onClose={onClose} onDownloadDevice={onDownloadDevice} onDownloadLocal={onDownloadLocal}
      />
      {hudVisible && (
        <div className="absolute top-16 right-4 z-30 flex items-center gap-1.5">
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              setAiSubModalOpen(true);
            }}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-black/75 hover:bg-black/90 border border-white/22 text-xs font-semibold text-zinc-100 backdrop-blur-md transition"
          >
            <Captions className="w-3.5 h-3.5 text-sky-400" />
            <span>{aiTracks.length > 0 ? `AI CC (${aiTracks.length})` : 'Generate CC'}</span>
          </button>
          {aiTracks.length > 0 && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setActiveAiTrackId((cur) => (cur ? '' : aiTracks[0].track_id));
              }}
              className={`px-2.5 py-1.5 rounded-full text-[11px] font-mono font-bold border backdrop-blur-md transition ${
                activeAiTrackId
                  ? 'bg-white/12 border-white/30 text-zinc-100'
                  : 'bg-black/75 border-white/15 text-zinc-400'
              }`}
            >
              {activeAiTrackId ? 'ON' : 'OFF'}
            </button>
          )}
        </div>
      )}
      <GenerateSubtitlesModal
        isOpen={aiSubModalOpen}
        sourceType={activeVideo.is_hidden ? 'vault' : 'local'}
        sourceId={activeVideo.video_id}
        title={formatDisplayTitle(activeVideo.title)}
        onClose={() => {
          setAiSubModalOpen(false);
          refreshAiSubtitles(false);
        }}
        onTrackReady={(next) => {
          setAiTracks(next);
          if (next.length > 0) {
            mediaData.setActiveSubVal('off');
            setActiveAiTrackId(next[0].track_id);
          } else {
            setActiveAiTrackId('');
          }
        }}
        onNotify={onNotify}
      />
      <PlayerOverlays
        playbackError={playbackError} isBuffering={isBuffering} hasPlayedOnce={hasPlayedOnce}
        videoId={activeVideo.video_id} isCloudStream={activeVideo.status === 'REMOTE_ONLY'}
        playbackMode={hlsState.playbackMode} qualityLabel={activeQualityTag} bufferedPct={bufferedPct}
        skipFeedback={skipFeedback}
        showNextCard={mediaData.showNextCard} nextEpisode={nextEpisode}
        autoplayNext={autoplayNext} nextCountdown={mediaData.nextCountdown}
        onRetry={() => { setPlaybackError(null); setIsBuffering(true); setRetryNonce((n) => n + 1); }}
        onClose={onClose} onPlayNext={onPlayNext} onDismissNext={() => mediaData.setNextDismissed(true)}
      />
      <PlayerControlsBar
        hudVisible={hudVisible} isPlaying={isPlaying} isMuted={isMuted} volume={volume}
        currentTime={currentTime} duration={duration} bufferedPct={bufferedPct} effectivePct={effectivePct}
        hoverPreview={hoverPreview} matchedCue={matchedCue} spriteReady={mediaData.spriteReady}
        seekbarRef={seekbarRef} draggingSeekRef={draggingSeekRef} settingsRef={settingsRef}
        settingsOpen={settingsOpen} hasNonDefaultTrack={hasNonDefaultTrack}
        playbackMode={hlsState.playbackMode} hlsQuality={hlsState.hlsSession?.quality}
        selectedQuality={hlsState.selectedQuality} signedUrls={mediaData.signedUrls}
        activeVideo={activeVideo} aiTracks={aiTracks} qualityOptionsList={qualityOptionsList}
        playbackRate={playbackRate} activeAudioTrack={mediaData.activeAudioTrack}
        activeSubVal={effectiveSubVal} isFullscreen={isFullscreen}
        setHoverPreview={setHoverPreview} setSettingsOpen={setSettingsOpen} seekTo={controls.seekTo}
        onTogglePlayPause={() => { const vid = videoRef.current; if (vid) vid.paused ? vid.play().catch(() => {}) : vid.pause(); }}
        onApplyVolume={controls.applyVolume} onQualityChange={controls.handleQualityChange}
        onPlaybackRateChange={(rate) => {
          setPlaybackRate(rate);
          if (videoRef.current) videoRef.current.playbackRate = rate;
          if (audioRef.current) audioRef.current.playbackRate = rate;
        }}
        onAudioChange={controls.handleAudioChange} onSubChange={handleUnifiedSubChange}
        onToggleFullscreen={controls.toggleFullscreen}
      />
    </div>
  );
};
