import React from 'react';
import { ActivityIndicator, Text, TouchableOpacity, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ArrowLeft, Cloud, FastForward, Languages, Rewind, Sun, Unlock, Volume2, VolumeX, Zap } from 'lucide-react-native';
import { PlayerLaunchRequest } from '../../types';
import { formatBytes, formatCleanTitle, formatEta, formatSpeed } from '../../utils/format';
import { EMPTY_SERVER_FETCH, HudBannerState, ServerFetchState } from './playerTypes';
import { hudStyles as styles } from './playerHudStyles';
import { serverFetchStyles as fetchStyles } from './playerOverlayStyles';

interface PlayerServerFetchOverlayProps {
  request: PlayerLaunchRequest;
  serverFetch: ServerFetchState;
  hudBanner: HudBannerState | null;
  isBuffering: boolean;
  switchingAudio: boolean;
  driveTelemetryText: string;
  bufferedAheadSec: number;
  boost2x: boolean;
  skipRipple?: { side: 'left' | 'right'; totalSec: number; nonce: number } | null;
  showCornerTelemetry: boolean;
  hudVisible: boolean;
  locked: boolean;
  driveSpeedStr: string;
  loadedPct: number;
  onClose: () => void;
  onRetryFetch: () => void;
  onStreamDirectly: (uri: string) => void;
  onUnlock: () => void;
}

