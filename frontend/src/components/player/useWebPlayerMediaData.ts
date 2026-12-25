import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../../api/client';
import { HlsQualityOption, PlaybackQualityMode, SignedMediaUrls, VideoItem } from '../../types';
import { parseVttSpriteCues, VttSpriteCue } from './vttSprites';
import { PlayerProgressSnapshot } from './useWebPlayerHls';

interface UseWebPlayerMediaDataParams {
  video: VideoItem;
  retryNonce: number;
  isPlaying: boolean;
  activeVideo: VideoItem;
  duration: number;
  currentTime: number;
  nextEpisode: VideoItem | null;
  autoplayNext: boolean;
  onPlayNext?: (video: VideoItem) => void;
  videoRef: React.RefObject<HTMLVideoElement | null>;
  audioRef: React.RefObject<HTMLAudioElement | null>;
  signedUrlsRef: React.MutableRefObject<SignedMediaUrls | null>;
  signedReadyRef: React.MutableRefObject<boolean>;
  activeVideoRef: React.MutableRefObject<VideoItem>;
  activeAudioTrackRef: React.MutableRefObject<number>;
  playbackModeRef: React.MutableRefObject<'direct' | 'hls'>;
  selectedQualityRef: React.MutableRefObject<PlaybackQualityMode>;
  isMutedRef: React.MutableRefObject<boolean>;
  volumeRef: React.MutableRefObject<number>;
  playbackRateRef: React.MutableRefObject<number>;
  resumeSecondsRef: React.MutableRefObject<number>;
  hlsOffsetRef: React.MutableRefObject<number>;
  hlsDurationRef: React.MutableRefObject<number>;
  hlsFallbackAttemptedRef: React.MutableRefObject<boolean>;
  pendingDirectSeekRef: React.MutableRefObject<number | null>;
  resumeAppliedRef: React.MutableRefObject<boolean>;
  progressStateRef: React.MutableRefObject<PlayerProgressSnapshot>;
  teardownHls: (opts?: { keepalive?: boolean; invalidateSeq?: boolean }) => void;
  startHlsPlayback: (opts?: {
    videoItem?: VideoItem;
    quality?: PlaybackQualityMode;
    startSeconds?: number;
    audioTrack?: number;
  }) => Promise<void>;
  setPlaybackMode: (m: 'direct' | 'hls') => void;
  setPlaybackError: (err: string | null) => void;
  setIsPlaying: (v: boolean) => void;
  setIsBuffering: (v: boolean) => void;
  setHasPlayedOnce: (v: boolean) => void;
  setCurrentTime: (v: number) => void;
  setDuration: (v: number) => void;
  setBufferedPct: (v: number) => void;
  setHoverPreview: (v: { sec: number; leftPx: number } | null) => void;
  setSkipFeedback: (v: 'left' | 'right' | null) => void;
  setSettingsOpen: (v: boolean) => void;
  setActiveVideo: (v: VideoItem) => void;
  resetTapTimers: () => void;
  setSelectedQuality: (q: PlaybackQualityMode) => void;
  setHlsQualityOptions: (opts: HlsQualityOption[]) => void;
}

