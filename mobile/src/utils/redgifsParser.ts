export interface RgGifItem {
  id: string;
  userName: string;
  description: string;
  duration: number;
  hasAudio: boolean;
  width: number;
  height: number;
  views: number;
  likes: number;
  tags: string[];
  hdUrl: string;
  sdUrl: string;
  posterUrl: string;
  thumbnailUrl: string;
  webUrl: string;
  pageUrl?: string;
  createDate: number;
}

export function buildRgWatchUrl(id: string): string {
  const clean = String(id || '').trim();
  return clean ? `https://www.redgifs.com/watch/${encodeURIComponent(clean)}` : '';
}

export interface RgTagItem {
  name: string;
  count: number;
}

export interface RgNicheItem {
  id: string;
  name: string;
  gifs: number;
  subscribers: number;
  thumbnailUrl: string;
}

export interface RgPresetCategory {
  id: string;
  label: string;
  tags?: string[];
  nicheId?: string;
  query?: string;
  isGlobal?: boolean;
}

export interface RgResolvedSearch {
  creator?: string;
  nicheId?: string;
  tags?: string[];
  query?: string;
}

export const RG_TRANS_PRESETS: RgPresetCategory[] = [
  { id: 'all-trans', label: 'All Trans', tags: ['Trans'] },
  { id: 'trans-on-female', label: 'Trans on Female', nicheId: 'transbian' },
  { id: 'trans-female-tags', label: 'Trans + Girl', tags: ['Trans', 'Lesbian'] },
  { id: 'trans-on-male', label: 'Trans on Male', tags: ['Trans', 'Male'] },
  { id: 'trans-tops-him', label: 'Trans Tops Him', nicheId: 'shemale-fucks-him' },
  { id: 'trans-on-trans', label: 'Trans on Trans', tags: ['Trans', 'Trans Woman'] },
  { id: 'trans-women', label: 'Trans Women', nicheId: 'trans-women' },
  { id: 'trans-anal', label: 'Trans Anal', tags: ['Trans', 'Anal'] },
  { id: 'trans-blowjob', label: 'Trans Blowjob', tags: ['Trans', 'Blowjob'] },
  { id: 'trans-cumshots', label: 'Trans Cumshots', nicheId: 'trans-cumshots' },
  { id: 'trans-solo', label: 'Trans Solo', tags: ['Trans', 'Solo'] },
  { id: 'trans-threesome', label: 'Trans Threesome', tags: ['Trans', 'Threesome'] },
  { id: 'trans-riding', label: 'Trans Riding', tags: ['Trans', 'Riding'] },
  { id: 'trans-bbc', label: 'Trans BBC', tags: ['Trans', 'BBC'] },
  { id: 'trans-creampie', label: 'Trans Creampie', tags: ['Trans', 'Creampie'] },
  { id: 'trans-big-dick', label: 'Trans Big Dick', nicheId: 'beautiful-trans-dick' },
  { id: 'transdom', label: 'Transdom', nicheId: 'transdom' },
  { id: 'ladyboys', label: 'Ladyboys', nicheId: 'ladyboys' },
  { id: 'femboys', label: 'Femboys', nicheId: 'femboys' },
  { id: 'trans-sissy', label: 'Trans Sissy', nicheId: 'trans-sissy-porn' },
  { id: 'ts-lingerie', label: 'TS Lingerie', nicheId: 'ts-lingerie' },
  { id: 'futa-on-male', label: 'Futa on Male', nicheId: 'futa-on-male' },
  { id: 'all-rg', label: 'All RG', isGlobal: true },
];

export const RG_TRANS_QUICK_TAGS: RgTagItem[] = [
  'Trans',
  'Trans Woman',
  'Trans girls',
  'Girl Dick',
  'Femboy',
  'Sissy',
  'Lesbian',
  'Anal',
  'Blowjob',
  'Cumshot',
  'Threesome',
  'Riding',
  'BBC',
  'Creampie',
  'Solo',
  'Doggystyle',
  'Couple',
  'Bisexual',
  'Pegging',
  'MTF',
  'FTM',
].map((name) => ({ name, count: 0 }));

