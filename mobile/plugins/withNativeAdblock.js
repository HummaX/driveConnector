const fs = require('node:fs');
const path = require('node:path');
const { withAndroidManifest, withDangerousMod, withMainApplication } = require('@expo/config-plugins');

const SENTINEL = 'CLOUDCINEMA_NATIVE_ADBLOCK';
const DOWNLOAD_SENTINEL = 'CLOUDCINEMA_NATIVE_DOWNLOAD_INTERCEPT';

const CC_ADBLOCK_ENGINE_JAVA = `package com.reactnativecommunity.webview;

import android.content.Context;
import android.net.Uri;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;

import java.io.BufferedReader;
import java.io.ByteArrayInputStream;
import java.io.InputStreamReader;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicLong;
import java.util.regex.Pattern;

public final class CCAdBlockEngine {
    public interface MediaListener {
        void onMediaDetected(String url, String kind, String referer, String origin, String userAgent);
    }
    private static final Set<String> DEFAULT_DOMAINS = new HashSet<>(Arrays.asList(
            "doubleclick.net", "googlesyndication.com", "pagead2.googlesyndication.com",
            "tpc.googlesyndication.com", "googleadservices.com", "google-analytics.com",
            "googletagmanager.com", "googletagservices.com", "adservice.google.com",
            "imasdk.googleapis.com", "2mdn.net", "amazon-adsystem.com",
            "trafficjunky.net", "trafficjunky.com", "adtng.com", "hubtraffic.com",
            "etahub.com", "exoclick.com", "exosrv.com", "realsrv.com",
            "syndication.realsrv.com", "magsrv.com", "a.magsrv.com", "pemsrv.com",
            "tsyndicate.com", "tsyndicate.net", "juicyads.com", "jads.co",
            "trafficstars.com", "trafficfactory.biz", "ero-advertising.com",
            "plugrush.com", "adspyglass.com", "adxadserv.com", "crakrevenue.com",
            "xlirdr.com", "mnaspm.com", "go.oclasrv.com", "betterbannerscloud.com",
            "popads.net", "popcash.net", "propellerads.com", "propellerclick.com",
            "propu.sh", "adsterra.com", "adsterratech.com", "highperformanceformat.com",
            "topcreativeformat.com", "hilltopads.net", "monetag.com", "clickadu.com",
            "admaven.com", "adcash.com", "criteo.com", "criteo.net",
            "taboola.com", "outbrain.com", "mgid.com", "revcontent.com",
            "pubmatic.com", "openx.net", "rubiconproject.com", "adnxs.com",
            "adsrvr.org", "teads.tv", "spotxchange.com", "spotx.tv",
            "springserve.com", "innovid.com", "moatads.com", "doubleverify.com",
            "adsafeprotected.com", "scorecardresearch.com", "quantserve.com",
            "stripchat.com", "chaturbate.com", "bongacams.com", "livejasmin.com",
            "exdynsrv.com", "wpadmngr.com", "s.pemsrv.com", "clickadilla.com", "adskeeper.com",
            "hotjar.com", "hotjar.io", "mouseflow.com", "freshmarketer.com", "luckyorange.com",
            "luckyorange.net", "stats.wp.com", "bugsnag.com", "sentry.io", "sentry-cdn.com",
            "getsentry.com", "adtago.s3.amazonaws.com", "analyticsengine.s3.amazonaws.com",
            "analytics.s3.amazonaws.com", "advice-ads.s3.amazonaws.com", "analytics.google.com",
            "app-measurement.com", "ads.yahoo.com", "analytics.yahoo.com", "geo.yahoo.com",
            "udcm.yahoo.com", "analytics.query.yahoo.com", "partnerads.ysm.yahoo.com",
            "log.fc.yahoo.com", "gemini.yahoo.com", "adtech.yahooinc.com", "mc.yandex.ru",
            "mc.yandex.com", "metrika.yandex.ru", "adfox.yandex.ru", "an.yandex.ru",
            "appmetrica.yandex.ru", "adfstat.yandex.ru", "extmaps-api.yandex.net",
            "pixel.facebook.com", "an.facebook.com", "ads-twitter.com", "ads-api.twitter.com",
            "ads.linkedin.com", "analytics.pointdrive.linkedin.com", "ads.pinterest.com",
            "log.pinterest.com", "analytics.pinterest.com", "trk.pinterest.com",
            "events.reddit.com", "events.redditmedia.com", "ads.youtube.com", "ads.tiktok.com",
            "ads-api.tiktok.com", "analytics.tiktok.com", "ads-sg.tiktok.com",
            "analytics-sg.tiktok.com", "business-api.tiktok.com", "log.byteoversea.com",
            "bat.bing.com", "ads.bing.com", "media.net", "adcolony.com", "unityads.unity3d.com",
            "samsungads.com", "smetrics.samsung.com", "nmetrics.samsung.com",
            "samsung-com.112.2o7.net", "analytics-api.samsunghealthcn.com", "iadsdk.apple.com",
            "metrics.icloud.com", "metrics.mzstatic.com", "api-adservices.apple.com",
            "books-analytics-events.apple.com", "weather-analytics-events.apple.com",
            "notes-analytics-events.apple.com", "api.ad.xiaomi.com", "data.mistat.xiaomi.com",
            "data.mistat.india.xiaomi.com", "data.mistat.rus.xiaomi.com", "sdkconfig.ad.xiaomi.com",
            "sdkconfig.ad.intl.xiaomi.com", "tracking.rus.miui.com", "adsfs.oppomobile.com",
            "adx.ads.oppomobile.com", "ck.ads.oppomobile.com", "data.ads.oppomobile.com",
            "iot-eu-logser.realme.com", "iot-logser.realme.com", "bdapi-ads.realmemobile.com",
            "bdapi-in-ads.realmemobile.com", "metrics.data.hicloud.com", "metrics2.data.hicloud.com",
            "grs.hicloud.com", "logservice.hicloud.com", "logservice1.hicloud.com",
            "logbak.hicloud.com", "click.oneplus.cn", "open.oneplus.net"
    ));

    private static final Pattern AD_URL_PATTERN = Pattern.compile(
            "(/pagead/|/vast\\\\.xml|/vast\\\\?|/vpaid|/popunder|/adserver|/adservice|/ad-provider|/clicktrack|/ad_tag|/preroll|/midroll|/postroll|/bannerad|/gpt/pubads|/imasdk|/trafficjunky|/adtng|/exoclick|/get_ads|/creatives/)",
            Pattern.CASE_INSENSITIVE
    );

    private static final Pattern VIDEO_PAYLOAD_PATTERN = Pattern.compile(
            "\\\\.(?:mp4|m3u8|mpd|ts|m4s|webm)(?:[?#]|$)",
            Pattern.CASE_INSENSITIVE
    );

    private static final Pattern AD_VIDEO_PATH_PATTERN = Pattern.compile(
            "(/vast|/vpaid|/preroll|/midroll|/postroll|/creatives/|/ads/|/banner)",
            Pattern.CASE_INSENSITIVE
    );

    private static final Pattern EMBED_PAGE_PATTERN = Pattern.compile(
            "((?:^|\\\\.|//)(?:streamtape|strtape|stape|mixdrop|mxdrop|dood|d0000d|ds2play|doodstream|filemoon|voe|vidoza|upstream|streamwish|vidhide|lulustream|vtube|supervideo|vidmoly|wolfstream)\\\\.[a-z]{2,6}/(?:e|v|d|f|embed|watch)/|(?:^|/)(?:e|embed)/[A-Za-z0-9_-]{6,}/[^/?#]+\\\\.(?:mp4|webm|mkv|mov)(?:[?#]|$))",
            Pattern.CASE_INSENSITIVE
    );

    private static final Pattern NOISE_MEDIA_PATTERN = Pattern.compile(
            "((?:^|/)(?:seg|chunk|frag)[_-]?\\\\d+[^/]*\\\\.(?:m4s|ts)(?:[?#]|$)|(?:^|[/_.-])(?:preview|preview[_-]?clips?|thumb|thumbnails?|tmb\\\\d*|sample|storyboard|mediabook|teaser|hover|preroll|midroll|postroll|bumper|creatives|banner[_-]?video|ad[_-]?video|promo[_-]?clip|subtitles?|caption|audio[_-]?only)(?:$|[/_?.?-])|\\\\.(?:vtt|bif|srt)(?:[?#]|$))",
            Pattern.CASE_INSENSITIVE
    );

    private static final Pattern STREAM_ENDPOINT_PATTERN = Pattern.compile(
            "(/get_video\\\\?|mxcontent\\\\.net/|tapecontent\\\\.net/)",
            Pattern.CASE_INSENSITIVE
    );

    private static final Pattern HLS_URL_PATTERN = Pattern.compile("\\\\.m3u8(?:[?#]|$)", Pattern.CASE_INSENSITIVE);
    private static final Pattern DASH_URL_PATTERN = Pattern.compile("\\\\.mpd(?:[?#]|$)", Pattern.CASE_INSENSITIVE);
    private static final Pattern MP4_URL_PATTERN = Pattern.compile("\\\\.(?:mp4|m4v|webm|mkv|mov)(?:[?#]|$)", Pattern.CASE_INSENSITIVE);

    private static volatile Set<String> blockedDomains = Collections.unmodifiableSet(DEFAULT_DOMAINS);
    private static volatile Set<String> customBlockedDomains = Collections.emptySet();
    private static volatile Set<String> remoteBlockedDomains = Collections.emptySet();
    private static final AtomicBoolean loadStarted = new AtomicBoolean(false);
    private static volatile boolean enabled = true;
    private static final AtomicLong blockedCount = new AtomicLong(0);
    private static volatile MediaListener mediaListener = null;
    private static final ConcurrentHashMap<String, Long> recentSniffedMedia = new ConcurrentHashMap<>();

    private CCAdBlockEngine() {}

    public static void setMediaListener(MediaListener listener) {
        mediaListener = listener;
    }

    public static void ensureLoaded(final Context appContext) {
        if (appContext == null || !loadStarted.compareAndSet(false, true)) {
            return;
        }
        Thread loader = new Thread(() -> {
            try {
                Set<String> next = new HashSet<>(DEFAULT_DOMAINS);
                try (BufferedReader reader = new BufferedReader(
                        new InputStreamReader(appContext.getAssets().open("adblock_domains.txt"), StandardCharsets.UTF_8)
                )) {
                    String line;
                    while ((line = reader.readLine()) != null) {
                        String clean = cleanHost(line);
                        if (!clean.isEmpty()) {
                            next.add(clean);
                        }
                    }
                }
                blockedDomains = Collections.unmodifiableSet(next);
            } catch (Throwable ignored) {
                // Keep DEFAULT_DOMAINS active if asset read fails
            }
        }, "CCAdBlockLoader");
        loader.setDaemon(true);
        loader.start();
    }

    public static void setEnabled(boolean value) {
        enabled = value;
    }

    public static void setCustomBlockedDomains(java.util.Collection<String> domains) {
        if (domains == null || domains.isEmpty()) {
            customBlockedDomains = Collections.emptySet();
            return;
        }
        Set<String> next = new HashSet<>();
        for (String raw : domains) {
            String clean = cleanHost(raw);
            if (!clean.isEmpty() && clean.indexOf('.') != -1) {
                next.add(clean);
            }
        }
        customBlockedDomains = Collections.unmodifiableSet(next);
    }

    public static void setRemoteBlockedDomains(java.util.Collection<String> domains) {
        if (domains == null || domains.isEmpty()) {
            remoteBlockedDomains = Collections.emptySet();
            return;
        }
        int capacity = Math.max(16, (domains.size() * 4) / 3 + 1);
        Set<String> next = new HashSet<>(capacity);
        for (String raw : domains) {
            String clean = cleanHost(raw);
            if (!clean.isEmpty() && clean.indexOf('.') != -1) {
                next.add(clean);
            }
        }
        remoteBlockedDomains = Collections.unmodifiableSet(next);
    }

    public static boolean isEnabled() {
        return enabled;
    }

    public static long getBlockedCount() {
        return blockedCount.get();
    }

    private static String cleanHost(String raw) {
        if (raw == null) return "";
        String s = raw.trim().toLowerCase(Locale.US);
        if (s.startsWith("www.")) {
            s = s.substring(4);
        }
        return s;
    }

    private static boolean isPrivateOrLocalHost(String host) {
        if (host.isEmpty() || "localhost".equals(host) || "127.0.0.1".equals(host)) {
            return true;
        }
        if ("driveconnector.site".equals(host) || host.endsWith(".driveconnector.site")) {
            return true;
        }
        if (host.startsWith("10.") || host.startsWith("192.168.")) {
            return true;
        }
        if (host.startsWith("172.")) {
            int dot = host.indexOf('.', 4);
            if (dot > 4) {
                try {
                    int second = Integer.parseInt(host.substring(4, dot));
                    if (second >= 16 && second <= 31) return true;
                } catch (NumberFormatException ignored) {}
            }
        }
        return false;
    }

    public static boolean isHostBlocked(String rawHost) {
        String clean = cleanHost(rawHost);
        if (clean.isEmpty()) return false;
        Set<String> set = blockedDomains;
        Set<String> custom = customBlockedDomains;
        Set<String> remote = remoteBlockedDomains;
        if (set.contains(clean) || custom.contains(clean) || remote.contains(clean)) return true;
        int idx = clean.indexOf('.');
        while (idx != -1) {
            String parent = clean.substring(idx + 1);
            if (parent.indexOf('.') == -1) break;
            if (set.contains(parent) || custom.contains(parent) || remote.contains(parent)) return true;
            idx = clean.indexOf('.', idx + 1);
        }
        return false;
    }

    public static WebResourceResponse maybeBlock(WebResourceRequest request) {
        if (!enabled || request == null || request.isForMainFrame()) {
            return null;
        }
        Uri uri = request.getUrl();
        if (uri == null) return null;
        String scheme = uri.getScheme();
        if (scheme == null) return null;
        String lowerScheme = scheme.toLowerCase(Locale.US);
        if (!"http".equals(lowerScheme) && !"https".equals(lowerScheme)) {
            return null;
        }

        String url = uri.toString();
        String host = cleanHost(uri.getHost());
        if (isPrivateOrLocalHost(host)) {
            return null;
        }

        Map<String, String> reqHeaders = request.getRequestHeaders();
        String refererHost = "";
        String accept = "";
        if (reqHeaders != null) {
            for (Map.Entry<String, String> entry : reqHeaders.entrySet()) {
                String k = entry.getKey();
                if (k == null) continue;
                if ("referer".equalsIgnoreCase(k) && entry.getValue() != null) {
                    try {
                        refererHost = cleanHost(Uri.parse(entry.getValue()).getHost());
                    } catch (Throwable ignored) {}
                } else if ("accept".equalsIgnoreCase(k) && entry.getValue() != null) {
                    accept = entry.getValue().toLowerCase(Locale.US);
                }
            }
        }

        boolean hostBlocked = isHostBlocked(host);
        boolean isVideoPayload = VIDEO_PAYLOAD_PATTERN.matcher(url).find();
        boolean isExplicitAdPath = AD_VIDEO_PATH_PATTERN.matcher(url).find();

        // Protect same-host video payloads unless it is explicitly an ad creative/VAST path or ad domain
        if (!hostBlocked && isVideoPayload && !isExplicitAdPath && !refererHost.isEmpty() && host.equals(refererHost)) {
            return null;
        }

        boolean patternBlocked = !hostBlocked && AD_URL_PATTERN.matcher(url).find();
        if (!hostBlocked && !patternBlocked) {
            return null;
        }

        blockedCount.incrementAndGet();
        Map<String, String> respHeaders = new HashMap<>();
        respHeaders.put("Access-Control-Allow-Origin", "*");
        respHeaders.put("Cache-Control", "no-store");
        boolean isHtml = accept.contains("text/html");
        String mime = isHtml ? "text/html" : "text/plain";
        int statusCode = isHtml ? 200 : 403;
        String reason = isHtml ? "OK" : "Blocked";
        return new WebResourceResponse(
                mime,
                "utf-8",
                statusCode,
                reason,
                respHeaders,
                new ByteArrayInputStream(new byte[0])
        );
    }

    public static void inspectMediaRequest(WebResourceRequest request) {
        MediaListener listener = mediaListener;
        if (listener == null || request == null) return;

        String method = request.getMethod();
        if (method != null && !"GET".equalsIgnoreCase(method)) return;

        Uri uri = request.getUrl();
        if (uri == null) return;
        String scheme = uri.getScheme();
        if (scheme == null) return;
        String lowerScheme = scheme.toLowerCase(Locale.US);
        if (!"http".equals(lowerScheme) && !"https".equals(lowerScheme)) return;

        String url = uri.toString();
        String host = cleanHost(uri.getHost());
        if (host.isEmpty() || isPrivateOrLocalHost(host)) return;

        String referer = "";
        String origin = "";
        String userAgent = "";
        String accept = "";
        String range = "";
        String secFetchDest = "";
        Map<String, String> reqHeaders = request.getRequestHeaders();
        if (reqHeaders != null) {
            for (Map.Entry<String, String> entry : reqHeaders.entrySet()) {
                String k = entry.getKey();
                String v = entry.getValue();
                if (k == null || v == null) continue;
                if ("referer".equalsIgnoreCase(k)) referer = v.trim();
                else if ("origin".equalsIgnoreCase(k)) origin = v.trim();
                else if ("user-agent".equalsIgnoreCase(k)) userAgent = v.trim();
                else if ("accept".equalsIgnoreCase(k)) accept = v.trim().toLowerCase(Locale.US);
                else if ("range".equalsIgnoreCase(k)) range = v.trim().toLowerCase(Locale.US);
                else if ("sec-fetch-dest".equalsIgnoreCase(k)) secFetchDest = v.trim().toLowerCase(Locale.US);
            }
        }

        if (request.isForMainFrame() && !"video".equals(secFetchDest)) return;
        if ("document".equals(secFetchDest) || "iframe".equals(secFetchDest)
                || "image".equals(secFetchDest) || "script".equals(secFetchDest)
                || "style".equals(secFetchDest) || "font".equals(secFetchDest)) {
            return;
        }
        if (accept.contains("text/html") || accept.contains("application/xhtml")
                || accept.contains("image/") || accept.contains("text/css")) {
            return;
        }

        if (EMBED_PAGE_PATTERN.matcher(url).find() || NOISE_MEDIA_PATTERN.matcher(url).find()) {
            return;
        }
        if (enabled && (isHostBlocked(host) || AD_VIDEO_PATH_PATTERN.matcher(url).find()
                || (AD_URL_PATTERN.matcher(url).find() && !VIDEO_PAYLOAD_PATTERN.matcher(url).find()))) {
            return;
        }

        String kind = null;
        if (HLS_URL_PATTERN.matcher(url).find()) {
            kind = "hls";
        } else if (DASH_URL_PATTERN.matcher(url).find()) {
            kind = "dash";
        } else if (MP4_URL_PATTERN.matcher(url).find()) {
            kind = "mp4";
        } else if (STREAM_ENDPOINT_PATTERN.matcher(url).find() || "video".equals(secFetchDest)) {
            kind = "video";
        } else if (range.startsWith("bytes=")
                && (accept.isEmpty() || accept.contains("*/*") || accept.contains("video/"))
                && !accept.contains("application/json")) {
            kind = "video";
        }

        if (kind == null) return;

        long now = System.currentTimeMillis();
        Long prev = recentSniffedMedia.get(url);
        if (prev != null && (now - prev) < 5000L) {
            return;
        }
        if (recentSniffedMedia.size() >= 256) {
            recentSniffedMedia.clear();
        }
        recentSniffedMedia.put(url, now);

        if (origin.isEmpty() && !referer.isEmpty()) {
            try {
                Uri refUri = Uri.parse(referer);
                if (refUri.getScheme() != null && refUri.getAuthority() != null) {
                    origin = refUri.getScheme() + "://" + refUri.getAuthority();
                }
            } catch (Throwable ignored) {}
        }

        try {
            listener.onMediaDetected(url, kind, referer, origin, userAgent);
        } catch (Throwable ignored) {}
    }
}
`;

