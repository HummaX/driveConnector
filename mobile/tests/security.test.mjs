import test from 'node:test';
import assert from 'node:assert/strict';
import {
  formatBytes,
  formatCleanTitle,
  formatDisplayTitle,
  formatDuration,
  resolveAbsoluteUrl,
} from '../src/utils/format.ts';
import {
  findActiveCueText,
  parseWebVttCues,
} from '../src/utils/vtt.ts';
import {
  buildSmartShelves,
  findNextEpisode,
  findSimilarVideos,
  groupSeriesFromVideos,
} from '../src/utils/libraryGrouping.ts';
import {
  buildAdblockAndSnifferScript,
  isBlockedRequest,
  isNoiseMediaUrl,
  parseQualityFromUrl,
  rankAndDedupeSniffedMedia,
} from '../src/services/adblock.ts';
import { compileTransferPacks } from '../src/utils/transferGrouping.ts';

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
  assert.equal(shelves.length, 2);
  assert.ok(shelves.some((s) => s.id === 'continue'));
  assert.ok(shelves.some((s) => s.id === 'library' && s.kind === 'mixed' && (s.entries?.length || 0) === 2));

  const similar = findSimilarVideos(videos[0], videos, 4);
  assert.equal(similar[0].video_id, 'ep2');
});

test('formatCleanTitle strips release tags while preserving clean movie titles', () => {
  assert.equal(
    formatCleanTitle('The Mosquito Bowl 2026 1080p WEB-DL HEVC x265 5 1 BONE'),
    'The Mosquito Bowl'
  );
  assert.equal(formatCleanTitle('The Odyssey (1080p · BluRay)'), 'The Odyssey');
  assert.equal(formatCleanTitle('2001 A Space Odyssey 1968'), '2001 A Space Odyssey');
});

test('parseWebVttCues and findActiveCueText parse HH:MM:SS and MM:SS timestamps and strip HTML tags', () => {
  const sample = [
    'WEBVTT',
    '',
    '1',
    '00:01.000 --> 00:04.500',
    '<i>Hello</i> world',
    '',
    '00:01:05.000 --> 00:01:08.000',
    'Line one',
    '<c.cyan>Line two</c>',
  ].join('\n');

  const cues = parseWebVttCues(sample);
  assert.equal(cues.length, 2);
  assert.equal(cues[0].text, 'Hello world');
  assert.equal(findActiveCueText(cues, 2.5), 'Hello world');
  assert.equal(findActiveCueText(cues, 66.0), 'Line one\nLine two');
  assert.equal(findActiveCueText(cues, 10.0), null);
});

test('adblock script compiles cleanly and blocks adult/tube ad networks', () => {
  const script = buildAdblockAndSnifferScript(true);
  assert.doesNotThrow(() => new Function(script));
  assert.equal(isBlockedRequest('https://a.magsrv.com/ad-provider.js', 'trannyteca.com'), true);
  assert.equal(isBlockedRequest('https://tsyndicate.net/sdk/v1/p.js', 'trannyvideosx.com'), true);
  assert.equal(isBlockedRequest('https://cdn.example.com/videos/clip_720p.mp4', 'example.com'), false);
});

test('compileTransferPacks bundles season episodes into a single compiled pack', () => {
  const compiled = compileTransferPacks([
    {
      id: 'ep1',
      video_id: 'ep1',
      title: 'Blade Runner 2099 S01E01',
      status: 'DOWNLOADING',
      stage: 'Downloading',
      percentage: 40,
      downloaded_bytes: 400,
      total_bytes: 1000,
      pack_id: 'season:tt18224594:s1',
      pack_title: 'Blade Runner 2099 · Season 1',
      series_name: 'Blade Runner 2099',
      season_number: 1,
      episode_number: 1,
    },
    {
      id: 'ep2',
      video_id: 'ep2',
      title: 'Blade Runner 2099 S01E02',
      status: 'DOWNLOADING',
      stage: 'Downloading',
      percentage: 60,
      downloaded_bytes: 600,
      total_bytes: 1000,
      pack_id: 'season:tt18224594:s1',
      pack_title: 'Blade Runner 2099 · Season 1',
      series_name: 'Blade Runner 2099',
      season_number: 1,
      episode_number: 2,
    },
    {
      id: 'mov1',
      video_id: 'mov1',
      title: 'Dune Part Two',
      status: 'DOWNLOADING',
      stage: 'Downloading',
      percentage: 10,
      downloaded_bytes: 100,
      total_bytes: 1000,
    },
  ]);

  assert.equal(compiled.length, 2);
  const pack = compiled.find((c) => c.isPack);
  assert.ok(pack);
  assert.equal(pack.id, 'season:tt18224594:s1');
  assert.equal(pack.children.length, 2);
  assert.equal(pack.percentage, 50);
});

test('sniffer filters tmb preview clips and ranks _HD.mp4 above untagged clips', () => {
  assert.equal(isNoiseMediaUrl('https://trannyvideosx.com/media/videos/tmb1/34466/video.webm'), true);
  assert.equal(isNoiseMediaUrl('https://trannyvideosx.com/media/videos/tmb1/34466/video.mp4'), true);
  assert.equal(isNoiseMediaUrl('https://serverporno9.xyz/media/videos/h264/34466_HD.mp4'), false);

  const q = parseQualityFromUrl('https://serverporno9.xyz/media/videos/h264/34466_HD.mp4');
  assert.equal(q.height, 720);
  assert.equal(q.qualityLabel, '720p');

  const ranked = rankAndDedupeSniffedMedia([
    {
      url: 'https://trannyvideosx.com/media/videos/tmb1/34466/video.webm',
      kind: 'mp4',
      title: 'Home Preview',
      pageUrl: 'https://trannyvideosx.com/',
      detectedAt: 1000,
    },
    {
      url: 'https://serverporno9.xyz/media/videos/h264/34466_HD.mp4',
      kind: 'mp4',
      title: 'Full HD Video',
      pageUrl: 'https://trannyvideosx.com/video/34466',
      detectedAt: 1001,
    },
  ]);
  assert.equal(ranked.length, 1);
  assert.equal(ranked[0].url, 'https://serverporno9.xyz/media/videos/h264/34466_HD.mp4');
  assert.equal(ranked[0].qualityLabel, '720p');
  assert.equal(ranked[0].isRecommended, true);
});
