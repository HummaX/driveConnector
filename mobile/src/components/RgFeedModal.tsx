import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Modal,
  NativeScrollEvent,
  NativeSyntheticEvent,
  StatusBar,
  StyleSheet,
  Text,
  View,
  ViewToken,
} from 'react-native';
import { Image } from 'expo-image';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { nativeBrowserBridge } from '../services/nativeBrowserBridge';
import { rgPreloadCache } from '../services/rgPreloadCache';
import { computePreloadTargets } from '../utils/rgPreloadQueue';
import { buildFindFullSceneTargets } from '../utils/browserConfig';
import { getRgMediaHeaders, resolveInitialFeedIndex, RgGifItem } from '../utils/redgifsParser';
import { RgSlide } from './rg/RgSlide';
import { headersForRgMediaUrl } from './rg/useRgActivePlayer';
import { useRgFeedActions } from './rg/useRgFeedActions';
import { rgFeedStyles as styles } from './rg/rgFeedStyles';
import { rgFeedSheetStyles as sheetStyles } from './rg/rgFeedSheetStyles';

interface RgFeedModalProps {
  visible: boolean;
  items: RgGifItem[];
  initialIndex: number;
  initialItemId?: string | null;
  favoriteIds: Record<string, boolean>;
  followedCreators?: Record<string, boolean>;
  initialLoungeMode?: boolean;
  onClose: () => void;
  onToggleFavorite: (item: RgGifItem) => void;
  onSaveLinkToDb?: (item: RgGifItem) => void;
  onToggleFollowCreator?: (username: string) => void;
  onFindFullScene?: (url: string, label: string) => void;
  onSelectCreator: (username: string) => void;
  onSelectTag: (tag: string) => void;
  onStartDownload: (url: string, title: string, headers?: Record<string, string>) => void;
  onSaveToCloud: (item: RgGifItem) => Promise<void>;
  onOpenFullPlayer: (item: RgGifItem, quality: 'hd' | 'sd') => void;
  onEndReached?: () => void;
}