function buildBridgeModuleKt(androidPackage) {
  return `package ${androidPackage}

import android.app.DownloadManager
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.provider.Settings
import android.webkit.CookieManager
import androidx.core.content.FileProvider
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.modules.core.DeviceEventManagerModule
import com.reactnativecommunity.webview.CCAdBlockEngine
import org.json.JSONArray
import org.json.JSONObject
import java.io.File

class CCBrowserBridgeModule(private val reactContext: ReactApplicationContext) :
    ReactContextBaseJavaModule(reactContext) {

    init {
        CCAdBlockEngine.ensureLoaded(reactContext.applicationContext)
        CCAdBlockEngine.setMediaListener { url, kind, referer, origin, userAgent ->
            try {
                if (reactContext.hasActiveReactInstance()) {
                    val payload = JSONObject()
                    payload.put("url", url)
                    payload.put("kind", kind)
                    if (referer.isNotEmpty()) payload.put("referer", referer)
                    if (origin.isNotEmpty()) payload.put("origin", origin)
                    if (userAgent.isNotEmpty()) payload.put("userAgent", userAgent)
                    reactContext
                        .getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
                        .emit("CCWebViewMedia", payload.toString())
                }
            } catch (_: Throwable) {
            }
        }
    }

    private val ioExecutor = java.util.concurrent.Executors.newFixedThreadPool(2)

    override fun getName(): String = "CCBrowserBridge"

    override fun invalidate() {
        try {
            CCAdBlockEngine.setMediaListener(null)
        } catch (_: Throwable) {
        }
        try {
            ioExecutor.shutdownNow()
        } catch (_: Throwable) {
        }
        super.invalidate()
    }

    @ReactMethod
    fun setAdblockEnabled(enabled: Boolean) {
        CCAdBlockEngine.setEnabled(enabled)
    }

    @ReactMethod
    fun setCustomBlockedDomains(domainsJson: String) {
        try {
            val list = ArrayList<String>()
            if (domainsJson.isNotBlank()) {
                val arr = JSONArray(domainsJson)
                for (i in 0 until arr.length()) {
                    val d = arr.optString(i, "").trim()
                    if (d.isNotEmpty()) list.add(d)
                }
            }
            CCAdBlockEngine.setCustomBlockedDomains(list)
        } catch (_: Throwable) {
        }
    }

    @ReactMethod
    fun setRemoteBlockedDomains(domainsJson: String) {
        try {
            ioExecutor.execute {
                try {
                    val list = ArrayList<String>()
                    if (domainsJson.isNotBlank()) {
                        val arr = JSONArray(domainsJson)
                        list.ensureCapacity(arr.length())
                        for (i in 0 until arr.length()) {
                            val d = arr.optString(i, "").trim()
                            if (d.isNotEmpty()) list.add(d)
                        }
                    }
                    CCAdBlockEngine.setRemoteBlockedDomains(list)
                } catch (_: Throwable) {
                }
            }
        } catch (_: Throwable) {
        }
    }

    @ReactMethod
    fun getNativeBlockedCount(promise: Promise) {
        try {
            promise.resolve(CCAdBlockEngine.getBlockedCount().toDouble())
        } catch (t: Throwable) {
            promise.reject("ADBLOCK_COUNT_ERR", t)
        }
    }

    @ReactMethod
    fun getCookiesForUrl(url: String, promise: Promise) {
        try {
            val cm = CookieManager.getInstance()
            cm.flush()
            promise.resolve(cm.getCookie(url) ?: "")
        } catch (t: Throwable) {
            promise.resolve("")
        }
    }

    @ReactMethod
    fun enqueueNativeDownload(
        url: String,
        title: String,
        filename: String,
        headersJson: String,
        promise: Promise
    ) {
        try {
            val cleanUrl = url.trim()
            if (!cleanUrl.startsWith("http://", ignoreCase = true) && !cleanUrl.startsWith("https://", ignoreCase = true)) {
                promise.reject("INVALID_URL", "Only http/https download URLs are permitted")
                return
            }
            val dm = reactContext.getSystemService(Context.DOWNLOAD_SERVICE) as DownloadManager
            val safeFilename = filename
                .replace(Regex("[\\\\/:*?\\"<>|]+"), "_")
                .trim()
                .ifBlank { "video_" + System.currentTimeMillis() + ".mp4" }

            val req = DownloadManager.Request(Uri.parse(cleanUrl))
                .setTitle(title.ifBlank { safeFilename })
                .setDescription("Lumio")
                .setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED)
                .setAllowedOverMetered(true)
                .setAllowedOverRoaming(true)
                .setDestinationInExternalFilesDir(reactContext, Environment.DIRECTORY_DOWNLOADS, safeFilename)

            var hasCookie = false
            if (headersJson.isNotBlank()) {
                val obj = JSONObject(headersJson)
                val keys = obj.keys()
                while (keys.hasNext()) {
                    val key = keys.next()
                    val rawVal = obj.optString(key, "").replace("\\r", "").replace("\\n", "").trim()
                    if (rawVal.isNotEmpty()) {
                        req.addRequestHeader(key, rawVal)
                        if (key.equals("Cookie", ignoreCase = true)) {
                            hasCookie = true
                        }
                    }
                }
            }

            if (!hasCookie) {
                try {
                    val cm = CookieManager.getInstance()
                    // Only attach cookies scoped to the exact download URL — never fall back to Referer cookies.
                    val cookie = cm.getCookie(cleanUrl) ?: ""
                    if (cookie.isNotBlank()) {
                        req.addRequestHeader("Cookie", cookie)
                    }
                } catch (_: Throwable) {
                }
            }

            val id = dm.enqueue(req)
            promise.resolve(id.toString())
        } catch (t: Throwable) {
            promise.reject("ENQUEUE_ERR", t.message ?: "Download enqueue failed", t)
        }
    }

    @ReactMethod
    fun queryNativeDownloads(idsJson: String, promise: Promise) {
        try {
            val dm = reactContext.getSystemService(Context.DOWNLOAD_SERVICE) as DownloadManager
            val arr = if (idsJson.isNotBlank()) JSONArray(idsJson) else JSONArray()
            val idList = ArrayList<Long>()
            for (i in 0 until arr.length()) {
                val parsed = arr.optString(i, "").toLongOrNull()
                if (parsed != null) idList.add(parsed)
            }
            val result = JSONObject()
            if (idList.isEmpty()) {
                promise.resolve(result.toString())
                return
            }

            val query = DownloadManager.Query().setFilterById(*idList.toLongArray())
            dm.query(query)?.use { cursor ->
                val idIdx = cursor.getColumnIndex(DownloadManager.COLUMN_ID)
                val statusIdx = cursor.getColumnIndex(DownloadManager.COLUMN_STATUS)
                val bytesIdx = cursor.getColumnIndex(DownloadManager.COLUMN_BYTES_DOWNLOADED_SO_FAR)
                val totalIdx = cursor.getColumnIndex(DownloadManager.COLUMN_TOTAL_SIZE_BYTES)
                val uriIdx = cursor.getColumnIndex(DownloadManager.COLUMN_LOCAL_URI)
                val reasonIdx = cursor.getColumnIndex(DownloadManager.COLUMN_REASON)

                while (cursor.moveToNext()) {
                    val id = if (idIdx >= 0) cursor.getLong(idIdx) else -1L
                    if (id < 0) continue
                    val rawStatus = if (statusIdx >= 0) cursor.getInt(statusIdx) else DownloadManager.STATUS_PENDING
                    val statusStr = when (rawStatus) {
                        DownloadManager.STATUS_PENDING -> "pending"
                        DownloadManager.STATUS_RUNNING -> "running"
                        DownloadManager.STATUS_PAUSED -> "paused"
                        DownloadManager.STATUS_SUCCESSFUL -> "successful"
                        DownloadManager.STATUS_FAILED -> "failed"
                        else -> "pending"
                    }
                    val itemObj = JSONObject()
                    itemObj.put("status", statusStr)
                    itemObj.put("downloadedBytes", if (bytesIdx >= 0) cursor.getLong(bytesIdx).coerceAtLeast(0L) else 0L)
                    itemObj.put("totalBytes", if (totalIdx >= 0) cursor.getLong(totalIdx).coerceAtLeast(0L) else 0L)
                    itemObj.put("localUri", if (uriIdx >= 0) (cursor.getString(uriIdx) ?: "") else "")
                    itemObj.put("reason", if (reasonIdx >= 0) cursor.getInt(reasonIdx) else 0)
                    result.put(id.toString(), itemObj)
                }
            }
            promise.resolve(result.toString())
        } catch (t: Throwable) {
            promise.reject("QUERY_ERR", t.message ?: "Download query failed", t)
        }
    }

    @ReactMethod
    fun cancelNativeDownload(downloadIdStr: String, promise: Promise) {
        try {
            val id = downloadIdStr.toLongOrNull()
            if (id != null) {
                val dm = reactContext.getSystemService(Context.DOWNLOAD_SERVICE) as DownloadManager
                dm.remove(id)
            }
            promise.resolve(true)
        } catch (t: Throwable) {
            promise.resolve(false)
        }
    }

    @ReactMethod
    fun installDownloadedApk(fileUri: String, promise: Promise) {
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O &&
                !reactContext.packageManager.canRequestPackageInstalls()
            ) {
                val settingsIntent = Intent(
                    Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                    Uri.parse("package:" + reactContext.packageName)
                ).apply {
                    addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                }
                reactContext.startActivity(settingsIntent)
                promise.resolve("permission_required")
                return
            }

            val contentUri = if (fileUri.startsWith("content://")) {
                Uri.parse(fileUri)
            } else {
                val parsedPath = if (fileUri.startsWith("file://")) Uri.parse(fileUri).path else fileUri
                if (parsedPath.isNullOrBlank()) {
                    promise.reject("INSTALL_ERR", "Invalid APK file path")
                    return
                }
                val apkFile = File(parsedPath)
                if (!apkFile.exists()) {
                    promise.reject("INSTALL_ERR", "APK file not found on device")
                    return
                }
                val authority = reactContext.packageName + ".ccapkprovider"
                FileProvider.getUriForFile(reactContext, authority, apkFile)
            }
            val installIntent = Intent(Intent.ACTION_VIEW).apply {
                setDataAndType(contentUri, "application/vnd.android.package-archive")
                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            reactContext.startActivity(installIntent)
            promise.resolve("launched")
        } catch (t: Throwable) {
            promise.reject("INSTALL_ERR", t.message ?: "Failed to start APK installer", t)
        }
    }

    @ReactMethod
    fun getActualSystemBrightness(promise: Promise) {
        try {
            val cr = reactContext.contentResolver
            try {
                val f = Settings.System.getFloat(cr, "screen_brightness_float")
                if (!f.isNaN() && !f.isInfinite() && f in 0.0f..1.0f) {
                    val clamped = kotlin.math.max(0.02, kotlin.math.min(1.0, f.toDouble()))
                    promise.resolve(clamped)
                    return
                }
            } catch (_: Throwable) {
                // Fall back to integer SCREEN_BRIGHTNESS below
            }

            val raw = Settings.System.getInt(cr, Settings.System.SCREEN_BRIGHTNESS)
            var maxVal = 255
            try {
                val res = android.content.res.Resources.getSystem()
                val resId = res.getIdentifier("config_screenBrightnessSettingMaximum", "integer", "android")
                if (resId != 0) {
                    val v = res.getInteger(resId)
                    if (v > 0) maxVal = v
                }
            } catch (_: Throwable) {
                // Keep 255 default
            }
            if (raw > maxVal) {
                maxVal = when {
                    raw <= 1023 -> 1023
                    raw <= 2047 -> 2047
                    raw <= 4095 -> 4095
                    else -> raw
                }
            }
            val norm = kotlin.math.max(0.02, kotlin.math.min(1.0, raw.toDouble() / maxVal.toDouble()))
            promise.resolve(norm)
        } catch (_: Throwable) {
            promise.resolve(-1.0)
        }
    }

    @ReactMethod
    fun setKeepScreenOn(enabled: Boolean) {
        try {
            val activity = reactContext.currentActivity ?: return
            activity.runOnUiThread {
                try {
                    val win = activity.window ?: return@runOnUiThread
                    if (enabled) {
                        win.addFlags(android.view.WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
                    } else {
                        win.clearFlags(android.view.WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
                    }
                } catch (_: Throwable) {
                }
            }
        } catch (_: Throwable) {
        }
    }

    @ReactMethod
    fun setSecureWindow(enabled: Boolean) {
        try {
            val activity = reactContext.currentActivity ?: return
            activity.runOnUiThread {
                try {
                    val applyFlag: (android.view.Window?) -> Unit = { win ->
                        if (win != null) {
                            if (enabled) {
                                win.addFlags(android.view.WindowManager.LayoutParams.FLAG_SECURE)
                            } else {
                                win.clearFlags(android.view.WindowManager.LayoutParams.FLAG_SECURE)
                            }
                        }
                    }
                    applyFlag(activity.window)
                    // Also apply FLAG_SECURE to any active React Native Modal Dialog windows
                    try {
                        val wmgClass = Class.forName("android.view.WindowManagerGlobal")
                        val wmg = wmgClass.getMethod("getInstance").invoke(null)
                        val rootsField = wmgClass.getDeclaredField("mRoots")
                        rootsField.isAccessible = true
                        val roots = rootsField.get(wmg) as? List<*>
                        roots?.forEach { root ->
                            try {
                                val viewField = root?.javaClass?.getDeclaredField("mView")
                                viewField?.isAccessible = true
                                val decor = viewField?.get(root) as? android.view.View
                                val winField = decor?.javaClass?.getDeclaredField("mWindow")
                                winField?.isAccessible = true
                                applyFlag(winField?.get(decor) as? android.view.Window)
                            } catch (_: Throwable) {}
                        }
                    } catch (_: Throwable) {}
                } catch (_: Throwable) {
                }
            }
        } catch (_: Throwable) {
        }
    }

    @ReactMethod
    fun canUseBiometrics(promise: Promise) {
        try {
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.P) {
                promise.resolve(false)
                return
            }
            val km = reactContext.getSystemService(android.content.Context.KEYGUARD_SERVICE) as? android.app.KeyguardManager
            val isSecure = km?.isDeviceSecure == true
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                val bm = reactContext.getSystemService(android.hardware.biometrics.BiometricManager::class.java)
                val status = bm?.canAuthenticate(
                    android.hardware.biometrics.BiometricManager.Authenticators.BIOMETRIC_STRONG or
                        android.hardware.biometrics.BiometricManager.Authenticators.DEVICE_CREDENTIAL
                )
                promise.resolve(status == android.hardware.biometrics.BiometricManager.BIOMETRIC_SUCCESS)
                return
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                val bm = reactContext.getSystemService(android.hardware.biometrics.BiometricManager::class.java)
                @Suppress("DEPRECATION")
                val status = bm?.canAuthenticate()
                promise.resolve(status == android.hardware.biometrics.BiometricManager.BIOMETRIC_SUCCESS || isSecure)
                return
            }
            val pm = reactContext.packageManager
            val hasBioHw = pm.hasSystemFeature(android.content.pm.PackageManager.FEATURE_FINGERPRINT)
            promise.resolve(hasBioHw || isSecure)
        } catch (_: Throwable) {
            promise.resolve(false)
        }
    }

    @ReactMethod
    fun authenticateBiometric(title: String, subtitle: String, promise: Promise) {
        try {
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.P) {
                promise.resolve(false)
                return
            }
            val activity = reactContext.currentActivity
            if (activity == null) {
                promise.resolve(false)
                return
            }
            val settled = java.util.concurrent.atomic.AtomicBoolean(false)
            fun resolveOnce(ok: Boolean) {
                if (settled.compareAndSet(false, true)) {
                    promise.resolve(ok)
                }
            }
            activity.runOnUiThread {
                try {
                    val builder = android.hardware.biometrics.BiometricPrompt.Builder(activity)
                        .setTitle(if (title.isNotBlank()) title else "Unlock Lumio")
                        .setSubtitle(if (subtitle.isNotBlank()) subtitle else "Confirm your identity")
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                        builder.setAllowedAuthenticators(
                            android.hardware.biometrics.BiometricManager.Authenticators.BIOMETRIC_STRONG or
                                android.hardware.biometrics.BiometricManager.Authenticators.DEVICE_CREDENTIAL
                        )
                    } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                        @Suppress("DEPRECATION")
                        builder.setDeviceCredentialAllowed(true)
                    } else {
                        builder.setNegativeButton("Use PIN", activity.mainExecutor) { _, _ -> resolveOnce(false) }
                    }
                    val callback = object : android.hardware.biometrics.BiometricPrompt.AuthenticationCallback() {
                        override fun onAuthenticationSucceeded(result: android.hardware.biometrics.BiometricPrompt.AuthenticationResult?) {
                            resolveOnce(true)
                        }

                        override fun onAuthenticationError(errorCode: Int, errString: CharSequence?) {
                            resolveOnce(false)
                        }
                    }
                    builder.build().authenticate(
                        android.os.CancellationSignal(),
                        activity.mainExecutor,
                        callback
                    )
                } catch (_: Throwable) {
                    resolveOnce(false)
                }
            }
        } catch (_: Throwable) {
            promise.resolve(false)
        }
    }

    @ReactMethod
    fun getVideoDimensions(fileUri: String, promise: Promise) {
        try {
            ioExecutor.execute {
                val retriever = android.media.MediaMetadataRetriever()
                try {
                    if (fileUri.startsWith("content://", ignoreCase = true)) {
                        retriever.setDataSource(reactContext, Uri.parse(fileUri))
                    } else {
                        val path = if (fileUri.startsWith("file://", ignoreCase = true)) {
                            Uri.parse(fileUri).path ?: fileUri.removePrefix("file://")
                        } else {
                            fileUri
                        }
                        retriever.setDataSource(path)
                    }
                    val rawW = retriever.extractMetadata(android.media.MediaMetadataRetriever.METADATA_KEY_VIDEO_WIDTH)?.toIntOrNull() ?: 0
                    val rawH = retriever.extractMetadata(android.media.MediaMetadataRetriever.METADATA_KEY_VIDEO_HEIGHT)?.toIntOrNull() ?: 0
                    val rot = retriever.extractMetadata(android.media.MediaMetadataRetriever.METADATA_KEY_VIDEO_ROTATION)?.toIntOrNull() ?: 0
                    val swapped = (rot == 90 || rot == 270)
                    val w = if (swapped) rawH else rawW
                    val h = if (swapped) rawW else rawH
                    val obj = JSONObject()
                    obj.put("width", w)
                    obj.put("height", h)
                    promise.resolve(obj.toString())
                } catch (_: Throwable) {
                    promise.resolve("")
                } finally {
                    try { retriever.release() } catch (_: Throwable) {}
                }
            }
        } catch (_: Throwable) {
            promise.resolve("")
        }
    }

    @ReactMethod
    fun generateVideoThumbnail(fileUri: String, outputPath: String, promise: Promise) {
        try {
            ioExecutor.execute {
                val retriever = android.media.MediaMetadataRetriever()
                var rawBmp: android.graphics.Bitmap? = null
                var bmp: android.graphics.Bitmap? = null
                var tmpFile: File? = null
                try {
                    if (fileUri.startsWith("content://", ignoreCase = true)) {
                        retriever.setDataSource(reactContext, Uri.parse(fileUri))
                    } else {
                        val path = if (fileUri.startsWith("file://", ignoreCase = true)) {
                            Uri.parse(fileUri).path ?: fileUri.removePrefix("file://")
                        } else {
                            fileUri
                        }
                        retriever.setDataSource(path)
                    }
                    val durMs = retriever.extractMetadata(android.media.MediaMetadataRetriever.METADATA_KEY_DURATION)?.toLongOrNull() ?: 0L
                    val targetUs = if (durMs > 4000L) (durMs * 150L) else 1500000L
                    val maxW = 480
                    rawBmp = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O_MR1) {
                        retriever.getScaledFrameAtTime(
                            targetUs,
                            android.media.MediaMetadataRetriever.OPTION_CLOSEST_SYNC,
                            maxW,
                            maxW
                        ) ?: retriever.getScaledFrameAtTime(
                            0L,
                            android.media.MediaMetadataRetriever.OPTION_CLOSEST_SYNC,
                            maxW,
                            maxW
                        )
                    } else {
                        retriever.getFrameAtTime(targetUs, android.media.MediaMetadataRetriever.OPTION_CLOSEST_SYNC)
                            ?: retriever.getFrameAtTime(0L, android.media.MediaMetadataRetriever.OPTION_CLOSEST_SYNC)
                    }
                    val src = rawBmp
                    if (src == null) {
                        promise.resolve("")
                        return@execute
                    }
                    bmp = if (src.width > maxW && src.height > 0) {
                        val scaledH = (src.height.toFloat() * (maxW.toFloat() / src.width.toFloat())).toInt().coerceAtLeast(1)
                        android.graphics.Bitmap.createScaledBitmap(src, maxW, scaledH, true)
                    } else {
                        src
                    }
                    val cleanOut = if (outputPath.startsWith("file://", ignoreCase = true)) {
                        Uri.parse(outputPath).path ?: outputPath.removePrefix("file://")
                    } else {
                        outputPath
                    }
                    val outFile = File(cleanOut)
                    outFile.parentFile?.mkdirs()
                    tmpFile = File(outFile.parentFile, outFile.name + ".tmp")
                    var compressed = false
                    java.io.FileOutputStream(tmpFile).use { fos ->
                        compressed = bmp.compress(android.graphics.Bitmap.CompressFormat.JPEG, 82, fos)
                        fos.flush()
                    }
                    if (!compressed || tmpFile.length() <= 0L) {
                        tmpFile.delete()
                        promise.resolve("")
                        return@execute
                    }
                    if (outFile.exists()) {
                        outFile.delete()
                    }
                    if (!tmpFile.renameTo(outFile)) {
                        tmpFile.copyTo(outFile, overwrite = true)
                        tmpFile.delete()
                    }
                    tmpFile = null
                    promise.resolve("file://" + outFile.absolutePath)
                } catch (_: Throwable) {
                    try { tmpFile?.delete() } catch (_: Throwable) {}
                    promise.resolve("")
                } finally {
                    try {
                        if (bmp != null && bmp !== rawBmp && !bmp.isRecycled) bmp.recycle()
                    } catch (_: Throwable) {}
                    try {
                        if (rawBmp != null && !rawBmp.isRecycled) rawBmp.recycle()
                    } catch (_: Throwable) {}
                    try { retriever.release() } catch (_: Throwable) {}
                }
            }
        } catch (_: Throwable) {
            promise.resolve("")
        }
    }

    @ReactMethod
    fun updateDownloadService(activeCount: Int, title: String, progressPct: Int, detailText: String) {
        try {
            val safeProgress = progressPct.coerceIn(0, 100)
            if (activeCount > 0) {
                if (CCDownloadService.updateIfRunning(activeCount, title, safeProgress, detailText)) {
                    return
                }
                val intent = Intent(reactContext, CCDownloadService::class.java)
                intent.action = CCDownloadService.ACTION_UPDATE
                intent.putExtra(CCDownloadService.EXTRA_COUNT, activeCount)
                intent.putExtra(CCDownloadService.EXTRA_TITLE, title)
                intent.putExtra(CCDownloadService.EXTRA_PROGRESS, safeProgress)
                intent.putExtra(CCDownloadService.EXTRA_DETAIL, detailText)
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    reactContext.startForegroundService(intent)
                } else {
                    reactContext.startService(intent)
                }
            } else {
                // Avoid Android 12-15 ForegroundServiceDidNotStartInTimeException when stopping before startForeground runs
                if (!CCDownloadService.stopIfRunning()) {
                    val intent = Intent(reactContext, CCDownloadService::class.java)
                    intent.action = CCDownloadService.ACTION_STOP
                    reactContext.stopService(intent)
                }
            }
        } catch (_: Throwable) {
            // Avoid Android 12+ ForegroundServiceStartNotAllowedException crashing JS caller
        }
    }
}
`;
}