export const PlayerServerFetchOverlay: React.FC<PlayerServerFetchOverlayProps> = ({
  request,
  serverFetch,
  hudBanner,
  isBuffering,
  switchingAudio,
  driveTelemetryText,
  bufferedAheadSec,
  boost2x,
  skipRipple,
  showCornerTelemetry,
  hudVisible,
  locked,
  driveSpeedStr,
  loadedPct,
  onClose,
  onRetryFetch,
  onStreamDirectly,
  onUnlock,
}) => {
  const insets = useSafeAreaInsets();
  return (
  <>
    {!serverFetch.active && !hudBanner && (isBuffering || switchingAudio) && (
      <View style={styles.centerOverlay} pointerEvents="none">
        {request.isCloudStream && !switchingAudio ? (
          <View style={styles.driveFetchCard}>
            <View style={styles.driveFetchTop}>
              <Cloud size={17} color="#e5e7eb" />
              <Text style={styles.driveFetchTitle}>Fetching from Google Drive...</Text>
              <ActivityIndicator size="small" color="#e5e7eb" />
            </View>
            <Text style={styles.driveFetchMeta}>{driveTelemetryText}</Text>
            <View style={styles.driveFetchTrack}>
              <View
                style={[
                  styles.driveFetchFill,
                  { width: `${Math.max(12, Math.min(100, Math.round((bufferedAheadSec / 4) * 100)))}%` },
                ]}
              />
            </View>
          </View>
        ) : (
          <View style={styles.bannerPill}>
            <ActivityIndicator size="small" color="#fafafa" />
            <Text style={styles.bannerText}>{switchingAudio ? 'Switching audio...' : 'Buffering...'}</Text>
          </View>
        )}
      </View>
    )}

    {serverFetch.active && (
      <View style={fetchStyles.serverFetchOverlay}>
        <View style={[fetchStyles.serverFetchHeader, { top: Math.max(insets.top + 8, 18) }]}>
          <TouchableOpacity onPress={onClose} style={styles.iconPill} accessibilityLabel="Close player">
            <ArrowLeft size={20} color="#fafafa" />
          </TouchableOpacity>
          <Text numberOfLines={1} style={[styles.title, { flex: 1 }]}>
            {formatCleanTitle(request.title)}
          </Text>
        </View>

        <View style={fetchStyles.serverFetchCard}>
          <View style={fetchStyles.serverFetchTopRow}>
            <View style={fetchStyles.serverFetchIconBox}>
              <Cloud size={18} color="#e5e7eb" />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={fetchStyles.serverFetchHeading}>Downloading to Server First</Text>
              <Text numberOfLines={1} style={fetchStyles.serverFetchSub}>
                {serverFetch.stage || 'Fetching full file from Google Drive...'}
              </Text>
            </View>
            <Text style={fetchStyles.serverFetchPct}>{Math.round(serverFetch.percentage)}%</Text>
          </View>

          <View style={fetchStyles.serverFetchTrack}>
            <View style={[fetchStyles.serverFetchFill, { width: `${Math.max(3, Math.round(serverFetch.percentage))}%` }]} />
          </View>

          <View style={fetchStyles.serverFetchStatsRow}>
            <Text style={fetchStyles.serverFetchStatText}>
              {formatSpeed(serverFetch.speedBps) || (serverFetch.phase === 'starting' ? 'Connecting...' : '0 MB/s')}
            </Text>
            <Text style={fetchStyles.serverFetchStatText}>
              {serverFetch.totalBytes > 0
                ? `${formatBytes(serverFetch.downloadedBytes)} / ${formatBytes(serverFetch.totalBytes)}`
                : formatBytes(serverFetch.downloadedBytes)}
              {serverFetch.etaSeconds > 0 ? ` · ${formatEta(serverFetch.etaSeconds)} left` : ''}
            </Text>
          </View>

          {serverFetch.phase === 'error' && serverFetch.error ? (
            <View style={fetchStyles.serverFetchErrBox}>
              <Text style={fetchStyles.serverFetchErrText}>{serverFetch.error}</Text>
              <View style={fetchStyles.serverFetchErrBtns}>
                <TouchableOpacity onPress={onRetryFetch} style={fetchStyles.serverFetchRetryBtn}>
                  <Text style={fetchStyles.serverFetchRetryText}>Retry Fetch</Text>
                </TouchableOpacity>
                <TouchableOpacity onPress={() => onStreamDirectly(request.uri)} style={fetchStyles.serverFetchFallbackBtn}>
                  <Text style={fetchStyles.serverFetchFallbackText}>Stream Directly</Text>
                </TouchableOpacity>
              </View>
            </View>
          ) : (
            <Text style={fetchStyles.serverFetchHint}>
              Playback starts automatically at full server speed once the download finishes.
            </Text>
          )}
        </View>
      </View>
    )}

    {boost2x && (
      <View style={[styles.topCenterBoost, { top: Math.max(insets.top + 10, 30) }]} pointerEvents="none">
        <View style={styles.boostPill}>
          <Zap size={14} color="#f9fafb" fill="#e5e7eb" />
          <Text style={styles.boostText}>2× Speed</Text>
          <FastForward size={13} color="#e5e7eb" />
        </View>
      </View>
    )}

    {skipRipple && (
      <View
        key={skipRipple.nonce}
        pointerEvents="none"
        style={skipRipple.side === 'left' ? styles.skipRippleLeft : styles.skipRippleRight}
      >
        <View style={styles.skipRippleInner}>
          {skipRipple.side === 'left' ? (
            <Rewind size={24} color="#fafafa" fill="#fafafa" />
          ) : (
            <FastForward size={24} color="#fafafa" fill="#fafafa" />
          )}
          <Text style={styles.skipRippleText}>
            {skipRipple.side === 'left' ? `-${skipRipple.totalSec} sec` : `+${skipRipple.totalSec} sec`}
          </Text>
        </View>
      </View>
    )}

    {showCornerTelemetry && (
      <View
        pointerEvents="none"
        style={[
          styles.cornerTelemetryWrap,
          { top: hudVisible ? Math.max(insets.top, 14) + 58 : Math.max(insets.top, 14) + 6 },
        ]}
      >
        <View style={styles.cornerTelemetryPill}>
          <View style={styles.cornerTelemetryDot} />
          <Text style={styles.cornerTelemetryText}>
            {driveSpeedStr ? `${driveSpeedStr} · ` : ''}
            {loadedPct}% loaded
          </Text>
        </View>
      </View>
    )}

    {hudBanner && (
      <View style={styles.centerOverlay} pointerEvents="none">
        <View style={styles.bannerPill}>
          {hudBanner.kind === 'brightness' && <Sun size={16} color="#fafafa" />}
          {hudBanner.kind === 'volume' &&
            ((hudBanner.progress ?? 1) <= 0.01 ? <VolumeX size={16} color="#f87171" /> : <Volume2 size={16} color="#fafafa" />)}
          {hudBanner.kind === 'audio' && <Languages size={15} color="#fafafa" />}
          <View style={{ gap: 5 }}>
            <Text style={styles.bannerText}>{hudBanner.text}</Text>
            {typeof hudBanner.progress === 'number' && (
              <View style={styles.levelTrack}>
                <View style={[styles.levelFill, { width: `${Math.round(Math.max(0, Math.min(1, hudBanner.progress)) * 100)}%` }]} />
              </View>
            )}
          </View>
        </View>
      </View>
    )}

    {locked && hudVisible && (
      <TouchableOpacity onPress={onUnlock} style={[styles.unlockFab, { bottom: Math.max(insets.bottom + 18, 28) }]}>
        <Unlock size={18} color="#fafafa" />
        <Text style={styles.unlockText}>Unlock Screen</Text>
      </TouchableOpacity>
    )}
  </>
  );
};

export { EMPTY_SERVER_FETCH };
