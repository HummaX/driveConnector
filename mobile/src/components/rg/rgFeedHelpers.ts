import { fetchRgFeed } from '../../services/redgifs';
import { RgGifItem } from '../../utils/redgifsParser';

export async function fetchFollowingCreatorsFeed(
  handles: Array<{ handle: string; source: string }>
): Promise<RgGifItem[]> {
  const targets = handles.slice(0, 5);
  if (targets.length === 0) return [];
  const settled = await Promise.allSettled(
    targets.map((c) => fetchRgFeed({ creator: c.handle, page: 1, count: 10, transFocus: false }))
  );
  const seen = new Set<string>();
  const merged: RgGifItem[] = [];
  for (const s of settled) {
    if (s.status !== 'fulfilled') continue;
    for (const it of s.value.items || []) {
      if (!seen.has(it.id)) {
        seen.add(it.id);
        merged.push(it);
      }
    }
  }
  merged.sort((a, b) => (b.createDate || 0) - (a.createDate || 0));
  return merged;
}

export function filterFavoriteGifs(
  favorites: RgGifItem[],
  activeSearch: string,
  activeCreator: string | null,
  activeTags: string[] | null
): RgGifItem[] {
  const q = activeSearch.trim().toLowerCase();
  const reqTags = activeTags?.map((t) => t.toLowerCase()) || [];
  return favorites.filter((f) => {
    if (activeCreator && f.userName.toLowerCase() !== activeCreator.toLowerCase()) return false;
    if (reqTags.length > 0 && !reqTags.every((rt) => f.tags.some((ft) => ft.toLowerCase() === rt))) return false;
    return (
      !q ||
      f.userName.toLowerCase().includes(q) ||
      f.tags.some((t) => t.toLowerCase().includes(q)) ||
      f.description.toLowerCase().includes(q)
    );
  });
}
