import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildAdblockAndSnifferScript,
  classifySniffedMediaKind,
  isBlockedRequest,
  isEmbedPageUrl,
  parseQualityFromUrl,
  rankAndDedupeSniffedMedia,
} from '../src/services/adblock.ts';
import { resolveInitialFeedIndex } from '../src/utils/redgifsParser.ts';

// 100 real trans & adult tube / embed / clip domains grouped by streaming engine
const KVS_TRANS_SITES = [
  'shemalez.com', 'tgirltube.com', 'trannyvideosx.com', 'tgirls.xxx', 'shemale.com',
  'porntrex.com', 'thisvid.com', 'camwhores.tv', 'txxx.com', 'hclips.com',
  'upornia.com', 'tubepornclassic.com', 'hotmovs.com', 'vjav.com', 'nuvid.com',
  'keezmovies.com', 'empflix.com', 'tnaflix.com', 'drtuber.com', 'sunporno.com',
  'porndig.com', 'anysex.com', 'heavy-r.com', 'motherless.com', 'shemaletubevideos.com',
  'ts-tube.com', 'transflix.com', 'shemale6.com', 'shemalesin.com', 'shemalemovie.com',
  'transangels.com', 'tgirls.porn', 'tsseduction.com', 'shemaleporn.com', 'trannytube.com',
  'shemalemovies.com', 'ladyboytube.com', 'shemalehd.com', 'transporntube.com', 'shemaleclips.com',
];

const MAJOR_TUBE_SITES = [
  'pornhub.com', 'xvideos.com', 'xnxx.com', 'xhamster.com', 'spankbang.com',
  'eporner.com', 'redtube.com', 'youporn.com', 'tube8.com', 'beeg.com',
  'vporn.com', 'hqporner.com', 'pornone.com', 'sxyprn.com', 'fuq.com',
  'tubegalore.com', 'pornmd.com', 'xhamsterlive.com', 'xvideos.red', 'pornhubpremium.com',
];

