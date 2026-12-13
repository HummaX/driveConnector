export interface SpriteCue {
  start: number;
  end: number;
  imageUrl: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

function parseVttTimestamp(raw: string): number {
  const clean = (raw || '').trim().replace(',', '.');
  const parts = clean.split(':').map((p) => Number(p));
  if (parts.some((n) => !Number.isFinite(n))) return -1;
  if (parts.length === 3) {
    return parts[0] * 3600 + parts[1] * 60 + parts[2];
  }
  if (parts.length === 2) {
    return parts[0] * 60 + parts[1];
  }
  return -1;
}

function resolveSpriteUrl(rawUrl: string, baseUrl: string): string {
  const clean = (rawUrl || '').trim();
  if (!clean) return '';
  if (/^https?:\/\//i.test(clean)) return clean;
  const cleanBase = (baseUrl || '').trim().replace(/\/+$/, '');
  if (!cleanBase) return clean;
  return clean.startsWith('/') ? `${cleanBase}${clean}` : `${cleanBase}/${clean}`;
}

export function parseSpriteVtt(vttText: string, baseUrl: string): SpriteCue[] {
  if (!vttText || !vttText.trim()) return [];
  const lines = vttText.replace(/\r\n/g, '\n').split('\n');
  const cues: SpriteCue[] = [];
  let pendingRange: { start: number; end: number } | null = null;

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line === 'WEBVTT' || line.startsWith('NOTE')) {
      continue;
    }

    if (line.includes('-->')) {
      const [left, right] = line.split('-->');
      const start = parseVttTimestamp(left || '');
      const end = parseVttTimestamp((right || '').trim().split(/\s+/)[0] || '');
      if (start >= 0 && end >= start) {
        pendingRange = { start, end };
      } else {
        pendingRange = null;
      }
      continue;
    }

    if (pendingRange) {
      const xywhMatch = line.match(/^(.*)#xywh=(\d+),(\d+),(\d+),(\d+)$/);
      if (xywhMatch) {
        const imageUrl = resolveSpriteUrl(xywhMatch[1], baseUrl);
        const x = Number(xywhMatch[2]);
        const y = Number(xywhMatch[3]);
        const w = Number(xywhMatch[4]);
        const h = Number(xywhMatch[5]);
        if (imageUrl && w > 0 && h > 0) {
          cues.push({
            start: pendingRange.start,
            end: pendingRange.end,
            imageUrl,
            x,
            y,
            w,
            h,
          });
        }
      }
      pendingRange = null;
    }
  }

  return cues;
}

export function findSpriteCueAt(cues: SpriteCue[], seconds: number): SpriteCue | null {
  if (!cues || cues.length === 0) return null;
  const target = Math.max(0, Number.isFinite(seconds) ? seconds : 0);
  let lo = 0;
  let hi = cues.length - 1;

  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const cue = cues[mid];
    if (target < cue.start) {
      hi = mid - 1;
    } else if (target > cue.end) {
      lo = mid + 1;
    } else {
      return cue;
    }
  }

  if (lo >= cues.length) return cues[cues.length - 1];
  if (hi < 0) return cues[0];
  return Math.abs(cues[lo].start - target) < Math.abs(target - cues[hi].end)
    ? cues[lo]
    : cues[hi];
}