function buildDownloadServiceKt(androidPackage) {
  return `package ${androidPackage}

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.net.wifi.WifiManager
import android.os.Build
import android.os.IBinder
import android.os.PowerManager
import androidx.core.app.NotificationCompat

class CCDownloadService : Service() {
    private var wakeLock: PowerManager.WakeLock? = null
    private var wifiLock: WifiManager.WifiLock? = null
    @Volatile
    private var isForeground = false
    private var channelCreated = false

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val action = intent?.action ?: ACTION_UPDATE
        if (action == ACTION_STOP) {
            // Satisfy Android O+ startForegroundService() contract even if ACTION_STOP arrived first
            if (!isForeground && Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                try {
                    val notif = buildNotification("Downloads finished", "", 100)
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                        startForeground(NOTIF_ID, notif, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC)
                    } else {
                        startForeground(NOTIF_ID, notif)
                    }
                    isForeground = true
                } catch (_: Throwable) {
                }
            }
            stopAndRelease()
            return START_NOT_STICKY
        }

        val count = (intent?.getIntExtra(EXTRA_COUNT, 1) ?: 1).coerceAtLeast(1)
        val title = intent?.getStringExtra(EXTRA_TITLE).orEmpty().ifBlank {
            if (count == 1) "Downloading video" else "Downloading " + count + " files"
        }
        val progress = (intent?.getIntExtra(EXTRA_PROGRESS, 0) ?: 0).coerceIn(0, 100)
        val detail = intent?.getStringExtra(EXTRA_DETAIL).orEmpty().ifBlank {
            if (progress > 0) progress.toString() + "%" else "Downloading in background..."
        }

        acquireLocks()
        val notif = buildNotification(title, detail, progress)
        if (isForeground) {
            try {
                val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
                nm.notify(NOTIF_ID, notif)
            } catch (_: Throwable) {
            }
            activeInstance = this
            return START_NOT_STICKY
        }

        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                startForeground(NOTIF_ID, notif, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC)
            } else {
                startForeground(NOTIF_ID, notif)
            }
            isForeground = true
            activeInstance = this
        } catch (_: Throwable) {
            stopAndRelease()
            return START_NOT_STICKY
        }
        return START_NOT_STICKY
    }

    internal fun postNotificationUpdate(count: Int, rawTitle: String, progress: Int, rawDetail: String) {
        val safeCount = count.coerceAtLeast(1)
        val title = rawTitle.ifBlank {
            if (safeCount == 1) "Downloading video" else "Downloading " + safeCount + " files"
        }
        val safeProgress = progress.coerceIn(0, 100)
        val detail = rawDetail.ifBlank {
            if (safeProgress > 0) safeProgress.toString() + "%" else "Downloading in background..."
        }
        try {
            val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            nm.notify(NOTIF_ID, buildNotification(title, detail, safeProgress))
        } catch (_: Throwable) {
        }
    }

    override fun onTimeout(startId: Int, fgsType: Int) {
        stopAndRelease()
    }

    override fun onTaskRemoved(rootIntent: Intent?) {
        stopAndRelease()
        super.onTaskRemoved(rootIntent)
    }

    override fun onDestroy() {
        isForeground = false
        if (activeInstance === this) {
            activeInstance = null
        }
        releaseLocks()
        super.onDestroy()
    }

    private fun stopAndRelease() {
        isForeground = false
        if (activeInstance === this) {
            activeInstance = null
        }
        releaseLocks()
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
                stopForeground(STOP_FOREGROUND_REMOVE)
            } else {
                @Suppress("DEPRECATION")
                stopForeground(true)
            }
        } catch (_: Throwable) {
        }
        stopSelf()
    }

    private fun acquireLocks() {
        try {
            if (wakeLock == null) {
                val pm = applicationContext.getSystemService(Context.POWER_SERVICE) as? PowerManager
                wakeLock = pm?.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "CloudCinema:DownloadWakeLock")?.apply {
                    setReferenceCounted(false)
                }
            }
            if (wakeLock?.isHeld != true) {
                wakeLock?.acquire(60 * 60 * 1000L)
            }
        } catch (_: Throwable) {
        }

        try {
            if (wifiLock == null) {
                val wm = applicationContext.getSystemService(Context.WIFI_SERVICE) as? WifiManager
                val mode = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    WifiManager.WIFI_MODE_FULL_LOW_LATENCY
                } else {
                    @Suppress("DEPRECATION")
                    WifiManager.WIFI_MODE_FULL_HIGH_PERF
                }
                wifiLock = wm?.createWifiLock(mode, "CloudCinema:DownloadWifiLock")?.apply {
                    setReferenceCounted(false)
                }
            }
            if (wifiLock?.isHeld != true) {
                wifiLock?.acquire()
            }
        } catch (_: Throwable) {
        }
    }

    private fun releaseLocks() {
        try {
            if (wakeLock?.isHeld == true) wakeLock?.release()
        } catch (_: Throwable) {
        }
        try {
            if (wifiLock?.isHeld == true) wifiLock?.release()
        } catch (_: Throwable) {
        }
    }

    private fun buildNotification(title: String, detail: String, progress: Int): Notification {
        if (!channelCreated && Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            val channel = NotificationChannel(
                CHANNEL_ID,
                "Lumio Downloads",
                NotificationManager.IMPORTANCE_LOW
            ).apply {
                setShowBadge(false)
                enableVibration(false)
                setSound(null, null)
            }
            nm.createNotificationChannel(channel)
            channelCreated = true
        }

        val launchIntent = packageManager.getLaunchIntentForPackage(packageName)?.apply {
            addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP)
        }
        val piFlags = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        } else {
            PendingIntent.FLAG_UPDATE_CURRENT
        }
        val contentIntent = if (launchIntent != null) {
            PendingIntent.getActivity(this, 0, launchIntent, piFlags)
        } else {
            null
        }

        return NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(android.R.drawable.stat_sys_download)
            .setContentTitle(title)
            .setContentText(detail)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setSilent(true)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .setProgress(100, progress, progress <= 0)
            .apply {
                if (contentIntent != null) setContentIntent(contentIntent)
            }
            .build()
    }

    companion object {
        @Volatile
        private var activeInstance: CCDownloadService? = null

        fun updateIfRunning(count: Int, title: String, progress: Int, detail: String): Boolean {
            val svc = activeInstance ?: return false
            if (!svc.isForeground) return false
            svc.postNotificationUpdate(count, title, progress, detail)
            return true
        }

        fun stopIfRunning(): Boolean {
            val svc = activeInstance ?: return false
            if (!svc.isForeground) return false
            svc.stopAndRelease()
            return true
        }

        const val CHANNEL_ID = "cc_downloads_bg"
        const val NOTIF_ID = 4401
        const val ACTION_UPDATE = "com.cloudcinema.app.action.DOWNLOAD_UPDATE"
        const val ACTION_STOP = "com.cloudcinema.app.action.DOWNLOAD_STOP"
        const val EXTRA_COUNT = "extra_count"
        const val EXTRA_TITLE = "extra_title"
        const val EXTRA_PROGRESS = "extra_progress"
        const val EXTRA_DETAIL = "extra_detail"
    }
}
`;
}

