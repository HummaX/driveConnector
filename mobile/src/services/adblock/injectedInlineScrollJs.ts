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

    // Long-press context menu (links only) & top-of-page pull-to-refresh gesture
    try {
      document.addEventListener('contextmenu', function(ev) {
        try {
          var target = ev.target;
          if (!target || !target.tagName) return;
          var rawTag = target.tagName.toLowerCase();
          if (rawTag === 'input' || rawTag === 'textarea' || target.isContentEditable) return;

          var a = target.closest ? target.closest('a[href]') : null;
          if (!a) return;
          var href = a.getAttribute('href') || '';
          if (!href || href.charAt(0) === '#' || /^javascript:/i.test(href)) return;
          var abs = new URL(href, location.href).href;
          if (!/^https?:/i.test(abs)) return;
          var linkText = (a.textContent || a.getAttribute('title') || a.getAttribute('aria-label') || '').replace(/\\s+/g, ' ').trim().slice(0, 80);
          ev.preventDefault();
          post({
            type: 'LINK_LONG_PRESS',
            url: abs,
            text: linkText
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
