import { api } from '../../api/client';
import { PlaybackQualityMode, SignedMediaUrls, VideoItem } from '../../types';
import { PlayerProgressSnapshot } from './useWebPlayerHls';

interface UseWebPlayerVideoEventsParams {
  videoRef: React.RefObject<HTMLVideoElement | null>;
  audioRef: React.RefObject<HTMLAudioElement | null>;
  activeVideo: VideoItem;
  activeQualityTag: string;
  startOffset: number;
  activeVideoRef: React.MutableRefObject<VideoItem>;
  activeAudioTrackRef: React.MutableRefObject<number>;
  signedUrlsRef: React.MutableRefObject<SignedMediaUrls | null>;
  signedReadyRef: React.MutableRefObject<boolean>;
  playbackModeRef: React.MutableRefObject<'direct' | 'hls'>;
  playbackRateRef: React.MutableRefObject<number>;
  durationRef: React.MutableRefObject<number>;
  resumeAppliedRef: React.MutableRefObject<boolean>;
  hlsFallbackAttemptedRef: React.MutableRefObject<boolean>;
  pendingDirectSeekRef: React.MutableRefObject<number | null>;
  hlsSeekTimerRef: React.MutableRefObject<number | null>;
  hlsOffsetRef: React.MutableRefObject<number>;
  hlsDurationRef: React.MutableRefObject<number>;
  progressStateRef: React.MutableRefObject<PlayerProgressSnapshot>;
  startupReportedRef: React.MutableRefObject<boolean>;
  rebufferCountRef: React.MutableRefObject<number>;
  playStartRef: React.MutableRefObject<number>;
  onNotifyRef: React.MutableRefObject<((message: string, type?: 'info' | 'success' | 'error') => void) | undefined>;
  getAbsoluteTime: () => number;
  startHlsPlayback: (opts?: {
    videoItem?: VideoItem;
    quality?: PlaybackQualityMode;
    startSeconds?: number;
    audioTrack?: number;
  }) => Promise<void>;
  syncCompanionAudio: (driftThreshold?: number) => void;
  persistProgress: () => void;
  setIsBuffering: (v: boolean) => void;
  setIsPlaying: (v: boolean) => void;
  setHasPlayedOnce: (v: boolean) => void;
  setPlaybackError: (err: string | null) => void;
  setCurrentTime: (v: number) => void;
  setDuration: (v: number) => void;
  setBufferedPct: (v: number) => void;
}

