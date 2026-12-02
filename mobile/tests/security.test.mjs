import test from 'node:test';
import assert from 'node:assert/strict';
import {
  formatBytes,
  formatDisplayTitle,
  formatDuration,
  resolveAbsoluteUrl,
} from '../src/utils/format.ts';
import {
  buildSmartShelves,
  findNextEpisode,
  findSimilarVideos,
  groupSeriesFromVideos,
} from '../src/utils/libraryGrouping.ts';

test('format utilities handle edge cases and display formatting safely', () => {
  assert.equal(formatBytes(0), '0 B');
  assert.equal(formatBytes(1024 * 1024 * 1536), '1.5 GB');
  assert.equal(formatDuration(3665), '1:01:05');
  assert.equal(formatDisplayTitle('Media · Inception.2010.1080p.mkv'), 'Inception 2010 1080p');
  assert.equal(resolveAbsoluteUrl('https://app.driveconnector.site/', '/posters/a.jpg'), 'https://app.driveconnector.site/posters/a.jpg');
  assert.equal(resolveAbsoluteUrl('https://app.driveconnector.site', 'https://cdn.example.com/p.jpg'), 'https://cdn.example.com/p.jpg');
});

test('libraryGrouping groups series seasons, next episode, smart shelves, and similar titles', () => {
  const videos = [
    {
      video_id: 'ep1',
      title: 'Dark S01E01',
      status: 'LOCAL_READY',
      media_type: 'series',
      series_name: 'Dark',
      season_number: 1,
      episode_number: 1,
      duration_seconds: 3000,
      last_position_seconds: 2800,
      genres: ['Sci-Fi', 'Thriller'],
    },
    {
      video_id: 'ep2',
      title: 'Dark S01E02',
      status: 'LOCAL_READY',
      media_type: 'series',
      series_name: 'Dark',
      season_number: 1,
      episode_number: 2,
      duration_seconds: 3000,
      last_position_seconds: 600,
      genres: ['Sci-Fi', 'Thriller'],
    },
    {
      video_id: 'mov1',
      title: 'Interstellar',
      status: 'REMOTE_ONLY',
      media_type: 'movie',
      genres: ['Sci-Fi'],
      is_favorite: true,
    },
  ];

  const groups = groupSeriesFromVideos(videos);
  assert.equal(groups.length, 1);
  assert.equal(groups[0].name, 'Dark');
  assert.equal(groups[0].watchedCount, 1);
  assert.deepEqual(groups[0].seasons, [1]);

  const next = findNextEpisode(videos[0], videos);
  assert.equal(next?.video_id, 'ep2');
  assert.equal(findNextEpisode(videos[1], videos), null);

  const shelves = buildSmartShelves(videos);
  assert.ok(shelves.some((s) => s.id === 'continue'));
  assert.ok(shelves.some((s) => s.id === 'shows'));
  assert.ok(shelves.some((s) => s.id === 'movies'));
  assert.ok(shelves.some((s) => s.id === 'favorites'));

  const similar = findSimilarVideos(videos[0], videos, 4);
  assert.equal(similar[0].video_id, 'ep2');
});
