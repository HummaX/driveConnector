import React, { useEffect, useRef } from 'react';
import { Animated, StyleSheet, View } from 'react-native';

interface SkeletonLoaderProps {
  variant: 'shelves' | 'grid';
}

const SHELF_CARDS = [0, 1, 2];
const GRID_CARDS = [0, 1, 2, 3, 4, 5];

/** Lightweight pulsing dark-mode placeholder for initial library/catalog fetches. */
export const SkeletonLoader: React.FC<SkeletonLoaderProps> = ({ variant }) => {
  const opacity = useRef(new Animated.Value(0.38)).current;

  useEffect(() => {
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(opacity, {
          toValue: 0.78,
          duration: 750,
          useNativeDriver: true,
        }),
        Animated.timing(opacity, {
          toValue: 0.38,
          duration: 750,
          useNativeDriver: true,
        }),
      ])
    );
    loop.start();
    return () => loop.stop();
  }, [opacity]);

  if (variant === 'grid') {
    return (
      <Animated.View style={[styles.gridWrap, { opacity }]}>
        {GRID_CARDS.map((key) => (
          <View key={key} style={styles.gridCard}>
            <View style={styles.gridPoster} />
            <View style={styles.linePrimary} />
            <View style={styles.lineSecondary} />
          </View>
        ))}
      </Animated.View>
    );
  }

  return (
    <Animated.View style={[styles.shelvesWrap, { opacity }]}>
      <View style={styles.heroCard} />
      {[0, 1].map((row) => (
        <View key={row} style={styles.shelfSection}>
          <View style={styles.shelfHeading} />
          <View style={styles.shelfRow}>
            {SHELF_CARDS.map((card) => (
              <View key={card} style={styles.shelfCard}>
                <View style={styles.shelfPoster} />
                <View style={styles.linePrimary} />
                <View style={styles.lineSecondary} />
              </View>
            ))}
          </View>
        </View>
      ))}
    </Animated.View>
  );
};

const styles = StyleSheet.create({
  shelvesWrap: {
    paddingHorizontal: 14,
    paddingTop: 10,
    gap: 20,
  },
  heroCard: {
    height: 192,
    borderRadius: 18,
    backgroundColor: '#16161d',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.06)',
  },
  shelfSection: {
    gap: 10,
  },
  shelfHeading: {
    width: 144,
    height: 16,
    borderRadius: 6,
    backgroundColor: '#1a1a23',
  },
  shelfRow: {
    flexDirection: 'row',
    gap: 12,
  },
  shelfCard: {
    width: 136,
    gap: 7,
  },
  shelfPoster: {
    height: 182,
    borderRadius: 12,
    backgroundColor: '#16161d',
  },
  gridWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingTop: 8,
    gap: 12,
  },
  gridCard: {
    width: '48%',
    gap: 7,
    marginBottom: 8,
  },
  gridPoster: {
    aspectRatio: 2 / 3,
    borderRadius: 12,
    backgroundColor: '#16161d',
  },
  linePrimary: {
    height: 12,
    width: '86%',
    borderRadius: 5,
    backgroundColor: '#1a1a23',
  },
  lineSecondary: {
    height: 10,
    width: '54%',
    borderRadius: 5,
    backgroundColor: '#14141b',
  },
});
