import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Animated,
  Pressable,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { Image } from 'expo-image';
import { VideoView } from 'expo-video';
import { Heart, Play, RotateCw, Volume2, VolumeX } from 'lucide-react-native';
import { formatDuration } from '../../utils/format';
import { PlayerSeekBar } from '../PlayerSeekBar';
import { rgFeedStyles as styles } from './rgFeedStyles';
import { rgFeedSheetStyles as sheetStyles } from './rgFeedSheetStyles';
import { headersForRgMediaUrl, useRgActivePlayer } from './useRgActivePlayer';

interface RgActiveVideoProps {
  streamUrl: string;
  fallbackUrl: string;
  posterUrl: string;
  isActive: boolean;
  muted: boolean;
  hasAudio?: boolean;
  fallbackDuration: number;
  bottomSafe: number;
  onToggleMute: () => void;
  onDoubleTapLike: () => void;
}

export const RgActiveVideo: React.FC<RgActiveVideoProps> = ({
  streamUrl,
  fallbackUrl,
  posterUrl,
  isActive,
  muted,
  hasAudio = true,
  fallbackDuration,
  bottomSafe,
  onToggleMute,
  onDoubleTapLike,
}) => {
  const {
    player,
    userPaused,
    setUserPaused,
    isBuffering,
    hasStarted,
    playbackError,
    currentTime,
    bufferedTime,
    effectiveDuration,
    handleRetry,
    seekTo,
  } = useRgActivePlayer({
    streamUrl,
    fallbackUrl,
    isActive,
    muted,
    fallbackDuration,
  });

  const [showHeartPop, setShowHeartPop] = useState(false);
  const heartScale = useRef(new Animated.Value(0)).current;
  const heartOpacity = useRef(new Animated.Value(0)).current;
  const lastTapAtRef = useRef(0);
  const singleTapTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => () => {
    if (singleTapTimerRef.current) clearTimeout(singleTapTimerRef.current);
  }, []);

  const triggerHeartPop = useCallback(() => {
    setShowHeartPop(true);
    heartScale.setValue(0.4);
    heartOpacity.setValue(1);
    Animated.sequence([
      Animated.spring(heartScale, {
        toValue: 1.15,
        friction: 4,
        tension: 120,
        useNativeDriver: true,
      }),
      Animated.timing(heartOpacity, {
        toValue: 0,
        duration: 280,
        useNativeDriver: true,
      }),
    ]).start(() => setShowHeartPop(false));
  }, [heartScale, heartOpacity]);

  const handleSurfaceTap = useCallback(() => {
    const now = Date.now();
    if (now - lastTapAtRef.current < 260) {
      if (singleTapTimerRef.current) {
        clearTimeout(singleTapTimerRef.current);
        singleTapTimerRef.current = null;
      }
      lastTapAtRef.current = 0;
      triggerHeartPop();
      onDoubleTapLike();
      return;
    }
    lastTapAtRef.current = now;
    if (singleTapTimerRef.current) clearTimeout(singleTapTimerRef.current);
    singleTapTimerRef.current = setTimeout(() => {
      singleTapTimerRef.current = null;
      setUserPaused((p) => !p);
    }, 220);
  }, [triggerHeartPop, onDoubleTapLike, setUserPaused]);

  const posterHeaders = posterUrl && !posterUrl.startsWith('file://') ? headersForRgMediaUrl(posterUrl) : undefined;

  return (
    <View style={StyleSheet.absoluteFill}>
      <VideoView
        player={player}
        style={StyleSheet.absoluteFill}
        contentFit="contain"
        nativeControls={false}
        allowsPictureInPicture={false}
      />

      {(!isActive || !hasStarted || Boolean(playbackError)) && posterUrl ? (
        <View style={StyleSheet.absoluteFill} pointerEvents="none">
          <Image
            source={posterHeaders ? { uri: posterUrl, headers: posterHeaders } : { uri: posterUrl }}
            style={StyleSheet.absoluteFill}
            contentFit="contain"
            cachePolicy="memory-disk"
          />
        </View>
      ) : null}

      {isActive ? (
        <>
          <Pressable style={StyleSheet.absoluteFill} onPress={handleSurfaceTap} />

          {showHeartPop ? (
            <Animated.View
              pointerEvents="none"
              style={[
                styles.centerSpinner,
                { opacity: heartOpacity, transform: [{ scale: heartScale }] },
              ]}
            >
              <Heart size={88} color="#fb7185" fill="#fb7185" />
            </Animated.View>
          ) : null}

          {isBuffering && !userPaused && !playbackError ? (
            <View style={styles.centerSpinner} pointerEvents="none">
              <ActivityIndicator size="large" color="#fb7185" />
            </View>
          ) : null}

          {userPaused && !playbackError ? (
            <Pressable onPress={() => setUserPaused(false)} style={styles.centerSpinner}>
              <View style={styles.pausedCircle}>
                <Play size={28} color="#ffffff" fill="#ffffff" />
              </View>
            </Pressable>
          ) : null}

          {playbackError ? (
            <View style={styles.centerSpinner}>
              <TouchableOpacity onPress={handleRetry} style={styles.retryPill}>
                <RotateCw size={15} color="#fafafa" />
                <Text style={styles.retryPillText}>Tap to Retry</Text>
              </TouchableOpacity>
            </View>
          ) : null}

          <View style={[sheetStyles.progressDock, { bottom: bottomSafe }]}>
            <PlayerSeekBar
              currentTime={currentTime}
              bufferedTime={bufferedTime}
              duration={effectiveDuration}
              onScrubEnd={seekTo}
            />
            <View style={sheetStyles.progressMetaRow}>
              <Text style={sheetStyles.progressTimeText}>
                {formatDuration(currentTime) || '0:00'} / {formatDuration(effectiveDuration) || '0:00'}
              </Text>
              {!hasAudio ? (
                <View style={sheetStyles.muteStatusChip}>
                  <VolumeX size={11} color="#a1a1aa" />
                  <Text style={sheetStyles.muteStatusText}>Silent clip</Text>
                </View>
              ) : (
                <TouchableOpacity onPress={onToggleMute} style={sheetStyles.muteStatusChip} hitSlop={8}>
                  {muted ? (
                    <VolumeX size={11} color="#fda4af" />
                  ) : (
                    <Volume2 size={11} color="#e4e4e7" />
                  )}
                  <Text style={sheetStyles.muteStatusText}>
                    {muted ? 'Muted · Tap to unmute' : 'Sound on'}
                  </Text>
                </TouchableOpacity>
              )}
            </View>
          </View>
        </>
      ) : null}
    </View>
  );
};
