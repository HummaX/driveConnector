package main

import (
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net"
	"net/http"
	"net/http/httputil"
	"net/url"
	"os"
	"os/signal"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"syscall"
	"time"
)

const (
	defaultListenAddr     = ":8090"
	defaultBackendURL     = "http://backend:8000"
	defaultStorageDir     = "/mnt/storage"
	defaultHLSRamDir      = "/mnt/hls-ram"
	defaultStreamBurst    = 4 * 1024 * 1024
	defaultCacheTTLVideo  = 15 * time.Second
	defaultCacheTTLMeta   = 30 * time.Second
	maxResolveCacheSize   = 4096
)

var (
	errUnsatisfiableRange = errors.New("unsatisfiable byte range")
	rangeHeaderRe         = regexp.MustCompile(`(?i)^bytes=(\d*)-(\d*)$`)
	hlsSegmentNameRe      = regexp.MustCompile(`^(?:init\.mp4|seg_\d{1,6}\.m4s)$`)
	safeIDRe              = regexp.MustCompile(`^[a-zA-Z0-9_-]{1,64}$`)
)

type streamerConfig struct {
	ListenAddr       string
	BackendURL       string
	JWTSecretKey     string
	StorageDir       string
	HLSRamDir        string
	DisableAuth      bool
	StreamBurstBytes int64
}

func loadConfig() streamerConfig {
	listen := strings.TrimSpace(os.Getenv("LISTEN_ADDR"))
	if listen == "" {
		listen = defaultListenAddr
	}
	backend := strings.TrimRight(strings.TrimSpace(os.Getenv("BACKEND_URL")), "/")
	if backend == "" {
		backend = defaultBackendURL
	}
	storage := strings.TrimSpace(os.Getenv("STORAGE_DIR"))
	if storage == "" {
		storage = defaultStorageDir
	}
	hlsDir := strings.TrimSpace(os.Getenv("HLS_RAM_DIR"))
	if hlsDir == "" {
		hlsDir = defaultHLSRamDir
	}
	disableAuth := strings.EqualFold(strings.TrimSpace(os.Getenv("DISABLE_AUTH")), "true")
	burst := int64(defaultStreamBurst)
	if rawBurst := strings.TrimSpace(os.Getenv("STREAM_BURST_BYTES")); rawBurst != "" {
		if parsed, err := strconv.ParseInt(rawBurst, 10, 64); err == nil && parsed > 0 {
			burst = parsed
		}
	}
	return streamerConfig{
		ListenAddr:       listen,
		BackendURL:       backend,
		JWTSecretKey:     os.Getenv("JWT_SECRET_KEY"),
		StorageDir:       storage,
		HLSRamDir:        hlsDir,
		DisableAuth:      disableAuth,
		StreamBurstBytes: burst,
	}
}

func computeInternalSecret(jwtSecret string) string {
	mac := hmac.New(sha256.New, []byte(jwtSecret))
	mac.Write([]byte("driveconnector:go-streamer:v1"))
	return hex.EncodeToString(mac.Sum(nil))
}

func mediaSigDigest(videoID, username, exp, scope string, jwtSecret string) string {
	msg := fmt.Sprintf("%s:%s:%s:%s", videoID, username, scope, exp)
	mac := hmac.New(sha256.New, []byte(jwtSecret))
	mac.Write([]byte(msg))
	return hex.EncodeToString(mac.Sum(nil))
}

func verifySignedMediaParams(videoID, username, exp, sig, scope, jwtSecret string, nowUnix int64) bool {
	if videoID == "" || username == "" || exp == "" || sig == "" || jwtSecret == "" {
		return false
	}
	expTS, err := strconv.ParseInt(exp, 10, 64)
	if err != nil || expTS < nowUnix {
		return false
	}
	expected := mediaSigDigest(videoID, username, strconv.FormatInt(expTS, 10), scope, jwtSecret)
	return hmac.Equal([]byte(expected), []byte(sig))
}

type jwtHeader struct {
	Alg string `json:"alg"`
}

type jwtClaims struct {
	Sub string `json:"sub"`
	SID string `json:"sid"`
	Typ string `json:"typ"`
	Exp int64  `json:"exp"`
}

