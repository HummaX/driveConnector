import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Animated, Image, PanResponder, StyleSheet, Text, View } from 'react-native';
import { formatDuration } from '../utils/format';
import { computeScrubRatio } from '../utils/playerGestures';
import { findSpriteCueAt, SpriteCue } from '../utils/spriteParser';

interface PlayerSeekBarProps {
  currentTime: number;
  bufferedTime?: number;
  duration: number;
  disabled?: boolean;
  spriteCues?: SpriteCue[];
  spriteHeaders?: Record<string, string>;
  onScrubStart?: () => void;
  onScrubEnd: (targetSeconds: number) => void;
  onScrubCancel?: () => void;
}

const SPRITE_CARD_W = 160;

const PlayerSeekBarInner: React.FC<PlayerSeekBarProps> = ({
  currentTime,
  bufferedTime = 0,
  duration,
  disabled = false,
  spriteCues,
  spriteHeaders,
  onScrubStart,
  onScrubEnd,
  onScrubCancel,
}) => {
  const trackWrapRef = useRef<View>(null);
  const [barWidth, setBarWidth] = useState(260);
  const barWidthRef = useRef(260);
  const barLeftRef = useRef(0);

  const [isDragging, setIsDragging] = useState(false);
  const [scrubTimeSec, setScrubTimeSec] = useState(0);
  const [sheetSize, setSheetSize] = useState<{ w: number; h: number } | null>(null);
  const isDraggingRef = useRef(false);
  const scrubRatioRef = useRef(0);
  const lastTooltipSecRef = useRef(-1);
  const settleUntilRef = useRef(0);

  const durationRef = useRef(duration);
  durationRef.current = duration;
  const disabledRef = useRef(disabled);
  disabledRef.current = disabled;
  const onScrubStartRef = useRef(onScrubStart);
  onScrubStartRef.current = onScrubStart;
  const onScrubEndRef = useRef(onScrubEnd);
  onScrubEndRef.current = onScrubEnd;
  const onScrubCancelRef = useRef(onScrubCancel);
  onScrubCancelRef.current = onScrubCancel;

  const progressAnim = useRef(new Animated.Value(0)).current;
  const thumbScaleAnim = useRef(new Animated.Value(1)).current;

  const liveRatio = duration > 0 ? Math.max(0, Math.min(1, currentTime / duration)) : 0;
  const bufferedRatio =
    duration > 0 ? Math.max(liveRatio, Math.min(1, Math.max(0, bufferedTime) / duration)) : 0;
  const spriteUrl = spriteCues && spriteCues.length > 0 ? spriteCues[0].imageUrl : '';

  useEffect(() => {
    setSheetSize(null);
    if (!spriteUrl) return;
    let alive = true;
    const onSuccess = (w: number, h: number) => {
      if (alive && w > 0 && h > 0) setSheetSize({ w, h });
    };
    const getWithHeaders = (
      Image as unknown as {
        getSizeWithHeaders?: (
          uri: string,
          headers: Record<string, string>,
          success: (w: number, h: number) => void,
          failure?: () => void
        ) => void;
      }
    ).getSizeWithHeaders;
    if (typeof getWithHeaders === 'function' && spriteHeaders) {
      getWithHeaders(spriteUrl, spriteHeaders, onSuccess, () => {});
    } else {
      Image.getSize(spriteUrl, onSuccess, () => {});
    }
    return () => {
      alive = false;
    };
  }, [spriteUrl, spriteHeaders]);

  const activeSpriteCue = useMemo(() => {
    if (!isDragging || !spriteCues || spriteCues.length === 0) return null;
    return findSpriteCueAt(spriteCues, scrubTimeSec);
  }, [isDragging, spriteCues, scrubTimeSec]);

  useEffect(() => {
    if (isDraggingRef.current) return;
    if (Date.now() < settleUntilRef.current) return;
    progressAnim.setValue(liveRatio);
  }, [liveRatio, progressAnim]);

  const measureBarWindow = () => {
    trackWrapRef.current?.measureInWindow((x, _y, width) => {
      if (Number.isFinite(x)) barLeftRef.current = x;
      if (Number.isFinite(width) && width > 1) {
        barWidthRef.current = width;
        setBarWidth(width);
      }
    });
  };

  const applyRatio = (ratio: number) => {
    scrubRatioRef.current = ratio;
    progressAnim.setValue(ratio);
    const dur = durationRef.current;
    if (dur > 0) {
      const rounded = Math.round(ratio * dur);
      if (rounded !== lastTooltipSecRef.current) {
        lastTooltipSecRef.current = rounded;
        setScrubTimeSec(rounded);
      }
    }
  };

  const panResponder = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => !disabledRef.current && durationRef.current > 0,
      onMoveShouldSetPanResponder: () => !disabledRef.current && durationRef.current > 0,
      onPanResponderTerminationRequest: () => false,
      onPanResponderGrant: (evt) => {
        isDraggingRef.current = true;
        setIsDragging(true);
        lastTooltipSecRef.current = -1;
        onScrubStartRef.current?.();
        Animated.spring(thumbScaleAnim, {
          toValue: 1.45,
          useNativeDriver: true,
          tension: 180,
          friction: 14,
        }).start();

        const localX = evt.nativeEvent.locationX;
        const pageX = evt.nativeEvent.pageX;
        const xPos = Number.isFinite(pageX) && barLeftRef.current > 0 ? pageX - barLeftRef.current : localX;
        applyRatio(computeScrubRatio(xPos, barWidthRef.current));
        measureBarWindow();
      },
      onPanResponderMove: (evt) => {
        if (!isDraggingRef.current) return;
        const xPos = evt.nativeEvent.pageX - barLeftRef.current;
        applyRatio(computeScrubRatio(xPos, barWidthRef.current));
      },
      onPanResponderRelease: () => {
        if (!isDraggingRef.current) return;
        isDraggingRef.current = false;
        setIsDragging(false);
        Animated.spring(thumbScaleAnim, {
          toValue: 1,
          useNativeDriver: true,
          tension: 180,
          friction: 16,
        }).start();
        settleUntilRef.current = Date.now() + 350;
        const target = scrubRatioRef.current * Math.max(0, durationRef.current);
        onScrubEndRef.current(target);
      },
      onPanResponderTerminate: () => {
        isDraggingRef.current = false;
        setIsDragging(false);
        Animated.spring(thumbScaleAnim, {
          toValue: 1,
          useNativeDriver: true,
          tension: 180,
          friction: 16,
        }).start();
        onScrubCancelRef.current?.();
      },
    })
  ).current;

  const safeWidth = Math.max(1, barWidth);
  const fillTranslateX = progressAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [-safeWidth, 0],
  });
  const thumbTranslateX = progressAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [0, safeWidth],
  });

  const scrubRatio = duration > 0 ? Math.max(0, Math.min(1, scrubTimeSec / duration)) : 0;
  const spriteCardLeft = Math.max(
    4,
    Math.min(Math.max(4, safeWidth - SPRITE_CARD_W - 4), scrubRatio * safeWidth - SPRITE_CARD_W / 2)
  );
  const spriteCardH =
    activeSpriteCue && activeSpriteCue.w > 0
      ? Math.max(72, Math.min(112, Math.round((SPRITE_CARD_W * activeSpriteCue.h) / activeSpriteCue.w)))
      : 90;

  return (
    <View
      ref={trackWrapRef}
      onLayout={(e) => {
        const w = e.nativeEvent.layout.width;
        if (w > 1) {
          barWidthRef.current = w;
          setBarWidth(w);
        }
        measureBarWindow();
      }}
      style={styles.hitArea}
      {...panResponder.panHandlers}
    >
      {spriteUrl ? (
        <Image
          source={{ uri: spriteUrl, headers: spriteHeaders }}
          style={styles.spritePreload}
          onLoad={(e) => {
            const src = e.nativeEvent?.source;
            if (src?.width > 0 && src?.height > 0) {
              setSheetSize({ w: src.width, h: src.height });
            }
          }}
        />
      ) : null}

      {isDragging && duration > 0 && activeSpriteCue && sheetSize && sheetSize.w > 0 && sheetSize.h > 0 ? (
        <View
          pointerEvents="none"
          style={[
            styles.spriteCard,
            {
              left: spriteCardLeft,
              width: SPRITE_CARD_W,
              height: spriteCardH,
            },
          ]}
        >
          <Image
            source={{ uri: activeSpriteCue.imageUrl, headers: spriteHeaders }}
            resizeMode="stretch"
            style={{
              position: 'absolute',
              width: sheetSize.w * (SPRITE_CARD_W / activeSpriteCue.w),
              height: sheetSize.h * (spriteCardH / activeSpriteCue.h),
              left: -activeSpriteCue.x * (SPRITE_CARD_W / activeSpriteCue.w),
              top: -activeSpriteCue.y * (spriteCardH / activeSpriteCue.h),
            }}
          />
          <View style={styles.spriteTimeBadge}>
            <Text style={styles.tooltipText}>{formatDuration(scrubTimeSec) || '0:00'}</Text>
          </View>
        </View>
      ) : (
        isDragging &&
        duration > 0 && (
          <Animated.View
            pointerEvents="none"
            style={[
              styles.tooltip,
              {
                transform: [{ translateX: thumbTranslateX }],
              },
            ]}
          >
            <View style={styles.tooltipInner}>
              <Text style={styles.tooltipText}>{formatDuration(scrubTimeSec) || '0:00'}</Text>
            </View>
          </Animated.View>
        )
      )}

      <View style={[styles.track, isDragging && styles.trackActive]}>
        {bufferedRatio > 0 && (
          <View
            style={[
              styles.bufferedFill,
              { width: `${Math.round(bufferedRatio * 1000) / 10}%` },
            ]}
          />
        )}
        <Animated.View
          style={[
            styles.fill,
            {
              transform: [{ translateX: fillTranslateX }],
            },
          ]}
        />
      </View>

      <Animated.View
        pointerEvents="none"
        style={[
          styles.thumb,
          {
            transform: [{ translateX: thumbTranslateX }, { scale: thumbScaleAnim }],
          },
        ]}
      />
    </View>
  );
};

