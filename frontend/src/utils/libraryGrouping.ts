import { VideoItem } from '../types';

export interface SeriesGroup {
  key: string;
  name: string;
  posterUrl?: string | null;
  episodes: VideoItem[];
  seasons: number[];
  watchedCount: number;
  totalCount: number;
  imdbRating?: string | null;
  network?: string | null;
  releaseYear?: number | null;
  genres: string[];
  overview?: string | null;
}

export type MixedShelfEntry =
  | { kind: 'series'; series: SeriesGroup }
  | { kind: 'video'; video: VideoItem };

export interface SmartShelf {
  id: string;
  title: string;
  kind: 'videos' | 'series' | 'mixed';
  videos?: VideoItem[];
  series?: SeriesGroup[];
  entries?: MixedShelfEntry[];
}

export function isPlayableVideo(video: VideoItem): boolean {
  return video.status === 'LOCAL_READY' || video.status === 'READY' || video.status === 'REMOTE_ONLY';
}

export function sortEpisodes(list: VideoItem[]): VideoItem[] {
  return [...list].sort(
    (a, b) =>
      Number(a.season_number || 1) - Number(b.season_number || 1) ||
      Number(a.episode_number || 0) - Number(b.episode_number || 0) ||
      (a.title || '').localeCompare(b.title || '')
  );
}

export function inferSeriesName(video: VideoItem): string {
  const raw = (video.series_name || '').trim();
  if (raw) return raw;
  const match = (video.title || '').match(/^(.+?)[.\s_-]+S\d{1,2}E\d{1,3}\b/i);
  return match ? match[1].replace(/[._]+/g, ' ').trim() : '';
}

export function groupSeriesFromVideos(videos: VideoItem[]): SeriesGroup[] {
  const buckets = new Map<string, VideoItem[]>();
  videos.forEach((v) => {
    const sName = inferSeriesName(v);
    if (sName || v.media_type === 'series') {
      const label = sName || (v.title || 'Series').trim();
      const key = label.toLowerCase();
      const arr = buckets.get(key) || [];
      arr.push(v);
      buckets.set(key, arr);
    }
  });

  const groups: SeriesGroup[] = [];
  buckets.forEach((rawEps, key) => {
    const episodes = sortEpisodes(rawEps);
    const rep = episodes.find((e) => e.poster_url) || episodes[0];
    const seasonsSet = new Set<number>();
    let watchedCount = 0;
    const genreSet = new Set<string>();
    episodes.forEach((ep) => {
      seasonsSet.add(Math.max(1, Number(ep.season_number || 1)));
      const dur = Number(ep.duration_seconds || 0);
      const pos = Number(ep.last_position_seconds || 0);
      if (ep.watched || (dur > 0 && pos / dur >= 0.9)) {
        watchedCount += 1;
      }
      (ep.genres || []).forEach((g) => genreSet.add(g));
    });
    groups.push({
      key,
      name: inferSeriesName(rep) || rep.title || 'Series',
      posterUrl: rep.poster_url,
      episodes,
      seasons: Array.from(seasonsSet).sort((a, b) => a - b),
      watchedCount,
      totalCount: episodes.length,
      imdbRating: rep.imdb_rating,
      network: episodes.find((e) => e.network && e.network.trim())?.network || null,
      releaseYear: rep.release_year,
      genres: Array.from(genreSet).slice(0, 4),
      overview: rep.overview,
    });
  });

  return groups.sort((a, b) => a.name.localeCompare(b.name));
}

export function findNextEpisode(current: VideoItem, allVideos: VideoItem[]): VideoItem | null {
  const curSeries = inferSeriesName(current).toLowerCase();
  if (!curSeries) return null;
  const eps = sortEpisodes(
    allVideos.filter((v) => isPlayableVideo(v) && inferSeriesName(v).toLowerCase() === curSeries)
  );
  const idx = eps.findIndex((e) => e.video_id === current.video_id);
  if (idx >= 0 && idx + 1 < eps.length) {
    return eps[idx + 1];
  }
  return null;
}

export function canonicalTitleKey(video: VideoItem): string {
  const sName = inferSeriesName(video);
  const season = video.season_number != null ? Number(video.season_number) : null;
  const ep = video.episode_number != null ? Number(video.episode_number) : null;
  const epSuffix = season != null && ep != null ? `|s${season}e${ep}` : '';

  if (video.imdb_id) {
    return `${video.imdb_id.split(':')[0].toLowerCase()}${epSuffix}`;
  }

  let base = (sName || video.title || '')
    .replace(/\([^)]*\)|\[[^\]]*\]/g, ' ')
    .replace(/\.(mp4|mkv|webm|mov|m4v|avi|ts)$/i, '')
    .replace(/\bS\d{1,2}\s*E\d{1,3}\b/gi, ' ')
    .replace(
      /\b(?:2160p|4k|1080p|720p|480p|web[-.\s]?dl|webrip|bluray|blu[-.\s]?ray|brrip|hdr10\+?|hdr|dv|hevc|x265|h\.?265|x264|h\.?264|ddp(?:\d(?:\.\d)?)?|aac|ac3|5\.1|7\.1|remux|10bit|bone|yts|yify)\b/gi,
      ' '
    )
    .replace(/\b(?:19|20)\d{2}\b/g, ' ')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
  if (!base) return video.video_id;
  return `${base}${epSuffix}`;
}