func verifyHS256JWT(rawToken, jwtSecret string, nowUnix int64) (string, string, bool) {
	if rawToken == "" || jwtSecret == "" {
		return "", "", false
	}
	parts := strings.Split(rawToken, ".")
	if len(parts) != 3 {
		return "", "", false
	}
	headerBytes, err := base64.RawURLEncoding.DecodeString(parts[0])
	if err != nil {
		return "", "", false
	}
	var hdr jwtHeader
	if err := json.Unmarshal(headerBytes, &hdr); err != nil || hdr.Alg != "HS256" {
		return "", "", false
	}
	mac := hmac.New(sha256.New, []byte(jwtSecret))
	mac.Write([]byte(parts[0] + "." + parts[1]))
	expectedSig := mac.Sum(nil)
	gotSig, err := base64.RawURLEncoding.DecodeString(parts[2])
	if err != nil || !hmac.Equal(expectedSig, gotSig) {
		return "", "", false
	}
	payloadBytes, err := base64.RawURLEncoding.DecodeString(parts[1])
	if err != nil {
		return "", "", false
	}
	var claims jwtClaims
	if err := json.Unmarshal(payloadBytes, &claims); err != nil {
		return "", "", false
	}
	if claims.Typ == "refresh" || (claims.Typ != "" && claims.Typ != "access") || claims.Sub == "" {
		return "", "", false
	}
	if claims.Exp <= 0 || claims.Exp < nowUnix {
		return "", "", false
	}
	return claims.Sub, claims.SID, true
}

type requestAuth struct {
	Mode       string
	Username   string
	SID        string
	StatusCode int
	ErrDetail  string
}

func extractRequestAuth(r *http.Request, resourceID, scope, jwtSecret string, disableAuth bool, nowUnix int64) requestAuth {
	q := r.URL.Query()
	sig := strings.TrimSpace(q.Get("sig"))
	exp := strings.TrimSpace(q.Get("exp"))
	u := strings.TrimSpace(q.Get("u"))
	if sig != "" && exp != "" && u != "" {
		if verifySignedMediaParams(resourceID, u, exp, sig, scope, jwtSecret, nowUnix) {
			return requestAuth{Mode: "signed", Username: u}
		}
		return requestAuth{StatusCode: http.StatusUnauthorized, ErrDetail: "Invalid or expired signed media URL"}
	}

	rawToken := ""
	authHdr := strings.TrimSpace(r.Header.Get("Authorization"))
	if len(authHdr) > 7 && strings.EqualFold(authHdr[:7], "Bearer ") {
		rawToken = strings.TrimSpace(authHdr[7:])
	} else if t := strings.TrimSpace(q.Get("token")); t != "" {
		rawToken = t
	} else if c, err := r.Cookie("access_token"); err == nil && strings.TrimSpace(c.Value) != "" {
		rawToken = strings.TrimSpace(c.Value)
	}

	if rawToken != "" {
		sub, sid, ok := verifyHS256JWT(rawToken, jwtSecret, nowUnix)
		if !ok {
			return requestAuth{StatusCode: http.StatusUnauthorized, ErrDetail: "Invalid authentication credentials"}
		}
		return requestAuth{Mode: "jwt", Username: sub, SID: sid}
	}

	if disableAuth {
		return requestAuth{Mode: "anon"}
	}
	return requestAuth{StatusCode: http.StatusUnauthorized, ErrDetail: "Authentication required to stream or access media"}
}

func selectByteRange(header string, hasHeader bool, size int64, maxRange int64) (int64, int64, bool, error) {
	if size < 0 || maxRange <= 0 {
		return 0, 0, false, errors.New("invalid stream size or range limit")
	}
	if !hasHeader {
		return 0, 0, false, nil
	}
	if len(header) > 128 {
		return 0, 0, false, errUnsatisfiableRange
	}
	matches := rangeHeaderRe.FindStringSubmatch(strings.TrimSpace(header))
	if len(matches) != 3 || size == 0 {
		return 0, 0, false, errUnsatisfiableRange
	}
	first, last := matches[1], matches[2]
	if first == "" && last == "" {
		return 0, 0, false, errUnsatisfiableRange
	}
	if first == "" {
		suffix, err := strconv.ParseInt(last, 10, 64)
		if err != nil || suffix <= 0 {
			return 0, 0, false, errUnsatisfiableRange
		}
		bounded := suffix
		if bounded > maxRange {
			bounded = maxRange
		}
		start := size - bounded
		if start < 0 {
			start = 0
		}
		return start, size - 1, true, nil
	}
	start, err := strconv.ParseInt(first, 10, 64)
	if err != nil || start >= size {
		return 0, 0, false, errUnsatisfiableRange
	}
	end := size - 1
	if last != "" {
		parsedEnd, err := strconv.ParseInt(last, 10, 64)
		if err != nil {
			return 0, 0, false, errUnsatisfiableRange
		}
		if parsedEnd < end {
			end = parsedEnd
		}
	}
	if end < start {
		return 0, 0, false, errUnsatisfiableRange
	}
	if end > start+maxRange-1 {
		end = start + maxRange - 1
	}
	return start, end, true, nil
}

