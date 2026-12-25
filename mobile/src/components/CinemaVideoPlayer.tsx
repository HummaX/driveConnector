import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Animated, Modal, StatusBar, StyleSheet, View } from 'react-native';
import { SafeAreaProvider, useSafeAreaInsets } from 'react-native-safe-area-context';
import { VideoPlayer, VideoView } from 'expo-video';
import { PlayerLaunchRequest, SubtitleTrackInfo } from '../types';
import { api } from '../services/api';
import { SpriteCue } from '../utils/spriteParser';
import { VttCaptionCue } from '../utils/vtt';
import { formatDriveFetchTelemetry, formatDuration, formatSpeed } from '../utils/format';
import {
  ASPECT_OPTIONS,
  AudioSubtitlesOverlay,
  ControlsHelpOverlay,
  MoreOptionsOverlay,
  NextEpisodeOverlay,
} from './PlayerOverlays';
import {
  CinemaVideoPlayerProps,
  EMPTY_SERVER_FETCH,
  FetchStatsState,
  HudBannerState,
  SPEED_OPTIONS,
  ServerFetchState,
  ServerSyncedTracksState,
} from './player/playerTypes';
import { hudStyles as styles } from './player/playerHudStyles';
import { usePlayerEngine } from './player/usePlayerEngine';
import { useDriveServerFetch } from './player/useDriveServerFetch';
import { usePlayerTracksSprites } from './player/usePlayerTracksSprites';
import { usePlayerGestures } from './player/usePlayerGestures';
import { PlayerServerFetchOverlay } from './player/PlayerServerFetchOverlay';
import { PlayerHudOverlay } from './player/PlayerHudOverlay';
import { PlayerBookmarksOverlay, useVideoBookmarks } from './player/PlayerBookmarksOverlay';
import { PlayerTranscriptPanel } from './player/PlayerTranscriptPanel';

export type { CinemaVideoPlayerProps };

const PlayerSafeFrame: React.FC<{
  isLandscape: boolean;
  portraitSplit: boolean;
  children: React.ReactNode;
}> = ({ isLandscape, portraitSplit, children }) => {
  const insets = useSafeAreaInsets();
  return (
    <View
      style={[
        styles.root,
        !isLandscape && {
          paddingTop: portraitSplit ? insets.top : 0,
          paddingBottom: insets.bottom,
        },
      ]}
    >
      {children}
    </View>
  );
};

