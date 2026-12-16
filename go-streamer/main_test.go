package main

import (
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func makeTestHS256JWT(sub, sid, typ string, exp int64, secret string) string {
	hdr := base64.RawURLEncoding.EncodeToString([]byte(`{"alg":"HS256","typ":"JWT"}`))
	payloadMap := map[string]any{"sub": sub, "sid": sid, "exp": exp}
	if typ != "" {
		payloadMap["typ"] = typ
	}
	payloadBytes, _ := json.Marshal(payloadMap)
	payload := base64.RawURLEncoding.EncodeToString(payloadBytes)
	signingInput := hdr + "." + payload
	mac := hmac.New(sha256.New, []byte(secret))
	mac.Write([]byte(signingInput))
	sig := base64.RawURLEncoding.EncodeToString(mac.Sum(nil))
	return signingInput + "." + sig
}

func TestHMACAndJWTParity(t *testing.T) {
	secret := "test-secret-key-at-least-32-chars"
	now := int64(1797500000)
	exp := "1797500900"
	sig := mediaSigDigest("vid-123", "alice", exp, "media", secret)

	if !verifySignedMediaParams("vid-123", "alice", exp, sig, "media", secret, now) {
		t.Fatal("expected valid signed media params to verify")
	}
	if verifySignedMediaParams("vid-999", "alice", exp, sig, "media", secret, now) {
		t.Fatal("expected mismatched video_id to fail")
	}
	if verifySignedMediaParams("vid-123", "alice", exp, sig, "hls", secret, now) {
		t.Fatal("expected mismatched scope to fail")
	}
	if verifySignedMediaParams("vid-123", "alice", exp, sig, "media", secret, now+1000) {
		t.Fatal("expected expired signed media params to fail")
	}

	tok := makeTestHS256JWT("alice", "sess-1", "", now+3600, secret)
	sub, sid, ok := verifyHS256JWT(tok, secret, now)
	if !ok || sub != "alice" || sid != "sess-1" {
		t.Fatalf("unexpected JWT result: ok=%v sub=%q sid=%q", ok, sub, sid)
	}
	refreshTok := makeTestHS256JWT("alice", "sess-1", "refresh", now+3600, secret)
	if _, _, ok := verifyHS256JWT(refreshTok, secret, now); ok {
		t.Fatal("expected refresh token to be rejected")
	}
	expiredTok := makeTestHS256JWT("alice", "sess-1", "", now-10, secret)
	if _, _, ok := verifyHS256JWT(expiredTok, secret, now); ok {
		t.Fatal("expected expired JWT to be rejected")
	}
}

func TestSelectByteRangeAndSafePath(t *testing.T) {
	start, end, partial, err := selectByteRange("", false, 100, 16)
	if err != nil || partial || start != 0 || end != 0 {
		t.Fatalf("expected full non-range response, got %d-%d partial=%v err=%v", start, end, partial, err)
	}
	start, end, partial, err = selectByteRange("bytes=10-", true, 100, 16)
	if err != nil || !partial || start != 10 || end != 25 {
		t.Fatalf("expected capped open range 10-25, got %d-%d err=%v", start, end, err)
	}
	start, end, partial, err = selectByteRange("bytes=-20", true, 100, 16)
	if err != nil || !partial || start != 84 || end != 99 {
		t.Fatalf("expected suffix cap 84-99, got %d-%d err=%v", start, end, err)
	}
	if _, _, _, err := selectByteRange("bytes=200-300", true, 100, 16); err == nil {
		t.Fatal("expected out-of-bounds range error")
	}

	root := t.TempDir()
	outside := t.TempDir()
	insideFile := filepath.Join(root, "ok.mp4")
	outsideFile := filepath.Join(outside, "secret.mp4")
	_ = os.WriteFile(insideFile, []byte("ok"), 0600)
	_ = os.WriteFile(outsideFile, []byte("secret"), 0600)

	if _, err := safePathWithin(insideFile, root); err != nil {
		t.Fatalf("expected insideFile to pass, got %v", err)
	}
	if _, err := safePathWithin(outsideFile, root); err == nil {
		t.Fatal("expected outsideFile traversal to be blocked")
	}
}

func TestGoStreamerHandlersEndToEnd(t *testing.T) {
	secret := "test-secret-key-at-least-32-chars"
	expectedInternal := computeInternalSecret(secret)
	storageRoot := t.TempDir()
	hlsRoot := t.TempDir()

	videoPath := filepath.Join(storageRoot, "videos", "vid1.mp4")
	_ = os.MkdirAll(filepath.Dir(videoPath), 0755)
	_ = os.WriteFile(videoPath, []byte("0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ"), 0644)

	metaDir := filepath.Join(storageRoot, "metadata", "vid1")
	_ = os.MkdirAll(metaDir, 0755)
	_ = os.WriteFile(filepath.Join(metaDir, "poster.jpg"), []byte("JPEGDATA"), 0644)
	_ = os.WriteFile(filepath.Join(metaDir, "poster.webp"), []byte("WEBPDATA"), 0644)

	hlsDir := filepath.Join(hlsRoot, "sess123")
	_ = os.MkdirAll(hlsDir, 0755)
	_ = os.WriteFile(filepath.Join(hlsDir, "seg_0000.m4s"), []byte("M4SSEGMENTBYTES"), 0644)

	proxyHits := 0
	mockBackend := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/internal/stream-resolve" {
			if r.Header.Get("X-Internal-Auth") != expectedInternal {
				w.WriteHeader(http.StatusForbidden)
				return
			}
			kind := r.URL.Query().Get("kind")
			id := r.URL.Query().Get("id")
			switch kind {
			case "video":
				if id == "vid1" {
					_ = json.NewEncoder(w).Encode(resolveResult{
						Allowed:            true,
						LocalPath:          videoPath,
						MimeType:           "video/mp4",
						ETag:               `"vid1-36"`,
						ContentDisposition: `attachment; filename="vid1.mp4"`,
					})
					return
				}
				if id == "cloud1" {
					_ = json.NewEncoder(w).Encode(resolveResult{Allowed: true, FallbackProxy: true})
					return
				}
			case "metadata":
				_ = json.NewEncoder(w).Encode(resolveResult{
					Allowed:   true,
					LocalPath: filepath.Join(metaDir, "poster.jpg"),
					WebPPath:  filepath.Join(metaDir, "poster.webp"),
				})
				return
			case "hls":
				_ = json.NewEncoder(w).Encode(resolveResult{
					Allowed:    true,
					SessionDir: hlsDir,
				})
				return
			}
			_ = json.NewEncoder(w).Encode(resolveResult{Allowed: false, StatusCode: 404, Detail: "Not found"})
			return
		}
		proxyHits++
		w.Header().Set("X-Upstream", "fastapi")
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write([]byte("PROXIED:" + r.URL.Path))
	}))
	defer mockBackend.Close()

	srv, err := newStreamerServer(streamerConfig{
		BackendURL:       mockBackend.URL,
		JWTSecretKey:     secret,
		StorageDir:       storageRoot,
		HLSRamDir:        hlsRoot,
		DisableAuth:      false,
		StreamBurstBytes: 10,
	})
	if err != nil {
		t.Fatalf("newStreamerServer failed: %v", err)
	}
	fixedNow := time.Unix(1797500000, 0)
	srv.nowFn = func() time.Time { return fixedNow }

	exp := fmt.Sprintf("%d", fixedNow.Unix()+300)
	sigVid1 := mediaSigDigest("vid1", "alice", exp, "media", secret)
	sigCloud := mediaSigDigest("cloud1", "alice", exp, "media", secret)
	sigHLS := mediaSigDigest("sess123", "alice", exp, "hls", secret)

	// 1. Unauthenticated stream request rejected
	recUnauth := httptest.NewRecorder()
	srv.ServeHTTP(recUnauth, httptest.NewRequest(http.MethodGet, "/api/media/vid1/stream", nil))
	if recUnauth.Code != http.StatusUnauthorized {
		t.Fatalf("expected 401 for unauth request, got %d", recUnauth.Code)
	}

	// 2. Local Range 206 stream served directly by Go with 10-byte cap
	reqRange := httptest.NewRequest(http.MethodGet, fmt.Sprintf("/api/media/vid1/stream?u=alice&exp=%s&sig=%s", exp, sigVid1), nil)
	reqRange.Header.Set("Range", "bytes=5-")
	recRange := httptest.NewRecorder()
	srv.ServeHTTP(recRange, reqRange)
	if recRange.Code != http.StatusPartialContent {
		t.Fatalf("expected 206, got %d (%s)", recRange.Code, recRange.Body.String())
	}
	if recRange.Header().Get("X-Served-By") != "go-streamer" {
		t.Fatalf("expected X-Served-By=go-streamer, got %q", recRange.Header().Get("X-Served-By"))
	}
	if recRange.Body.String() != "56789ABCDE" {
		t.Fatalf("unexpected ranged body: %q", recRange.Body.String())
	}
	if recRange.Header().Get("Content-Range") != "bytes 5-14/36" {
		t.Fatalf("unexpected Content-Range: %q", recRange.Header().Get("Content-Range"))
	}

	// 3. Download flag attaches Content-Disposition + no-store
	reqDl := httptest.NewRequest(http.MethodGet, fmt.Sprintf("/api/media/vid1/stream?download=1&u=alice&exp=%s&sig=%s", exp, sigVid1), nil)
	recDl := httptest.NewRecorder()
	srv.ServeHTTP(recDl, reqDl)
	if recDl.Code != http.StatusOK || !strings.Contains(recDl.Header().Get("Content-Disposition"), "attachment;") {
		t.Fatalf("expected download disposition, got code=%d disp=%q", recDl.Code, recDl.Header().Get("Content-Disposition"))
	}

	// 4. Cloud-only video transparently falls back to FastAPI proxy
	reqCloud := httptest.NewRequest(http.MethodGet, fmt.Sprintf("/api/media/cloud1/stream?u=alice&exp=%s&sig=%s", exp, sigCloud), nil)
	recCloud := httptest.NewRecorder()
	srv.ServeHTTP(recCloud, reqCloud)
	if recCloud.Header().Get("X-Upstream") != "fastapi" || !strings.Contains(recCloud.Body.String(), "PROXIED:/api/media/cloud1/stream") {
		t.Fatalf("expected proxy fallback for cloud1, got %d %q", recCloud.Code, recCloud.Body.String())
	}

	// 5. Metadata poster negotiates WebP when Accept includes image/webp
	reqPoster := httptest.NewRequest(http.MethodGet, fmt.Sprintf("/metadata/vid1/poster.jpg?u=alice&exp=%s&sig=%s", exp, sigVid1), nil)
	reqPoster.Header.Set("Accept", "image/webp,image/png,*/*")
	recPoster := httptest.NewRecorder()
	srv.ServeHTTP(recPoster, reqPoster)
	if recPoster.Code != http.StatusOK || recPoster.Body.String() != "WEBPDATA" || recPoster.Header().Get("Content-Type") != "image/webp" {
		t.Fatalf("expected WebP poster negotiation, got code=%d type=%q body=%q", recPoster.Code, recPoster.Header().Get("Content-Type"), recPoster.Body.String())
	}

	// 6. HLS segment served directly from RAM, playlist.m3u8 proxied to FastAPI
	reqSeg := httptest.NewRequest(http.MethodGet, fmt.Sprintf("/api/hls/sess123/seg_0000.m4s?u=alice&exp=%s&sig=%s", exp, sigHLS), nil)
	recSeg := httptest.NewRecorder()
	srv.ServeHTTP(recSeg, reqSeg)
	if recSeg.Code != http.StatusOK || recSeg.Body.String() != "M4SSEGMENTBYTES" || recSeg.Header().Get("X-Served-By") != "go-streamer" {
		t.Fatalf("expected direct HLS segment, got code=%d body=%q", recSeg.Code, recSeg.Body.String())
	}

	reqPl := httptest.NewRequest(http.MethodGet, fmt.Sprintf("/api/hls/sess123/playlist.m3u8?u=alice&exp=%s&sig=%s", exp, sigHLS), nil)
	recPl := httptest.NewRecorder()
	srv.ServeHTTP(recPl, reqPl)
	if recPl.Header().Get("X-Upstream") != "fastapi" {
		t.Fatal("expected playlist.m3u8 to proxy to FastAPI")
	}

	// 7. Health endpoint reports connected + counters
	recHealth := httptest.NewRecorder()
	srv.ServeHTTP(recHealth, httptest.NewRequest(http.MethodGet, "/healthz", nil))
	if recHealth.Code != http.StatusOK || !strings.Contains(recHealth.Body.String(), `"engine":"go-streamer"`) {
		t.Fatalf("unexpected /healthz output: %d %s", recHealth.Code, recHealth.Body.String())
	}
	if proxyHits < 2 {
		t.Fatalf("expected at least 2 proxied fallbacks, got %d", proxyHits)
	}
}
