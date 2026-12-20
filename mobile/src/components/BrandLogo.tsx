import React from 'react';
import Svg, { Defs, LinearGradient, Path, Stop } from 'react-native-svg';

interface BrandLogoProps {
  size?: number;
  color?: string;
}

/** Crisp Lumio crystal prism-play emblem matching the app launcher icon. */
export const BrandLogo: React.FC<BrandLogoProps> = ({ size = 24, color }) => (
  <Svg width={size} height={size} viewBox="0 0 64 64" fill="none">
    <Defs>
      <LinearGradient id="lumioRibbonA" x1="12%" y1="8%" x2="88%" y2="92%">
        <Stop offset="0%" stopColor="#e9d5ff" />
        <Stop offset="45%" stopColor="#a78bfa" />
        <Stop offset="100%" stopColor="#7c3aed" />
      </LinearGradient>
      <LinearGradient id="lumioRibbonB" x1="15%" y1="78%" x2="95%" y2="22%">
        <Stop offset="0%" stopColor="#a855f7" />
        <Stop offset="52%" stopColor="#60a5fa" />
        <Stop offset="100%" stopColor="#67e8f9" />
      </LinearGradient>
    </Defs>
    <Path
      d="M17 13.5 C17 10.3 20.5 8.3 23.3 9.9 L50.2 25.4 C51.8 26.3 51.8 28.7 50.2 29.6 L27.6 42.6 L27.6 20.5 L42.2 28.9 L23.3 39.8 C20.5 41.4 17 39.4 17 36.2 Z"
      fill={color || 'url(#lumioRibbonA)'}
      fillOpacity={color ? 0.95 : 0.92}
    />
    <Path
      d="M17 50.5 C17 53.7 20.5 55.7 23.3 54.1 L51.0 38.1 C53.8 36.5 53.8 32.5 51.0 30.9 L39.5 24.3 L25.6 32.4 L41.9 34.4 L23.3 45.1 C20.5 46.7 17 44.7 17 41.5 Z"
      fill={color || 'url(#lumioRibbonB)'}
      fillOpacity={color ? 0.72 : 0.88}
    />
    {!color && (
      <Path
        d="M19.2 14.0 C19.2 11.7 21.7 10.2 23.7 11.4 L50.4 26.8 C52.4 28.0 52.4 30.9 50.4 32.1 L23.7 47.5 C21.7 48.7 19.2 47.2 19.2 44.9 Z"
        stroke="rgba(255,255,255,0.45)"
        strokeWidth={1.3}
        strokeLinejoin="round"
      />
    )}
  </Svg>
);