function buildBridgePackageKt(androidPackage) {
  return `package ${androidPackage}

import com.facebook.react.ReactPackage
import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.uimanager.ViewManager

class CCBrowserBridgePackage : ReactPackage {
    override fun createNativeModules(reactContext: ReactApplicationContext): List<NativeModule> =
        listOf(CCBrowserBridgeModule(reactContext))

    override fun createViewManagers(reactContext: ReactApplicationContext): List<ViewManager<*, *>> =
        emptyList()
}
`;
}

function patchRncWebViewClient(filePath) {
  if (!fs.existsSync(filePath)) {
    throw new Error(`Expected react-native-webview file not found: ${filePath}`);
  }
  let src = fs.readFileSync(filePath, 'utf8');
  if (src.includes(SENTINEL)) {
    return;
  }

  const pageStartedHook = 'super.onPageStarted(webView, url, favicon);';
  if (!src.includes(pageStartedHook)) {
    throw new Error('Could not find onPageStarted hook in RNCWebViewClient.java');
  }
  src = src.replace(
    pageStartedHook,
    `${pageStartedHook}\n      CCAdBlockEngine.ensureLoaded(webView.getContext().getApplicationContext()); /* ${SENTINEL} */`
  );

  const classDecl = 'public class RNCWebViewClient extends WebViewClient {';
  if (!src.includes(classDecl)) {
    throw new Error('Could not find RNCWebViewClient class declaration');
  }
  const interceptMethod = `${classDecl}
    @Override
    public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
        WebResourceResponse blocked = CCAdBlockEngine.maybeBlock(request);
        if (blocked != null) {
            return blocked;
        }
        CCAdBlockEngine.inspectMediaRequest(request);
        return super.shouldInterceptRequest(view, request);
    }`;

  src = src.replace(classDecl, interceptMethod);
  fs.writeFileSync(filePath, src, 'utf8');
}

