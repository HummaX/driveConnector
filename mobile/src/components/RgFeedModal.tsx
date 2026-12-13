import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Image,
  Modal,
  NativeScrollEvent,
  NativeSyntheticEvent,
  Pressable,
  StatusBar,
  StyleSheet,
  Text,
  TouchableOpacity,
  useWindowDimensions,
  View,
  ViewToken,
} from 'react-native';
import { VideoSource, VideoView, useVideoPlayer } from 'expo-video';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  ArrowLeft,
  Check,
  Cloud,
  Download,
  ExternalLink,
  Heart,
  Maximize2,
  Play,
  RotateCw,
  Search,
  Shuffle,
  UserCheck,
  UserPlus,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react-native';
import { formatDuration } from '../utils/format';
import { buildFindFullSceneTargets } from '../utils/browserConfig';
import {
  formatCompactCount,
  getRgMediaHeaders,
  RgGifItem,
} from '../utils/redgifsParser';
import { PlayerSeekBar } from './PlayerSeekBar';

interface RgFeedModalProps {
  visible: boolean;
  items: RgGifItem[];
  initialIndex: number;
  favoriteIds: Record<string, boolean>;
  followedCreators?: Record<string, boolean>;
  initialLoungeMode?: boolean;
  onClose: () => void;
  onToggleFavorite: (item: RgGifItem) => void;
  onToggleFollowCreator?: (username: string) => void;
  onFindFullScene?: (url: string, label: string) => void;
  onSelectCreator: (username: string) => void;
  onSelectTag: (tag: string) => void;
  onStartDownload: (url: string, title: string, headers?: Record<string, string>) => void;
  onSaveToCloud: (item: RgGifItem) => Promise<void>;
  onOpenFullPlayer: (item: RgGifItem, quality: 'hd' | 'sd') => void;
  onEndReached?: () => void;
}

interface ActiveVideoProps {
  streamUrl: string;
  fallbackUrl: string;
  posterUrl: string;
  muted: boolean;
  fallbackDuration: number;
  bottomSafe: number;
  onToggleMute: () => void;
}

