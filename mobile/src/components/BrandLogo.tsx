import React from 'react';
import Svg, { Defs, LinearGradient, Path, Stop } from 'react-native-svg';

interface BrandLogoProps {
  size?: number;
  color?: string;
}

const CLOUD_PLAY_PATH =
  'M 19 48 A 10 10 0 0 1 17.06 28.2 A 15 15 0 0 1 46.8 24.0 A 12 12 0 0 1 47 48 Z M 27.5 27.4 C 27.5 26.2 28.8 25.45 29.85 26.1 L 41.3 33.15 C 42.25 33.75 42.25 35.15 41.3 35.75 L 29.85 42.8 C 28.8 43.45 27.5 42.7 27.5 41.5 Z';

/** Crisp glassmorphic Cloud + Play Cinema emblem matching the app icon. */
export const BrandLogo: React.FC<BrandLogoProps> = ({ size = 24, color }) => (
  <Svg width={size} height={size} viewBox="0 0 64 64" fill="none">
    <Defs>
      <LinearGradient id="ccBrandGrad" x1="0%" y1="0%" x2="100%" y2="100%">
        <Stop offset="0%" stopColor="#c084fc" />
        <Stop offset="45%" stopColor="#818cf8" />
        <Stop offset="100%" stopColor="#38bdf8" />
      </LinearGradient>
      <LinearGradient id="ccBrandRim" x1="0%" y1="0%" x2="100%" y2="50%">
        <Stop offset="0%" stopColor="rgba(255,255,255,0.65)" />
        <Stop offset="50%" stopColor="rgba(167,139,250,0.45)" />
        <Stop offset="100%" stopColor="rgba(56,189,248,0.6)" />
      </LinearGradient>
    </Defs>
    <Path
      fillRule="evenodd"
      clipRule="evenodd"
      fill={color || 'url(#ccBrandGrad)'}
      stroke={color ? undefined : 'url(#ccBrandRim)'}
      strokeWidth={color ? 0 : 1.15}
      d={CLOUD_PLAY_PATH}
    />
  </Svg>
);
