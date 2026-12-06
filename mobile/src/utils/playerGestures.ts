/**
 * Pure math helpers for mobile video player touch gestures and scrubbing.
 */

export function clamp(val: number, min: number, max: number): number {
  if (!Number.isFinite(val)) return min;
  return Math.max(min, Math.min(max, val));
}

export function resolveInitialBrightness(
  appBrightness: number | null | undefined,
  systemBrightness: number | null | undefined,
  fallback = 0.6
): number {
  if (typeof appBrightness === 'number' && Number.isFinite(appBrightness) && appBrightness >= 0 && appBrightness <= 1) {
    return clamp(appBrightness, 0.02, 1);
  }
  if (
    typeof systemBrightness === 'number' &&
    Number.isFinite(systemBrightness) &&
    systemBrightness >= 0 &&
    systemBrightness <= 1
  ) {
    return clamp(systemBrightness, 0.02, 1);
  }
  return clamp(fallback, 0.02, 1);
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
