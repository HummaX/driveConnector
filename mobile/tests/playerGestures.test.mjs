import test from 'node:test';
import assert from 'node:assert/strict';
import {
  clamp,
  computeHorizontalSeek,
  computeScrubRatio,
  computeVerticalLevel,
  resolveInitialBrightness,
} from '../src/utils/playerGestures.ts';

test('resolveInitialBrightness handles Android system auto-brightness (-1) and OEM >255 scales cleanly', () => {
  assert.equal(resolveInitialBrightness(0.8, 0.4), 0.8);
  assert.equal(resolveInitialBrightness(-1, 0.35), 0.35);
  assert.equal(resolveInitialBrightness(-1, -1, 0.35), 0.35);
  assert.equal(resolveInitialBrightness(0, 0.5), 0.02);

  // OEM 10-bit (1023) and 11-bit (2047) scales divided by 255 in expo-brightness
  const tenBit = resolveInitialBrightness(512 / 255, 0.5);
  assert.ok(Math.abs(tenBit - 512 / 1023) < 0.001, `Expected ~0.500, got ${tenBit}`);
  const elevenBit = resolveInitialBrightness(1024 / 255, 0.5);
  assert.ok(Math.abs(elevenBit - 1024 / 2047) < 0.001, `Expected ~0.500, got ${elevenBit}`);

  // Values outside possible brightness readings (> 256) fall back to secondary/default
  assert.equal(resolveInitialBrightness(500, 0.45), 0.45);
  assert.equal(resolveInitialBrightness(500, -1, 0.35), 0.35);
});

test('computeVerticalLevel smoothly increases/decreases brightness and volume across full range', () => {
  // Swiping up (negative dy) from 0.5 increases toward 1.0
  const up = computeVerticalLevel(0.5, -160, 400, 0.02, 1.0);
  assert.ok(up > 0.5 && up <= 1.0, `Expected > 0.5, got ${up}`);
  assert.equal(computeVerticalLevel(0.5, -500, 400, 0.02, 1.0), 1.0);

  // Swiping down (positive dy) from 1.0 decreases smoothly down to 0
  const down = computeVerticalLevel(1.0, 110, 400, 0, 1.0);
  assert.ok(down < 1.0 && down > 0.0, `Expected between 0 and 1, got ${down}`);
  assert.equal(computeVerticalLevel(1.0, 600, 400, 0, 1.0), 0);

  // Respects lower bound of 0.02 for brightness
  assert.equal(computeVerticalLevel(0.3, 400, 400, 0.02, 1.0), 0.02);
});

test('computeHorizontalSeek clamps within video duration boundaries', () => {
  const fwd = computeHorizontalSeek(120, 200, 800, 600);
  assert.ok(fwd.targetSec > 120 && fwd.deltaSec > 0);

  const clampedEnd = computeHorizontalSeek(590, 500, 800, 600);
  assert.equal(clampedEnd.targetSec, 600);

  const clampedStart = computeHorizontalSeek(5, -500, 800, 600);
  assert.equal(clampedStart.targetSec, 0);
});

test('computeScrubRatio and clamp bound finger coordinates cleanly', () => {
  assert.equal(computeScrubRatio(-30, 300), 0);
  assert.equal(computeScrubRatio(150, 300), 0.5);
  assert.equal(computeScrubRatio(450, 300), 1);
  assert.equal(computeScrubRatio(10, 0), 1);
  assert.equal(clamp(Number.NaN, 0, 1), 0);
});