export function dedupeVideosForShelf(videos: VideoItem[]): VideoItem[] {
  const bestByKey = new Map<string, VideoItem>();
  const rank = (v: VideoItem) =>
    (isPlayableVideo(v) ? 5000 : 0) +
    (v.poster_url ? 1000 : 0) +
    (Number(v.last_position_seconds || 0) > 10 ? 100 : 0) +
    (v.status === 'LOCAL_READY' || v.status === 'READY' ? 50 : 0);

  for (const v of videos) {
    const k = canonicalTitleKey(v);
    const existing = bestByKey.get(k);
    if (!existing) {
      bestByKey.set(k, v);
      continue;
    }
    const existingScore = rank(existing);
    const nextScore = rank(v);
    if (
      nextScore > existingScore ||
      (nextScore === existingScore &&
        Number(v.file_size_bytes || 0) > Number(existing.file_size_bytes || 0))
    ) {
      bestByKey.set(k, v);
    }
  }
  return Array.from(bestByKey.values());
}

export function buildSmartShelves(videos: VideoItem[]): SmartShelf[] {
  const shelves: SmartShelf[] = [];
  if (!videos.length) return shelves;

  const cleanVideos = dedupeVideosForShelf(videos.filter((v) => isPlayableVideo(v)));
  if (!cleanVideos.length) return shelves;
  const seenFingerprints = new Set<string>();
  const pushVideoShelf = (id: string, title: string, list: VideoItem[], allowDuplicate = false) => {
    const deduped = dedupeVideosForShelf(list);
    if (deduped.length === 0) return;
    const fp = deduped.map((v) => v.video_id).join(',');
    if (!allowDuplicate && seenFingerprints.has(fp)) return;
    seenFingerprints.add(fp);
    shelves.push({ id, title, kind: 'videos', videos: deduped });
  };

  const continueWatching = cleanVideos.filter((v) => {
    const pos = Number(v.last_position_seconds || 0);
    const dur = Number(v.duration_seconds || 0);
    return pos > 10 && !v.watched && (dur === 0 || pos / dur < 0.9);
  });
  pushVideoShelf('continue', 'Continue Watching', continueWatching.slice(0, 12), true);

  pushVideoShelf('recent', 'Recently Added', cleanVideos.slice(0, 12), true);

  const seriesGroups = groupSeriesFromVideos(cleanVideos);
  const movies = cleanVideos.filter((v) => !inferSeriesName(v) && v.media_type !== 'series');
  if (seriesGroups.length > 0 || movies.length > 0) {
    const mixedEntries: MixedShelfEntry[] = [];
    const maxLen = Math.max(seriesGroups.length, movies.length);
    for (let i = 0; i < maxLen; i++) {
      if (movies[i]) mixedEntries.push({ kind: 'video', video: movies[i] });
      if (seriesGroups[i]) mixedEntries.push({ kind: 'series', series: seriesGroups[i] });
    }
    shelves.push({
      id: 'library',
      title: 'Movies & Series',
      kind: 'mixed',
      entries: mixedEntries.slice(0, 18),
    });
  }

  const instantReady = cleanVideos.filter((v) => v.status === 'LOCAL_READY' || v.status === 'READY');
  pushVideoShelf('instant', 'Ready Instant Play', instantReady.slice(0, 12));

  const favorites = cleanVideos.filter((v) => Boolean(v.is_favorite));
  pushVideoShelf('favorites', 'Favorites', favorites.slice(0, 12), true);

  // Top 3 dynamic genre shelves
  const genreMap = new Map<string, VideoItem[]>();
  cleanVideos.forEach((v) => {
    (v.genres || []).forEach((g) => {
      const clean = g.trim();
      if (!clean) return;
      const arr = genreMap.get(clean) || [];
      arr.push(v);
      genreMap.set(clean, arr);
    });
  });
  Array.from(genreMap.entries())
    .filter(([, list]) => list.length >= 2)
    .sort((a, b) => b[1].length - a[1].length)
    .slice(0, 3)
    .forEach(([genre, list]) => {
      pushVideoShelf(`genre-${genre.toLowerCase()}`, genre, list.slice(0, 12));
    });

  return shelves;
}

export function findSimilarVideos(target: VideoItem, allVideos: VideoItem[], limit = 6): VideoItem[] {
  const genres = new Set((target.genres || []).map((g) => g.toLowerCase()));
  return allVideos
    .filter((v) => v.video_id !== target.video_id)
    .map((v) => {
      const overlap = (v.genres || []).filter((g) => genres.has(g.toLowerCase())).length;
      const sameType = v.media_type && target.media_type && v.media_type === target.media_type ? 1 : 0;
      return { v, score: overlap * 3 + sameType };
    })
    .filter((x) => x.score > 0 || genres.size === 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((x) => x.v);
}
