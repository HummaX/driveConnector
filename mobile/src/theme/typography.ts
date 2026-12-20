import { useEffect, useState } from 'react';
import * as Font from 'expo-font';

export const FONTS = {
  regular: 'PlusJakartaSans-Regular',
  medium: 'PlusJakartaSans-Medium',
  semibold: 'PlusJakartaSans-SemiBold',
  bold: 'PlusJakartaSans-Bold',
  extrabold: 'PlusJakartaSans-ExtraBold',
} as const;

export const TABULAR_NUMS = {
  fontVariant: ['tabular-nums' as const],
};

const FONT_ASSETS = {
  [FONTS.regular]: require('../../assets/fonts/PlusJakartaSans-Regular.ttf'),
  [FONTS.medium]: require('../../assets/fonts/PlusJakartaSans-Medium.ttf'),
  [FONTS.semibold]: require('../../assets/fonts/PlusJakartaSans-SemiBold.ttf'),
  [FONTS.bold]: require('../../assets/fonts/PlusJakartaSans-Bold.ttf'),
  [FONTS.extrabold]: require('../../assets/fonts/PlusJakartaSans-ExtraBold.ttf'),
};

let fontsLoadedOnce = false;

/** Loads bundled Plus Jakarta Sans weights once without blocking app launch on error. */
export function useAppFonts(): boolean {
  const [loaded, setLoaded] = useState(fontsLoadedOnce);

  useEffect(() => {
    if (fontsLoadedOnce) {
      setLoaded(true);
      return;
    }
    let mounted = true;
    Font.loadAsync(FONT_ASSETS)
      .then(() => {
        fontsLoadedOnce = true;
        if (mounted) setLoaded(true);
      })
      .catch(() => {
        if (mounted) setLoaded(true);
      });
    return () => {
      mounted = false;
    };
  }, []);

  return loaded;
}