func safePathWithin(candidate, root string) (string, error) {
	if candidate == "" || root == "" {
		return "", errors.New("empty path")
	}
	absRoot, err := filepath.Abs(root)
	if err != nil {
		return "", err
	}
	if evalRoot, err := filepath.EvalSymlinks(absRoot); err == nil {
		absRoot = evalRoot
	}
	absCand, err := filepath.Abs(candidate)
	if err != nil {
		return "", err
	}
	evalCand, err := filepath.EvalSymlinks(absCand)
	if err != nil {
		return "", err
	}
	rel, err := filepath.Rel(absRoot, evalCand)
	if err != nil {
		return "", err
	}
	if rel == ".." || strings.HasPrefix(rel, ".."+string(filepath.Separator)) {
		return "", errors.New("path traversal outside boundary")
	}
	return evalCand, nil
}

func mediaMimeType(pathOrName string) string {
	switch strings.ToLower(filepath.Ext(pathOrName)) {
	case ".mp4":
		return "video/mp4"
	case ".mkv":
		return "video/x-matroska"
	case ".webm":
		return "video/webm"
	case ".mov":
		return "video/quicktime"
	case ".avi":
		return "video/x-msvideo"
	case ".m4v":
		return "video/x-m4v"
	case ".flv":
		return "video/x-flv"
	case ".ts":
		return "video/mp2t"
	case ".m4s":
		return "video/iso.segment"
	case ".m4a":
		return "audio/mp4"
	case ".aac":
		return "audio/aac"
	case ".mp3":
		return "audio/mpeg"
	case ".vtt":
		return "text/vtt; charset=utf-8"
	case ".srt":
		return "text/plain; charset=utf-8"
	case ".jpg", ".jpeg":
		return "image/jpeg"
	case ".png":
		return "image/png"
	case ".webp":
		return "image/webp"
	default:
		return "application/octet-stream"
	}
}

type resolveResult struct {
	Allowed            bool   `json:"allowed"`
	StatusCode         int    `json:"status_code"`
	Detail             string `json:"detail"`
	FallbackProxy      bool   `json:"fallback_proxy"`
	LocalPath          string `json:"local_path"`
	WebPPath           string `json:"webp_path"`
	MimeType           string `json:"mime_type"`
	ETag               string `json:"etag"`
	ContentDisposition string `json:"content_disposition"`
	SessionDir         string `json:"session_dir"`
}

type resolveCacheEntry struct {
	result    resolveResult
	expiresAt time.Time
}

type resolveCache struct {
	mu      sync.RWMutex
	entries map[string]resolveCacheEntry
}

func newResolveCache() *resolveCache {
	return &resolveCache{entries: make(map[string]resolveCacheEntry)}
}

func (c *resolveCache) get(key string, now time.Time) (resolveResult, bool) {
	c.mu.RLock()
	entry, ok := c.entries[key]
	c.mu.RUnlock()
	if !ok || now.After(entry.expiresAt) {
		return resolveResult{}, false
	}
	return entry.result, true
}

func (c *resolveCache) set(key string, res resolveResult, ttl time.Duration, now time.Time) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if len(c.entries) >= maxResolveCacheSize {
		c.entries = make(map[string]resolveCacheEntry)
	}
	c.entries[key] = resolveCacheEntry{
		result:    res,
		expiresAt: now.Add(ttl),
	}
}

type streamerMetrics struct {
	bytesServed      atomic.Int64
	directServes     atomic.Int64
	proxiedFallbacks atomic.Int64
	cacheHits        atomic.Int64
	activeStreams    atomic.Int64
}

type streamerServer struct {
	cfg            streamerConfig
	internalSecret string
	startedAt      time.Time
	httpClient     *http.Client
	proxy          *httputil.ReverseProxy
	cache          *resolveCache
	metrics        streamerMetrics
	nowFn          func() time.Time
}