export const RgFeedModal: React.FC<RgFeedModalProps> = ({
  visible,
  items,
  initialIndex,
  initialItemId = null,
  favoriteIds,
  followedCreators = {},
  initialLoungeMode = false,
  onClose,
  onToggleFavorite,
  onSaveLinkToDb,
  onToggleFollowCreator,
  onFindFullScene,
  onSelectCreator,
  onSelectTag,
  onStartDownload,
  onSaveToCloud,
  onOpenFullPlayer,
  onEndReached,
}) => {
  const insets = useSafeAreaInsets();
  const topInset = Math.max(insets.top + 8, 38);
  const bottomSafe = Math.max(insets.bottom, 16) + 12;
  const [containerHeight, setContainerHeight] = useState(0);
  const safeInitialIndex = useMemo(
    () => resolveInitialFeedIndex(items, initialIndex, initialItemId),
    [items, initialIndex, initialItemId]
  );

  const [openSessionId, setOpenSessionId] = useState(0);
  const [activeIndex, setActiveIndex] = useState(safeInitialIndex);
  const [loungeMode, setLoungeMode] = useState(initialLoungeMode);
  const [cleanMode, setCleanMode] = useState(false);
  const [inlineNotice, setInlineNotice] = useState<string | null>(null);

  const flatListRef = useRef<FlatList<RgGifItem>>(null);
  const noticeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const wasVisibleRef = useRef(false);
  const didInitialAlignRef = useRef(false);
  const alignGuardUntilRef = useRef(0);
  const expectedInitialIdxRef = useRef(safeInitialIndex);
  const activeIndexRef = useRef(activeIndex);
  activeIndexRef.current = activeIndex;
  const viewabilityConfig = useRef({ itemVisiblePercentThreshold: 60 }).current;

  const flashNotice = useCallback((msg: string) => {
    setInlineNotice(msg);
    if (noticeTimerRef.current) clearTimeout(noticeTimerRef.current);
    noticeTimerRef.current = setTimeout(() => setInlineNotice(null), 1800);
  }, []);

  const act = useRgFeedActions({
    favoriteIds,
    followedCreators,
    flashNotice,
    onClose,
    onToggleFavorite,
    onSaveLinkToDb,
    onToggleFollowCreator,
    onSelectCreator,
    onSelectTag,
    onStartDownload,
    onSaveToCloud,
    onOpenFullPlayer,
  });

  useEffect(() => {
    const justOpened = visible && !wasVisibleRef.current;
    wasVisibleRef.current = visible;
    if (!visible) {
      didInitialAlignRef.current = false;
    } else if (justOpened) {
      didInitialAlignRef.current = false;
      expectedInitialIdxRef.current = safeInitialIndex;
      alignGuardUntilRef.current = Date.now() + 550;
      setOpenSessionId((n) => n + 1);
      act.setMuted(false);
      setActiveIndex(safeInitialIndex);
      setLoungeMode(Boolean(initialLoungeMode));
      setCleanMode(false);
      setInlineNotice(null);
    }
    return () => {
      if (noticeTimerRef.current) clearTimeout(noticeTimerRef.current);
    };
  }, [visible, safeInitialIndex, initialLoungeMode]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    nativeBrowserBridge.setKeepScreenOn(visible);
    return () => {
      if (visible) nativeBrowserBridge.setKeepScreenOn(false);
    };
  }, [visible]);

  useEffect(() => {
    if (!visible || !loungeMode || items.length <= 1 || containerHeight <= 0) return;
    const timer = setInterval(() => {
      const cur = activeIndexRef.current;
      const nextIdx = items.length > 2 ? Math.floor(Math.random() * items.length) : (cur + 1) % items.length;
      const resolved = nextIdx === cur ? (cur + 1) % items.length : nextIdx;
      setActiveIndex(resolved);
      flatListRef.current?.scrollToOffset({ offset: resolved * containerHeight, animated: true });
    }, 12_000);
    return () => clearInterval(timer);
  }, [visible, loungeMode, items.length, containerHeight]);

  useEffect(() => {
    if (!visible) {
      rgPreloadCache.cancelPending();
      return;
    }
    if (items.length > 0 && activeIndex >= items.length) setActiveIndex(items.length - 1);
    for (let offset = 1; offset <= 4; offset += 1) {
      const nextPoster = items[activeIndex + offset]?.posterUrl || items[activeIndex + offset]?.thumbnailUrl;
      if (nextPoster) Image.prefetch(nextPoster).catch(() => {});
    }
    const targets = computePreloadTargets(items, activeIndex, act.quality, 2);
    if (targets.length > 0) rgPreloadCache.preloadWindow(targets, getRgMediaHeaders());
  }, [visible, activeIndex, act.quality, items]);

  const onViewableItemsChanged = useRef(({ viewableItems }: { viewableItems: Array<ViewToken> }) => {
    const firstVisible = viewableItems.find((v) => v.isViewable && typeof v.index === 'number');
    if (firstVisible && typeof firstVisible.index === 'number') {
      if (Date.now() < alignGuardUntilRef.current && firstVisible.index !== expectedInitialIdxRef.current) return;
      setActiveIndex(firstVisible.index);
    }
  }).current;

  const handleMomentumScrollEnd = useCallback((e: NativeSyntheticEvent<NativeScrollEvent>) => {
    if (containerHeight <= 0) return;
    const idx = Math.round(e.nativeEvent.contentOffset.y / containerHeight);
    if (idx >= 0 && idx < items.length) {
      if (Date.now() < alignGuardUntilRef.current && idx !== expectedInitialIdxRef.current) return;
      setActiveIndex(idx);
      if (idx >= items.length - 6) onEndReached?.();
    }
  }, [containerHeight, items.length, onEndReached]);

  const handleToggleLounge = useCallback(() => {
    setLoungeMode((prev) => {
      const next = !prev;
      flashNotice(next ? 'Auto-Shuffle Lounge ON (12s)' : 'Lounge OFF');
      return next;
    });
  }, [flashNotice]);

  const handleToggleCleanMode = useCallback(() => {
    setCleanMode((prev) => {
      const next = !prev;
      flashNotice(next ? 'Clean View ON' : 'HUD Restored');
      return next;
    });
  }, [flashNotice]);

  const handleOpenFindFullItem = useCallback((item: RgGifItem) => {
    const [googleTarget] = buildFindFullSceneTargets(item.userName, item.tags);
    if (!googleTarget) return;
    onClose();
    onFindFullScene?.(googleTarget.url, googleTarget.label);
  }, [onClose, onFindFullScene]);

  useEffect(() => {
    if (visible && items.length === 0) onClose();
  }, [visible, items.length, onClose]);

  useEffect(() => {
    if (!visible) {
      StatusBar.setHidden(false);
    }
    return () => {
      StatusBar.setHidden(false);
    };
  }, [visible]);

  if (!visible || items.length === 0) return null;

  const initialPoster = items[safeInitialIndex]?.posterUrl || items[safeInitialIndex]?.thumbnailUrl || '';
  const initialHeaders = initialPoster ? headersForRgMediaUrl(initialPoster) : undefined;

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
        {containerHeight <= 0 ? (
          <View style={[styles.slide, { flex: 1 }]}>
            {initialPoster ? (
              <Image
                source={initialHeaders ? { uri: initialPoster, headers: initialHeaders } : { uri: initialPoster }}
                style={StyleSheet.absoluteFill}
                contentFit="contain"
                cachePolicy="memory-disk"
              />
            ) : null}
            <View style={styles.centerSpinner}>
              <ActivityIndicator size="large" color="#fb7185" />
            </View>
          </View>
        ) : (
          <FlatList
            ref={flatListRef}
            key={`rg-feed-${openSessionId}`}
            data={items}
            keyExtractor={(item) => item.id}
            pagingEnabled
            snapToInterval={containerHeight}
            snapToAlignment="start"
            disableIntervalMomentum
            decelerationRate="fast"
            overScrollMode="never"
            removeClippedSubviews
            showsVerticalScrollIndicator={false}
            contentOffset={{ x: 0, y: safeInitialIndex * containerHeight }}
            initialScrollIndex={safeInitialIndex}
            windowSize={5}
            maxToRenderPerBatch={3}
            initialNumToRender={3}
            onLayout={() => {
              if (!didInitialAlignRef.current) {
                didInitialAlignRef.current = true;
                if (safeInitialIndex > 0) {
                  flatListRef.current?.scrollToOffset({ offset: safeInitialIndex * containerHeight, animated: false });
                }
              }
            }}
            onScrollBeginDrag={() => { alignGuardUntilRef.current = 0; }}
            getItemLayout={(_data, idx) => ({ length: containerHeight, offset: containerHeight * idx, index: idx })}
            onScrollToIndexFailed={({ index }) => {
              setTimeout(() => { flatListRef.current?.scrollToOffset({ offset: index * containerHeight, animated: false }); }, 40);
            }}
            onViewableItemsChanged={onViewableItemsChanged}
            viewabilityConfig={viewabilityConfig}
            onMomentumScrollEnd={handleMomentumScrollEnd}
            renderItem={({ item, index }) => (
              <RgSlide
                item={item}
                index={index}
                totalCount={items.length}
                slideHeight={containerHeight}
                topInset={topInset}
                bottomSafe={bottomSafe}
                isActive={index === activeIndex}
                shouldMountVideo={index === activeIndex || index === activeIndex + 1}
                muted={act.muted}
                quality={act.quality}
                isFavorited={Boolean(favoriteIds[item.id])}
                isFollowed={Boolean(followedCreators[(item.userName || '').toLowerCase()])}
                loungeMode={loungeMode}
                cleanMode={cleanMode}
                savingCloud={act.savingId === item.id}
                savedCloud={Boolean(act.savedIds[item.id])}
                onToggleMute={act.handleToggleMute}
                onToggleQuality={act.handleToggleQuality}
                onToggleLounge={handleToggleLounge}
                onToggleCleanMode={handleToggleCleanMode}
                onClose={onClose}
                onToggleFavoriteItem={onToggleFavorite}
                onDoubleTapLikeItem={act.handleDoubleTapLikeItem}
                onToggleFollowCreatorName={act.handleToggleFollowName}
                onOpenFindFullItem={handleOpenFindFullItem}
                onSelectCreatorName={act.handleSelectCreatorName}
                onSelectTag={act.handleSelectTagAndClose}
                onDownloadItem={act.handleDownloadItem}
                onSaveCloudItem={act.handleSaveCloudItem}
                onOpenFullItem={act.handleOpenFullItem}
              />
            )}
          />
        )}

        {inlineNotice && (
          <View style={[sheetStyles.inlineToast, { top: topInset + 52 }]} pointerEvents="none">
            <Text style={sheetStyles.inlineToastText}>{inlineNotice}</Text>
          </View>
        )}
      </View>
    </Modal>
  );
};
