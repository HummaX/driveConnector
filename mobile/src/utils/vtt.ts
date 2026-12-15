export interface VttCaptionCue {
  start: number;
  end: number;
  text: string;
}

function parseTimestamp(raw: string): number {
  const clean = raw.trim().replace(',', '.');
  const parts = clean.split(':');
  if (parts.length === 3) {
    return Number(parts[0]) * 3600 + Number(parts[1]) * 60 + Number(parts[2]);
  }
  if (parts.length === 2) {
    return Number(parts[0]) * 60 + Number(parts[1]);
  }
  return Number(clean) || 0;
}

export function parseWebVttCues(rawText: string): VttCaptionCue[] {
  if (!rawText) return [];
  const blocks = rawText.replace(/\r+/g, '').split(/\n{2,}/);
  const cues: VttCaptionCue[] = [];

  for (const block of blocks) {
    const lines = block
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean);
    if (lines.length === 0) continue;

    const tsIndex = lines.findIndex((l) => l.includes('-->'));
    if (tsIndex === -1) continue;

    const [startRaw, endRaw] = lines[tsIndex].split('-->').map((s) => s.trim().split(' ')[0]);
    const start = parseTimestamp(startRaw);
    const end = parseTimestamp(endRaw);
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) continue;

    const text = lines
      .slice(tsIndex + 1)
      .join('\n')
      .replace(/<\/?[^>]+>/g, '')
      .trim();
    if (!text) continue;

    cues.push({ start, end, text });
  }
  cues.sort((a, b) => a.start - b.start);
  return cues;
}

export function findActiveCueText(cues: VttCaptionCue[], seconds: number): string | null {
  if (!cues || cues.length === 0 || !Number.isFinite(seconds)) return null;
  let lo = 0;
  let hi = cues.length - 1;
  let idx = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (cues[mid].start <= seconds) {
      idx = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  if (idx < 0) return null;
  if (seconds <= cues[idx].end) return cues[idx].text;
  // Handle rare overlapping cues where an earlier long cue spans past a shorter subsequent cue
  for (let i = idx - 1; i >= 0 && seconds - cues[i].start < 30; i--) {
    if (seconds >= cues[i].start && seconds <= cues[i].end) return cues[i].text;
  }
  return null;
}
