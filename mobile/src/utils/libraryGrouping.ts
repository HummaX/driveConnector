import type { VideoItem } from '../types';

export interface SeriesGroup {
  key: string;
  name: string;
  posterUrl?: string | null;
  episodes: VideoItem[];
  seasons: number[];
  watchedCount: number;
  totalCount: number;
  imdbRating?: string | null;
  releaseYear?: number | null;
  genres: string[];
  overview?: string | null;
}

export interface SmartShelf {
  id: string;
  title: string;
  kind: 'videos' | 'series';
  videos?: VideoItem[];
  series?: SeriesGroup[];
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
  const eps = sortEpisodes(allVideos.filter((v) => inferSeriesName(v).toLowerCase() === curSeries));
  const idx = eps.findIndex((e) => e.video_id === current.video_id);
  if (idx >= 0 && idx + 1 < eps.length) {
    return eps[idx + 1];
  }
  return null;
}

export function buildSmartShelves(videos: VideoItem[]): SmartShelf[] {
  const shelves: SmartShelf[] = [];
  if (!videos.length) return shelves;

  const continueWatching = videos.filter((v) => {
    const pos = Number(v.last_position_seconds || 0);
    const dur = Number(v.duration_seconds || 0);
    return pos > 10 && !v.watched && (dur === 0 || pos / dur < 0.9);
  });
  if (continueWatching.length > 0) {
    shelves.push({
      id: 'continue',
      title: 'Continue Watching',
      kind: 'videos',
      videos: continueWatching.slice(0, 12),
    });
  }

  shelves.push({
    id: 'recent',
    title: 'Recently Added',
    kind: 'videos',
    videos: videos.slice(0, 12),
  });

  const seriesGroups = groupSeriesFromVideos(videos);
  if (seriesGroups.length > 0) {
    shelves.push({
      id: 'shows',
      title: 'TV Shows',
      kind: 'series',
      series: seriesGroups,
    });
  }

  const movies = videos.filter((v) => !inferSeriesName(v) && v.media_type !== 'series');
  if (movies.length > 0) {
    shelves.push({
      id: 'movies',
      title: 'Movies',
      kind: 'videos',
      videos: movies.slice(0, 14),
    });
  }

  const instantReady = videos.filter((v) => v.status === 'LOCAL_READY' || v.status === 'READY');
  if (instantReady.length > 0) {
    shelves.push({
      id: 'instant',
      title: 'Ready Instant Play',
      kind: 'videos',
      videos: instantReady.slice(0, 12),
    });
  }

  const favorites = videos.filter((v) => Boolean(v.is_favorite));
  if (favorites.length > 0) {
    shelves.push({
      id: 'favorites',
      title: 'Favorites',
      kind: 'videos',
      videos: favorites.slice(0, 12),
    });
  }

  const genreMap = new Map<string, VideoItem[]>();
  videos.forEach((v) => {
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
      shelves.push({
        id: `genre-${genre.toLowerCase()}`,
        title: genre,
        kind: 'videos',
        videos: list.slice(0, 12),
      });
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