const TRANS_SCOPED_RE = /^(trans|tgirl|t-girl|femboy|sissy|mtf|ftm|ladyboy|futa|shemale)/i;

export function isTransScopedTag(tag: string): boolean {
  return TRANS_SCOPED_RE.test(tag.trim());
}

const RG_SEARCH_PHRASE_MAP: Record<string, RgResolvedSearch> = {
  'trans on female': { nicheId: 'transbian' },
  'trans on girl': { nicheId: 'transbian' },
  'trans x female': { nicheId: 'transbian' },
  'tgirl on girl': { nicheId: 'transbian' },
  'shemale on female': { nicheId: 'transbian' },
  transbian: { nicheId: 'transbian' },
  'trans female': { nicheId: 'transbian' },
  'trans on male': { tags: ['Trans', 'Male'] },
  'trans on guy': { tags: ['Trans', 'Male'] },
  'trans x male': { tags: ['Trans', 'Male'] },
  'shemale on male': { tags: ['Trans', 'Male'] },
  'tgirl on guy': { tags: ['Trans', 'Male'] },
  'trans male': { tags: ['Trans', 'Male'] },
  'trans tops him': { nicheId: 'shemale-fucks-him' },
  'trans fucks him': { nicheId: 'shemale-fucks-him' },
  'shemale fucks him': { nicheId: 'shemale-fucks-him' },
  'trans fucking guy': { nicheId: 'shemale-fucks-him' },
  'trans fucking male': { nicheId: 'shemale-fucks-him' },
  'trans on trans': { tags: ['Trans', 'Trans Woman'] },
  t4t: { tags: ['Trans', 'Trans Woman'] },
  'ts on ts': { tags: ['Trans', 'Trans Woman'] },
  'tgirl on tgirl': { tags: ['Trans', 'Trans Woman'] },
  'trans women': { nicheId: 'trans-women' },
  'trans woman': { nicheId: 'trans-women' },
  transgender: { nicheId: 'trans-women' },
  tgirl: { nicheId: 'trans-women' },
  't-girl': { nicheId: 'trans-women' },
  shemale: { nicheId: 'trans-women' },
  'trans cumshot': { nicheId: 'trans-cumshots' },
  'trans cumshots': { nicheId: 'trans-cumshots' },
  'tgirl cum': { nicheId: 'trans-cumshots' },
  'trans big dick': { nicheId: 'beautiful-trans-dick' },
  'girl dick': { nicheId: 'beautiful-trans-dick' },
  'trans dick': { nicheId: 'beautiful-trans-dick' },
  'trans sissy': { nicheId: 'trans-sissy-porn' },
  sissy: { nicheId: 'trans-sissy-porn' },
  transdom: { nicheId: 'transdom' },
  'trans dom': { nicheId: 'transdom' },
  ladyboy: { nicheId: 'ladyboys' },
  ladyboys: { nicheId: 'ladyboys' },
  femboy: { nicheId: 'femboys' },
  femboys: { nicheId: 'femboys' },
  'ts lingerie': { nicheId: 'ts-lingerie' },
  'trans lingerie': { nicheId: 'ts-lingerie' },
  'futa on male': { nicheId: 'futa-on-male' },
  futa: { nicheId: 'futa-on-male' },
  trans: { tags: ['Trans'] },
};