function patchRncWebViewManager(filePath) {
  if (!fs.existsSync(filePath)) {
    throw new Error(`Expected react-native-webview file not found: ${filePath}`);
  }
  let src = fs.readFileSync(filePath, 'utf8');
  if (src.includes(DOWNLOAD_SENTINEL)) {
    return;
  }

  const downloadAnchor = `        webView.setDownloadListener(DownloadListener { url, userAgent, contentDisposition, mimetype, contentLength ->
            webView.setIgnoreErrFailedForThisURL(url)`;
  if (!src.includes(downloadAnchor)) {
    throw new Error('Could not find setDownloadListener hook in RNCWebViewManagerImpl.kt');
  }

  const downloadIntercept = `        webView.setDownloadListener(DownloadListener { url, userAgent, contentDisposition, mimetype, contentLength ->
            /* ${DOWNLOAD_SENTINEL} */
            webView.setIgnoreErrFailedForThisURL(url)
            try {
                var fileName = URLUtil.guessFileName(url, contentDisposition, mimetype)
                fileName = fileName.replace(invalidCharRegex, "_")
                val payload = JSONObject()
                payload.put("url", url ?: "")
                payload.put("userAgent", userAgent ?: "")
                payload.put("contentDisposition", contentDisposition ?: "")
                payload.put("mimetype", mimetype ?: "")
                payload.put("fileName", fileName)
                payload.put("pageUrl", webView.url ?: "")
                payload.put("pageTitle", webView.title ?: "")
                payload.put("contentLength", contentLength)
                webView.reactApplicationContext
                    .getJSModule(com.facebook.react.modules.core.DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
                    .emit("CCWebViewDownload", payload.toString())
                return@DownloadListener
            } catch (e: Throwable) {
                Log.w(TAG, "CloudCinema download intercept failed, falling back", e)
            }`;

  src = src.replace(downloadAnchor, downloadIntercept);
  fs.writeFileSync(filePath, src, 'utf8');
}

