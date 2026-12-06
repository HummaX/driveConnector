import React, { useEffect, useRef, useState } from 'react';
import { Animated, PanResponder, StyleSheet, Text, View } from 'react-native';
import { formatDuration } from '../utils/format';
import { computeScrubRatio } from '../utils/playerGestures';

interface PlayerSeekBarProps {
  currentTime: number;
  bufferedTime?: number;
  duration: number;
  disabled?: boolean;
  onScrubStart?: () => void;
  onScrubEnd: (targetSeconds: number) => void;
}

const PlayerSeekBarInner: React.FC<PlayerSeekBarProps> = ({
  currentTime,
  bufferedTime = 0,
  duration,
  disabled = false,
  onScrubStart,
  onScrubEnd,
}) => {
  const trackWrapRef = useRef<View>(null);
  const [barWidth, setBarWidth] = useState(260);
  const barWidthRef = useRef(260);
  const barLeftRef = useRef(0);

  const [isDragging, setIsDragging] = useState(false);
  const [scrubTimeSec, setScrubTimeSec] = useState(0);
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

  const progressAnim = useRef(new Animated.Value(0)).current;
  const thumbScaleAnim = useRef(new Animated.Value(1)).current;

  const liveRatio = duration > 0 ? Math.max(0, Math.min(1, currentTime / duration)) : 0;
  const bufferedRatio =
    duration > 0 ? Math.max(liveRatio, Math.min(1, Math.max(0, bufferedTime) / duration)) : 0;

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
      {isDragging && duration > 0 && (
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
    backgroundColor: 'rgba(196,181,253,0.45)',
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
});