export const PlayerSeekBar = React.memo(PlayerSeekBarInner);

const styles = StyleSheet.create({
  hitArea: {
    height: 36,
    justifyContent: 'center',
    position: 'relative',
  },
  track: {
    height: 3,
    width: '100%',
    borderRadius: 2,
    backgroundColor: 'rgba(255,255,255,0.22)',
    overflow: 'hidden',
    position: 'relative',
  },
  trackActive: {
    height: 5,
    borderRadius: 3,
  },
  bufferedFill: {
    position: 'absolute',
    top: 0,
    left: 0,
    bottom: 0,
    backgroundColor: 'rgba(196,181,253,0.62)',
    borderRadius: 3,
  },
  fill: {
    width: '100%',
    height: '100%',
    backgroundColor: '#a78bfa',
    borderRadius: 3,
  },
  thumb: {
    position: 'absolute',
    left: -6,
    width: 12,
    height: 12,
    borderRadius: 6,
    backgroundColor: '#fafafa',
    shadowColor: '#000',
    shadowOpacity: 0.4,
    shadowRadius: 3,
    elevation: 3,
  },
  tooltip: {
    position: 'absolute',
    left: -26,
    bottom: 28,
    width: 52,
    alignItems: 'center',
  },
  tooltipInner: {
    backgroundColor: 'rgba(17,17,20,0.94)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.2)',
    paddingHorizontal: 7,
    paddingVertical: 3,
    borderRadius: 7,
  },
  tooltipText: {
    color: '#fafafa',
    fontSize: 11,
    fontWeight: '700',
  },
  spritePreload: {
    position: 'absolute',
    width: 1,
    height: 1,
    opacity: 0,
  },
  spriteCard: {
    position: 'absolute',
    bottom: 34,
    borderRadius: 10,
    overflow: 'hidden',
    backgroundColor: '#09090d',
    borderWidth: 1.5,
    borderColor: 'rgba(167,139,250,0.8)',
    shadowColor: '#000',
    shadowOpacity: 0.6,
    shadowRadius: 8,
    elevation: 6,
  },
  spriteTimeBadge: {
    position: 'absolute',
    bottom: 5,
    alignSelf: 'center',
    backgroundColor: 'rgba(9,9,13,0.85)',
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 6,
  },
});
