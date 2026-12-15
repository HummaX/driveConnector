import {
  parseRgGifList,
  parseRgNiches,
  parseRgTagSuggestions,
  parseRgTrendingTags,
  resolveRgSearchInput,
  RG_MOBILE_UA,
  RG_TRANS_QUICK_TAGS,
  RgGifItem,
  RgNicheItem,
  RgTagItem,
} from '../utils/redgifsParser';

const RG_API_BASE = 'https://api.redgifs.com/v2';
const TOKEN_TTL_MS = 18 * 60 * 60 * 1000;
const TAGS_TTL_MS = 10 * 60 * 1000;

export type RgSortOrder = 'trending' | 'top28' | 'latest';

let cachedAuth: { token: string; expiresAt: number } | null = null;
let inflightTokenPromise: Promise<string> | null = null;
let inflightReplacedToken: string | undefined;
let cachedTags: { items: RgTagItem[]; expiresAt: number } | null = null;

function buildApiHeaders(token?: string): Record<string, string> {
  return {
    Accept: 'application/json',
    'User-Agent': RG_MOBILE_UA,
    Referer: 'https://www.redgifs.com/',
    Origin: 'https://www.redgifs.com',
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };
}

async function getTemporaryToken(forceRefresh = false, rejectedToken?: string): Promise<string> {
  if (!forceRefresh && cachedAuth && Date.now() < cachedAuth.expiresAt) {
    return cachedAuth.token;
  }
  if (
    forceRefresh &&
    rejectedToken &&
    cachedAuth &&
    cachedAuth.token !== rejectedToken &&
    Date.now() < cachedAuth.expiresAt
  ) {
    return cachedAuth.token;
  }
  if (inflightTokenPromise) {
    if (!forceRefresh || (rejectedToken && inflightReplacedToken === rejectedToken)) {
      return inflightTokenPromise;
    }
  }

  const run = async () => {
    const resp = await fetch(`${RG_API_BASE}/auth/temporary`, {
      method: 'GET',
      headers: buildApiHeaders(),
    });
    if (!resp.ok) {
      throw new Error(`RedGIFs auth failed (HTTP ${resp.status})`);
    }
    const data = (await resp.json()) as { token?: string };
    const token = typeof data?.token === 'string' ? data.token.trim() : '';
    if (!token) {
      throw new Error('RedGIFs auth returned empty token');
    }
    cachedAuth = { token, expiresAt: Date.now() + TOKEN_TTL_MS };
    return token;
  };

  inflightReplacedToken = rejectedToken;
  inflightTokenPromise = run().finally(() => {
    inflightTokenPromise = null;
    inflightReplacedToken = undefined;
  });
  return inflightTokenPromise;
}

async function rgRequestJson(pathWithQuery: string): Promise<unknown> {
  let token = await getTemporaryToken(false);
  let resp = await fetch(`${RG_API_BASE}${pathWithQuery}`, {
    method: 'GET',
    headers: buildApiHeaders(token),
  });

  if (resp.status === 401 || resp.status === 403) {
    if (cachedAuth?.token === token) cachedAuth = null;
    token = await getTemporaryToken(true, token);
    resp = await fetch(`${RG_API_BASE}${pathWithQuery}`, {
      method: 'GET',
      headers: buildApiHeaders(token),
    });
  }

  if (!resp.ok) {
    throw new Error(`RedGIFs HTTP ${resp.status}`);
  }
  return resp.json();
}