export function useWebPlayerMediaData(p: UseWebPlayerMediaDataParams) {
  const [signedUrls, setSignedUrls] = useState<SignedMediaUrls | null>(null);
  const [signedReady, setSignedReady] = useState(false);
  const [spriteCues, setSpriteCues] = useState<VttSpriteCue[]>([]);
  const [spriteReady, setSpriteReady] = useState(false);
  const [activeAudioTrack, setActiveAudioTrack] = useState<number>(-1);
  const [activeSubVal, setActiveSubVal] = useState<string>('off');
  const [nextDismissed, setNextDismissed] = useState(false);
  const [nextCountdown, setNextCountdown] = useState(5);
  const [autoNextFired, setAutoNextFired] = useState(false);

  const videoPropRef = useRef(p.video);
  videoPropRef.current = p.video;
  p.signedUrlsRef.current = signedUrls;
  p.signedReadyRef.current = signedReady;
  p.activeAudioTrackRef.current = activeAudioTrack;

  useEffect(() => {
    setAutoNextFired(false);
    setNextDismissed(false);
    setNextCountdown(5);
  }, [p.activeVideo.video_id]);

  useEffect(() => {
    p.setSelectedQuality('auto');
    p.selectedQualityRef.current = 'auto';
    p.setHlsQualityOptions([]);
  }, [p.video.video_id]);

  const showNextCard = Boolean(
    p.nextEpisode && !nextDismissed && p.duration > 60 && p.duration - p.currentTime <= 30 && p.duration - p.currentTime > 0
  );

  useEffect(() => {
    if (!showNextCard || !p.nextEpisode || !p.onPlayNext || !p.autoplayNext) return;
    setNextCountdown(5);
    const interval = window.setInterval(() => setNextCountdown((prev) => Math.max(0, prev - 1)), 1000);
    return () => window.clearInterval(interval);
  }, [showNextCard, p.nextEpisode, p.onPlayNext, p.autoplayNext]);

  useEffect(() => {
    if (showNextCard && nextCountdown === 0 && p.nextEpisode && p.onPlayNext && !autoNextFired && p.autoplayNext) {
      setAutoNextFired(true);
      p.onPlayNext(p.nextEpisode);
    }
  }, [showNextCard, nextCountdown, p.nextEpisode, p.onPlayNext, autoNextFired, p.autoplayNext]);

  const persistProgress = useCallback(async (keepalive = false) => {
    const vid = p.videoRef.current;
    const snap = p.progressStateRef.current;
    const rawVidPos = vid ? (p.playbackModeRef.current === 'hls' ? p.hlsOffsetRef.current + (vid.currentTime || 0) : vid.currentTime || 0) : 0;
    const pos = Math.floor(rawVidPos > 0 ? rawVidPos : snap.pos || 0);
    const rawDur = p.playbackModeRef.current === 'hls' ? snap.dur || p.hlsDurationRef.current || 0 : vid?.duration && Number.isFinite(vid.duration) ? vid.duration : snap.dur || 0;
    const dur = Math.floor(rawDur);
    if (!snap.videoId || pos <= 0) return;
    try {
      await api.saveProgress(snap.videoId, { positionSeconds: pos, durationSeconds: dur || null, watched: dur > 0 ? pos / dur >= 0.9 : null, keepalive });
      if (!snap.isHidden) {
        await api.saveContinueWatching(
          {
            item_id: snap.videoId,
            title: snap.title,
            position_seconds: pos,
            duration_seconds: dur,
            poster_url: snap.posterUrl,
            source_type: 'library',
          },
          { keepalive }
        );
      }
    } catch {
      // ignore background save failure
    }
  }, [p.videoRef, p.progressStateRef, p.playbackModeRef, p.hlsOffsetRef, p.hlsDurationRef]);

  useEffect(() => {
    const targetVideo = videoPropRef.current;
    p.setActiveVideo(targetVideo);
    p.progressStateRef.current = {
      videoId: targetVideo.video_id,
      title: targetVideo.title,
      posterUrl: targetVideo.poster_url || null,
      isHidden: Boolean(targetVideo.is_hidden),
      pos: 0,
      dur: Number(targetVideo.duration_seconds || 0),
    };
    p.teardownHls();
    p.playbackModeRef.current = 'direct';
    p.setPlaybackMode('direct');
    p.hlsFallbackAttemptedRef.current = false;
    p.pendingDirectSeekRef.current = null;
    p.resumeAppliedRef.current = false;
    setSignedReady(false);
    setSignedUrls(null);
    p.setPlaybackError(null);
    p.setIsPlaying(false);
    p.setIsBuffering(true);
    p.setHasPlayedOnce(false);
    p.setCurrentTime(0);
    p.setDuration(Number(targetVideo.duration_seconds || 0));
    p.setBufferedPct(0);
    p.setHoverPreview(null);
    p.setSkipFeedback(null);
    setSpriteCues([]);
    setSpriteReady(false);
    p.setSettingsOpen(false);
    setActiveAudioTrack(-1);
    setActiveSubVal('off');
    if (p.audioRef.current) {
      p.audioRef.current.pause();
      p.audioRef.current.removeAttribute('src');
      p.audioRef.current.load();
    }
    if (p.videoRef.current) {
      p.videoRef.current.muted = p.isMutedRef.current;
      p.videoRef.current.volume = p.isMutedRef.current ? 0 : p.volumeRef.current;
      p.videoRef.current.playbackRate = p.playbackRateRef.current;
    }

    let active = true;
    api
      .getSignedMediaUrls(targetVideo.video_id)
      .then((urls) => {
        if (!active) return;
        setSignedUrls(urls);
        const hlsAvailable = Boolean(urls.hls_supported);
        const wantsQuality = p.selectedQualityRef.current;
        const initialResume =
          p.resumeSecondsRef.current > 0 ? p.resumeSecondsRef.current : Number(targetVideo.last_position_seconds || 0);
        const validResume =
          initialResume > 5 && (!targetVideo.duration_seconds || initialResume < targetVideo.duration_seconds - 5)
            ? initialResume
            : 0;
        const shouldStartHls =
          hlsAvailable &&
          (wantsQuality === 'source' ||
            wantsQuality === '1080p' ||
            wantsQuality === '720p' ||
            wantsQuality === '480p' ||
            (wantsQuality === 'auto' && urls.direct_play_compatible === false));
        if (shouldStartHls) {
          p.hlsFallbackAttemptedRef.current = true;
          p.startHlsPlayback({
            videoItem: targetVideo,
            quality: wantsQuality,
            startSeconds: validResume,
            audioTrack: p.activeAudioTrackRef.current,
          });
        } else {
          p.playbackModeRef.current = 'direct';
          p.setPlaybackMode('direct');
        }
        const vttHref = urls.vtt_url || api.getThumbnailsVttUrl(targetVideo.video_id);
        fetch(vttHref)
          .then((r) => (r.ok ? r.text() : ''))
          .then((txt) => {
            if (active && txt) setSpriteCues(parseVttSpriteCues(txt, vttHref));
          })
          .catch(() => {});
      })
      .catch(() => {
        if (active) setSignedUrls(null);
        const fallbackVttHref = api.getThumbnailsVttUrl(targetVideo.video_id);
        fetch(fallbackVttHref)
          .then((r) => (r.ok ? r.text() : ''))
          .then((txt) => {
            if (active && txt) setSpriteCues(parseVttSpriteCues(txt, fallbackVttHref));
          })
          .catch(() => {});
      })
      .finally(() => {
        if (active) setSignedReady(true);
      });
    return () => {
      active = false;
    };
  }, [p.video.video_id, p.retryNonce, p.teardownHls, p.startHlsPlayback]);

  useEffect(() => {
    if (spriteCues.length === 0) {
      setSpriteReady(false);
      return;
    }
    let active = true;
    const img = new Image();
    img.onload = () => {
      if (active) setSpriteReady(true);
    };
    img.onerror = () => {
      if (active) {
        setSpriteReady(false);
        setSpriteCues([]);
      }
    };
    img.src = spriteCues[0].url;
    return () => {
      active = false;
    };
  }, [spriteCues]);

  useEffect(() => {
    if (!p.isPlaying) return;
    const timer = window.setInterval(() => persistProgress(false), 10_000);
    return () => window.clearInterval(timer);
  }, [p.isPlaying, persistProgress]);

  useEffect(() => {
    const onPageHide = () => {
      persistProgress(true);
      p.teardownHls({ keepalive: true });
    };
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') persistProgress(true);
    };
    window.addEventListener('pagehide', onPageHide);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('pagehide', onPageHide);
      document.removeEventListener('visibilitychange', onVisibility);
      p.resetTapTimers();
      persistProgress(true);
      p.teardownHls({ keepalive: true });
    };
  }, [persistProgress, p.teardownHls, p.resetTapTimers]);

  return {
    signedUrls,
    signedReady,
    spriteCues,
    spriteReady,
    activeAudioTrack,
    setActiveAudioTrack,
    activeSubVal,
    setActiveSubVal,
    showNextCard,
    nextCountdown,
    setNextDismissed,
    persistProgress,
  };
}