func newStreamerServer(cfg streamerConfig) (*streamerServer, error) {
	targetURL, err := url.Parse(cfg.BackendURL)
	if err != nil {
		return nil, fmt.Errorf("invalid BACKEND_URL: %w", err)
	}
	dialer := &net.Dialer{Timeout: 5 * time.Second, KeepAlive: 30 * time.Second}
	rp := httputil.NewSingleHostReverseProxy(targetURL)
	rp.FlushInterval = -1
	rp.Transport = &http.Transport{
		DialContext:           dialer.DialContext,
		MaxIdleConns:          128,
		MaxIdleConnsPerHost:   64,
		IdleConnTimeout:       90 * time.Second,
		ResponseHeaderTimeout: 30 * time.Second,
	}
	rp.ErrorHandler = func(w http.ResponseWriter, r *http.Request, proxyErr error) {
		log.Printf("[go-streamer] backend proxy error (%s %s): %v", r.Method, r.URL.Path, proxyErr)
		writeJSONError(w, http.StatusBadGateway, "Upstream backend unavailable")
	}

	return &streamerServer{
		cfg:            cfg,
		internalSecret: computeInternalSecret(cfg.JWTSecretKey),
		startedAt:      time.Now(),
		httpClient: &http.Client{
			Timeout: 5 * time.Second,
			Transport: &http.Transport{
				DialContext:         dialer.DialContext,
				MaxIdleConns:        64,
				MaxIdleConnsPerHost: 32,
				IdleConnTimeout:     90 * time.Second,
			},
		},
		proxy: rp,
		cache: newResolveCache(),
		nowFn: time.Now,
	}, nil
}

func writeJSON(w http.ResponseWriter, statusCode int, payload any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(statusCode)
	_ = json.NewEncoder(w).Encode(payload)
}

func writeJSONError(w http.ResponseWriter, statusCode int, detail string) {
	writeJSON(w, statusCode, map[string]string{"detail": detail})
}

func (s *streamerServer) resolveResource(ctx context.Context, kind, id string, auth requestAuth, track int, asset string, ttl time.Duration) (resolveResult, error) {
	cacheKey := fmt.Sprintf("%s|%s|%s|%s|%s|%d|%s", kind, id, auth.Mode, auth.Username, auth.SID, track, asset)
	now := s.nowFn()
	if cached, ok := s.cache.get(cacheKey, now); ok {
		s.metrics.cacheHits.Add(1)
		return cached, nil
	}

	q := url.Values{}
	q.Set("kind", kind)
	q.Set("id", id)
	q.Set("username", auth.Username)
	q.Set("sid", auth.SID)
	q.Set("auth_mode", auth.Mode)
	if kind == "audio" {
		q.Set("track", strconv.Itoa(track))
	}
	if asset != "" {
		q.Set("asset", asset)
	}
	resolveURL := fmt.Sprintf("%s/internal/stream-resolve?%s", s.cfg.BackendURL, q.Encode())
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, resolveURL, nil)
	if err != nil {
		return resolveResult{}, err
	}
	req.Header.Set("X-Internal-Auth", s.internalSecret)

	resp, err := s.httpClient.Do(req)
	if err != nil {
		return resolveResult{}, err
	}
	defer resp.Body.Close()

	body, err := io.ReadAll(io.LimitReader(resp.Body, 256*1024))
	if err != nil {
		return resolveResult{}, err
	}
	if resp.StatusCode != http.StatusOK {
		return resolveResult{}, fmt.Errorf("resolver HTTP %d", resp.StatusCode)
	}
	var res resolveResult
	if err := json.Unmarshal(body, &res); err != nil {
		return resolveResult{}, err
	}
	if res.Allowed && ttl > 0 {
		cacheTTL := ttl
		if res.FallbackProxy && cacheTTL > 8*time.Second {
			cacheTTL = 8 * time.Second
		}
		s.cache.set(cacheKey, res, cacheTTL, now)
	}
	return res, nil
}