/** Builds `<video>` element event callbacks including HLS codec fallback, buffered tracking, and telemetry. */
export function buildWebPlayerVideoEvents(p: UseWebPlayerVideoEventsParams) {
  return {
    onError: () => {
      if (
        p.playbackModeRef.current === 'direct' &&
        p.signedReadyRef.current &&
        p.signedUrlsRef.current?.hls_supported &&
        !p.hlsFallbackAttemptedRef.current
      ) {
        p.hlsFallbackAttemptedRef.current = true;
        const curPos = p.getAbsoluteTime();
        p.onNotifyRef.current?.('Direct play failed — switching to adaptive HLS transcode.', 'info');
        p.startHlsPlayback({
          quality: 'auto',
          startSeconds: curPos > 1 ? curPos : p.pendingDirectSeekRef.current ?? p.startOffset,
          audioTrack: p.activeAudioTrackRef.current,
        });
        return;
      }
      p.setIsBuffering(false);
      p.setIsPlaying(false);
      p.setPlaybackError('This video file could not be loaded. It may be missing from storage or still downloading.');
      api
        .reportPlaybackTelemetry({
          video_id: p.activeVideo.video_id,
          error_message: p.playbackModeRef.current === 'hls' ? 'HLS playback error' : 'Direct playback error',
          quality: p.activeQualityTag,
          platform: 'web',
        })
        .catch(() => {});
    },

    onLoadedMetadata: () => {
      const vid = p.videoRef.current;
      if (!vid) return;
      const isHls = p.playbackModeRef.current === 'hls';
      if (
        !isHls &&
        vid.videoWidth === 0 &&
        p.signedUrlsRef.current?.hls_supported &&
        !p.hlsFallbackAttemptedRef.current
      ) {
        p.hlsFallbackAttemptedRef.current = true;
        p.onNotifyRef.current?.('Unsupported video codec — switching to adaptive HLS transcode.', 'info');
        p.startHlsPlayback({
          quality: 'auto',
          startSeconds: p.pendingDirectSeekRef.current ?? p.startOffset,
          audioTrack: p.activeAudioTrackRef.current,
        });
        return;
      }
      vid.playbackRate = p.playbackRateRef.current;
      if (!isHls && vid.duration && Number.isFinite(vid.duration)) {
        p.setDuration(vid.duration);
        p.progressStateRef.current.dur = vid.duration;
      }
      if (!isHls) {
        const seekTarget = p.pendingDirectSeekRef.current ?? p.startOffset;
        if (
          !p.resumeAppliedRef.current &&
          seekTarget > 5 &&
          vid.duration &&
          Number.isFinite(vid.duration) &&
          seekTarget < vid.duration - 5
        ) {
          p.resumeAppliedRef.current = true;
          p.pendingDirectSeekRef.current = null;
          vid.currentTime = seekTarget;
          p.progressStateRef.current.pos = seekTarget;
          p.setCurrentTime(seekTarget);
        } else {
          p.pendingDirectSeekRef.current = null;
        }
      }
    },

    onPlay: () => {
      if (p.videoRef.current) p.videoRef.current.playbackRate = p.playbackRateRef.current;
      p.setIsPlaying(true);
      p.syncCompanionAudio();
    },

    onPlaying: () => {
      p.setIsBuffering(false);
      p.setHasPlayedOnce(true);
      p.syncCompanionAudio(0.35);
      if (!p.startupReportedRef.current) {
        p.startupReportedRef.current = true;
        api
          .reportPlaybackTelemetry({
            video_id: p.activeVideo.video_id,
            startup_ms: Math.max(0, Date.now() - p.playStartRef.current),
            rebuffer_count: 0,
            quality: p.activeQualityTag,
            platform: 'web',
          })
          .catch(() => {});
      }
    },

    onPause: () => {
      p.setIsPlaying(false);
      p.setIsBuffering(false);
      p.syncCompanionAudio();
      p.persistProgress();
    },

    onWaiting: () => {
      p.setIsBuffering(true);
      p.audioRef.current?.pause();
      if (p.startupReportedRef.current) {
        p.rebufferCountRef.current += 1;
        api
          .reportPlaybackTelemetry({
            video_id: p.activeVideo.video_id,
            rebuffer_count: 1,
            quality: p.activeQualityTag,
            platform: 'web',
          })
          .catch(() => {});
      }
    },

    onCanPlay: () => p.setIsBuffering(false),

    onTimeUpdate: () => {
      const vid = p.videoRef.current;
      if (!vid || p.hlsSeekTimerRef.current) return;
      const isHls = p.playbackModeRef.current === 'hls';
      const t = isHls ? p.hlsOffsetRef.current + (vid.currentTime || 0) : vid.currentTime || 0;
      p.progressStateRef.current.pos = t;
      p.setCurrentTime(t);
      if (!isHls && vid.duration && Number.isFinite(vid.duration)) {
        p.setDuration(vid.duration);
        p.progressStateRef.current.dur = vid.duration;
      } else if (isHls) {
        const knownDur = p.hlsDurationRef.current || Number(p.activeVideoRef.current.duration_seconds || 0);
        if (knownDur > 0) {
          p.setDuration(knownDur);
          p.progressStateRef.current.dur = knownDur;
        } else if (vid.duration && Number.isFinite(vid.duration)) {
          const est = p.hlsOffsetRef.current + vid.duration;
          p.setDuration(est);
          p.progressStateRef.current.dur = est;
        }
      }
      const totalDur = isHls
        ? p.hlsDurationRef.current || Number(p.activeVideoRef.current.duration_seconds || 0) || p.durationRef.current
        : vid.duration;
      if (vid.buffered && vid.buffered.length > 0 && totalDur > 0 && Number.isFinite(totalDur)) {
        const end = (isHls ? p.hlsOffsetRef.current : 0) + vid.buffered.end(vid.buffered.length - 1);
        p.setBufferedPct(Math.min(100, (end / totalDur) * 100));
      }
      p.syncCompanionAudio(0.45);
    },
  };
}
