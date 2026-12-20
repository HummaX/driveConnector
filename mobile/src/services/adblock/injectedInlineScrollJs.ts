/** Injected WebView inline script scanner, media play/load hooks, scan timers, and scroll toolbar tracker. */
export function getInjectedInlineScrollJs(): string {
  return `  function scanInlineScriptsOnce() {
    try {
      var scripts = document.querySelectorAll('script');
      for (var i = 0; i < scripts.length; i++) {
        var txt = scripts[i].textContent || '';
        if (!txt || txt.length > 250000) continue;
        if (txt.indexOf('.mp4') === -1 && txt.indexOf('.m3u8') === -1 && txt.indexOf('mediaDefinitions') === -1 && txt.indexOf('video_url') === -1 && txt.indexOf('setVideoUrl') === -1 && txt.indexOf('setVideoHLS') === -1) continue;
        var cleanTxt = txt.replace(/\\\\\\//g, '/');
        var hvMatch = cleanTxt.match(/setVideoUrl(?:High|Low)\\s*\\(\\s*['"](https?:\\/\\/[^'"]+)['"]/gi);
        if (hvMatch) {
          for (var hi = 0; hi < hvMatch.length; hi++) {
            var uOnly = hvMatch[hi].match(/https?:\\/\\/[^'"]+/i);
            if (uOnly) emitMedia(uOnly[0], 'mp4', { height: /High/i.test(hvMatch[hi]) ? 720 : 360, qualityLabel: /High/i.test(hvMatch[hi]) ? '720p' : '360p', isPrimaryPlayer: true });
          }
        }
        var hlsMatch = cleanTxt.match(/setVideoHLS\\s*\\(\\s*['"](https?:\\/\\/[^'"]+\\.m3u8[^'"]*)['"]/i);
        if (hlsMatch && hlsMatch[1]) {
          emitMedia(hlsMatch[1], 'hls', { isPrimaryPlayer: true });
        }
        var matches = cleanTxt.match(/https?:\\/\\/[^"'\\s<>\\\\]+\\.(?:mp4|m3u8)\\/?(?:\\?[^"'\\s<>\\\\]*)?/gi);
        if (matches) {
          for (var m = 0; m < Math.min(matches.length, 20); m++) {
            sniffUrl(matches[m]);
          }
        }
      }
    } catch (e) {}
  }

  try {
    var origPlay = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = function() {
      setTimeout(scanVideos, 150);
      return origPlay.apply(this, arguments);
    };
    var origLoad = HTMLMediaElement.prototype.load;
    HTMLMediaElement.prototype.load = function() {
      setTimeout(scanVideos, 150);
      return origLoad.apply(this, arguments);
    };
  } catch (e) {}

  document.addEventListener('DOMContentLoaded', function() {
    scanVideos();
    scanInlineScriptsOnce();
  });
  setTimeout(function() { scanVideos(); scanInlineScriptsOnce(); }, 1200);
  setInterval(scanVideos, 2000);

  if (window === window.top) {
    try {
      var lastScrollY = window.scrollY || 0;
      var lastScrollHidden = false;
      var scrollTicking = false;
      window.addEventListener('scroll', function() {
        if (scrollTicking) return;
        scrollTicking = true;
        setTimeout(function() {
          scrollTicking = false;
          var y = window.scrollY || document.documentElement.scrollTop || 0;
          var delta = y - lastScrollY;
          lastScrollY = y;
          if ((y <= 40 || delta < -14) && lastScrollHidden) {
            lastScrollHidden = false;
            post({ type: 'SCROLL_DIR', hidden: false });
          } else if (y > 90 && delta > 18 && !lastScrollHidden) {
            lastScrollHidden = true;
            post({ type: 'SCROLL_DIR', hidden: true });
          }
        }, 120);
      }, { passive: true });
    } catch (e) {}

    // Long-press context menu (links + ad element picker) & top-of-page pull-to-refresh gesture
    try {
      var buildSmartSelector = function(el) {
        if (!el || !el.tagName) return '';
        var tag = el.tagName.toLowerCase();
        if (tag === 'html' || tag === 'body') return '';
        var id = (el.getAttribute('id') || '').trim();
        if (id && /^[a-zA-Z][a-zA-Z0-9_-]{1,50}$/.test(id) && !/\\d{6,}/.test(id)) {
          return '#' + id;
        }
        var src = el.getAttribute('src') || el.getAttribute('data-src') || '';
        if ((tag === 'iframe' || tag === 'img') && /^https?:\\/\\//i.test(src)) {
          try {
            var su = new URL(src);
            var seg = su.hostname + su.pathname.split('/').slice(0, 3).join('/');
            if (seg.length > 4 && seg.length < 90 && seg.indexOf('"') === -1) {
              return tag + '[src*="' + seg + '"]';
            }
          } catch (e) {}
        }
        var clsList = (typeof el.className === 'string' ? el.className : '')
          .trim().split(/\\s+/).filter(function(c) {
            return c && /^[a-zA-Z_-][a-zA-Z0-9_-]{1,40}$/.test(c) && !/\\d{5,}/.test(c);
          }).slice(0, 2);
        if (clsList.length > 0) {
          var sel = tag + '.' + clsList.join('.');
          try { if (document.querySelectorAll(sel).length <= 6) return sel; } catch (e) {}
        }
        var parts = [];
        var cur = el;
        for (var depth = 0; cur && cur.tagName && depth < 4; depth++) {
          var t = cur.tagName.toLowerCase();
          if (t === 'html' || t === 'body') break;
          var cid = (cur.getAttribute('id') || '').trim();
          if (cid && /^[a-zA-Z][a-zA-Z0-9_-]{1,50}$/.test(cid) && !/\\d{6,}/.test(cid)) {
            parts.unshift('#' + cid);
            break;
          }
          var idx = 1;
          var sib = cur.previousElementSibling;
          while (sib) { if (sib.tagName === cur.tagName) idx++; sib = sib.previousElementSibling; }
          parts.unshift(t + ':nth-of-type(' + idx + ')');
          cur = cur.parentElement;
        }
        return parts.join(' > ');
      };

      document.addEventListener('contextmenu', function(ev) {
        try {
          var target = ev.target;
          if (!target || !target.tagName) return;
          var rawTag = target.tagName.toLowerCase();
          if (rawTag === 'input' || rawTag === 'textarea' || target.isContentEditable) return;

          var a = target.closest ? target.closest('a[href]') : null;
          var linkUrl = '';
          var linkText = '';
          if (a) {
            var href = a.getAttribute('href') || '';
            if (href && href.charAt(0) !== '#' && !/^javascript:/i.test(href)) {
              var abs = new URL(href, location.href).href;
              if (/^https?:/i.test(abs)) {
                linkUrl = abs;
                linkText = (a.textContent || a.getAttribute('title') || a.getAttribute('aria-label') || '').replace(/\\s+/g, ' ').trim().slice(0, 80);
              }
            }
          }

          var pickEl = target;
          if ((rawTag === 'img' || rawTag === 'span' || rawTag === 'svg') && a) pickEl = a;
          var adWrap = pickEl.closest ? pickEl.closest('[class*="ad-"], [class*="ad_"], [id*="ad-"], [id*="ad_"], [class*="banner"], [class*="promo"], iframe, ins, aside') : null;
          if (adWrap && adWrap.tagName && adWrap.tagName.toLowerCase() !== 'body' && adWrap.clientHeight > 0 && adWrap.clientHeight < window.innerHeight * 0.85) {
            pickEl = adWrap;
          }

          var selector = buildSmartSelector(pickEl);
          var pageHost = (location.hostname || '').toLowerCase().replace(/^www\\./, '');
          var pageRoot = pageHost.split('.').slice(-2).join('.');
          var adDomain = '';
          var candidateUrls = [
            target.getAttribute && (target.getAttribute('src') || target.getAttribute('data-src') || ''),
            pickEl.getAttribute && (pickEl.getAttribute('src') || pickEl.getAttribute('data-src') || ''),
            linkUrl
          ];
          for (var ci = 0; ci < candidateUrls.length; ci++) {
            var cu = candidateUrls[ci];
            if (cu && /^https?:\\/\\//i.test(cu)) {
              var ch = hostOf(cu);
              var cr = ch.split('.').slice(-2).join('.');
              if (ch && cr && cr !== pageRoot) { adDomain = ch; break; }
            }
          }

          if (!linkUrl && !selector && !adDomain) return;
          ev.preventDefault();
          var label = linkText || (rawTag === 'img' ? 'Image / Banner' : rawTag === 'iframe' ? 'Ad Frame' : 'Page Element');
          post({
            type: 'ELEMENT_LONG_PRESS',
            url: linkUrl,
            text: linkText,
            selector: selector,
            adDomain: adDomain,
            tag: (pickEl.tagName || rawTag).toLowerCase(),
            label: label.slice(0, 80),
            pageHost: pageHost
          });
        } catch (e) {}
      }, true);

      var pullStartY = -1;
      var pullStartX = 0;
      window.addEventListener('touchstart', function(ev) {
        if (!ev.touches || ev.touches.length !== 1) { pullStartY = -1; return; }
        var sy = window.scrollY || document.documentElement.scrollTop || 0;
        if (sy <= 0) {
          pullStartY = ev.touches[0].clientY;
          pullStartX = ev.touches[0].clientX;
        } else {
          pullStartY = -1;
        }
      }, { passive: true });
      window.addEventListener('touchend', function(ev) {
        if (pullStartY < 0 || !ev.changedTouches || ev.changedTouches.length === 0) return;
        var sy = window.scrollY || document.documentElement.scrollTop || 0;
        var dy = ev.changedTouches[0].clientY - pullStartY;
        var dx = Math.abs(ev.changedTouches[0].clientX - pullStartX);
        pullStartY = -1;
        if (sy <= 0 && dy > 115 && dx < 50) {
          post({ type: 'PULL_REFRESH' });
        }
      }, { passive: true });
    } catch (e) {}
  }
`;
}
