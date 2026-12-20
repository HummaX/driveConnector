import { useCallback } from 'react';
import { api } from '../../api/client';
import { PlaybackQualityMode, SignedMediaUrls, VideoItem } from '../../types';
import { PlayerProgressSnapshot } from './useWebPlayerHls';
import { useWebPlayerInput } from './useWebPlayerInput';

interface UseWebPlayerControlsParams {
  videoRef: React.RefObject<HTMLVideoElement | null>;
  audioRef: React.RefObject<HTMLAudioElement | null>;
  containerRef: React.RefObject<HTMLDivElement | null>;
  settingsRef: React.RefObject<HTMLDivElement | null>;
  activeVideo: VideoItem;
  duration: number;
  volume: number;
  isMuted: boolean;
  isPlaying: boolean;
  settingsOpen: boolean;
  activeAudioTrack: number;
  signedUrls: SignedMediaUrls | null;
  activeVideoRef: React.MutableRefObject<VideoItem>;
  activeAudioTrackRef: React.MutableRefObject<number>;
  signedUrlsRef: React.MutableRefObject<SignedMediaUrls | null>;
  playbackModeRef: React.MutableRefObject<'direct' | 'hls'>;
  selectedQualityRef: React.MutableRefObject<PlaybackQualityMode>;
  isMutedRef: React.MutableRefObject<boolean>;
  volumeRef: React.MutableRefObject<number>;
  playbackRateRef: React.MutableRefObject<number>;
  resumeAppliedRef: React.MutableRefObject<boolean>;
  hlsFallbackAttemptedRef: React.MutableRefObject<boolean>;
  pendingDirectSeekRef: React.MutableRefObject<number | null>;
  progressStateRef: React.MutableRefObject<PlayerProgressSnapshot>;
  tapTimerRef: React.MutableRefObject<number | null>;
  skipFeedbackTimerRef: React.MutableRefObject<number | null>;
  hudTimerRef: React.MutableRefObject<number | null>;
  lastTapRef: React.MutableRefObject<{ time: number; side: 'left' | 'right' | 'center' }>;
  setHudVisible: (v: boolean) => void;
  setIsFullscreen: (v: boolean) => void;
  setSettingsOpen: (v: boolean) => void;
  setActiveAudioTrack: (idx: number) => void;
  setSelectedQuality: (q: PlaybackQualityMode) => void;
  setPlaybackMode: (m: 'direct' | 'hls') => void;
  setPlaybackError: (err: string | null) => void;
  setIsBuffering: (v: boolean) => void;
  setVolume: (v: number) => void;
  setIsMuted: (v: boolean) => void;
  setCurrentTime: (v: number) => void;
  setSkipFeedback: (v: 'left' | 'right' | null) => void;
  getAbsoluteTime: () => number;
  teardownHls: (opts?: { keepalive?: boolean; invalidateSeq?: boolean }) => void;
  startHlsPlayback: (opts?: {
    videoItem?: VideoItem;
    quality?: PlaybackQualityMode;
    startSeconds?: number;
    audioTrack?: number;
  }) => Promise<void>;
  seekHls: (sec: number, vid: HTMLVideoElement) => void;
  onClose: () => void;
  onNotify?: (message: string, type?: 'info' | 'success' | 'error') => void;
}

