import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Dimensions,
  Modal,
  PanResponder,
  StatusBar,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { VideoContentFit, VideoView, useVideoPlayer } from 'expo-video';
import * as Brightness from 'expo-brightness';
import * as Haptics from 'expo-haptics';
import * as ScreenOrientation from 'expo-screen-orientation';
import {
  ArrowLeft,
  Download,
  Lock,
  Maximize2,
  Pause,
  PictureInPicture2,
  Play,
  RotateCw,
  Sun,
  Unlock,
  Volume2,
  Zap,
} from 'lucide-react-native';
import { PlayerLaunchRequest } from '../types';
import { api } from '../services/api';
import { formatDuration } from '../utils/format';

interface UCVideoPlayerProps {
  request: PlayerLaunchRequest | null;
  onClose: () => void;
  onStartDownload?: (url: string, title: string) => void;
}

const SPEED_OPTIONS = [0.75, 1.0, 1.25, 1.5, 2.0];
const ASPECT_OPTIONS: Array<{ key: VideoContentFit; label: string }> = [
  { key: 'contain', label: 'Fit' },
  { key: 'cover', label: 'Fill' },
  { key: 'fill', label: 'Stretch' },
];

export const UCVideoPlayer: React.FC<UCVideoPlayerProps> = ({ request, onClose, onStartDownload }) => {
  const videoViewRef = useRef<VideoView>(null);
  const [resolvedUri, setResolvedUri] = useState<string>('');
  const [hlsSessionId, setHlsSessionId] = useState<string | null>(null);
  const [isBuffering, setIsBuffering] = useState(true);
  const [isPlaying, setIsPlaying] = useState(true);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [hudVisible, setHudVisible] = useState(true);
  const [locked, setLocked] = useState(false);
  const [aspectIdx, setAspectIdx] = useState(0);
  const [speedIdx, setSpeedIdx] = useState(1);
  const [isLandscape, setIsLandscape] = useState(true);
  const [volumeLevel, setVolumeLevel] = useState(1.0);
  const [brightnessLevel, setBrightnessLevel] = useState(0.7);

  // Gesture overlay indicators
  const [hudBanner, setHudBanner] = useState<{ kind: 'brightness' | 'volume' | 'seek' | 'speed' | 'skip'; text: string } | null>(null);
  const [boost2x, setBoost2x] = useState(false);

  const hudTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const longPressTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastTapRef = useRef<{ time: number; side: 'left' | 'right' | 'center' }>({ time: 0, side: 'center' });
  const seekBarWidthRef = useRef(260);
  const gestureRef = useRef<{
    mode: 'none' | 'brightness' | 'volume' | 'seek';
    startVal: number;
    seekTarget: number;
  }>({ mode: 'none', startVal: 0, seekTarget: 0 });

  // Resolve URI (supports auto-HLS upgrade for MKV/HEVC Cloud Cinema items when available)
  useEffect(() => {
    if (!request) {
      setResolvedUri('');
      return;
    }
    let active = true;
    setIsBuffering(true);
    setResolvedUri(request.uri);
    setHlsSessionId(null);

    if (request.videoId && !request.isLocalFile) {
      api
        .getSignedMediaUrls(request.videoId)
        .then((urls) => {
          if (!active) return;
          if (urls.direct_play_compatible === false) {
            api
              .startLocalHls(request.videoId!, {
                startSeconds: Math.floor(request.resumeSeconds || 0),
                quality: urls.recommended_hls_quality || 'auto',
              })
              .then((hls) => {
                if (!active) return;
                setHlsSessionId(hls.session_id);
                setResolvedUri(request.uri.replace(/\/api\/media\/.*$/, '') + hls.playlist_url);
              })
              .catch(() => {
                // fallback directly to progressive stream
              });
          }
        })
        .catch(() => {});
    }

    return () => {
      active = false;
    };
  }, [request]);

  // Cleanup HLS session & orientation when closing player
  useEffect(() => {
    if (!request) return;
    ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.LANDSCAPE).catch(() => {});
    setIsLandscape(true);
    Brightness.getBrightnessAsync()
      .then((b) => {
        if (typeof b === 'number' && b >= 0 && b <= 1) setBrightnessLevel(b);
      })
      .catch(() => {});

    return () => {
      ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.PORTRAIT_UP).catch(() => {});
      if (hlsSessionId) {
        api.stopHlsSession(hlsSessionId).catch(() => {});
      }
    };
  }, [request, hlsSessionId]);

  const player = useVideoPlayer(resolvedUri || null, (p) => {
    p.loop = false;
    p.timeUpdateEventInterval = 0.5;
    p.volume = volumeLevel;
    p.playbackRate = SPEED_OPTIONS[speedIdx];
    if (request?.resumeSeconds && request.resumeSeconds > 5 && !hlsSessionId) {
      p.currentTime = request.resumeSeconds;
    }
    p.play();
  });

  useEffect(() => {
    if (!player) return;
    const s1 = player.addListener('playingChange', (ev) => {
      setIsPlaying(ev.isPlaying);
      if (ev.isPlaying) setIsBuffering(false);
    });
    const s2 = player.addListener('statusChange', (ev) => {
      if (ev.status === 'loading') setIsBuffering(true);
      else if (ev.status === 'readyToPlay') {
        setIsBuffering(false);
        if (player.duration > 0) setDuration(player.duration);
      }
    });
    const s3 = player.addListener('timeUpdate', (ev) => {
      setCurrentTime(ev.currentTime || 0);
      if (player.duration > 0) setDuration(player.duration);
    });
    return () => {
      s1.remove();
      s2.remove();
      s3.remove();
    };
  }, [player]);

  // Periodically persist watch progress to Cloud Cinema backend
  useEffect(() => {
    if (!request?.videoId) return;
    const vidId = request.videoId;
    const iv = setInterval(() => {
      if (currentTime > 3) {
        api.saveProgress(vidId, { positionSeconds: currentTime, durationSeconds: duration || undefined }).catch(() => {});
      }
    }, 10000);
    return () => {
      clearInterval(iv);
      if (currentTime > 3) {
        api.saveProgress(vidId, { positionSeconds: currentTime, durationSeconds: duration || undefined }).catch(() => {});
      }
    };
  }, [request?.videoId, currentTime, duration]);

  const wakeHud = useCallback(() => {
    setHudVisible(true);
    if (hudTimerRef.current) clearTimeout(hudTimerRef.current);
    hudTimerRef.current = setTimeout(() => setHudVisible(false), 3500);
  }, []);

  useEffect(() => {
    if (request) wakeHud();
    return () => {
      if (hudTimerRef.current) clearTimeout(hudTimerRef.current);
    };
  }, [request, wakeHud]);

  const flashBanner = useCallback((kind: 'brightness' | 'volume' | 'seek' | 'speed' | 'skip', text: string) => {
    setHudBanner({ kind, text });
  }, []);

  const clearBannerSoon = useCallback(() => {
    setTimeout(() => setHudBanner(null), 700);
  }, []);

  const toggleOrientation = async () => {
    const next = !isLandscape;
    setIsLandscape(next);
    await ScreenOrientation.lockAsync(
      next ? ScreenOrientation.OrientationLock.LANDSCAPE : ScreenOrientation.OrientationLock.PORTRAIT_UP
    ).catch(() => {});
  };

  const panResponder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponder: () => true,
        onPanResponderGrant: (evt) => {
          const { locationX } = evt.nativeEvent;
          const width = Dimensions.get('window').width || 400;
          gestureRef.current = {
            mode: 'none',
            startVal: locationX < width * 0.5 ? brightnessLevel : volumeLevel,
            seekTarget: currentTime,
          };
          if (!locked && longPressTimerRef.current === null) {
            longPressTimerRef.current = setTimeout(() => {
              longPressTimerRef.current = null;
              if (gestureRef.current.mode === 'none') {
                setBoost2x(true);
                try {
                  player.playbackRate = 2.0;
                } catch {}
                Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
              }
            }, 420);
          }
        },
        onPanResponderMove: (evt, gs) => {
          if (Math.abs(gs.dx) > 10 || Math.abs(gs.dy) > 10) {
            if (longPressTimerRef.current) {
              clearTimeout(longPressTimerRef.current);
              longPressTimerRef.current = null;
            }
          }
          if (locked) return;

          const win = Dimensions.get('window');
          if (gestureRef.current.mode === 'none') {
            if (Math.abs(gs.dx) > 18 && Math.abs(gs.dx) > Math.abs(gs.dy)) {
              gestureRef.current.mode = 'seek';
              gestureRef.current.startVal = currentTime;
            } else if (Math.abs(gs.dy) > 18 && Math.abs(gs.dy) > Math.abs(gs.dx)) {
              const isLeft = evt.nativeEvent.locationX < (win.width || 400) * 0.5;
              gestureRef.current.mode = isLeft ? 'brightness' : 'volume';
              gestureRef.current.startVal = isLeft ? brightnessLevel : volumeLevel;
            }
          }

          if (gestureRef.current.mode === 'brightness') {
            const nextB = Math.max(0.05, Math.min(1, gestureRef.current.startVal - gs.dy / 220));
            setBrightnessLevel(nextB);
            Brightness.setBrightnessAsync(nextB).catch(() => {});
            flashBanner('brightness', `${Math.round(nextB * 100)}%`);
          } else if (gestureRef.current.mode === 'volume') {
            const nextV = Math.max(0, Math.min(1, gestureRef.current.startVal - gs.dy / 220));
            setVolumeLevel(nextV);
            try {
              player.volume = nextV;
            } catch {}
            flashBanner('volume', `${Math.round(nextV * 100)}%`);
          } else if (gestureRef.current.mode === 'seek') {
            const deltaSec = (gs.dx / Math.max(240, win.width)) * 90;
            const target = Math.max(0, Math.min(duration || 99999, gestureRef.current.startVal + deltaSec));
            gestureRef.current.seekTarget = target;
            const sign = deltaSec >= 0 ? '+' : '';
            flashBanner('seek', `${formatDuration(target) || '0:00'} (${sign}${Math.round(deltaSec)}s)`);
          }
        },
        onPanResponderRelease: (evt) => {
          if (longPressTimerRef.current) {
            clearTimeout(longPressTimerRef.current);
            longPressTimerRef.current = null;
          }
          if (boost2x) {
            setBoost2x(false);
            try {
              player.playbackRate = SPEED_OPTIONS[speedIdx];
            } catch {}
            return;
          }

          const mode = gestureRef.current.mode;
          if (mode === 'seek' && !locked) {
            try {
              player.currentTime = gestureRef.current.seekTarget;
            } catch {}
            clearBannerSoon();
            return;
          }
          if (mode !== 'none') {
            clearBannerSoon();
            return;
          }

          // Tap / Double-tap
          if (locked) {
            wakeHud();
            return;
          }
          const winW = Dimensions.get('window').width || 400;
          const x = evt.nativeEvent.locationX;
          const side: 'left' | 'right' | 'center' = x < winW * 0.35 ? 'left' : x > winW * 0.65 ? 'right' : 'center';
          const now = Date.now();
          if (side !== 'center' && now - lastTapRef.current.time < 300 && lastTapRef.current.side === side) {
            lastTapRef.current = { time: 0, side: 'center' };
            const delta = side === 'left' ? -10 : 10;
            const target = Math.max(0, Math.min(duration || 99999, currentTime + delta));
            try {
              player.currentTime = target;
            } catch {}
            Haptics.selectionAsync().catch(() => {});
            flashBanner('skip', side === 'left' ? '« -10s' : '+10s »');
            clearBannerSoon();
            return;
          }
          lastTapRef.current = { time: now, side };
          if (hudVisible) setHudVisible(false);
          else wakeHud();
        },
      }),
    [brightnessLevel, volumeLevel, currentTime, duration, locked, boost2x, speedIdx, hudVisible, player, wakeHud, flashBanner, clearBannerSoon]
  );

  if (!request) return null;

  const pct = duration > 0 ? Math.min(100, Math.max(0, (currentTime / duration) * 100)) : 0;
  const aspect = ASPECT_OPTIONS[aspectIdx];
  const speed = SPEED_OPTIONS[speedIdx];

  return (
    <Modal visible animationType="fade" presentationStyle="fullScreen" statusBarTranslucent onRequestClose={onClose}>
      <StatusBar hidden />
      <View style={styles.root}>
        <VideoView
          ref={videoViewRef}
          player={player}
          style={StyleSheet.absoluteFill}
          contentFit={aspect.key}
          nativeControls={false}
          allowsPictureInPicture
        />

        {/* Full-screen UC Gesture Layer */}
        <View style={StyleSheet.absoluteFill} {...panResponder.panHandlers} />

        {/* Buffering Spinner */}
        {isBuffering && (
          <View style={styles.centerOverlay} pointerEvents="none">
            <View style={styles.bannerPill}>
              <ActivityIndicator size="small" color="#fafafa" />
              <Text style={styles.bannerText}>Buffering...</Text>
            </View>
          </View>
        )}

        {/* Long-Press 2x Boost Badge */}
        {boost2x && (
          <View style={styles.topCenterBoost} pointerEvents="none">
            <View style={styles.bannerPill}>
              <Zap size={14} color="#fafafa" />
              <Text style={styles.bannerText}>2.0x Speed</Text>
            </View>
          </View>
        )}

        {/* Gesture Visual Indicator (Brightness / Volume / Seek / Double-Tap Skip) */}
        {hudBanner && (
          <View style={styles.centerOverlay} pointerEvents="none">
            <View style={styles.bannerPill}>
              {hudBanner.kind === 'brightness' && <Sun size={16} color="#fafafa" />}
              {hudBanner.kind === 'volume' && <Volume2 size={16} color="#fafafa" />}
              <Text style={styles.bannerText}>{hudBanner.text}</Text>
            </View>
          </View>
        )}

        {/* Lock Mode Minimal Unlock Button */}
        {locked && hudVisible && (
          <TouchableOpacity
            onPress={() => {
              setLocked(false);
              wakeHud();
            }}
            style={styles.unlockFab}
          >
            <Unlock size={18} color="#fafafa" />
            <Text style={styles.unlockText}>Unlock Screen</Text>
          </TouchableOpacity>
        )}

        {/* Synchronized Top HUD */}
        {!locked && hudVisible && (
          <View style={styles.topBar}>
            <TouchableOpacity onPress={onClose} style={styles.iconPill} accessibilityLabel="Close player">
              <ArrowLeft size={20} color="#fafafa" />
            </TouchableOpacity>

            <View style={styles.titleWrap}>
              <Text numberOfLines={1} style={styles.title}>
                {request.title}
              </Text>
              {request.subtitle ? (
                <Text numberOfLines={1} style={styles.subtitle}>
                  {request.subtitle}
                </Text>
              ) : null}
            </View>

            <View style={styles.topActions}>
              {request.downloadUrl && onStartDownload && (
                <TouchableOpacity
                  onPress={() => onStartDownload(request.downloadUrl!, request.title)}
                  style={styles.iconPill}
                  accessibilityLabel="Download offline"
                >
                  <Download size={18} color="#fafafa" />
                </TouchableOpacity>
              )}
              <TouchableOpacity onPress={() => setAspectIdx((i) => (i + 1) % ASPECT_OPTIONS.length)} style={styles.chipBtn}>
                <Maximize2 size={14} color="#fafafa" />
                <Text style={styles.chipText}>{aspect.label}</Text>
              </TouchableOpacity>
              <TouchableOpacity onPress={toggleOrientation} style={styles.iconPill} accessibilityLabel="Rotate screen">
                <RotateCw size={17} color="#fafafa" />
              </TouchableOpacity>
              <TouchableOpacity onPress={() => setLocked(true)} style={styles.iconPill} accessibilityLabel="Lock screen">
                <Lock size={17} color="#fafafa" />
              </TouchableOpacity>
            </View>
          </View>
        )}

        {/* Synchronized Bottom HUD */}
        {!locked && hudVisible && (
          <View style={styles.bottomBar}>
            {/* Interactive Seekbar */}
            <TouchableOpacity
              activeOpacity={1}
              onLayout={(e) => {
                seekBarWidthRef.current = e.nativeEvent.layout.width || 260;
              }}
              onPress={(e) => {
                if (!duration) return;
                const ratio = Math.max(0, Math.min(1, e.nativeEvent.locationX / seekBarWidthRef.current));
                try {
                  player.currentTime = ratio * duration;
                } catch {}
                wakeHud();
              }}
              style={styles.seekHitArea}
            >
              <View style={styles.seekTrack}>
                <View style={[styles.seekFill, { width: `${pct}%` }]} />
              </View>
            </TouchableOpacity>

            <View style={styles.bottomControls}>
              <View style={styles.bottomLeft}>
                <TouchableOpacity
                  onPress={() => {
                    try {
                      if (isPlaying) player.pause();
                      else player.play();
                    } catch {}
                    wakeHud();
                  }}
                  style={styles.iconPill}
                >
                  {isPlaying ? <Pause size={18} color="#fafafa" /> : <Play size={18} color="#fafafa" />}
                </TouchableOpacity>

                <Text style={styles.timeText}>
                  {formatDuration(currentTime) || '0:00'} / {formatDuration(duration) || '0:00'}
                </Text>
              </View>

              <View style={styles.bottomRight}>
                <TouchableOpacity
                  onPress={() => {
                    const nextIdx = (speedIdx + 1) % SPEED_OPTIONS.length;
                    setSpeedIdx(nextIdx);
                    try {
                      player.playbackRate = SPEED_OPTIONS[nextIdx];
                    } catch {}
                    wakeHud();
                  }}
                  style={styles.chipBtn}
                >
                  <Text style={styles.chipText}>{speed}x</Text>
                </TouchableOpacity>

                <TouchableOpacity
                  onPress={() => {
                    videoViewRef.current?.startPictureInPicture().catch(() => {});
                  }}
                  style={styles.iconPill}
                  accessibilityLabel="Picture in Picture"
                >
                  <PictureInPicture2 size={17} color="#fafafa" />
                </TouchableOpacity>
              </View>
            </View>
          </View>
        )}
      </View>
    </Modal>
  );
};

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: '#000000',
  },
  centerOverlay: {
    ...StyleSheet.absoluteFillObject,
    alignItems: 'center',
    justifyContent: 'center',
  },
  topCenterBoost: {
    position: 'absolute',
    top: 64,
    left: 0,
    right: 0,
    alignItems: 'center',
  },
  bannerPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: 'rgba(17,17,20,0.85)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.2)',
    paddingHorizontal: 16,
    paddingVertical: 9,
    borderRadius: 999,
  },
  bannerText: {
    color: '#fafafa',
    fontSize: 13,
    fontWeight: '700',
  },
  topBar: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    paddingTop: 18,
    paddingHorizontal: 16,
    paddingBottom: 16,
    backgroundColor: 'rgba(0,0,0,0.68)',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  titleWrap: {
    flex: 1,
  },
  title: {
    color: '#fafafa',
    fontSize: 15,
    fontWeight: '700',
  },
  subtitle: {
    color: '#a1a1aa',
    fontSize: 11,
    marginTop: 2,
  },
  topActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  iconPill: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: 'rgba(255,255,255,0.12)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  chipBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    height: 34,
    paddingHorizontal: 11,
    borderRadius: 17,
    backgroundColor: 'rgba(255,255,255,0.14)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.18)',
  },
  chipText: {
    color: '#fafafa',
    fontSize: 12,
    fontWeight: '700',
  },
  bottomBar: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    paddingHorizontal: 16,
    paddingTop: 12,
    paddingBottom: 20,
    backgroundColor: 'rgba(0,0,0,0.72)',
    gap: 10,
  },
  seekHitArea: {
    paddingVertical: 10,
  },
  seekTrack: {
    height: 4,
    borderRadius: 2,
    backgroundColor: 'rgba(255,255,255,0.25)',
    overflow: 'hidden',
  },
  seekFill: {
    height: '100%',
    backgroundColor: '#fafafa',
  },
  bottomControls: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  bottomLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  bottomRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  timeText: {
    color: '#e4e4e7',
    fontSize: 12,
    fontWeight: '600',
  },
  unlockFab: {
    position: 'absolute',
    bottom: 28,
    alignSelf: 'center',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 999,
    backgroundColor: 'rgba(17,17,20,0.88)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.25)',
  },
  unlockText: {
    color: '#fafafa',
    fontSize: 12,
    fontWeight: '700',
  },
});