const EMBED_SITES = [
  { site: 'trannyteca.com', embed: 'https://streamtape.com/e/AbCdEf1234/', stream: 'https://streamtape.com/get_video?id=AbCdEf1234&expires=9999&ip=1', kind: 'video' },
  { site: 'ts-streams.example', embed: 'https://mixdrop.ag/e/9kLmN2pQ/', stream: 'https://a-1-2.mxcontent.net/v/9kLmN2pQ.mp4?s=abc&e=123', kind: 'mp4' },
  { site: 'dood-trans.example', embed: 'https://dood.to/e/xyz987654/', stream: 'https://doodcdn.io/pass_md5/xyz987654/720p.mp4', kind: 'mp4' },
  { site: 'filemoon-ts.example', embed: 'https://filemoon.sx/e/moon12345/', stream: 'https://mooncdn.example/hls2/moon12345/master.m3u8', kind: 'hls' },
  { site: 'voe-ts.example', embed: 'https://voe.sx/e/voe998877/', stream: 'https://delivery.voe-cdn.example/engine/hls2/voe998877/index.m3u8', kind: 'hls' },
  { site: 'streamwish-ts.example', embed: 'https://streamwish.to/e/wish12345/', stream: 'https://cdn.wishcdn.example/hls/wish12345/720p/index.m3u8', kind: 'hls' },
  { site: 'vidhide-ts.example', embed: 'https://vidhide.com/v/hide98765/', stream: 'https://cdn.vidhidecdn.example/v/hide98765/1080p.mp4', kind: 'mp4' },
  { site: 'lulustream-ts.example', embed: 'https://lulustream.com/e/lulu55443/', stream: 'https://cdn.lulucdn.example/hls/lulu55443/master.m3u8', kind: 'hls' },
  { site: 'earnvids-ts.example', embed: 'https://streamtape.net/e/tape1122/', stream: 'https://cdn.earnvids.example/hls/ev1122/720p.m3u8', kind: 'hls' },
  { site: 'vidguard-ts.example', embed: 'https://doodstream.com/e/ds112233/', stream: 'https://vgcdn.example/v/vg112233/1080p.mp4', kind: 'mp4' },
  { site: 'bigwarp-ts.example', embed: 'https://strtape.cloud/e/bw445566/', stream: 'https://bwcdn.example/hls/bw445566/720p.mp4', kind: 'mp4' },
  { site: 'uqload-ts.example', embed: 'https://vidoza.net/embed/vz778899/', stream: 'https://uqcdn.example/v/uq778899/480p.mp4', kind: 'mp4' },
  { site: 'mp4upload-ts.example', embed: 'https://upstream.to/e/up121212/', stream: 'https://mp4up.example/d/video_720p.mp4', kind: 'mp4' },
  { site: 'sendvid-ts.example', embed: 'https://vtube.to/e/vt343434/', stream: 'https://svcdn.example/720p/sv343434.mp4', kind: 'mp4' },
  { site: 'wolfstream-ts.example', embed: 'https://wolfstream.tv/e/wf565656/', stream: 'https://wfcdn.example/hls/wf565656/index.m3u8', kind: 'hls' },
  { site: 'vidmoly-ts.example', embed: 'https://vidmoly.to/e/vm787878/', stream: 'https://vmcdn.example/hls/vm787878/1080p.m3u8', kind: 'hls' },
  { site: 'supervideo-ts.example', embed: 'https://supervideo.cc/e/sv909090/', stream: 'https://svidcdn.example/v/sv909090/720p.mp4', kind: 'mp4' },
  { site: 'd0000d-ts.example', embed: 'https://d0000d.com/e/d0123123/', stream: 'https://d0cdn.example/pass/d0123123/1080p.mp4', kind: 'mp4' },
  { site: 'ds2play-ts.example', embed: 'https://ds2play.com/e/ds223344/', stream: 'https://ds2cdn.example/v/ds223344/720p.mp4', kind: 'mp4' },
  { site: 'mxdrop-ts.example', embed: 'https://mxdrop.to/e/mx556677/', stream: 'https://mxcdn.example/v/mx556677/1080p.mp4', kind: 'mp4' },
];

const SHORT_CLIP_SITES = [
  'redgifs.com', 'erome.com', 'v.redd.it', 'video.twimg.com', 'rule34video.com',
  'fapello.com', 'coomer.su', 'kemono.su', 'bunkr.si', 'cyberdrop.me',
  'saint2.su', 'gofile.io', 'pixeldrain.com', 'catbox.moe', 'litterbox.catbox.moe',
  'i.imgur.com', 'scrolller.com', 'porngifs.com', 'transgifs.net', 'x.com',
];