func (s *streamerServer) serveRangeFile(w http.ResponseWriter, r *http.Request, filePath, mimeType, etag, cacheControl, contentDisposition string, fullRange bool) {
	f, err := os.Open(filePath)
	if err != nil {
		writeJSONError(w, http.StatusNotFound, "Media file not found")
		return
	}
	defer f.Close()

	stat, err := f.Stat()
	if err != nil || stat.IsDir() {
		writeJSONError(w, http.StatusNotFound, "Media file not found")
		return
	}
	size := stat.Size()
	if mimeType == "" {
		mimeType = mediaMimeType(filePath)
	}

	w.Header().Set("Content-Type", mimeType)
	w.Header().Set("Accept-Ranges", "bytes")
	w.Header().Set("Cache-Control", cacheControl)
	if etag != "" {
		w.Header().Set("ETag", etag)
	}
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Header().Set("X-Served-By", "go-streamer")
	if contentDisposition != "" {
		w.Header().Set("Content-Disposition", contentDisposition)
	}

	if r.Method == http.MethodHead {
		s.metrics.directServes.Add(1)
		w.Header().Set("Content-Length", strconv.FormatInt(size, 10))
		w.WriteHeader(http.StatusOK)
		return
	}

	_, hasRangeHeader := r.Header["Range"]
	if size == 0 {
		if hasRangeHeader {
			w.Header().Set("Content-Range", "bytes */0")
			w.WriteHeader(http.StatusRequestedRangeNotSatisfiable)
			return
		}
		s.metrics.directServes.Add(1)
		w.Header().Set("Content-Length", "0")
		w.WriteHeader(http.StatusOK)
		return
	}

	burstCap := s.cfg.StreamBurstBytes
	if fullRange {
		burstCap = size
	}
	start, end, isPartial, err := selectByteRange(r.Header.Get("Range"), hasRangeHeader, size, burstCap)
	if err != nil {
		w.Header().Set("Content-Range", fmt.Sprintf("bytes */%d", size))
		w.WriteHeader(http.StatusRequestedRangeNotSatisfiable)
		return
	}

	s.metrics.directServes.Add(1)
	s.metrics.activeStreams.Add(1)
	defer s.metrics.activeStreams.Add(-1)

	if !isPartial {
		w.Header().Set("Content-Length", strconv.FormatInt(size, 10))
		w.WriteHeader(http.StatusOK)
		n, _ := io.Copy(w, io.LimitReader(f, size))
		s.metrics.bytesServed.Add(n)
		return
	}

	if _, err := f.Seek(start, io.SeekStart); err != nil {
		writeJSONError(w, http.StatusInternalServerError, "Failed to seek media file")
		return
	}
	contentLen := end - start + 1
	w.Header().Set("Content-Range", fmt.Sprintf("bytes %d-%d/%d", start, end, size))
	w.Header().Set("Content-Length", strconv.FormatInt(contentLen, 10))
	w.WriteHeader(http.StatusPartialContent)
	n, _ := io.Copy(w, io.LimitReader(f, contentLen))
	s.metrics.bytesServed.Add(n)
}

func (s *streamerServer) serveAssetFile(w http.ResponseWriter, r *http.Request, filePath, cacheControl, varyHeader string) {
	f, err := os.Open(filePath)
	if err != nil {
		writeJSONError(w, http.StatusNotFound, "Asset not found")
		return
	}
	defer f.Close()

	stat, err := f.Stat()
	if err != nil || stat.IsDir() {
		writeJSONError(w, http.StatusNotFound, "Asset not found")
		return
	}

	w.Header().Set("Content-Type", mediaMimeType(filePath))
	w.Header().Set("Cache-Control", cacheControl)
	if varyHeader != "" {
		w.Header().Set("Vary", varyHeader)
	}
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Header().Set("X-Served-By", "go-streamer")

	s.metrics.directServes.Add(1)
	if r.Method != http.MethodHead {
		s.metrics.bytesServed.Add(stat.Size())
	}
	http.ServeContent(w, r, stat.Name(), stat.ModTime(), f)
}

func (s *streamerServer) fallbackProxy(w http.ResponseWriter, r *http.Request) {
	s.metrics.proxiedFallbacks.Add(1)
	s.proxy.ServeHTTP(w, r)
}