const withNativeAdblock = (config) => {
  config = withDangerousMod(config, [
    'android',
    async (modConfig) => {
      const projectRoot = modConfig.modRequest.projectRoot;
      const platformRoot = modConfig.modRequest.platformProjectRoot;
      const androidPackage = modConfig.android?.package || 'com.cloudcinema.app';

      // 1. Copy bundled domain list into Android assets
      const srcDomains = path.join(projectRoot, 'assets', 'adblock_domains.txt');
      if (!fs.existsSync(srcDomains)) {
        throw new Error(`Missing adblock domain asset at ${srcDomains}. Run node scripts/update-adblock-list.mjs first.`);
      }
      const destAssetsDir = path.join(platformRoot, 'app', 'src', 'main', 'assets');
      fs.mkdirSync(destAssetsDir, { recursive: true });
      fs.copyFileSync(srcDomains, path.join(destAssetsDir, 'adblock_domains.txt'));

      // 2. Write CCAdBlockEngine.java & patch RNCWebViewClient.java inside react-native-webview
      const rncDir = path.join(
        projectRoot,
        'node_modules',
        'react-native-webview',
        'android',
        'src',
        'main',
        'java',
        'com',
        'reactnativecommunity',
        'webview'
      );
      if (!fs.existsSync(rncDir)) {
        throw new Error(`react-native-webview Android directory missing: ${rncDir}`);
      }
      fs.writeFileSync(path.join(rncDir, 'CCAdBlockEngine.java'), CC_ADBLOCK_ENGINE_JAVA, 'utf8');
      patchRncWebViewClient(path.join(rncDir, 'RNCWebViewClient.java'));
      patchRncWebViewManager(path.join(rncDir, 'RNCWebViewManagerImpl.kt'));

      // 3. Write CCBrowserBridgeModule.kt and CCBrowserBridgePackage.kt in Android app package
      const appPkgDir = path.join(
        platformRoot,
        'app',
        'src',
        'main',
        'java',
        ...androidPackage.split('.')
      );
      fs.mkdirSync(appPkgDir, { recursive: true });
      fs.writeFileSync(
        path.join(appPkgDir, 'CCBrowserBridgeModule.kt'),
        buildBridgeModuleKt(androidPackage),
        'utf8'
      );
      fs.writeFileSync(
        path.join(appPkgDir, 'CCDownloadService.kt'),
        buildDownloadServiceKt(androidPackage),
        'utf8'
      );
      fs.writeFileSync(
        path.join(appPkgDir, 'CCBrowserBridgePackage.kt'),
        buildBridgePackageKt(androidPackage),
        'utf8'
      );

      // 4. Write FileProvider path XML for in-app APK updates
      const xmlDir = path.join(platformRoot, 'app', 'src', 'main', 'res', 'xml');
      fs.mkdirSync(xmlDir, { recursive: true });
      fs.writeFileSync(
        path.join(xmlDir, 'cc_apk_paths.xml'),
        `<?xml version="1.0" encoding="utf-8"?>
<paths xmlns:android="http://schemas.android.com/apk/res/android">
  <external-files-path name="apk_downloads" path="Download/" />
</paths>
`,
        'utf8'
      );

      return modConfig;
    },
  ]);

  config = withAndroidManifest(config, (modConfig) => {
    const manifest = modConfig.modResults.manifest;
    const app = manifest.application && manifest.application[0];
    if (app) {
      app.$ = app.$ || {};
      app.$['android:allowBackup'] = 'false';
      app.provider = app.provider || [];
      const authority = '${applicationId}.ccapkprovider';
      const exists = app.provider.some(
        (p) => p.$ && p.$['android:authorities'] === authority
      );
      if (!exists) {
        app.provider.push({
          $: {
            'android:name': 'androidx.core.content.FileProvider',
            'android:authorities': authority,
            'android:exported': 'false',
            'android:grantUriPermissions': 'true',
          },
          'meta-data': [
            {
              $: {
                'android:name': 'android.support.FILE_PROVIDER_PATHS',
                'android:resource': '@xml/cc_apk_paths',
              },
            },
          ],
        });
      }

      app.service = app.service || [];
      const svcExists = app.service.some(
        (s) => s.$ && s.$['android:name'] === '.CCDownloadService'
      );
      if (!svcExists) {
        app.service.push({
          $: {
            'android:name': '.CCDownloadService',
            'android:foregroundServiceType': 'dataSync',
            'android:exported': 'false',
          },
        });
      }
    }
    return modConfig;
  });

  config = withMainApplication(config, (modConfig) => {
    let contents = modConfig.modResults.contents;
    if (!contents.includes('CCBrowserBridgePackage')) {
      if (contents.includes('return packages')) {
        contents = contents.replace(
          'return packages',
          'packages.add(CCBrowserBridgePackage())\n            return packages'
        );
      } else {
        throw new Error('Could not locate "return packages" inside MainApplication');
      }
      modConfig.modResults.contents = contents;
    }
    return modConfig;
  });

  return config;
};

module.exports = withNativeAdblock;
