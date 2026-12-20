/**
 * Pure math helpers for mobile video player touch gestures and scrubbing.
 */

export function clamp(val: number, min: number, max: number): number {
  if (!Number.isFinite(val)) return min;
  return Math.max(min, Math.min(max, val));
}

export function normalizeBrightnessReading(val: number | null | undefined): number | null {
  if (typeof val !== 'number' || !Number.isFinite(val) || val < 0) return null;
  if (val <= 1) return clamp(val, 0.02, 1);
  // Some Android OEMs use 10-bit/11-bit/12-bit/16-bit SCREEN_BRIGHTNESS scales while expo-brightness divides by 255
  if (val <= 256) {
    const raw = val * 255;
    const scale = raw <= 1023 ? 1023 : raw <= 2047 ? 2047 : raw <= 4095 ? 4095 : 65535;
    return clamp(raw / scale, 0.02, 1);
  }
  return null;
}

export function resolveInitialBrightness(
  primary: number | null | undefined,
  secondary: number | null | undefined,
  fallback = 0.35
): number {
  return (
    normalizeBrightnessReading(primary) ??
    normalizeBrightnessReading(secondary) ??
    clamp(fallback, 0.02, 1)
  );
}

export function computeVerticalLevel(
  startVal: number,
  dy: number,
  screenHeight: number,
  minVal = 0,
  maxVal = 1
): number {
  const dragDistance = Math.max(160, (screenHeight || 400) * 0.55);
  return clamp(startVal - dy / dragDistance, minVal, maxVal);
}

export function computeHorizontalSeek(
  startSec: number,
  dx: number,
  screenWidth: number,
  durationSec: number
): { targetSec: number; deltaSec: number } {
  const width = Math.max(240, screenWidth || 400);
  const fullSpanSec =
    durationSec > 0 ? clamp(durationSec * 0.25, 30, 120) : 90;
  const rawDelta = (dx / width) * fullSpanSec;
  const upper = durationSec > 0 ? durationSec : Math.max(0, startSec + rawDelta);
  const targetSec = clamp(startSec + rawDelta, 0, upper);
  return {
    targetSec,
    deltaSec: targetSec - startSec,
  };
}

export function computeScrubRatio(x: number, barWidth: number): number {
  const safeWidth = Math.max(1, barWidth || 1);
  return clamp(x / safeWidth, 0, 1);
}

export function isPortraitVideoRequest(
  req?: { width?: number | null; height?: number | null; isPortrait?: boolean } | null
): boolean {
  if (!req) return false;
  if (req.isPortrait === true) return true;
  const w = Number(req.width || 0);
  const h = Number(req.height || 0);
  return w > 0 && h > 0 && h > w;
}

export interface SkipComboState {
  side: 'left' | 'right' | null;
  totalSec: number;
  expiresAt: number;
}

export function computeCumulativeSkip(
  prev: SkipComboState,
  side: 'left' | 'right',
  now: number,
  stepSec = 10,
  comboWindowMs = 750
): SkipComboState {
  const isContinuing = prev.side === side && now <= prev.expiresAt;
  return {
    side,
    totalSec: (isContinuing ? prev.totalSec : 0) + stepSec,
    expiresAt: now + comboWindowMs,
  };
}