func (s *streamerServer) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	path := r.URL.Path

	if strings.HasPrefix(path, "/internal/") || path == "/internal" || path == "/api/metrics" {
		writeJSONError(w, http.StatusNotFound, "Not found")
		return
	}

	if path == "/healthz" {
		if r.Method != http.MethodGet && r.Method != http.MethodHead {
			writeJSONError(w, http.StatusMethodNotAllowed, "Method not allowed")
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{
			"status":            "connected",
			"engine":            "go-streamer",
			"uptime_seconds":    int64(time.Since(s.startedAt).Seconds()),
			"bytes_served":      s.metrics.bytesServed.Load(),
			"direct_serves":     s.metrics.directServes.Load(),
			"proxied_fallbacks": s.metrics.proxiedFallbacks.Load(),
			"cache_hits":        s.metrics.cacheHits.Load(),
			"active_streams":    s.metrics.activeStreams.Load(),
		})
		return
	}

	if r.Method != http.MethodGet && r.Method != http.MethodHead {
		s.proxy.ServeHTTP(w, r)
		return
	}

	// 1. Video Range stream: /api/media/{video_id}/stream
	if strings.HasPrefix(path, "/api/media/") && strings.HasSuffix(path, "/stream") {
		inner := strings.TrimSuffix(strings.TrimPrefix(path, "/api/media/"), "/stream")
		if safeIDRe.MatchString(inner) {
			s.handleVideoStream(w, r, inner)
			return
		}
	}

	// 2. Extracted multi-track audio: /api/media/{video_id}/audio/{track}
	if strings.HasPrefix(path, "/api/media/") {
		rest := strings.TrimPrefix(path, "/api/media/")
		if parts := strings.Split(rest, "/"); len(parts) == 3 && parts[1] == "audio" && safeIDRe.MatchString(parts[0]) {
			if trackIdx, err := strconv.Atoi(parts[2]); err == nil && trackIdx >= 0 {
				s.handleAudioStream(w, r, parts[0], trackIdx)
				return
			}
		}
	}

	// 3. RAM-backed HLS segments: /api/hls/{session_id}/{filename}
	if strings.HasPrefix(path, "/api/hls/") {
		rest := strings.TrimPrefix(path, "/api/hls/")
		if parts := strings.Split(rest, "/"); len(parts) == 2 && safeIDRe.MatchString(parts[0]) {
			if parts[1] == "playlist.m3u8" {
				// Let FastAPI touch the session & rewrite signed playlist URLs
				s.fallbackProxy(w, r)
				return
			}
			if hlsSegmentNameRe.MatchString(parts[1]) {
				s.handleHLSSegment(w, r, parts[0], parts[1])
				return
			}
		}
	}

	// 4. Protected metadata assets: /metadata/{video_id}/{asset...}
	if strings.HasPrefix(path, "/metadata/") {
		rest := strings.TrimPrefix(path, "/metadata/")
		if idx := strings.IndexByte(rest, '/'); idx > 0 && idx < len(rest)-1 {
			videoID := rest[:idx]
			assetPath := rest[idx+1:]
			if safeIDRe.MatchString(videoID) {
				s.handleMetadataAsset(w, r, videoID, assetPath)
				return
			}
		}
	}

	s.proxy.ServeHTTP(w, r)
}

func (s *streamerServer) handleVideoStream(w http.ResponseWriter, r *http.Request, videoID string) {
	auth := extractRequestAuth(r, videoID, "media", s.cfg.JWTSecretKey, s.cfg.DisableAuth, s.nowFn().Unix())
	if auth.ErrDetail != "" {
		writeJSONError(w, auth.StatusCode, auth.ErrDetail)
		return
	}
	res, err := s.resolveResource(r.Context(), "video", videoID, auth, 0, "", defaultCacheTTLVideo)
	if err != nil {
		s.fallbackProxy(w, r)
		return
	}
	if !res.Allowed {
		code := res.StatusCode
		if code == 0 {
			code = http.StatusNotFound
		}
		writeJSONError(w, code, res.Detail)
		return
	}
	if res.FallbackProxy || res.LocalPath == "" {
		s.fallbackProxy(w, r)
		return
	}
	safePath, err := safePathWithin(res.LocalPath, s.cfg.StorageDir)
	if err != nil {
		s.fallbackProxy(w, r)
		return
	}
	download := strings.EqualFold(r.URL.Query().Get("download"), "true") || r.URL.Query().Get("download") == "1"
	cacheControl := "private, max-age=3600"
	disposition := ""
	if download {
		cacheControl = "no-store"
		disposition = res.ContentDisposition
	}
	s.serveRangeFile(w, r, safePath, res.MimeType, res.ETag, cacheControl, disposition, download)
}