/** Handles web player audio track switching, quality mode changes, volume, seeking, fullscreen, PiP, Cast, and input hooks. */
export function useWebPlayerControls(p: UseWebPlayerControlsParams) {
  const syncCompanionAudio = useCallback(
    (driftThreshold = 0.35) => {
      if (p.playbackModeRef.current === 'hls') return;
      const vid = p.videoRef.current;
      const aud = p.audioRef.current;
      if (!vid || !aud || p.activeAudioTrack < 0 || !aud.src) return;
      aud.playbackRate = vid.playbackRate || 1;
      aud.muted = p.isMuted;
      aud.volume = p.isMuted ? 0 : p.volume;
      if (Math.abs((aud.currentTime || 0) - (vid.currentTime || 0)) > driftThreshold) {
        try {
          aud.currentTime = vid.currentTime || 0;
        } catch {
          // ignore seek before ready
        }
      }
      if (vid.paused) {
        if (!aud.paused) aud.pause();
      } else if (aud.paused) {
        aud.play().catch(() => {});
      }
    },
    [p.playbackModeRef, p.videoRef, p.audioRef, p.activeAudioTrack, p.isMuted, p.volume]
  );

  const handleAudioChange = (trackIndex: number) => {
    p.setActiveAudioTrack(trackIndex);
    p.activeAudioTrackRef.current = trackIndex;
    if (p.playbackModeRef.current === 'hls') {
      p.startHlsPlayback({
        quality: p.selectedQualityRef.current,
        startSeconds: p.getAbsoluteTime(),
        audioTrack: trackIndex,
      });
      return;
    }
    const vid = p.videoRef.current;
    const aud = p.audioRef.current;
    if (!vid || !aud) return;
    if (trackIndex < 0) {
      aud.pause();
      aud.removeAttribute('src');
      aud.load();
      vid.muted = p.isMuted;
      vid.volume = p.isMuted ? 0 : p.volume;
      return;
    }
    vid.muted = true;
    aud.src = p.signedUrls?.audio_urls?.[String(trackIndex)] || api.getAudioUrl(p.activeVideo.video_id, trackIndex);
    aud.currentTime = vid.currentTime || 0;
    aud.playbackRate = vid.playbackRate || 1;
    aud.muted = p.isMuted;
    aud.volume = p.isMuted ? 0 : p.volume;
    if (!vid.paused) aud.play().catch(() => {});
  };

  const handleQualityChange = (nextMode: PlaybackQualityMode) => {
    const curPos = p.getAbsoluteTime();
    p.setSelectedQuality(nextMode);
    p.selectedQualityRef.current = nextMode;
    p.setPlaybackError(null);
    const canDirect =
      nextMode === 'direct' || (nextMode === 'auto' && Boolean(p.signedUrlsRef.current?.direct_play_compatible));
    if (canDirect) {
      if (p.playbackModeRef.current === 'hls') {
        p.teardownHls();
        p.pendingDirectSeekRef.current = curPos > 1 ? curPos : null;
        p.resumeAppliedRef.current = false;
        p.playbackModeRef.current = 'direct';
        p.setPlaybackMode('direct');
        p.setIsBuffering(true);
        const vid = p.videoRef.current;
        const aud = p.audioRef.current;
        const trackIdx = p.activeAudioTrackRef.current;
        if (trackIdx >= 0 && aud && vid) {
          aud.src =
            p.signedUrlsRef.current?.audio_urls?.[String(trackIdx)] ||
            api.getAudioUrl(p.activeVideoRef.current.video_id, trackIdx);
          aud.currentTime = curPos;
          aud.playbackRate = p.playbackRateRef.current;
          aud.muted = p.isMutedRef.current;
          aud.volume = p.isMutedRef.current ? 0 : p.volumeRef.current;
          vid.muted = true;
        } else if (vid) {
          vid.muted = p.isMutedRef.current;
          vid.volume = p.isMutedRef.current ? 0 : p.volumeRef.current;
        }
      }
      return;
    }
    if (p.signedUrlsRef.current?.hls_supported) {
      p.hlsFallbackAttemptedRef.current = true;
      p.startHlsPlayback({ quality: nextMode, startSeconds: curPos, audioTrack: p.activeAudioTrackRef.current });
    }
  };

  const applyVolume = useCallback(
    (nextVol: number, nextMuted: boolean) => {
      p.setVolume(nextVol);
      p.setIsMuted(nextMuted);
      const vid = p.videoRef.current;
      const aud = p.audioRef.current;
      if (vid) {
        vid.muted = p.playbackModeRef.current === 'direct' && p.activeAudioTrack >= 0 ? true : nextMuted;
        vid.volume = nextMuted ? 0 : nextVol;
      }
      if (aud && p.playbackModeRef.current === 'direct' && p.activeAudioTrack >= 0) {
        aud.muted = nextMuted;
        aud.volume = nextMuted ? 0 : nextVol;
      }
    },
    [p.videoRef, p.audioRef, p.playbackModeRef, p.activeAudioTrack, p.setVolume, p.setIsMuted]
  );

  const seekTo = useCallback(
    (sec: number) => {
      const vid = p.videoRef.current;
      if (!vid) return;
      if (p.playbackModeRef.current === 'hls') {
        p.seekHls(sec, vid);
        return;
      }
      const clamped = Math.max(0, Math.min(vid.duration || p.duration || sec, sec));
      vid.currentTime = clamped;
      p.progressStateRef.current.pos = clamped;
      p.setCurrentTime(clamped);
      if (p.audioRef.current && p.activeAudioTrack >= 0) {
        try {
          p.audioRef.current.currentTime = clamped;
        } catch {
          // ignore
        }
      }
    },
    [p.videoRef, p.audioRef, p.playbackModeRef, p.seekHls, p.duration, p.progressStateRef, p.setCurrentTime, p.activeAudioTrack]
  );

  const toggleFullscreen = useCallback(() => {
    if (document.fullscreenElement) {
      document.exitFullscreen().catch(() => {});
      return;
    }
    if (p.containerRef.current?.requestFullscreen) {
      p.containerRef.current.requestFullscreen().catch(() => {});
      return;
    }
    const vid = p.videoRef.current as (HTMLVideoElement & { webkitEnterFullscreen?: () => void }) | null;
    if (typeof vid?.webkitEnterFullscreen === 'function') {
      try {
        vid.webkitEnterFullscreen();
      } catch {
        // ignore iOS fullscreen fallback
      }
    }
  }, [p.containerRef, p.videoRef]);

  const togglePictureInPicture = async () => {
    const vid = p.videoRef.current;
    if (!vid) return;
    try {
      if (document.pictureInPictureElement) await document.exitPictureInPicture();
      else if (typeof vid.requestPictureInPicture === 'function') await vid.requestPictureInPicture();
      else p.onNotify?.('Picture-in-Picture is not supported on this browser.', 'info');
    } catch {
      p.onNotify?.('Could not start Picture-in-Picture.', 'info');
    }
  };

  const triggerCastPrompt = async () => {
    const vid = p.videoRef.current as (HTMLVideoElement & {
      webkitShowPlaybackTargetPicker?: () => void;
      remote?: { prompt?: () => Promise<void> };
    }) | null;
    if (!vid) return;
    try {
      if (typeof vid.webkitShowPlaybackTargetPicker === 'function') return vid.webkitShowPlaybackTargetPicker();
      if (vid.remote && typeof vid.remote.prompt === 'function') return await vid.remote.prompt();
      p.onNotify?.('Use Chrome Cast or Safari AirPlay from your browser menu to cast this video.', 'info');
    } catch {
      p.onNotify?.('No wireless cast targets available right now.', 'info');
    }
  };

  const { wakeHud, handleViewportTap } = useWebPlayerInput({
    videoRef: p.videoRef,
    settingsRef: p.settingsRef,
    isPlaying: p.isPlaying,
    settingsOpen: p.settingsOpen,
    volume: p.volume,
    isMuted: p.isMuted,
    tapTimerRef: p.tapTimerRef,
    skipFeedbackTimerRef: p.skipFeedbackTimerRef,
    hudTimerRef: p.hudTimerRef,
    lastTapRef: p.lastTapRef,
    setHudVisible: p.setHudVisible,
    setIsFullscreen: p.setIsFullscreen,
    setSettingsOpen: p.setSettingsOpen,
    setSkipFeedback: p.setSkipFeedback,
    getAbsoluteTime: p.getAbsoluteTime,
    seekTo,
    applyVolume,
    toggleFullscreen,
    onClose: p.onClose,
  });

  return {
    wakeHud,
    syncCompanionAudio,
    handleAudioChange,
    handleQualityChange,
    applyVolume,
    seekTo,
    toggleFullscreen,
    togglePictureInPicture,
    triggerCastPrompt,
    handleViewportTap,
  };
}
