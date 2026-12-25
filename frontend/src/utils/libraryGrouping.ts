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

type MixedShelfEntry =
  | { kind: 'series'; series: SeriesGroup }
  | { kind: 'video'; video: VideoItem };

interface SmartShelf {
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

export function extractSeasonEpisode(video: VideoItem): { season: number; ep: number } {
  const s = Number(video.season_number || 0);
  const e = Number(video.episode_number || 0);
  if (s > 0 || e > 0) {
    return { season: s > 0 ? s : 1, ep: e };
  }
  const title = video.title || '';
  const seMatch = title.match(/(?:^|[^a-z0-9])S(\d{1,2})[\s._-]*E(\d{1,3})\b/i);
  if (seMatch) {
    return { season: Math.max(1, Number(seMatch[1])), ep: Number(seMatch[2]) };
  }
  const xMatch = title.match(/(?:^|[^a-z0-9])(\d{1,2})x(\d{1,3})\b/i);
  if (xMatch) {
    return { season: Math.max(1, Number(xMatch[1])), ep: Number(xMatch[2]) };
  }
  return { season: 1, ep: 0 };
}

function recencyMs(video: VideoItem): number {
  const raw = video.updated_at || video.created_at || '';
  const parsed = raw ? Date.parse(raw) : 0;
  return Number.isFinite(parsed) ? parsed : 0;
}

function sortEpisodes(list: VideoItem[]): VideoItem[] {
  return [...list].sort((a, b) => {
    const ae = extractSeasonEpisode(a);
    const be = extractSeasonEpisode(b);
    return ae.season - be.season || ae.ep - be.ep || (a.title || '').localeCompare(b.title || '');
  });
}

export function inferSeriesName(video: VideoItem): string {
  const raw = (video.series_name || '').trim();
  if (raw) return raw;
  const title = video.title || '';
  const match =
    title.match(/^(.+?)[.\s_-]+S\d{1,2}[\s._-]*E\d{1,3}\b/i) ||
    title.match(/^(.+?)[.\s_-]+\d{1,2}x\d{1,3}\b/i);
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

  const groupsWithRecency: Array<{ group: SeriesGroup; latestAt: number }> = [];
  buckets.forEach((rawEps, key) => {
    const episodes = sortEpisodes(rawEps);
    const rep = episodes.find((e) => e.poster_url) || episodes[0];
    const seasonsSet = new Set<number>();
    let watchedCount = 0;
    let latestAt = 0;
    const genreSet = new Set<string>();
    episodes.forEach((ep) => {
      const se = extractSeasonEpisode(ep);
      seasonsSet.add(se.season);
      const ts = recencyMs(ep);
      if (ts > latestAt) latestAt = ts;
      const dur = Number(ep.duration_seconds || 0);
      const pos = Number(ep.last_position_seconds || 0);
      if (ep.watched || (dur > 0 && pos / dur >= 0.9)) {
        watchedCount += 1;
      }
      (ep.genres || []).forEach((g) => genreSet.add(g));
    });
    groupsWithRecency.push({
      latestAt,
      group: {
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
      },
    });
  });

  return groupsWithRecency
    .sort((a, b) => b.latestAt - a.latestAt || a.group.name.localeCompare(b.group.name))
    .map((entry) => entry.group);
}

export function findNextEpisode(current: VideoItem, allVideos: VideoItem[]): VideoItem | null {
  const curSeries =
    inferSeriesName(current).toLowerCase() ||
    (current.media_type === 'series' ? (current.title || '').trim().toLowerCase() : '');
  if (!curSeries) return null;
  const eps = sortEpisodes(
    allVideos.filter((v) => {
      if (!isPlayableVideo(v)) return false;
      const s =
        inferSeriesName(v).toLowerCase() ||
        (v.media_type === 'series' ? (v.title || '').trim().toLowerCase() : '');
      return s === curSeries;
    })
  );
  const idx = eps.findIndex((e) => e.video_id === current.video_id);
  if (idx >= 0 && idx + 1 < eps.length) {
    return eps[idx + 1];
  }
  return null;
}

function canonicalTitleKey(video: VideoItem): string {
  const sName = inferSeriesName(video);
  const se = extractSeasonEpisode(video);
  const hasEpMarker =
    video.season_number != null ||
    video.episode_number != null ||
    /(?:^|[^a-z0-9])(?:S\d{1,2}[\s._-]*E\d{1,3}|\d{1,2}x\d{1,3})\b/i.test(video.title || '');
  const epSuffix = hasEpMarker ? `|s${se.season}e${se.ep}` : '';

  if (video.imdb_id) {
    return `${video.imdb_id.split(':')[0].toLowerCase()}${epSuffix}`;
  }

  let base = (sName || video.title || '')
    .replace(/\([^)]*\)|\[[^\]]*\]/g, ' ')
    .replace(/\.(mp4|mkv|webm|mov|m4v|avi|ts)$/i, '')
    .replace(/\bS\d{1,2}[\s._-]*E\d{1,3}\b/gi, ' ')
    .replace(/\b\d{1,2}x\d{1,3}\b/gi, ' ')
    .replace(
      /\b(?:2160p|4k|1080p|720p|480p|web[-.\s]?dl|webrip|bluray|blu[-.\s]?ray|brrip|hdr10\+?|hdr|dv|hevc|x265|h\.?265|x264|h\.?264|ddp(?:\d(?:\.\d)?)?|aac|ac3|5\.1|7\.1|remux|10bit|bone|yts|yify)\b/gi,
      ' '
    )
    .replace(/\b((?:19|20)\d{2})\b/g, (m) => {
      const y = Number(m);
      return y >= 1920 && y <= 2030 ? ' ' : m;
    })
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
  if (!base) return video.video_id;
  return `${base}${epSuffix}`;
}

function dedupeVideosForShelf(videos: VideoItem[]): VideoItem[] {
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

  // Continue Watching (deduplicated to at most 1 latest in-progress episode per TV series)
  const rawContinue = cleanVideos
    .filter((v) => {
      const pos = Number(v.last_position_seconds || 0);
      const dur = Number(v.duration_seconds || 0);
      return pos > 10 && !v.watched && (dur === 0 || pos / dur < 0.9);
    })
    .sort((a, b) => recencyMs(b) - recencyMs(a));
  if (rawContinue.length > 0) {
    const seenSeries = new Set<string>();
    const dedupedContinue: VideoItem[] = [];
    for (const v of rawContinue) {
      const sName = inferSeriesName(v).toLowerCase();
      if (sName) {
        if (seenSeries.has(sName)) continue;
        seenSeries.add(sName);
      }
      dedupedContinue.push(v);
    }
    if (dedupedContinue.length > 0) {
      shelves.push({
        id: 'continue',
        title: 'Continue Watching',
        kind: 'videos',
        videos: dedupedContinue.slice(0, 12),
      });
    }
  }

  // Unified Your Library (Movies & Grouped TV Series together — 1 card per show)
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
      title: 'Your Library',
      kind: 'mixed',
      entries: mixedEntries,
    });
  }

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
