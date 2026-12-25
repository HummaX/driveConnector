import React, { useEffect, useRef } from 'react';
import { Animated, StyleSheet, View } from 'react-native';

interface PosterSkeletonGridProps {
  columns?: 2 | 3;
  count?: number;
  aspectRatio?: number;
  showHero?: boolean;
}

/** Pulsing dark obsidian skeleton grid shown while catalogs load (replaces plain spinners). */
export const PosterSkeletonGrid: React.FC<PosterSkeletonGridProps> = React.memo(({
  columns = 2,
  count = 6,
  aspectRatio = 2 / 3,
  showHero = false,
}) => {
  const pulse = useRef(new Animated.Value(0.4)).current;

  useEffect(() => {
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulse, { toValue: 0.85, duration: 750, useNativeDriver: true }),
        Animated.timing(pulse, { toValue: 0.35, duration: 750, useNativeDriver: true }),
      ])
    );
    loop.start();
    return () => loop.stop();
  }, [pulse]);

  const items = Array.from({ length: count }, (_, i) => i);
  const colWidth = columns === 3 ? '31.4%' : '48.2%';

  return (
    <Animated.View style={[styles.wrap, { opacity: pulse }]}>
      {showHero && (
        <View style={styles.heroCard}>
          <View style={styles.heroBadge} />
          <View style={styles.heroTitle} />
          <View style={styles.heroSub} />
          <View style={styles.heroBtns}>
            <View style={styles.heroBtnPrimary} />
            <View style={styles.heroBtnGhost} />
          </View>
        </View>
      )}
      <View style={styles.grid}>
        {items.map((idx) => (
          <View key={idx} style={[styles.card, { width: colWidth }]}>
            <View style={[styles.poster, { aspectRatio }]} />
            <View style={styles.linePrimary} />
            <View style={styles.lineSecondary} />
          </View>
        ))}
      </View>
    </Animated.View>
  );
});

const styles = StyleSheet.create({
  wrap: { flex: 1, overflow: 'hidden', paddingHorizontal: 14, paddingTop: 10, gap: 16 },
  heroCard: {
    borderRadius: 22,
    backgroundColor: '#121416',
    borderWidth: 1,
    borderColor: 'rgba(229,231,235,0.16)',
    padding: 16,
    gap: 10,
  },
  heroBadge: { width: 108, height: 18, borderRadius: 9, backgroundColor: '#132042' },
  heroTitle: { width: '76%', height: 22, borderRadius: 8, backgroundColor: '#17254a' },
  heroSub: { width: '54%', height: 14, borderRadius: 7, backgroundColor: '#101a36' },
  heroBtns: { flexDirection: 'row', gap: 10, marginTop: 4 },
  heroBtnPrimary: { width: 104, height: 34, borderRadius: 12, backgroundColor: '#1b2d59' },
  heroBtnGhost: { width: 84, height: 34, borderRadius: 12, backgroundColor: '#101a36' },
  grid: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', rowGap: 16 },
  card: { gap: 7 },
  poster: {
    width: '100%',
    borderRadius: 16,
    backgroundColor: '#121416',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.12)',
  },
  linePrimary: { width: '82%', height: 13, borderRadius: 6, backgroundColor: '#121d3b' },
  lineSecondary: { width: '48%', height: 10, borderRadius: 5, backgroundColor: '#0d152c' },
});