const RgActiveVideo: React.FC<ActiveVideoProps> = ({
  streamUrl,
  fallbackUrl,
  posterUrl,
  muted,
  fallbackDuration,
  bottomSafe,
  onToggleMute,
}) => {
  const [activeUrl, setActiveUrl] = useState(streamUrl);
  const [userPaused, setUserPaused] = useState(false);
  const [isBuffering, setIsBuffering] = useState(true);
  const [hasStarted, setHasStarted] = useState(false);
  const [playbackError, setPlaybackError] = useState<string | null>(null);
  const [currentTime, setCurrentTime] = useState(0);
  const [bufferedTime, setBufferedTime] = useState(0);
  const [duration, setDuration] = useState(fallbackDuration);

  const triedFallbackRef = useRef(false);
  const userPausedRef = useRef(false);
  userPausedRef.current = userPaused;
  const hasStartedRef = useRef(false);
  hasStartedRef.current = hasStarted;
  const playbackErrorRef = useRef<string | null>(null);
  playbackErrorRef.current = playbackError;
  const activeUrlRef = useRef(activeUrl);
  activeUrlRef.current = activeUrl;
  const fallbackUrlRef = useRef(fallbackUrl);
  fallbackUrlRef.current = fallbackUrl;

  useEffect(() => {
    triedFallbackRef.current = false;
    setActiveUrl(streamUrl);
    setHasStarted(false);
    setPlaybackError(null);
    setIsBuffering(true);
    setCurrentTime(0);
    setBufferedTime(0);
  }, [streamUrl]);

  const videoSource: VideoSource = useMemo(() => {
    if (!activeUrl) return null;
    if (activeUrl.startsWith('file://')) return activeUrl;
    return {
      uri: activeUrl,
      headers: getRgMediaHeaders(),
    };
  }, [activeUrl]);

  const player = useVideoPlayer(videoSource, (p) => {
    p.loop = true;
    p.muted = muted;
    p.timeUpdateEventInterval = 0.15;
    try {
      p.bufferOptions = {
        preferredForwardBufferDuration: 6,
        minBufferForPlayback: 0.25,
        maxBufferBytes: 10 * 1024 * 1024,
        prioritizeTimeOverSizeThreshold: false,
      };
    } catch {
      // ignore on platforms without bufferOptions
    }
    p.play();
  });

  useEffect(() => {
    try {
      player.muted = muted;
    } catch {
      // ignore if unmounted
    }
  }, [player, muted]);

  useEffect(() => {
    try {
      if (!userPaused) {
        player.play();
      } else {
        player.pause();
      }
    } catch {
      // ignore if unmounted
    }
  }, [player, userPaused]);

  useEffect(() => {
    const s1 = player.addListener('statusChange', (ev) => {
      if (ev.status === 'loading') {
        setIsBuffering(true);
      } else if (ev.status === 'readyToPlay') {
        setIsBuffering(false);
        setPlaybackError(null);
        if (player.duration > 0) setDuration(player.duration);
        if (!userPausedRef.current) {
          try {
            player.play();
          } catch {
            // ignore play race
          }
        }
      } else if (ev.status === 'error') {
        const fb = fallbackUrlRef.current;
        if (fb && fb !== activeUrlRef.current && !triedFallbackRef.current) {
          triedFallbackRef.current = true;
          setPlaybackError(null);
          setIsBuffering(true);
          setHasStarted(false);
          setActiveUrl(fb);
        } else {
          setIsBuffering(false);
          setPlaybackError('Unable to load video');
        }
      }
    });
    const s2 = player.addListener('playingChange', (ev) => {
      if (ev.isPlaying) {
        setIsBuffering(false);
        setHasStarted(true);
        setPlaybackError(null);
      }
    });
    const s3 = player.addListener('timeUpdate', (ev) => {
      const t = Math.max(0, Number(ev.currentTime || 0));
      setCurrentTime(t);
      setBufferedTime(Math.max(0, Number(ev.bufferedPosition || 0)));
      if (t > 0.05) {
        setHasStarted(true);
        setIsBuffering(false);
      }
      if (player.duration > 0) setDuration(player.duration);
    });
    return () => {
      s1.remove();
      s2.remove();
      s3.remove();
    };
  }, [player]);

  // Stall watchdog: if ExoPlayer stalls before first frame, fall back or re-trigger play
  useEffect(() => {
    if (hasStarted || userPaused || playbackError) return;
    const timer = setTimeout(() => {
      if (hasStartedRef.current || userPausedRef.current || playbackErrorRef.current) return;
      const fb = fallbackUrlRef.current;
      if (fb && fb !== activeUrlRef.current && !triedFallbackRef.current) {
        triedFallbackRef.current = true;
        setHasStarted(false);
        setIsBuffering(true);
        setActiveUrl(fb);
      } else {
        try {
          player.play();
        } catch {
          // ignore play retry failure
        }
      }
    }, 4500);
    return () => clearTimeout(timer);
  }, [hasStarted, userPaused, playbackError, activeUrl, player]);

  const handleRetry = useCallback(() => {
    triedFallbackRef.current = false;
    setPlaybackError(null);
    setHasStarted(false);
    setIsBuffering(true);
    setUserPaused(false);
    try {
      if (activeUrlRef.current !== streamUrl) {
        setActiveUrl(streamUrl);
      } else if (videoSource) {
        player.replace(videoSource);
        player.play();
      }
    } catch {
      // ignore replace error
    }
  }, [player, streamUrl, videoSource]);

  const effectiveDuration = Math.max(duration, fallbackDuration, 0.1);

  return (
    <View style={StyleSheet.absoluteFill}>
      <VideoView
        player={player}
        style={StyleSheet.absoluteFill}
        contentFit="contain"
        nativeControls={false}
      />

      {(!hasStarted || Boolean(playbackError)) && posterUrl ? (
        <View style={StyleSheet.absoluteFill} pointerEvents="none">
          <Image
            source={
              posterUrl.startsWith('file://')
                ? { uri: posterUrl }
                : { uri: posterUrl, headers: getRgMediaHeaders() }
            }
            style={StyleSheet.absoluteFill}
            resizeMode="contain"
          />
        </View>
      ) : null}

      <Pressable
        style={StyleSheet.absoluteFill}
        onPress={() => setUserPaused((p) => !p)}
      />

      {isBuffering && !userPaused && !playbackError ? (
        <View style={styles.centerSpinner} pointerEvents="none">
          <ActivityIndicator size="large" color="#fb7185" />
        </View>
      ) : null}

      {userPaused && !playbackError ? (
        <Pressable
          onPress={() => setUserPaused(false)}
          style={styles.centerSpinner}
        >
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

      {/* Bottom Interactive GIF Progress Bar */}
      <View style={[styles.progressDock, { bottom: bottomSafe }]}>
        <PlayerSeekBar
          currentTime={currentTime}
          bufferedTime={bufferedTime}
          duration={effectiveDuration}
          onScrubEnd={(targetSeconds) => {
            try {
              player.currentTime = targetSeconds;
              setCurrentTime(targetSeconds);
            } catch {
              // ignore seek race
            }
          }}
        />
        <View style={styles.progressMetaRow}>
          <Text style={styles.progressTimeText}>
            {formatDuration(currentTime) || '0:00'} / {formatDuration(effectiveDuration) || '0:00'}
          </Text>
          <TouchableOpacity onPress={onToggleMute} style={styles.muteStatusChip} hitSlop={8}>
            {muted ? (
              <VolumeX size={11} color="#fda4af" />
            ) : (
              <Volume2 size={11} color="#e4e4e7" />
            )}
            <Text style={styles.muteStatusText}>{muted ? 'Muted · Tap to unmute' : 'Sound on'}</Text>
          </TouchableOpacity>
        </View>
      </View>
    </View>
  );
};

interface SlideProps {
  item: RgGifItem;
  index: number;
  totalCount: number;
  slideHeight: number;
  topInset: number;
  bottomSafe: number;
  isActive: boolean;
  muted: boolean;
  quality: 'hd' | 'sd';
  isFavorited: boolean;
  isFollowed: boolean;
  loungeMode: boolean;
  savingCloud: boolean;
  savedCloud: boolean;
  onToggleMute: () => void;
  onToggleQuality: () => void;
  onToggleLounge: () => void;
  onClose: () => void;
  onToggleFavorite: () => void;
  onToggleFollow: () => void;
  onOpenFindFull: () => void;
  onSelectCreator: () => void;
  onSelectTag: (tag: string) => void;
  onDownload: () => void;
  onSaveCloud: () => void;
  onOpenFull: () => void;
}

const RgSlide: React.FC<SlideProps> = React.memo(
  ({
    item,
    index,
    totalCount,
    slideHeight,
    topInset,
    bottomSafe,
    isActive,
    muted,
    quality,
    isFavorited,
    isFollowed,
    loungeMode,
    savingCloud,
    savedCloud,
    onToggleMute,
    onToggleQuality,
    onToggleLounge,
    onClose,
    onToggleFavorite,
    onToggleFollow,
    onOpenFindFull,
    onSelectCreator,
    onSelectTag,
    onDownload,
    onSaveCloud,
    onOpenFull,
  }) => {
    const streamUrl = quality === 'hd' ? item.hdUrl || item.sdUrl : item.sdUrl || item.hdUrl;
    const altUrl = quality === 'hd' ? item.sdUrl : item.hdUrl;
    const fallbackUrl = altUrl && altUrl !== streamUrl ? altUrl : '';
    const poster = item.posterUrl || item.thumbnailUrl;

    return (
      <View style={[styles.slide, { height: slideHeight }]}>
        {isActive ? (
          <RgActiveVideo
            key={item.id}
            streamUrl={streamUrl}
            fallbackUrl={fallbackUrl}
            posterUrl={poster}
            muted={muted}
            fallbackDuration={item.duration}
            bottomSafe={bottomSafe}
            onToggleMute={onToggleMute}
          />
        ) : poster ? (
          <Image source={{ uri: poster, headers: getRgMediaHeaders() }} style={StyleSheet.absoluteFill} resizeMode="contain" />
        ) : null}

        {/* Top Bar */}
        <View style={[styles.topOverlay, { top: topInset }]}>
          <TouchableOpacity onPress={onClose} style={styles.topIconBtn} accessibilityLabel="Close feed">
            <ArrowLeft size={20} color="#ffffff" />
          </TouchableOpacity>
          <View style={styles.topRightPills}>
            <TouchableOpacity
              onPress={onToggleLounge}
              style={[styles.qualityPill, loungeMode && styles.loungePillActive]}
            >
              <Shuffle size={11} color={loungeMode ? '#e9d5ff' : '#d4d4d8'} />
              <Text style={[styles.qualityPillText, loungeMode && { color: '#e9d5ff' }]}>
                {loungeMode ? 'Lounge' : 'Auto'}
              </Text>
            </TouchableOpacity>
            <TouchableOpacity onPress={onToggleQuality} style={styles.qualityPill}>
              <Text style={styles.qualityPillText}>{quality.toUpperCase()}</Text>
            </TouchableOpacity>
            <View style={styles.countPill}>
              <Text style={styles.countPillText}>
                {index + 1} / {totalCount}
              </Text>
            </View>
          </View>
        </View>

        {/* Right Action Rail */}
        <View style={[styles.rightRail, { bottom: bottomSafe + 72 }]}>
          <TouchableOpacity onPress={onToggleFavorite} style={styles.railBtn}>
            <View style={[styles.railCircle, isFavorited && styles.railCircleFav]}>
              <Heart
                size={21}
                color={isFavorited ? '#fb7185' : '#ffffff'}
                fill={isFavorited ? '#fb7185' : 'none'}
              />
            </View>
            <Text style={styles.railLabel}>{formatCompactCount(item.likes + (isFavorited ? 1 : 0))}</Text>
          </TouchableOpacity>

          <TouchableOpacity onPress={onToggleMute} style={styles.railBtn}>
            <View style={[styles.railCircle, !muted && styles.railCircleActive]}>
              {muted ? (
                <VolumeX size={20} color="#fda4af" />
              ) : (
                <Volume2 size={20} color="#ffffff" />
              )}
            </View>
            <Text style={styles.railLabel}>
              {!item.hasAudio ? 'Silent' : muted ? 'Muted' : 'Sound'}
            </Text>
          </TouchableOpacity>

          <TouchableOpacity onPress={onDownload} style={styles.railBtn}>
            <View style={styles.railCircle}>
              <Download size={20} color="#ffffff" />
            </View>
            <Text style={styles.railLabel}>Save</Text>
          </TouchableOpacity>

          <TouchableOpacity
            onPress={onSaveCloud}
            disabled={savingCloud || savedCloud}
            style={styles.railBtn}
          >
            <View style={[styles.railCircle, savedCloud && styles.railCircleCloud]}>
              {savingCloud ? (
                <ActivityIndicator size="small" color="#34d399" />
              ) : savedCloud ? (
                <Check size={20} color="#34d399" />
              ) : (
                <Cloud size={20} color="#ffffff" />
              )}
            </View>
            <Text style={styles.railLabel}>{savedCloud ? 'In Cloud' : 'Cloud'}</Text>
          </TouchableOpacity>

          <TouchableOpacity onPress={onOpenFindFull} style={styles.railBtn}>
            <View style={styles.railCircle}>
              <Search size={18} color="#7dd3fc" />
            </View>
            <Text style={styles.railLabel}>Full Vid</Text>
          </TouchableOpacity>

          <TouchableOpacity onPress={onOpenFull} style={styles.railBtn}>
            <View style={styles.railCircle}>
              <Maximize2 size={18} color="#ffffff" />
            </View>
            <Text style={styles.railLabel}>Player</Text>
          </TouchableOpacity>
        </View>

        {/* Bottom Info Overlay above Progress Bar */}
        <View style={[styles.bottomInfo, { bottom: bottomSafe + 64 }]} pointerEvents="box-none">
          <View style={styles.creatorRow}>
            <TouchableOpacity onPress={onSelectCreator} style={styles.creatorPill}>
              <Text style={styles.creatorText}>@{item.userName}</Text>
            </TouchableOpacity>
            {item.userName && item.userName !== 'vault' && item.userName !== 'reddit' && (
              <TouchableOpacity
                onPress={onToggleFollow}
                style={[styles.followBtn, isFollowed && styles.followBtnActive]}
              >
                {isFollowed ? (
                  <UserCheck size={11} color="#052e16" />
                ) : (
                  <UserPlus size={11} color="#f4f4f5" />
                )}
                <Text style={[styles.followBtnText, isFollowed && { color: '#052e16' }]}>
                  {isFollowed ? 'Following' : 'Follow'}
                </Text>
              </TouchableOpacity>
            )}
            <Text style={styles.viewsText}>{formatCompactCount(item.views)} views</Text>
          </View>
          {item.tags.length > 0 && (
            <View style={styles.tagsRow}>
              {item.tags.slice(0, 4).map((tag) => (
                <TouchableOpacity key={tag} onPress={() => onSelectTag(tag)} style={styles.tagChip}>
                  <Text style={styles.tagText}>#{tag}</Text>
                </TouchableOpacity>
              ))}
            </View>
          )}
        </View>
      </View>
    );
  }
);

export const RgFeedModal: React.FC<RgFeedModalProps> = ({
  visible,
  items,
  initialIndex,
  favoriteIds,
  followedCreators = {},
  initialLoungeMode = false,
  onClose,
  onToggleFavorite,
  onToggleFollowCreator,
  onFindFullScene,
  onSelectCreator,
  onSelectTag,
  onStartDownload,
  onSaveToCloud,
  onOpenFullPlayer,
  onEndReached,
}) => {
  const { height: winHeight } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const topInset = Math.max(insets.top + 8, 38);
  const bottomSafe = Math.max(insets.bottom, 16) + 12;
  const [containerHeight, setContainerHeight] = useState(0);
  const slideHeight = containerHeight > 0 ? containerHeight : Math.max(480, winHeight);
  const safeInitialIndex =
    items.length > 0 ? Math.max(0, Math.min(items.length - 1, initialIndex)) : 0;

  const [activeIndex, setActiveIndex] = useState(safeInitialIndex);
  const [muted, setMuted] = useState(true); // Always start muted on open
  const [quality, setQuality] = useState<'hd' | 'sd'>('sd');
  const [loungeMode, setLoungeMode] = useState(initialLoungeMode);
  const [findFullItem, setFindFullItem] = useState<RgGifItem | null>(null);
  const [savingId, setSavingId] = useState<string | null>(null);
  const [savedIds, setSavedIds] = useState<Record<string, boolean>>({});
  const [inlineNotice, setInlineNotice] = useState<string | null>(null);

  const flatListRef = useRef<FlatList<RgGifItem>>(null);
  const noticeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const wasVisibleRef = useRef(false);
  const didInitialAlignRef = useRef(false);
  const viewabilityConfig = useRef({ itemVisiblePercentThreshold: 60 }).current;

  useEffect(() => {
    if (!visible) {
      didInitialAlignRef.current = false;
      return;
    }
    if (containerHeight > 0 && !didInitialAlignRef.current) {
      didInitialAlignRef.current = true;
      if (safeInitialIndex > 0) {
        requestAnimationFrame(() => {
          flatListRef.current?.scrollToOffset({
            offset: safeInitialIndex * containerHeight,
            animated: false,
          });
        });
      }
    }
  }, [visible, containerHeight, safeInitialIndex]);

  const flashNotice = useCallback((msg: string) => {
    setInlineNotice(msg);
    if (noticeTimerRef.current) clearTimeout(noticeTimerRef.current);
    noticeTimerRef.current = setTimeout(() => setInlineNotice(null), 1800);
  }, []);

  useEffect(() => {
    const justOpened = visible && !wasVisibleRef.current;
    wasVisibleRef.current = visible;
    if (justOpened) {
      setMuted(true);
      setActiveIndex(safeInitialIndex);
      setLoungeMode(Boolean(initialLoungeMode));
      setFindFullItem(null);
      setInlineNotice(null);
    }
    return () => {
      if (noticeTimerRef.current) clearTimeout(noticeTimerRef.current);
    };
  }, [visible, safeInitialIndex, initialLoungeMode]);

  // Auto-Shuffle Lounge timer: advances smoothly every 12s when Lounge mode is active
  useEffect(() => {
    if (!visible || !loungeMode || findFullItem || items.length <= 1 || slideHeight <= 0) return;
    const timer = setInterval(() => {
      setActiveIndex((cur) => {
        const nextIdx = items.length > 2
          ? Math.floor(Math.random() * items.length)
          : (cur + 1) % items.length;
        const resolved = nextIdx === cur ? (cur + 1) % items.length : nextIdx;
        flatListRef.current?.scrollToOffset({ offset: resolved * slideHeight, animated: true });
        return resolved;
      });
    }, 12_000);
    return () => clearInterval(timer);
  }, [visible, loungeMode, findFullItem, items.length, slideHeight]);

  // Keep activeIndex in bounds if Saved items shrink, and prefetch upcoming posters
  useEffect(() => {
    if (!visible) return;
    if (items.length > 0 && activeIndex >= items.length) {
      setActiveIndex(items.length - 1);
    }
    for (let offset = 1; offset <= 3; offset += 1) {
      const nextItem = items[activeIndex + offset];
      const nextPoster = nextItem?.posterUrl || nextItem?.thumbnailUrl;
      if (nextPoster) {
        Image.prefetch(nextPoster).catch(() => {});
      }
    }
  }, [visible, activeIndex, items]);

  const onViewableItemsChanged = useRef(
    ({ viewableItems }: { viewableItems: Array<ViewToken> }) => {
      const firstVisible = viewableItems.find((v) => v.isViewable && typeof v.index === 'number');
      if (firstVisible && typeof firstVisible.index === 'number') {
        setActiveIndex(firstVisible.index);
      }
    }
  ).current;

  const handleMomentumScrollEnd = useCallback(
    (e: NativeSyntheticEvent<NativeScrollEvent>) => {
      const y = e.nativeEvent.contentOffset.y;
      const idx = Math.round(y / slideHeight);
      if (idx >= 0 && idx < items.length) {
        setActiveIndex(idx);
        if (idx >= items.length - 6) {
          onEndReached?.();
        }
      }
    },
    [slideHeight, items.length, onEndReached]
  );

  if (!visible || items.length === 0) return null;

  return (
    <Modal
      visible={visible}
      animationType="fade"
      presentationStyle="fullScreen"
      statusBarTranslucent
      onRequestClose={onClose}
    >
      <StatusBar hidden />
      <View
        style={styles.modalRoot}
        onLayout={(e) => {
          const h = Math.round(e.nativeEvent.layout.height);
          if (h >= 360 && Math.abs(h - containerHeight) > 2) setContainerHeight(h);
        }}
      >
        <FlatList
          ref={flatListRef}
          key="rg-feed-list"
          data={items}
          keyExtractor={(item) => item.id}
          pagingEnabled
          decelerationRate="fast"
          showsVerticalScrollIndicator={false}
          initialScrollIndex={safeInitialIndex}
          windowSize={3}
          maxToRenderPerBatch={2}
          initialNumToRender={2}
          getItemLayout={(_data, idx) => ({
            length: slideHeight,
            offset: slideHeight * idx,
            index: idx,
          })}
          onScrollToIndexFailed={({ index }) => {
            setTimeout(() => {
              flatListRef.current?.scrollToOffset({ offset: index * slideHeight, animated: false });
            }, 60);
          }}
          onViewableItemsChanged={onViewableItemsChanged}
          viewabilityConfig={viewabilityConfig}
          onMomentumScrollEnd={handleMomentumScrollEnd}
          renderItem={({ item, index }) => (
            <RgSlide
              item={item}
              index={index}
              totalCount={items.length}
              slideHeight={slideHeight}
              topInset={topInset}
              bottomSafe={bottomSafe}
              isActive={index === activeIndex}
              muted={muted}
              quality={quality}
              isFavorited={Boolean(favoriteIds[item.id])}
              isFollowed={Boolean(followedCreators[(item.userName || '').toLowerCase()])}
              loungeMode={loungeMode}
              savingCloud={savingId === item.id}
              savedCloud={Boolean(savedIds[item.id])}
              onToggleMute={() => setMuted((m) => !m)}
              onToggleQuality={() => {
                const next = quality === 'hd' ? 'sd' : 'hd';
                setQuality(next);
                flashNotice(`Quality: ${next.toUpperCase()}`);
              }}
              onToggleLounge={() => {
                const next = !loungeMode;
                setLoungeMode(next);
                flashNotice(next ? 'Auto-Shuffle Lounge ON (12s)' : 'Lounge OFF');
              }}
              onClose={onClose}
              onToggleFavorite={() => onToggleFavorite(item)}
              onToggleFollow={() => {
                onToggleFollowCreator?.(item.userName);
                const nowFollowed = !followedCreators[(item.userName || '').toLowerCase()];
                flashNotice(nowFollowed ? `Following @${item.userName}` : `Unfollowed @${item.userName}`);
              }}
              onOpenFindFull={() => setFindFullItem(item)}
              onSelectCreator={() => {
                onClose();
                onSelectCreator(item.userName);
              }}
              onSelectTag={(tag) => {
                onClose();
                onSelectTag(tag);
              }}
              onDownload={() => {
                const dlUrl = quality === 'hd' ? item.hdUrl || item.sdUrl : item.sdUrl || item.hdUrl;
                const cleanTitle = `${item.userName}_${item.id}.mp4`;
                onStartDownload(dlUrl, cleanTitle, getRgMediaHeaders());
                flashNotice('Added to Downloads');
              }}
              onSaveCloud={async () => {
                setSavingId(item.id);
                try {
                  await onSaveToCloud(item);
                  setSavedIds((prev) => ({ ...prev, [item.id]: true }));
                  flashNotice('Saved to Cloud Library');
                } catch {
                  flashNotice('Cloud save failed');
                } finally {
                  setSavingId(null);
                }
              }}
              onOpenFull={() => onOpenFullPlayer(item, quality)}
            />
          )}
        />

        {inlineNotice && (
          <View style={[styles.inlineToast, { top: topInset + 52 }]} pointerEvents="none">
            <Text style={styles.inlineToastText}>{inlineNotice}</Text>
          </View>
        )}

        {/* Find Full Scene Target Picker */}
        {findFullItem && (
          <Pressable style={styles.findSheetBackdrop} onPress={() => setFindFullItem(null)}>
            <Pressable style={styles.findSheetCard} onPress={(e) => e.stopPropagation()}>
              <View style={styles.findSheetHeader}>
                <View>
                  <Text style={styles.findSheetTitle}>Find Full Scene</Text>
                  <Text style={styles.findSheetSub} numberOfLines={1}>
                    @{findFullItem.userName} {findFullItem.tags.slice(0, 2).map((t) => `#${t}`).join(' ')}
                  </Text>
                </View>
                <TouchableOpacity onPress={() => setFindFullItem(null)} hitSlop={8}>
                  <X size={18} color="#a1a1aa" />
                </TouchableOpacity>
              </View>
              <View style={styles.findTargetsGrid}>
                {buildFindFullSceneTargets(findFullItem.userName, findFullItem.tags).map((tgt) => (
                  <TouchableOpacity
                    key={tgt.id}
                    onPress={() => {
                      setFindFullItem(null);
                      onClose();
                      onFindFullScene?.(tgt.url, tgt.label);
                    }}
                    style={[styles.findTargetBtn, { borderColor: `${tgt.color}55` }]}
                  >
                    <ExternalLink size={14} color={tgt.color} />
                    <Text style={styles.findTargetText}>{tgt.label}</Text>
                  </TouchableOpacity>
                ))}
              </View>
            </Pressable>
          </Pressable>
        )}
      </View>
    </Modal>
  );
};

const styles = StyleSheet.create({
  modalRoot: {
    flex: 1,
    backgroundColor: '#000000',
  },
  slide: {
    width: '100%',
    backgroundColor: '#05050a',
    position: 'relative',
    justifyContent: 'center',
  },
  centerSpinner: {
    ...StyleSheet.absoluteFillObject,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pausedCircle: {
    width: 64,
    height: 64,
    borderRadius: 32,
    backgroundColor: 'rgba(0,0,0,0.62)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.28)',
    alignItems: 'center',
    justifyContent: 'center',
    paddingLeft: 3,
  },
  retryPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 999,
    backgroundColor: 'rgba(17,17,24,0.88)',
    borderWidth: 1,
    borderColor: 'rgba(251,113,133,0.5)',
  },
  retryPillText: {
    color: '#fafafa',
    fontSize: 13,
    fontWeight: '700',
  },
  topOverlay: {
    position: 'absolute',
    top: 38,
    left: 14,
    right: 14,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  topIconBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: 'rgba(0,0,0,0.55)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.16)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  topRightPills: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  qualityPill: {
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: 999,
    backgroundColor: 'rgba(244,63,94,0.25)',
    borderWidth: 1,
    borderColor: 'rgba(251,113,133,0.5)',
  },
  qualityPillText: { color: '#fecdd3', fontSize: 11, fontWeight: '800' },
  countPill: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 999,
    backgroundColor: 'rgba(0,0,0,0.55)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.16)',
  },
  countPillText: { color: '#e4e4e7', fontSize: 11, fontWeight: '700' },
  rightRail: {
    position: 'absolute',
    right: 12,
    bottom: 92,
    alignItems: 'center',
    gap: 14,
  },
  railBtn: {
    alignItems: 'center',
    gap: 3,
  },
  railCircle: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: 'rgba(12,12,18,0.68)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.18)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  railCircleFav: {
    backgroundColor: 'rgba(244,63,94,0.22)',
    borderColor: 'rgba(251,113,133,0.5)',
  },
  railCircleActive: {
    backgroundColor: 'rgba(167,139,250,0.22)',
    borderColor: 'rgba(167,139,250,0.5)',
  },
  railCircleCloud: {
    backgroundColor: 'rgba(52,211,153,0.2)',
    borderColor: 'rgba(52,211,153,0.5)',
  },
  railLabel: {
    color: '#e4e4e7',
    fontSize: 10.5,
    fontWeight: '700',
    textShadowColor: 'rgba(0,0,0,0.8)',
    textShadowRadius: 4,
  },
  bottomInfo: {
    position: 'absolute',
    left: 14,
    right: 74,
    bottom: 84,
    gap: 8,
  },
  creatorRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  creatorPill: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
    backgroundColor: 'rgba(0,0,0,0.62)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.18)',
  },
  creatorText: {
    color: '#ffffff',
    fontSize: 12.5,
    fontWeight: '800',
  },
  viewsText: {
    color: '#d4d4d8',
    fontSize: 11.5,
    fontWeight: '600',
  },
  tagsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  tagChip: {
    paddingHorizontal: 8,
    paddingVertical: 3.5,
    borderRadius: 999,
    backgroundColor: 'rgba(0,0,0,0.55)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.14)',
  },
  tagText: {
    color: '#e4e4e7',
    fontSize: 10.5,
    fontWeight: '600',
  },
  progressDock: {
    position: 'absolute',
    left: 14,
    right: 14,
    bottom: 28,
    gap: 2,
    zIndex: 20,
    elevation: 6,
  },
  progressMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: -4,
  },
  progressTimeText: {
    color: '#d4d4d8',
    fontSize: 11,
    fontWeight: '700',
  },
  muteStatusChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
    backgroundColor: 'rgba(0,0,0,0.58)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.12)',
  },
  muteStatusText: {
    color: '#e4e4e7',
    fontSize: 10,
    fontWeight: '600',
  },
  inlineToast: {
    position: 'absolute',
    top: 90,
    alignSelf: 'center',
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 999,
    backgroundColor: 'rgba(17,17,24,0.92)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.2)',
  },
  inlineToastText: {
    color: '#fafafa',
    fontSize: 12,
    fontWeight: '700',
  },
  loungePillActive: {
    backgroundColor: 'rgba(139,92,246,0.35)',
    borderColor: 'rgba(196,181,253,0.6)',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  followBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 9,
    paddingVertical: 4.5,
    borderRadius: 999,
    backgroundColor: 'rgba(255,255,255,0.16)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.22)',
  },
  followBtnActive: {
    backgroundColor: '#34d399',
    borderColor: '#6ee7b7',
  },
  followBtnText: {
    color: '#f4f4f5',
    fontSize: 11,
    fontWeight: '800',
  },
  findSheetBackdrop: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(0,0,0,0.72)',
    justifyContent: 'flex-end',
    zIndex: 40,
  },
  findSheetCard: {
    backgroundColor: '#161622',
    borderTopLeftRadius: 22,
    borderTopRightRadius: 22,
    borderTopWidth: 1,
    borderColor: 'rgba(255,255,255,0.12)',
    padding: 18,
    gap: 14,
  },
  findSheetHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  findSheetTitle: { color: '#fafafa', fontSize: 16, fontWeight: '800' },
  findSheetSub: { color: '#a1a1aa', fontSize: 12, marginTop: 2 },
  findTargetsGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
  },
  findTargetBtn: {
    width: '48%',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: '#1e1e2e',
    borderWidth: 1,
    borderRadius: 12,
    paddingVertical: 12,
  },
  findTargetText: { color: '#f4f4f5', fontSize: 13, fontWeight: '700' },
});