export function resolveRgSearchInput(rawInput: string, transFocus = true): RgResolvedSearch {
  const cleaned = (rawInput || '').trim();
  if (!cleaned) {
    return transFocus ? { tags: ['Trans'] } : {};
  }

  if (cleaned.startsWith('@')) {
    const creator = cleaned.slice(1).trim();
    if (creator) return { creator };
  }

  const norm = cleaned.toLowerCase().replace(/\s+/g, ' ');
  const mapped = RG_SEARCH_PHRASE_MAP[norm];
  if (mapped) {
    return {
      ...mapped,
      ...(mapped.tags ? { tags: [...mapped.tags] } : {}),
    };
  }

  if (cleaned.includes(',')) {
    const parts = cleaned
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    if (parts.length > 0) {
      if (transFocus && !parts.some((p) => isTransScopedTag(p))) {
        parts.unshift('Trans');
      }
      return { tags: parts };
    }
  }

  if (transFocus) {
    return { tags: ['Trans'], query: cleaned };
  }
  return { query: cleaned };
}

export const RG_MOBILE_UA =
  'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36';

export function getRgMediaHeaders(): Record<string, string> {
  return {
    'User-Agent': RG_MOBILE_UA,
    Referer: 'https://www.redgifs.com/',
    Origin: 'https://www.redgifs.com',
    Accept: '*/*',
  };
}

export function formatCompactCount(n?: number | null): string {
  const num = Number(n || 0);
  if (!Number.isFinite(num) || num <= 0) return '0';
  if (num >= 1_000_000) return `${(num / 1_000_000).toFixed(1).replace(/\.0$/, '')}M`;
  if (num >= 1_000) return `${(num / 1_000).toFixed(1).replace(/\.0$/, '')}K`;
  return String(Math.floor(num));
}

function pickStr(val: unknown): string {
  return typeof val === 'string' ? val.trim() : '';
}

function pickNum(val: unknown): number {
  const num = Number(val);
  return Number.isFinite(num) ? num : 0;
}

export function parseRgGifList(payload: unknown): {
  items: RgGifItem[];
  page: number;
  pages: number;
  total: number;
  relatedTags: string[];
} {
  const obj = payload && typeof payload === 'object' ? (payload as Record<string, unknown>) : {};
  const rawGifs = Array.isArray(obj.gifs) ? obj.gifs : [];
  const seen = new Set<string>();
  const items: RgGifItem[] = [];

  for (const entry of rawGifs) {
    if (!entry || typeof entry !== 'object') continue;
    const g = entry as Record<string, unknown>;
    const id = pickStr(g.id);
    if (!id || seen.has(id)) continue;

    const urls = g.urls && typeof g.urls === 'object' ? (g.urls as Record<string, unknown>) : {};
    const hdRaw = pickStr(urls.hd);
    const sdRaw = pickStr(urls.sd);
    const silentRaw = pickStr(urls.silent);
    const hdUrl = hdRaw || sdRaw || silentRaw;
    const sdUrl = sdRaw || hdRaw || silentRaw;
    if (!hdUrl && !sdUrl) continue;

    const posterUrl = pickStr(urls.poster) || pickStr(urls.thumbnail);
    const thumbnailUrl = pickStr(urls.thumbnail) || posterUrl;
    const rawTags = Array.isArray(g.tags) ? g.tags : [];
    const tags = rawTags
      .map((t) => (typeof t === 'string' ? t.trim() : ''))
      .filter(Boolean);

    seen.add(id);
    items.push({
      id,
      userName: pickStr(g.userName) || 'creator',
      description: pickStr(g.description),
      duration: Math.max(0, pickNum(g.duration)),
      hasAudio: Boolean(g.hasAudio),
      width: Math.max(0, Math.floor(pickNum(g.width))),
      height: Math.max(0, Math.floor(pickNum(g.height))),
      views: Math.max(0, Math.floor(pickNum(g.views))),
      likes: Math.max(0, Math.floor(pickNum(g.likes))),
      tags,
      hdUrl,
      sdUrl,
      posterUrl,
      thumbnailUrl,
      webUrl: pickStr(urls.html) || buildRgWatchUrl(id),
      pageUrl: pickStr(urls.html) || buildRgWatchUrl(id),
      createDate: Math.max(0, pickNum(g.createDate)),
    });
  }

  const rawRelated = Array.isArray(obj.tags) ? obj.tags : [];
  const seenRelated = new Set<string>();
  const relatedTags: string[] = [];
  for (const entry of rawRelated) {
    const name =
      typeof entry === 'string'
        ? entry.trim()
        : entry && typeof entry === 'object'
        ? pickStr((entry as Record<string, unknown>).name)
        : '';
    if (!name) continue;
    const key = name.toLowerCase();
    if (seenRelated.has(key)) continue;
    seenRelated.add(key);
    relatedTags.push(name);
    if (relatedTags.length >= 24) break;
  }

  return {
    items,
    page: Math.max(1, Math.floor(pickNum(obj.page) || 1)),
    pages: Math.max(1, Math.floor(pickNum(obj.pages) || 1)),
    total: Math.max(items.length, Math.floor(pickNum(obj.total) || items.length)),
    relatedTags,
  };
}

