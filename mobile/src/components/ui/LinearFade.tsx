import React, { useMemo } from 'react';
import { StyleProp, StyleSheet, View, ViewStyle } from 'react-native';
import Svg, { Defs, LinearGradient, Rect, Stop } from 'react-native-svg';

export interface LinearFadeProps {
  colors: readonly string[];
  locations?: readonly number[];
  direction?: 'vertical' | 'horizontal' | 'diagonal';
  style?: StyleProp<ViewStyle>;
}

let gradientSeq = 0;

function parseRgba(color: string): { hex: string; opacity: number } {
  const m = color.trim().match(/^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)(?:\s*,\s*([0-9.]+))?\s*\)$/i);
  if (!m) return { hex: color, opacity: 1 };
  const r = Math.min(255, Number(m[1]) || 0).toString(16).padStart(2, '0');
  const g = Math.min(255, Number(m[2]) || 0).toString(16).padStart(2, '0');
  const b = Math.min(255, Number(m[3]) || 0).toString(16).padStart(2, '0');
  const a = m[4] !== undefined ? Math.max(0, Math.min(1, Number(m[4]))) : 1;
  return { hex: `#${r}${g}${b}`, opacity: a };
}

/**
 * Hardware-accelerated SVG linear gradient overlay (zero extra native dependencies).
 */
export const LinearFade: React.FC<LinearFadeProps> = React.memo(({
  colors,
  locations,
  direction = 'vertical',
  style,
}) => {
  const gradId = useMemo(() => `ccGrad_${++gradientSeq}`, []);
  const stops = useMemo(() => {
    const len = Math.max(1, colors.length - 1);
    return colors.map((c, idx) => {
      const { hex, opacity } = parseRgba(c);
      const offset = locations && locations[idx] !== undefined ? locations[idx] : idx / len;
      return { hex, opacity, offset: `${Math.round(offset * 1000) / 10}%` };
    });
  }, [colors, locations]);

  const coords =
    direction === 'horizontal'
      ? { x1: '0%', y1: '0%', x2: '100%', y2: '0%' }
      : direction === 'diagonal'
      ? { x1: '0%', y1: '0%', x2: '100%', y2: '100%' }
      : { x1: '0%', y1: '0%', x2: '0%', y2: '100%' };

  return (
    <View pointerEvents="none" style={[StyleSheet.absoluteFill, style]}>
      <Svg width="100%" height="100%" preserveAspectRatio="none">
        <Defs>
          <LinearGradient id={gradId} x1={coords.x1} y1={coords.y1} x2={coords.x2} y2={coords.y2}>
            {stops.map((s, i) => (
              <Stop key={i} offset={s.offset} stopColor={s.hex} stopOpacity={s.opacity} />
            ))}
          </LinearGradient>
        </Defs>
        <Rect x="0" y="0" width="100%" height="100%" fill={`url(#${gradId})`} />
      </Svg>
    </View>
  );
});