export const CinemaVideoPlayer: React.FC<CinemaVideoPlayerProps> = ({ request, onClose, onMinimize, onStartDownload }) => {
  const [resolvedUri, setResolvedUri] = useState<string>('');
  const [hlsSessionId, setHlsSessionId] = useState<string | null>(null);
  const hlsSessionIdRef = useRef<string | null>(null);
  const hlsOpSeqRef = useRef(0);
  const mountedRef = useRef(true);
  const [streamOffsetSec, setStreamOffsetSec] = useState(0);
  const [knownDurationSec, setKnownDurationSec] = useState(0);
  const pendingSeekRef = useRef<number | null>(null);

  const [isBuffering, setIsBuffering] = useState(false);
  const [isPlaying, setIsPlaying] = useState(true);
  const [currentTime, setCurrentTime] = useState(0);
  const [bufferedTime, setBufferedTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [fetchStats, setFetchStats] = useState<FetchStatsState>({ speedBps: 0, cachedBytes: 0, activeWorkers: 0, fetching: false });
  const [clientSpeedBps, setClientSpeedBps] = useState(0);
  const lastBufSampleRef = useRef<{ t: number; pos: number }>({ t: 0, pos: 0 });
  const statusEndpointMissingRef = useRef(false);
  const [serverFetch, setServerFetch] = useState<ServerFetchState>(EMPTY_SERVER_FETCH);
  const [fetchAttempt, setFetchAttempt] = useState(0);
  const [directFallback, setDirectFallback] = useState(false);
  const [serverSyncedTracks, setServerSyncedTracks] = useState<ServerSyncedTracksState>(null);
  const [spriteCues, setSpriteCues] = useState<SpriteCue[]>([]);
  const [hudVisible, setHudVisible] = useState(true);
  const [locked, setLocked] = useState(false);
  const [aspectIdx, setAspectIdx] = useState(0);
  const [speedIdx, setSpeedIdx] = useState(1);
  const [isLandscape, setIsLandscape] = useState(true);
  const [dimOverlayOpacity, setDimOverlayOpacity] = useState(0);

  const brightnessRef = useRef(0.35);
  const volumeRef = useRef(1.0);
  const brightnessFallbackActiveRef = useRef(false);
  const lastBrightnessWriteRef = useRef(0);
  const lastVolumeWriteRef = useRef(0);
  const isScrubbingRef = useRef(false);
  const hudOpacity = useRef(new Animated.Value(1)).current;

  const [switchingAudio, setSwitchingAudio] = useState(false);
  const [selectedAudioTrack, setSelectedAudioTrack] = useState<number>(-1);
  const [selectedSubtitleTrack, setSelectedSubtitleTrack] = useState<number | null>(null);
  const [subtitleCues, setSubtitleCues] = useState<VttCaptionCue[]>([]);
  const [loadingSubtitle, setLoadingSubtitle] = useState(false);
  const [audioMenuOpen, setAudioMenuOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [moreMenuOpen, setMoreMenuOpen] = useState(false);
  const [transcriptOpen, setTranscriptOpen] = useState(false);
  const [aiCaptionsEnabled, setAiCaptionsEnabled] = useState(true);
  const [aiSubtitleTracks, setAiSubtitleTracks] = useState<SubtitleTrackInfo[]>([]);
  const [selectedAiSubtitleId, setSelectedAiSubtitleId] = useState<string | null>(null);
  const bookmarks = useVideoBookmarks(request);
  const [bookmarkSnapTime, setBookmarkSnapTime] = useState(0);
  const resumeAfterBookmarksRef = useRef(false);
  const [nextDismissed, setNextDismissed] = useState(false);
  const [nextCountdown, setNextCountdown] = useState(5);
  const playStartRef = useRef<number>(Date.now());
  const startupReportedRef = useRef(false);
  const [hudBanner, setHudBanner] = useState<HudBannerState | null>(null);
  const [boost2x, setBoost2x] = useState(false);
  const [skipRipple, setSkipRipple] = useState<{ side: 'left' | 'right'; totalSec: number; nonce: number } | null>(null);
  const skipRippleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const hudTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const bannerTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const bufferShowTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const longPressTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastTapRef = useRef<{ time: number; side: 'left' | 'right' | 'center' }>({ time: 0, side: 'center' });
  const gestureRef = useRef<{ mode: 'none' | 'brightness' | 'volume' | 'seek'; startX: number; startVal: number; seekTarget: number }>({ mode: 'none', startX: 0, startVal: 0, seekTarget: 0 });
  const hudBannerRef = useRef(hudBanner);
  hudBannerRef.current = hudBanner;
  const lastBannerKeyRef = useRef('');
  const seekSettleUntilRef = useRef(0);
  const lastCommittedBufRef = useRef(0);
  const lastUiTimeCommitRef = useRef(0);
  const hasSubtitleCuesRef = useRef(false);
  hasSubtitleCuesRef.current = subtitleCues.length > 0;
  const streamOffsetSecRef = useRef(streamOffsetSec);
  streamOffsetSecRef.current = streamOffsetSec;
  const durationRef = useRef(duration);
  durationRef.current = duration;
  const hudVisibleRef = useRef(hudVisible);
  hudVisibleRef.current = hudVisible;
  const requestRef = useRef<PlayerLaunchRequest | null>(request);
  const playerRef = useRef<VideoPlayer>(null as unknown as VideoPlayer);

  const displayTime = hlsSessionId ? streamOffsetSec + currentTime : currentTime;
  const displayDuration = Math.max(duration, knownDurationSec);
  const displayTimeRef = useRef(0);
  const displayDurationRef = useRef(0);
  displayTimeRef.current = displayTime;
  displayDurationRef.current = displayDuration;

  const flashBanner = useCallback((kind: HudBannerState['kind'], text: string, progress?: number) => {
    if (bannerTimerRef.current) clearTimeout(bannerTimerRef.current);
    const key = `${kind}|${text}|${typeof progress === 'number' ? Math.round(progress * 100) : ''}`;
    if (key === lastBannerKeyRef.current) return;
    lastBannerKeyRef.current = key;
    setHudBanner({ kind, text, progress });
  }, []);

  const clearBannerSoon = useCallback((delayMs = 850) => {
    if (bannerTimerRef.current) clearTimeout(bannerTimerRef.current);
    bannerTimerRef.current = setTimeout(() => { lastBannerKeyRef.current = ''; setHudBanner(null); }, delayMs);
  }, []);

  const triggerSkipRipple = useCallback((side: 'left' | 'right', totalSec: number) => {
    if (skipRippleTimerRef.current) clearTimeout(skipRippleTimerRef.current);
    setSkipRipple({ side, totalSec, nonce: Date.now() });
    skipRippleTimerRef.current = setTimeout(() => setSkipRipple(null), 780);
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      hlsOpSeqRef.current += 1;
      if (skipRippleTimerRef.current) clearTimeout(skipRippleTimerRef.current);
    };
  }, []);

  useEffect(() => {
    hlsOpSeqRef.current += 1;
    if (!request) {
      setResolvedUri(''); setHlsSessionId(null); hlsSessionIdRef.current = null;
      setStreamOffsetSec(0); setKnownDurationSec(0); pendingSeekRef.current = null;
      setHelpOpen(false); setMoreMenuOpen(false);
      return;
    }
    const resumeAt = request.resumeSeconds && request.resumeSeconds > 5 ? Math.floor(request.resumeSeconds) : 0;
    const initialKnownDur = Number(request.durationSeconds || 0) > 0 ? Number(request.durationSeconds) : 0;
    const shouldDownloadFirst = Boolean(request.isCloudStream && request.videoId);
    setDirectFallback(false); setFetchAttempt(0); setServerSyncedTracks(null); setSpriteCues([]);
    setCurrentTime(0); setBufferedTime(0); setDuration(0); setStreamOffsetSec(0); setKnownDurationSec(initialKnownDur);
    setFetchStats({ speedBps: 0, cachedBytes: 0, activeWorkers: 0, fetching: Boolean(request.isCloudStream) });
    setClientSpeedBps(0);
    lastBufSampleRef.current = { t: Date.now(), pos: 0 };
    lastCommittedBufRef.current = 0; seekSettleUntilRef.current = 0; lastUiTimeCommitRef.current = 0;
    lastBannerKeyRef.current = ''; setHudBanner(null);
    if (bufferShowTimerRef.current) { clearTimeout(bufferShowTimerRef.current); bufferShowTimerRef.current = null; }
    statusEndpointMissingRef.current = false;
    if (shouldDownloadFirst) {
      setIsBuffering(false); setResolvedUri('');
      setServerFetch({ active: true, phase: 'starting', percentage: 0, downloadedBytes: 0, totalBytes: Number(request.fileSizeBytes || 0), speedBps: 0, etaSeconds: 0, stage: 'Fetching full file from Google Drive to server...', error: null });
    } else {
      const localReq = Boolean(request.isLocalFile) || /^(?:file|content):\/\//i.test(request.uri || '');
      setIsBuffering(!localReq); setServerFetch(EMPTY_SERVER_FETCH); setResolvedUri(request.uri);
    }
    setHlsSessionId(null); hlsSessionIdRef.current = null;
    pendingSeekRef.current = resumeAt > 0 ? resumeAt : null;
    setAudioMenuOpen(false); setSelectedAudioTrack(-1); setSelectedSubtitleTrack(null);
    setSubtitleCues([]); setLoadingSubtitle(false); setHelpOpen(false); setMoreMenuOpen(false);
    setTranscriptOpen(false); setAiCaptionsEnabled(true);
    setAiSubtitleTracks([]); setSelectedAiSubtitleId(null);
    setNextDismissed(false); setNextCountdown(5);
    playStartRef.current = Date.now(); startupReportedRef.current = false;
  }, [request]);

  const { player, spriteHeaders } = usePlayerEngine({
    request, resolvedUri, speedIdx, volumeRef, brightnessRef, brightnessFallbackActiveRef,
    hlsSessionIdRef, pendingSeekRef, bufferShowTimerRef, bannerTimerRef, longPressTimerRef,
    playStartRef, startupReportedRef, hudBannerRef, gestureModeRef: gestureRef, lastBannerKeyRef,
    isScrubbingRef, seekSettleUntilRef, streamOffsetSecRef, durationRef, displayTimeRef,
    displayDurationRef, hudVisibleRef, hasSubtitleCuesRef, lastUiTimeCommitRef, lastCommittedBufRef,
    lastBufSampleRef, requestRef, playerRef, setIsLandscape, setDimOverlayOpacity, setIsPlaying,
    setIsBuffering, setHudBanner, setDuration, setCurrentTime, setBufferedTime, setClientSpeedBps, onClose,
  });

  useDriveServerFetch({
    request, fetchAttempt, directFallback, serverFetchActive: serverFetch.active, isBuffering,
    playerRef, statusEndpointMissingRef, setServerSyncedTracks, setServerFetch, setIsBuffering,
    setResolvedUri, setFetchStats,
  });

  const closeBookmarksOverlay = useCallback((shouldResume = true) => {
    bookmarks.setOpen(false);
    if (shouldResume && resumeAfterBookmarksRef.current) {
      resumeAfterBookmarksRef.current = false;
      try { playerRef.current?.play(); } catch {}
    } else {
      resumeAfterBookmarksRef.current = false;
    }
  }, [bookmarks.setOpen]);

  const gestures = usePlayerGestures({
    request, player, playerRef, displayTime, displayDuration, streamOffsetSec, duration,
    locked, audioMenuOpen, helpOpen, moreMenuOpen, bookmarksOpen: bookmarks.open, hudVisible, boost2x, speedIdx, hudOpacity,
    mountedRef, hlsOpSeqRef, hlsSessionIdRef, brightnessRef, volumeRef, brightnessFallbackActiveRef,
    lastBrightnessWriteRef, lastVolumeWriteRef, isScrubbingRef, hudTimerRef, longPressTimerRef,
    lastTapRef, gestureRef, seekSettleUntilRef, lastUiTimeCommitRef, displayTimeRef, displayDurationRef,
    setDimOverlayOpacity, setHudVisible, setIsBuffering, setStreamOffsetSec, setCurrentTime,
    setKnownDurationSec, setResolvedUri, setHelpOpen, setMoreMenuOpen, setAudioMenuOpen,
    setBookmarksOpen: (openVal: boolean) => { if (!openVal) closeBookmarksOverlay(true); else bookmarks.setOpen(true); },
    setBoost2x, onTriggerSkipRipple: triggerSkipRipple, flashBanner, clearBannerSoon, onClose,
  });

  const tracksSprites = usePlayerTracksSprites({
    request, serverFetchActive: serverFetch.active, displayTime, displayDuration, nextDismissed,
    nextCountdown, isLandscape, subtitleCues, mountedRef, requestRef, hlsOpSeqRef, hlsSessionIdRef,
    pendingSeekRef, displayTimeRef, displayDurationRef, setSpriteCues, setNextCountdown,
    setAudioMenuOpen, setHlsSessionId, setStreamOffsetSec, setCurrentTime, setKnownDurationSec,
    setSelectedAudioTrack, setResolvedUri, setSwitchingAudio, setIsBuffering,
    setSelectedSubtitleTrack, setSubtitleCues, setLoadingSubtitle, setIsLandscape,
    wakeHud: gestures.wakeHud, flashBanner, clearBannerSoon,
  });

  const resolvedSubtitleSource =
    request?.subtitleSource ||
    (request?.videoId ? { sourceType: 'local' as const, sourceId: request.videoId } : null);

  const aiTrackSeqRef = useRef(0);

  const loadAiTrackCues = useCallback(async (track: SubtitleTrackInfo | null) => {
    const seq = ++aiTrackSeqRef.current;
    if (!track) {
      setSelectedAiSubtitleId(null);
      setAiCaptionsEnabled(false);
      setSubtitleCues([]);
      return;
    }
    setLoadingSubtitle(true);
    setSelectedSubtitleTrack(null);
    setSelectedAiSubtitleId(track.track_id);
    setAiCaptionsEnabled(true);
    try {
      const res = await api.getSubtitleCuesJson(track.track_id);
      if (!mountedRef.current || seq !== aiTrackSeqRef.current) return;
      const mapped = (res.cues || []).map((c) => ({
        start: c.start_ms / 1000,
        end: c.end_ms / 1000,
        text: c.text,
      }));
      setSubtitleCues(mapped);
    } catch {
      if (mountedRef.current && seq === aiTrackSeqRef.current) {
        flashBanner('audio', 'Could not load subtitle track');
        clearBannerSoon(1300);
      }
    } finally {
      if (mountedRef.current && seq === aiTrackSeqRef.current) setLoadingSubtitle(false);
    }
  }, [flashBanner, clearBannerSoon]);

  // Auto-discover and load saved AI-generated subtitles on video open so Audio & CC works immediately
  useEffect(() => {
    if (!resolvedSubtitleSource) return;
    let cancelled = false;
    api
      .listSubtitles(resolvedSubtitleSource.sourceType, resolvedSubtitleSource.sourceId)
      .then((res) => {
        if (cancelled || !mountedRef.current) return;
        const found = res.tracks || [];
        setAiSubtitleTracks(found);
        if (found.length > 0) {
          loadAiTrackCues(found[0]);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [resolvedSubtitleSource?.sourceType, resolvedSubtitleSource?.sourceId, loadAiTrackCues]);

  const handleSyncAiCues = useCallback(
    (rawCues: Array<{ start_ms: number; end_ms: number; text: string }>, enabled: boolean) => {
      if (!enabled || rawCues.length === 0) {
        if (selectedSubtitleTrack === null) setSubtitleCues([]);
        return;
      }
      setSubtitleCues(
        rawCues.map((c) => ({
          start: c.start_ms / 1000,
          end: c.end_ms / 1000,
          text: c.text,
        }))
      );
    },
    [selectedSubtitleTrack]
  );

  if (!request) return null;

  const effectiveAudioTracks = serverSyncedTracks?.audio?.length ? serverSyncedTracks.audio : request.audioTracks || [];
  const effectiveSubtitleTracks = serverSyncedTracks?.subs?.length ? serverSyncedTracks.subs : request.subtitleTracks || [];
  const aspect = ASPECT_OPTIONS[aspectIdx];
  const canOpenTrackMenu = Boolean(
    aiSubtitleTracks.length > 0 ||
      (!request.isLocalFile && Boolean(request.videoId || effectiveAudioTracks.length > 0 || effectiveSubtitleTracks.length > 0))
  );
  const portraitSplit = !isLandscape && transcriptOpen;
  const effectiveBufferedSec = hlsSessionId ? streamOffsetSec + bufferedTime : bufferedTime;
  const bufferedAheadSec = Math.max(0, bufferedTime - currentTime);
  const loadedPct = displayDuration > 0 ? Math.min(100, Math.max(0, Math.round((effectiveBufferedSec / displayDuration) * 100))) : 0;
  const effectiveSpeedBps = fetchStats.speedBps > 0 ? fetchStats.speedBps : clientSpeedBps;
  const driveSpeedStr = formatSpeed(effectiveSpeedBps);
  const drivePillText = fetchStats.fetching && driveSpeedStr ? `Drive · ${driveSpeedStr}` : bufferedAheadSec >= 1 ? `Drive · ${Math.round(bufferedAheadSec)}s` : 'Google Drive';

  const handleBackPress = () => {
    if (transcriptOpen) {
      setTranscriptOpen(false);
      gestures.wakeHud();
      return;
    }
    gestures.handleRequestClose();
  };

  return (
    <Modal visible animationType="fade" presentationStyle="fullScreen" statusBarTranslucent={false} onRequestClose={handleBackPress}>
      <StatusBar hidden={isLandscape} barStyle="light-content" backgroundColor="#000000" />
      <SafeAreaProvider style={styles.root}>
        <PlayerSafeFrame isLandscape={isLandscape} portraitSplit={portraitSplit}>
          <View
            style={
              portraitSplit
                ? { width: '100%', aspectRatio: 16 / 9, minHeight: 215, backgroundColor: '#000', overflow: 'hidden' }
                : StyleSheet.absoluteFill
            }
          >
            <VideoView player={player} style={StyleSheet.absoluteFill} contentFit={aspect.key} nativeControls={false} allowsPictureInPicture={false} />
            {dimOverlayOpacity > 0 && <View pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: '#000000', opacity: dimOverlayOpacity }]} />}
            <View style={StyleSheet.absoluteFill} {...gestures.panResponder.panHandlers} />

            <PlayerServerFetchOverlay
              request={request} serverFetch={serverFetch} hudBanner={hudBanner} isBuffering={isBuffering}
              switchingAudio={switchingAudio}
              driveTelemetryText={formatDriveFetchTelemetry({ speedBps: effectiveSpeedBps, bufferedAheadSec, cachedBytes: fetchStats.cachedBytes, activeWorkers: fetchStats.activeWorkers })}
              bufferedAheadSec={bufferedAheadSec} boost2x={boost2x} skipRipple={skipRipple}
              showCornerTelemetry={!portraitSplit && !serverFetch.active && !locked && (hudVisible || isBuffering) && (Boolean(driveSpeedStr) || loadedPct > 0)}
              hudVisible={hudVisible} locked={locked} driveSpeedStr={driveSpeedStr} loadedPct={loadedPct}
              onClose={onClose} onRetryFetch={() => setFetchAttempt((n) => n + 1)}
              onStreamDirectly={(uri) => { setDirectFallback(true); setServerFetch(EMPTY_SERVER_FETCH); setIsBuffering(true); setResolvedUri(uri); }}
              onUnlock={() => { setLocked(false); gestures.wakeHud(); }}
            />

            <PlayerHudOverlay
              request={request} hudOpacity={hudOpacity} locked={locked} hudVisible={hudVisible} isLandscape={isLandscape} compact={portraitSplit} isPlaying={isPlaying}
            displayTime={displayTime} displayDuration={displayDuration} effectiveBufferedSec={effectiveBufferedSec}
            loadedPct={loadedPct} drivePillText={drivePillText} spriteCues={spriteCues} spriteHeaders={spriteHeaders}
            canOpenTrackMenu={canOpenTrackMenu} loadingSubtitle={loadingSubtitle} selectedSubtitleTrack={selectedSubtitleTrack}
            hasActiveSubtitle={Boolean(selectedAiSubtitleId && aiCaptionsEnabled)}
            selectedAudioTrack={selectedAudioTrack} speed={SPEED_OPTIONS[speedIdx]} bookmarkCount={bookmarks.items.length}
            transcriptOpen={transcriptOpen} canOpenTranscript={aiSubtitleTracks.length > 0}
            activeSubtitleText={tracksSprites.activeSubtitleText}
            onClose={onClose} onMinimize={onMinimize ? () => onMinimize(Math.floor(displayTimeRef.current || 0)) : undefined}
            onOpenBookmarks={() => {
              setAudioMenuOpen(false);
              setHelpOpen(false);
              setMoreMenuOpen(false);
              setBookmarkSnapTime(displayTimeRef.current || 0);
              resumeAfterBookmarksRef.current = isPlaying;
              if (isPlaying) {
                try { player.pause(); } catch {}
              }
              bookmarks.setOpen(true);
              setHudVisible(true);
            }}
            onToggleTranscript={() => {
              setAudioMenuOpen(false);
              setHelpOpen(false);
              setMoreMenuOpen(false);
              setTranscriptOpen((v) => !v);
            }}
            onLock={() => setLocked(true)}
            onOpenMore={() => { setAudioMenuOpen(false); setHelpOpen(false); setMoreMenuOpen(true); setHudVisible(true); }}
            onTogglePlayPause={() => { try { isPlaying ? player.pause() : player.play(); } catch {} gestures.wakeHud(); }}
            onOpenAudioMenu={() => { setHelpOpen(false); setMoreMenuOpen(false); setAudioMenuOpen(true); setHudVisible(true); }}
            onCycleSpeed={() => { const nextIdx = (speedIdx + 1) % SPEED_OPTIONS.length; setSpeedIdx(nextIdx); try { player.playbackRate = SPEED_OPTIONS[nextIdx]; } catch {} gestures.wakeHud(); }}
            onScrubStart={gestures.handleScrubStart} onScrubEnd={gestures.handleScrubEnd} onScrubCancel={gestures.handleScrubCancel}
          />
        </View>

        <PlayerTranscriptPanel
          visible={transcriptOpen}
          isLandscape={isLandscape}
          title={request.title}
          source={resolvedSubtitleSource}
          currentTimeSec={displayTime}
          captionsEnabled={aiCaptionsEnabled}
          onToggleCaptions={setAiCaptionsEnabled}
          onTracksLoaded={(nextTracks) => {
            setAiSubtitleTracks(nextTracks);
            if (nextTracks.length > 0) {
              setSelectedAiSubtitleId(nextTracks[0].track_id);
              setAiCaptionsEnabled(true);
            }
          }}
          onSyncCuesToPlayer={handleSyncAiCues}
          onSeekToMs={(ms) => {
            gestures.handleScrubEnd(ms / 1000);
          }}
          onClose={() => setTranscriptOpen(false)}
          onFlashBanner={(msg) => {
            flashBanner('audio', msg);
            clearBannerSoon(1400);
          }}
        />

        {moreMenuOpen && (
          <MoreOptionsOverlay
            aspectIdx={aspectIdx} isLandscape={isLandscape} canDownloadOffline={Boolean(request.downloadUrl && onStartDownload)}
            onUseWebsitePlayer={request.onFallbackToWebPlayer ? () => {
              const fallback = request.onFallbackToWebPlayer;
              setMoreMenuOpen(false);
              onClose();
              fallback?.();
            } : undefined}
            onSelectAspect={setAspectIdx} onRotateScreen={() => { tracksSprites.toggleOrientation(); setMoreMenuOpen(false); }}
            onDownloadOffline={() => {
              if (!request.downloadUrl || !onStartDownload) return;
              onStartDownload(request.downloadUrl, request.title, request.headers);
              setMoreMenuOpen(false); flashBanner('audio', 'Added to Downloads'); clearBannerSoon(1300);
            }}
            onOpenHelp={() => { setMoreMenuOpen(false); setHelpOpen(true); }}
            onClose={() => { setMoreMenuOpen(false); gestures.wakeHud(); }}
          />
        )}
        {bookmarks.open && (
          <PlayerBookmarksOverlay
            currentTime={bookmarkSnapTime}
            items={bookmarks.items}
            onAdd={(sec, lbl) => {
              bookmarks.addBookmark(sec, lbl);
              flashBanner('audio', `Bookmarked ${formatDuration(sec) || '0:00'}`);
              clearBannerSoon(1200);
            }}
            onRemove={bookmarks.removeBookmark}
            onJump={(sec) => {
              closeBookmarksOverlay(true);
              gestures.handleScrubEnd(sec);
            }}
            onClose={() => {
              closeBookmarksOverlay(true);
              gestures.wakeHud();
            }}
          />
        )}
        {helpOpen && <ControlsHelpOverlay onClose={() => { setHelpOpen(false); setMoreMenuOpen(false); gestures.wakeHud(); }} />}
        {audioMenuOpen && (
          <AudioSubtitlesOverlay
            audioTracks={effectiveAudioTracks} subtitleTracks={effectiveSubtitleTracks}
            aiSubtitleTracks={aiSubtitleTracks}
            selectedAudioTrack={selectedAudioTrack} selectedSubtitleTrack={selectedSubtitleTrack}
            selectedAiSubtitleId={selectedAiSubtitleId}
            onSelectAudioTrack={tracksSprites.handleSelectAudioTrack} onSelectSubtitleTrack={tracksSprites.handleSelectSubtitleTrack}
            onSelectAiSubtitleTrack={(tr) => {
              loadAiTrackCues(tr);
              setAudioMenuOpen(false);
              gestures.wakeHud();
              flashBanner('audio', tr ? `Subtitles: ${tr.label || tr.language.toUpperCase()}` : 'Subtitles Off');
              clearBannerSoon(1200);
            }}
            onClose={() => { setAudioMenuOpen(false); gestures.wakeHud(); }}
          />
        )}
        {tracksSprites.showNextEpisodeCard && request.nextEpisode && (
          <NextEpisodeOverlay nextEpisode={request.nextEpisode} countdown={nextCountdown} onPlayNow={() => request.onPlayNext?.(request.nextEpisode!)} onDismiss={() => setNextDismissed(true)} />
        )}
        </PlayerSafeFrame>
      </SafeAreaProvider>
    </Modal>
  );
};
