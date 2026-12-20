/** Injected WebView multi-engine player extractors (<video>, flashvars, Mixdrop, Streamtape, JWPlayer, VideoJS, Perf API). */
export function getInjectedExtractorsJs(): string {
  return `  var fetchedMeta = new Set();

  function parseHeightHint(val) {
    if (val == null) return 0;
    var s = String(val).trim().toLowerCase();
    if (s === '4k' || s === 'uhd') return 2160;
    if (s === 'fhd' || s === 'fullhd') return 1080;
    if (s === 'hd') return 720;
    if (s === 'sd') return 480;
    var m = s.match(/(\\d{3,4})/);
    if (!m) return 0;
    var n = Number(m[1]) || 0;
    return n >= 240 && n <= 4320 ? n : 0;
  }

  var AD_CONTAINER_SEL = '[class^="ad-"], [class*=" ad-"], [class^="ad_"], [class*=" ad_"], [id^="ad-"], [id^="ad_"], [class*="trafficjunky"], [id*="trafficjunky"], [class*="preroll"], [class*="mgp_ad"], [class*="ad-banner"], [class*="ad_banner"], .ads-box, .adContainer, .underplayerAd, .abovePlayer';

  // 4. Scan <video>, <source>, player globals, inline scripts, and Performance resources
  function scanVideos() {
    if (document.hidden) return;
    checkSpaNavigation();
    try {
      var nodes = document.querySelectorAll('video, video source');
      for (var i = 0; i < nodes.length; i++) {
        var el = nodes[i];
        var vidEl = el.tagName === 'VIDEO' ? el : (el.closest ? el.closest('video') : null);
        if (vidEl) {
          if (vidEl.closest && (vidEl.closest('a[href]') || vidEl.closest(AD_CONTAINER_SEL))) continue;
          if (vidEl.duration > 0 && vidEl.duration < 4) continue;
          if (vidEl.loop && vidEl.muted && vidEl.clientWidth > 0 && vidEl.clientWidth < 400) continue;
        }
        var src = el.currentSrc || el.src || el.getAttribute('src') || el.getAttribute('data-src') || '';
        if (!src || src.indexOf('blob:') === 0) continue;
        try { src = new URL(src, location.href).href; } catch (e) { continue; }
        if (/^https?:/i.test(src) && !isAdUrl(src) && !isNoiseUrl(src)) {
          var kind = /\\.m3u8\\/?(?:[?#]|$)/i.test(src) ? 'hls' : /\\.mpd\\/?(?:[?#]|$)/i.test(src) ? 'dash' : /\\.(?:mp4|m4v|webm|mkv|mov)\\/?(?:[?#]|$)/i.test(src) ? 'mp4' : 'video';
          var vh = parseHeightHint(el.getAttribute('res') || el.getAttribute('data-res') || el.getAttribute('size') || el.getAttribute('label') || el.getAttribute('title') || '');
          if (!vh && el.tagName === 'VIDEO' && el.videoHeight >= 240) vh = el.videoHeight;
          var vw = (el.tagName === 'VIDEO' && el.videoWidth >= 100) ? el.videoWidth : 0;
          emitMedia(src, kind, vh > 0 ? { width: vw || undefined, height: vh, qualityLabel: labelForHeight(vh) } : (vw > 0 ? { width: vw } : undefined));
        }
      }
    } catch (e) {}

    // Extract Pornhub flashvars.mediaDefinitions + KVS flashvars (video_url / video_alt_url*)
    try {
      var keys = Object.keys(window);
      for (var k = 0; k < keys.length; k++) {
        var key = keys[k];
        if (key.indexOf('flashvars') === 0 || key === 'media_info') {
          var fv = window[key];
          if (!fv || typeof fv !== 'object') continue;
          var kvsFields = [
            ['video_url', 'video_url_text'],
            ['video_alt_url', 'video_alt_url_text'],
            ['video_alt_url2', 'video_alt_url2_text'],
            ['video_alt_url3', 'video_alt_url3_text'],
            ['video_alt_url4', 'video_alt_url4_text'],
          ];
          for (var kf = 0; kf < kvsFields.length; kf++) {
            var uVal = fv[kvsFields[kf][0]];
            if (typeof uVal === 'string' && /^https?:\\/\\//i.test(uVal) && uVal.indexOf('function/0/') !== 0) {
              var kH = parseHeightHint(fv[kvsFields[kf][1]] || uVal);
              var kKind = /\\.m3u8\\/?(?:[?#]|$)/i.test(uVal) ? 'hls' : 'mp4';
              emitMedia(uVal, kKind, kH > 0 ? { height: kH, qualityLabel: labelForHeight(kH), isPrimaryPlayer: true } : { isPrimaryPlayer: true });
            }
          }
          var defs = fv && Array.isArray(fv.mediaDefinitions) ? fv.mediaDefinitions : null;
          if (defs) {
            for (var d = 0; d < defs.length; d++) {
              var item = defs[d];
              if (!item || !item.videoUrl || typeof item.videoUrl !== 'string') continue;
              if ((item.videoUrl.indexOf('get_media') !== -1 || Array.isArray(item.quality)) && origFetch) {
                if (!fetchedMeta.has(item.videoUrl)) {
                  fetchedMeta.add(item.videoUrl);
                  (function(metaUrl) {
                    origFetch.call(window, metaUrl, { credentials: 'include' })
                      .then(function(r) { return r.json(); })
                      .then(function(arr) {
                        if (!Array.isArray(arr)) return;
                        for (var a = 0; a < arr.length; a++) {
                          var ent = arr[a];
                          if (!ent || !ent.videoUrl || typeof ent.videoUrl !== 'string') continue;
                          var eh = parseHeightHint(ent.quality);
                          var ek = /\\.m3u8/i.test(ent.videoUrl) ? 'hls' : 'mp4';
                          emitMedia(ent.videoUrl, ek, eh > 0 ? { height: eh, qualityLabel: labelForHeight(eh), isPrimaryPlayer: true } : { isPrimaryPlayer: true });
                        }
                      }).catch(function() {});
                  })(item.videoUrl);
                }
                continue;
              }
              var qh = parseHeightHint(item.quality);
              var dk = String(item.format || '').toLowerCase() === 'hls' || /\\.m3u8/i.test(item.videoUrl) ? 'hls' : 'mp4';
              emitMedia(item.videoUrl, dk, qh > 0 ? { height: qh, qualityLabel: labelForHeight(qh), isPrimaryPlayer: true } : { isPrimaryPlayer: true });
            }
          }
        }
      }
    } catch (e) {}

    // Extract Mixdrop, Streamtape, XVideos/XNXX (html5player), XHamster (initials), SpankBang (stream_data), & JWPlayer
    try {
      if (window.MDCore && typeof window.MDCore.wurl === 'string' && window.MDCore.wurl.length > 5) {
        var mw = new URL(window.MDCore.wurl, location.href).href;
        if (/^https?:/i.test(mw)) emitMedia(mw, /\\.m3u8/i.test(mw) ? 'hls' : 'mp4', { height: 720, qualityLabel: '720p', isPrimaryPlayer: true });
      }
      var stIds = ['robotlink', 'ideoolink', 'norobotlink'];
      for (var si = 0; si < stIds.length; si++) {
        var stEl = document.getElementById(stIds[si]);
        var stTxt = stEl && stEl.textContent ? stEl.textContent.trim() : '';
        if (stTxt && stTxt.indexOf('get_video') !== -1) {
          var stUrl = new URL(stTxt.charAt(0) === '/' ? stTxt : ('//' + stTxt), location.href).href;
          emitMedia(stUrl, 'video', { height: 720, qualityLabel: '720p', isPrimaryPlayer: true });
        }
      }
      if (window.html5player && typeof window.html5player === 'object') {
        var hp = window.html5player;
        if (typeof hp.url_high === 'string' && /^https?:/i.test(hp.url_high)) {
          emitMedia(hp.url_high, 'mp4', { height: 720, qualityLabel: '720p', isPrimaryPlayer: true });
        }
        if (typeof hp.url_low === 'string' && /^https?:/i.test(hp.url_low)) {
          emitMedia(hp.url_low, 'mp4', { height: 360, qualityLabel: '360p', isPrimaryPlayer: true });
        }
        if (typeof hp.url_hls === 'string' && /^https?:/i.test(hp.url_hls)) {
          emitMedia(hp.url_hls, 'hls', { isPrimaryPlayer: true });
        }
      }
      var xSrc = window.initials && window.initials.xplayerSettings && window.initials.xplayerSettings.sources;
      if (xSrc && typeof xSrc === 'object') {
        var xCats = ['h264', 'hls', 'standard'];
        for (var xc = 0; xc < xCats.length; xc++) {
          var xGroup = xSrc[xCats[xc]];
          if (!xGroup) continue;
          var xList = Array.isArray(xGroup) ? xGroup : Object.keys(xGroup).map(function(qk) {
            var v = xGroup[qk];
            return typeof v === 'string' ? { url: v, quality: qk } : (v && typeof v === 'object' ? { url: v.url, quality: v.quality || qk } : null);
          });
          for (var xi = 0; xi < xList.length; xi++) {
            var xe = xList[xi];
            if (xe && typeof xe.url === 'string' && /^https?:/i.test(xe.url)) {
              var xh = parseHeightHint(xe.quality || xe.url);
              var xk = /\\.m3u8/i.test(xe.url) || xCats[xc] === 'hls' ? 'hls' : 'mp4';
              emitMedia(xe.url, xk, xh > 0 ? { height: xh, qualityLabel: labelForHeight(xh), isPrimaryPlayer: true } : { isPrimaryPlayer: true });
            }
          }
        }
      }
      if (window.stream_data && typeof window.stream_data === 'object') {
        var sbKeys = ['4k', '1080p', '720p', '480p', '240p', 'm3u8'];
        for (var sk = 0; sk < sbKeys.length; sk++) {
          var sbArr = window.stream_data[sbKeys[sk]];
          var sbUrl = Array.isArray(sbArr) ? sbArr[0] : (typeof sbArr === 'string' ? sbArr : '');
          if (typeof sbUrl === 'string' && /^https?:/i.test(sbUrl)) {
            var sbh = parseHeightHint(sbKeys[sk]);
            var sbk = sbKeys[sk] === 'm3u8' || /\\.m3u8/i.test(sbUrl) ? 'hls' : 'mp4';
            emitMedia(sbUrl, sbk, sbh > 0 ? { height: sbh, qualityLabel: labelForHeight(sbh), isPrimaryPlayer: true } : { isPrimaryPlayer: true });
          }
        }
      }
      if (typeof window.jwplayer === 'function') {
        var jwInst = window.jwplayer();
        var jwItem = jwInst && typeof jwInst.getPlaylistItem === 'function' ? jwInst.getPlaylistItem() : null;
        var jwSrcs = jwItem && Array.isArray(jwItem.sources) ? jwItem.sources : null;
        if (jwSrcs) {
          for (var ji = 0; ji < jwSrcs.length; ji++) {
            var js = jwSrcs[ji];
            var ju = js && (js.file || js.src);
            if (typeof ju === 'string' && /^https?:/i.test(ju)) {
              var jh = parseHeightHint(js.label || js.res || ju);
              var jk = /\\.m3u8/i.test(ju) ? 'hls' : 'mp4';
              emitMedia(ju, jk, jh > 0 ? { height: jh, qualityLabel: labelForHeight(jh), isPrimaryPlayer: true } : { isPrimaryPlayer: true });
            }
          }
        }
      }
    } catch (e) {}

    // Extract Video.js players (e.g. TrannyVideosX / embeds)
    try {
      if (window.videojs && window.videojs.players) {
        var pids = Object.keys(window.videojs.players);
        for (var p = 0; p < pids.length; p++) {
          var pl = window.videojs.players[pids[p]];
          if (!pl) continue;
          var curSrc = typeof pl.currentSrc === 'function' ? pl.currentSrc() : '';
          if (curSrc && curSrc.indexOf('blob:') !== 0) {
            var ck = /\\.m3u8(?:[?#]|$)/i.test(curSrc) ? 'hls' : /\\.mpd(?:[?#]|$)/i.test(curSrc) ? 'dash' : 'mp4';
            emitMedia(curSrc, ck, { isPrimaryPlayer: true });
          }
          if (typeof pl.currentSources === 'function') {
            var srcs = pl.currentSources() || [];
            for (var s = 0; s < srcs.length; s++) {
              if (srcs[s] && srcs[s].src) {
                var sh = parseHeightHint(srcs[s].label || srcs[s].res);
                var sk = /\\.m3u8/i.test(srcs[s].src) ? 'hls' : 'mp4';
                emitMedia(srcs[s].src, sk, sh > 0 ? { height: sh, qualityLabel: labelForHeight(sh), isPrimaryPlayer: true } : { isPrimaryPlayer: true });
              }
            }
          }
        }
      }
    } catch (e) {}

    // Extract incremental Resource Timing entries loaded natively by <video> or player scripts
    try {
      if (window.performance && typeof window.performance.getEntriesByType === 'function') {
        var res = window.performance.getEntriesByType('resource') || [];
        if (lastPerfIdx > res.length) lastPerfIdx = 0;
        for (var r = lastPerfIdx; r < res.length; r++) {
          if (res[r] && res[r].name) sniffUrl(res[r].name);
        }
        lastPerfIdx = res.length;
      }
    } catch (e) {}
  }
`;
}
