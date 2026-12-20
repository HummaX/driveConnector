import { HlsQualityOption } from '../../types';

export interface VttSpriteCue {
  start: number;
  end: number;
  url: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

export const DEFAULT_HLS_QUALITY_OPTIONS: HlsQualityOption[] = [
  { id: 'source', label: 'Source (Remux)' },
  { id: '1080p', label: '1080p' },
  { id: '720p', label: '720p' },
  { id: '480p', label: '480p' },
];

export function parseVttTimestamp(raw: string): number {
  const parts = raw.trim().split(':');
  if (parts.length === 3) {
    return Number(parts[0]) * 3600 + Number(parts[1]) * 60 + Number(parts[2]);
  }
  if (parts.length === 2) {
    return Number(parts[0]) * 60 + Number(parts[1]);
  }
  return Number(raw) || 0;
}

export function resolveSpriteCueUrl(rawUrl: string, baseHref?: string): string {
  if (!baseHref) return rawUrl;
  try {
    const base = new URL(baseHref, window.location.origin);
    const resolved = new URL(rawUrl, base);
    if (base.search && !resolved.search) {
      resolved.search = base.search;
    }
    return `${resolved.pathname}${resolved.search}`;
  } catch {
    return rawUrl;
  }
}

export function parseVttSpriteCues(vttText: string, baseHref?: string): VttSpriteCue[] {
  const lines = vttText.replace(/\r+/g, '').split('\n');
  const cues: VttSpriteCue[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line.includes('-->')) continue;
    const [startRaw, endRaw] = line.split('-->').map((s) => s.trim());
    const payload = (lines[i + 1] || '').trim();
    const match = payload.match(/^([^#]+)#xywh=(\d+),(\d+),(\d+),(\d+)/i);
    if (!match) continue;
    cues.push({
      start: parseVttTimestamp(startRaw),
      end: parseVttTimestamp(endRaw),
      url: resolveSpriteCueUrl(match[1].trim(), baseHref),
      x: Number(match[2]),
      y: Number(match[3]),
      w: Number(match[4]),
      h: Number(match[5]),
    });
  }
  return cues;
}