export async function fetchRgFeed(
  params: {
    order?: RgSortOrder;
    searchText?: string;
    tags?: string[];
    nicheId?: string;
    creator?: string;
    transFocus?: boolean;
    isGlobal?: boolean;
    page?: number;
    count?: number;
  } = {}
): Promise<{
  items: RgGifItem[];
  page: number;
  pages: number;
  total: number;
  relatedTags: string[];
}> {
  const page = Math.max(1, Math.floor(params.page || 1));
  const count = Math.min(80, Math.max(10, Math.floor(params.count || 30)));
  const order: RgSortOrder = params.order || 'trending';
  const transFocus = params.transFocus ?? true;
  const cleanSearch = (params.searchText || '').trim();

  let cleanCreator = (params.creator || '').trim();
  let cleanNicheId = (params.nicheId || '').trim();
  let effectiveTags = (params.tags || []).map((t) => t.trim()).filter(Boolean);
  let effectiveQuery = '';

  if (cleanSearch && !cleanCreator && !cleanNicheId && effectiveTags.length === 0) {
    const resolved = resolveRgSearchInput(cleanSearch, transFocus);
    cleanCreator = (resolved.creator || '').trim();
    cleanNicheId = (resolved.nicheId || '').trim();
    effectiveTags = (resolved.tags || []).map((t) => t.trim()).filter(Boolean);
    effectiveQuery = (resolved.query || '').trim();
  }

  if (cleanCreator) {
    const creatorOrder = order === 'trending' ? 'new' : order;
    const qs = new URLSearchParams({
      order: creatorOrder,
      count: String(count),
      page: String(page),
    });
    const raw = await rgRequestJson(
      `/users/${encodeURIComponent(cleanCreator.toLowerCase())}/search?${qs.toString()}`
    );
    return parseRgGifList(raw);
  }

  if (cleanNicheId) {
    const nicheOrder =
      order === 'trending' ? 'best' : order === 'top28' ? 'top' : 'latest';
    const qs = new URLSearchParams({
      order: nicheOrder,
      count: String(count),
      page: String(page),
    });
    const raw = await rgRequestJson(
      `/niches/${encodeURIComponent(cleanNicheId)}/gifs?${qs.toString()}`
    );
    return parseRgGifList(raw);
  }

  if (
    transFocus &&
    !params.isGlobal &&
    effectiveTags.length === 0 &&
    !effectiveQuery
  ) {
    effectiveTags = ['Trans'];
  }

  const qs = new URLSearchParams({
    order,
    count: String(count),
    page: String(page),
  });
  if (effectiveTags.length > 0) {
    qs.set('tags', effectiveTags.join(','));
  }
  if (effectiveQuery) {
    qs.set('query', effectiveQuery);
  }
  const raw = await rgRequestJson(`/gifs/search?${qs.toString()}`);
  return parseRgGifList(raw);
}

export async function fetchRgSuggestions(
  query: string
): Promise<{ tags: string[]; niches: RgNicheItem[] }> {
  const clean = (query || '').trim();
  if (clean.length < 2) {
    return { tags: [], niches: [] };
  }
  const qEnc = encodeURIComponent(clean);
  const [tagsRes, nichesRes] = await Promise.allSettled([
    rgRequestJson(`/tags/suggest?query=${qEnc}`),
    rgRequestJson(`/niches/search?query=${qEnc}&count=8`),
  ]);

  const tags =
    tagsRes.status === 'fulfilled' ? parseRgTagSuggestions(tagsRes.value) : [];
  const niches =
    nichesRes.status === 'fulfilled' ? parseRgNiches(nichesRes.value) : [];
  return { tags, niches };
}

export async function fetchRgTrendingTags(transFocus = true): Promise<RgTagItem[]> {
  if (transFocus) {
    return RG_TRANS_QUICK_TAGS;
  }
  if (cachedTags && Date.now() < cachedTags.expiresAt) {
    return cachedTags.items;
  }
  try {
    const raw = await rgRequestJson('/tags/trending');
    const items = parseRgTrendingTags(raw);
    if (items.length > 0) {
      cachedTags = { items, expiresAt: Date.now() + TAGS_TTL_MS };
    }
    return items;
  } catch {
    return cachedTags?.items || [];
  }
}

export async function fetchRgGifById(gifId: string): Promise<RgGifItem | null> {
  const clean = (gifId || '').trim();
  if (!clean) return null;
  try {
    const raw = (await rgRequestJson(`/gifs/${encodeURIComponent(clean)}`)) as { gif?: unknown };
    if (!raw || !raw.gif) return null;
    const parsed = parseRgGifList({ gifs: [raw.gif] });
    return parsed.items[0] || null;
  } catch {
    return null;
  }
}