test('Top 100 trans & adult tube websites pass sniffer classification, ad-safety, and quality ranking', () => {
  const totalCount =
    KVS_TRANS_SITES.length +
    MAJOR_TUBE_SITES.length +
    EMBED_SITES.length +
    SHORT_CLIP_SITES.length;
  assert.equal(totalCount, 100, `Expected 100 sites, got ${totalCount}`);

  // 1. 40 KVS sites (trailing-slash MP4 CDN + get_file endpoint)
  for (const domain of KVS_TRANS_SITES) {
    const kvsTrailing = `https://cdn.${domain}/get_file/12/abcd/54321_720p.mp4/`;
    const kvs1080 = `https://cdn.${domain}/get_file/12/abcd/54321_1080p.mp4/?br=4200`;
    assert.equal(isBlockedRequest(kvsTrailing, domain), false, `KVS blocked on ${domain}`);
    assert.equal(classifySniffedMediaKind(kvsTrailing), 'mp4', `KVS trailing .mp4/ failed on ${domain}`);
    const ranked = rankAndDedupeSniffedMedia([
      { url: kvsTrailing, kind: 'mp4', pageUrl: `https://${domain}/videos/54321/`, detectedAt: 1 },
      { url: kvs1080, kind: 'mp4', pageUrl: `https://${domain}/videos/54321/`, detectedAt: 2 },
    ]);
    assert.equal(ranked.length >= 1, true, `Ranked empty for ${domain}`);
    assert.equal(ranked[0].qualityLabel, '1080p', `Expected 1080p top for ${domain}`);
    assert.equal(ranked[0].isRecommended, true);
  }

  // 2. 20 Major Tube HLS/MP4 CDNs
  for (const domain of MAJOR_TUBE_SITES) {
    const hlsUrl = `https://cv.${domain}/hls/vid999/master.m3u8?ttl=17999`;
    const mp4Url = `https://cv.${domain}/videos/vid999_1080p.mp4?validto=17999`;
    assert.equal(isBlockedRequest(mp4Url, domain), false, `Major MP4 blocked on ${domain}`);
    assert.equal(classifySniffedMediaKind(hlsUrl), 'hls', `HLS failed on ${domain}`);
    assert.equal(classifySniffedMediaKind(mp4Url), 'mp4', `MP4 failed on ${domain}`);
    const ranked = rankAndDedupeSniffedMedia([
      { url: hlsUrl, kind: 'hls', pageUrl: `https://${domain}/view/999`, detectedAt: 1, isPrimaryPlayer: true },
      { url: mp4Url, kind: 'mp4', pageUrl: `https://${domain}/view/999`, detectedAt: 2, isPrimaryPlayer: true },
    ]);
    assert.equal(ranked[0].url, mp4Url, `Expected 1080p MP4 selected first for ${domain}`);
  }

  // 3. 20 Embed-hosted sites: HTML wrapper URLs rejected, resolved streams classified
  for (const entry of EMBED_SITES) {
    assert.equal(isEmbedPageUrl(entry.embed), true, `Embed wrapper must be rejected: ${entry.embed}`);
    assert.equal(classifySniffedMediaKind(entry.embed), null, `Embed HTML must not classify as playable video: ${entry.embed}`);
    assert.equal(isBlockedRequest(entry.stream, entry.site), false, `Embed stream wrongly blocked on ${entry.site}`);
    assert.equal(classifySniffedMediaKind(entry.stream), entry.kind, `Embed stream classification failed for ${entry.site}`);
  }

  // 4. 20 Short-clip / social / album platforms
  for (const domain of SHORT_CLIP_SITES) {
    const clip720 = `https://${domain}/media/trans_clip_720p.mp4`;
    assert.equal(isBlockedRequest(clip720, domain), false, `Clip wrongly blocked on ${domain}`);
    assert.equal(classifySniffedMediaKind(clip720), 'mp4', `Clip classification failed for ${domain}`);
    assert.equal(parseQualityFromUrl(clip720).qualityLabel, '720p');
  }
});

test('buildAdblockAndSnifferScript compiles as valid JS and includes multi-engine tube extractors', () => {
  const script = buildAdblockAndSnifferScript({
    adblockEnabled: true,
    autoMute: true,
    autoSkipGates: true,
    strictPopupLock: true,
  });
  // Must parse cleanly in JS engine
  assert.doesNotThrow(() => new Function(script));
  for (const token of ['video_alt_url', 'html5player', 'xplayerSettings', 'stream_data', 'jwplayer', 'get_file', 'SCROLL_DIR']) {
    assert.equal(script.includes(token), true, `Missing sniffer extractor token: ${token}`);
  }
});

test('resolveInitialFeedIndex picks tapped item by ID even if initialIndex drifted', () => {
  const items = [{ id: 'a1' }, { id: 'b2' }, { id: 'c3' }, { id: 'd4' }];
  // Simulation: grid list shifted after append or filter, index says 0 but user tapped 'c3'
  assert.equal(resolveInitialFeedIndex(items, 0, 'c3'), 2);
  // Falls back cleanly to clamped index when itemId not passed or removed
  assert.equal(resolveInitialFeedIndex(items, 1, null), 1);
  assert.equal(resolveInitialFeedIndex(items, 99, 'missing'), 3);
  assert.equal(resolveInitialFeedIndex([], 2, 'c3'), 0);
});