func (s *streamerServer) handleAudioStream(w http.ResponseWriter, r *http.Request, videoID string, trackIdx int) {
	auth := extractRequestAuth(r, videoID, "media", s.cfg.JWTSecretKey, s.cfg.DisableAuth, s.nowFn().Unix())
	if auth.ErrDetail != "" {
		writeJSONError(w, auth.StatusCode, auth.ErrDetail)
		return
	}
	res, err := s.resolveResource(r.Context(), "audio", videoID, auth, trackIdx, "", defaultCacheTTLVideo)
	if err != nil || !res.Allowed {
		if res.StatusCode != 0 && !res.Allowed {
			writeJSONError(w, res.StatusCode, res.Detail)
			return
		}
		s.fallbackProxy(w, r)
		return
	}
	if res.FallbackProxy || res.LocalPath == "" {
		s.fallbackProxy(w, r)
		return
	}
	safePath, err := safePathWithin(res.LocalPath, s.cfg.StorageDir)
	if err != nil {
		s.fallbackProxy(w, r)
		return
	}
	s.serveRangeFile(w, r, safePath, res.MimeType, res.ETag, "private, max-age=86400", "", false)
}

func (s *streamerServer) handleHLSSegment(w http.ResponseWriter, r *http.Request, sessionID, filename string) {
	auth := extractRequestAuth(r, sessionID, "hls", s.cfg.JWTSecretKey, s.cfg.DisableAuth, s.nowFn().Unix())
	if auth.ErrDetail != "" {
		writeJSONError(w, auth.StatusCode, auth.ErrDetail)
		return
	}
	res, err := s.resolveResource(r.Context(), "hls", sessionID, auth, 0, "", defaultCacheTTLVideo)
	if err != nil {
		s.fallbackProxy(w, r)
		return
	}
	if !res.Allowed {
		code := res.StatusCode
		if code == 0 {
			code = http.StatusNotFound
		}
		writeJSONError(w, code, res.Detail)
		return
	}
	if res.SessionDir == "" {
		s.fallbackProxy(w, r)
		return
	}
	safeSegPath, err := safePathWithin(filepath.Join(res.SessionDir, filename), s.cfg.HLSRamDir)
	if err != nil {
		writeJSONError(w, http.StatusNotFound, "HLS segment not found.")
		return
	}
	s.serveAssetFile(w, r, safeSegPath, "private, max-age=60", "")
}

func (s *streamerServer) handleMetadataAsset(w http.ResponseWriter, r *http.Request, videoID, assetPath string) {
	auth := extractRequestAuth(r, videoID, "media", s.cfg.JWTSecretKey, s.cfg.DisableAuth, s.nowFn().Unix())
	if auth.ErrDetail != "" {
		writeJSONError(w, auth.StatusCode, auth.ErrDetail)
		return
	}
	res, err := s.resolveResource(r.Context(), "metadata", videoID, auth, 0, assetPath, defaultCacheTTLMeta)
	if err != nil {
		s.fallbackProxy(w, r)
		return
	}
	if !res.Allowed {
		code := res.StatusCode
		if code == 0 {
			code = http.StatusNotFound
		}
		writeJSONError(w, code, res.Detail)
		return
	}
	if res.FallbackProxy || res.LocalPath == "" {
		s.fallbackProxy(w, r)
		return
	}
	chosen := res.LocalPath
	if assetPath == "poster.jpg" && res.WebPPath != "" && strings.Contains(strings.ToLower(r.Header.Get("Accept")), "image/webp") {
		chosen = res.WebPPath
	}
	safePath, err := safePathWithin(chosen, s.cfg.StorageDir)
	if err != nil {
		writeJSONError(w, http.StatusNotFound, "Metadata asset not found")
		return
	}
	s.serveAssetFile(w, r, safePath, "private, max-age=86400", "Accept")
}

func main() {
	cfg := loadConfig()
	srvHandler, err := newStreamerServer(cfg)
	if err != nil {
		log.Fatalf("[go-streamer] startup failed: %v", err)
	}

	httpServer := &http.Server{
		Addr:              cfg.ListenAddr,
		Handler:           srvHandler,
		ReadHeaderTimeout: 10 * time.Second,
		IdleTimeout:       120 * time.Second,
	}

	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stop()

	go func() {
		log.Printf("[go-streamer] listening on %s -> backend=%s storage=%s hls=%s",
			cfg.ListenAddr, cfg.BackendURL, cfg.StorageDir, cfg.HLSRamDir)
		if err := httpServer.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
			log.Fatalf("[go-streamer] server error: %v", err)
		}
	}()

	<-ctx.Done()
	shutdownCtx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	_ = httpServer.Shutdown(shutdownCtx)
	log.Printf("[go-streamer] shutdown complete")
}