export function parseRgNiches(payload: unknown): RgNicheItem[] {
  const obj = payload && typeof payload === 'object' ? (payload as Record<string, unknown>) : {};
  const rawNiches = Array.isArray(obj.niches) ? obj.niches : Array.isArray(payload) ? payload : [];
  const seen = new Set<string>();
  const out: RgNicheItem[] = [];

  for (const entry of rawNiches) {
    if (!entry || typeof entry !== 'object') continue;
    const n = entry as Record<string, unknown>;
    const id = pickStr(n.id);
    const name = pickStr(n.name);
    if (!id || !name) continue;
    const key = id.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      id,
      name,
      gifs: Math.max(0, Math.floor(pickNum(n.gifs))),
      subscribers: Math.max(0, Math.floor(pickNum(n.subscribers))),
      thumbnailUrl: pickStr(n.thumbnail),
    });
    if (out.length >= 20) break;
  }

  return out;
}

export function parseRgTagSuggestions(payload: unknown): string[] {
  const obj = payload && typeof payload === 'object' ? (payload as Record<string, unknown>) : {};
  const raw = Array.isArray(payload) ? payload : Array.isArray(obj.tags) ? obj.tags : [];
  const seen = new Set<string>();
  const out: string[] = [];

  for (const entry of raw) {
    const name =
      typeof entry === 'string'
        ? entry.trim()
        : entry && typeof entry === 'object'
        ? pickStr((entry as Record<string, unknown>).name)
        : '';
    if (!name) continue;
    const key = name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(name);
    if (out.length >= 12) break;
  }

  return out;
}

export function resolveInitialFeedIndex(
  items: ReadonlyArray<{ id: string }>,
  initialIndex: number,
  initialItemId?: string | null
): number {
  if (!items || items.length === 0) return 0;
  if (initialItemId) {
    const found = items.findIndex((it) => it.id === initialItemId);
    if (found >= 0) return found;
  }
  const numeric = Math.floor(Number(initialIndex) || 0);
  return Math.max(0, Math.min(items.length - 1, numeric));
}

export function parseRgTrendingTags(payload: unknown): RgTagItem[] {
  const obj = payload && typeof payload === 'object' ? (payload as Record<string, unknown>) : {};
  const rawTags = Array.isArray(obj.tags) ? obj.tags : Array.isArray(payload) ? payload : [];
  const seen = new Set<string>();
  const out: RgTagItem[] = [];

  for (const entry of rawTags) {
    let name = '';
    let count = 0;
    if (typeof entry === 'string') {
      name = entry.trim();
    } else if (entry && typeof entry === 'object') {
      const t = entry as Record<string, unknown>;
      name = pickStr(t.name);
      count = Math.max(0, Math.floor(pickNum(t.count)));
    }
    if (!name) continue;
    const key = name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ name, count });
    if (out.length >= 24) break;
  }

  return out;
}
