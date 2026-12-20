import React, { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Image } from 'expo-image';
import { getFaviconUrl } from '../../utils/browserConfig';
import { getHostLabel } from './browserTypes';

interface FaviconBadgeProps {
  url: string;
  label?: string;
  color?: string;
  size?: number;
  radius?: number;
}

export const FaviconBadge: React.FC<FaviconBadgeProps> = ({
  url,
  label,
  color = '#27273a',
  size = 40,
  radius = 13,
}) => {
  const faviconUrl = getFaviconUrl(url);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [faviconUrl]);

  const fallbackText =
    (label || '').trim().slice(0, 3).toUpperCase() ||
    (getHostLabel(url).replace(/^www\./, '')[0] || 'W').toUpperCase();
  const iconSize = Math.max(14, Math.round(size * 0.56));
  const fontSize = size <= 24 ? 10 : size <= 32 ? 11.5 : 13;

  return (
    <View
      style={[
        styles.wrap,
        {
          width: size,
          height: size,
          borderRadius: radius,
          backgroundColor: failed || !faviconUrl ? color : 'rgba(255,255,255,0.06)',
          borderColor: failed || !faviconUrl ? 'rgba(255,255,255,0.12)' : 'rgba(255,255,255,0.1)',
        },
      ]}
    >
      {!failed && faviconUrl ? (
        <Image
          source={{ uri: faviconUrl }}
          style={{ width: iconSize, height: iconSize, borderRadius: Math.round(iconSize * 0.25) }}
          contentFit="contain"
          cachePolicy="memory-disk"
          transition={120}
          onError={() => setFailed(true)}
        />
      ) : (
        <Text style={[styles.fallbackText, { fontSize }]}>{fallbackText}</Text>
      )}
    </View>
  );
};

const styles = StyleSheet.create({
  wrap: {
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    overflow: 'hidden',
  },
  fallbackText: {
    color: '#ffffff',
    fontWeight: '800',
    letterSpacing: 0.2,
  },
});
