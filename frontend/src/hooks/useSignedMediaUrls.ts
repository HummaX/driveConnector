import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../api/client';

interface CachedSignedUrls {
  streamUrl: string;
  posterUrl: string | null;
  expiresAt: number;
}

export interface SignedUrlEntry {
  streamUrl?: string;
  posterUrl?: string | null;
  loading: boolean;
  failed: boolean;
}

const EXPIRY_MARGIN_MS = 60_000;
const signedUrlCache = new Map<string, CachedSignedUrls>();
const inFlightRequests = new Map<string, Promise<CachedSignedUrls>>();

export function clearSignedMediaUrlCache(): void {
  signedUrlCache.clear();
  inFlightRequests.clear();
}

export function invalidateSignedMediaUrl(videoId: string): void {
  if (!videoId) return;
  signedUrlCache.delete(videoId);
}

export function getCachedSignedMediaUrl(videoId: string): CachedSignedUrls | null {
  if (!videoId) return null;
  const cached = signedUrlCache.get(videoId);
  if (!cached) return null;
  if (Date.now() >= cached.expiresAt) {
    signedUrlCache.delete(videoId);
    return null;
  }
  return cached;
}

if (typeof window !== 'undefined') {
  window.addEventListener('dc-unauthorized', clearSignedMediaUrlCache);
}

async function resolveSignedUrlsForVideo(videoId: string, forceRefresh = false): Promise<CachedSignedUrls> {
  if (!forceRefresh) {
    const existing = getCachedSignedMediaUrl(videoId);
    if (existing) return existing;
  } else {
    invalidateSignedMediaUrl(videoId);
  }

  const inflight = !forceRefresh ? inFlightRequests.get(videoId) : undefined;
  if (inflight) return inflight;

  const promise = api
    .getSignedMediaUrls(videoId)
    .then((res) => {
      const ttlMs = Math.max(30_000, Number(res.expires_in || 900) * 1000 - EXPIRY_MARGIN_MS);
      const entry: CachedSignedUrls = {
        streamUrl: res.stream_url || api.getStreamUrl(videoId),
        posterUrl: res.poster_url || null,
        expiresAt: Date.now() + ttlMs,
      };
      signedUrlCache.set(videoId, entry);
      return entry;
    })
    .finally(() => {
      if (inFlightRequests.get(videoId) === promise) {
        inFlightRequests.delete(videoId);
      }
    });

  inFlightRequests.set(videoId, promise);
  return promise;
}

export function useSignedMediaUrls(videoIds: string[]): {
  urls: Record<string, SignedUrlEntry>;
  refreshUrl: (videoId: string) => void;
} {
  const uniqueIds = useMemo(() => {
    const out: string[] = [];
    const seen = new Set<string>();
    for (const raw of videoIds) {
      const id = (raw || '').trim();
      if (!id || seen.has(id)) continue;
      seen.add(id);
      out.push(id);
    }
    return out;
  }, [videoIds.join('|')]);

  const [urls, setUrls] = useState<Record<string, SignedUrlEntry>>(() => {
    const init: Record<string, SignedUrlEntry> = {};
    uniqueIds.forEach((id) => {
      const cached = getCachedSignedMediaUrl(id);
      init[id] = cached
        ? { streamUrl: cached.streamUrl, posterUrl: cached.posterUrl, loading: false, failed: false }
        : { loading: true, failed: false };
    });
    return init;
  });

  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (uniqueIds.length === 0) return;

    setUrls((prev) => {
      const next: Record<string, SignedUrlEntry> = { ...prev };
      uniqueIds.forEach((id) => {
        const cached = getCachedSignedMediaUrl(id);
        if (cached) {
          next[id] = {
            streamUrl: cached.streamUrl,
            posterUrl: cached.posterUrl,
            loading: false,
            failed: false,
          };
        } else if (!next[id]) {
          next[id] = { loading: true, failed: false };
        }
      });
      return next;
    });

    let cancelled = false;
    uniqueIds.forEach((id) => {
      if (getCachedSignedMediaUrl(id)) return;
      resolveSignedUrlsForVideo(id)
        .then((entry) => {
          if (cancelled || !mountedRef.current) return;
          setUrls((prev) => ({
            ...prev,
            [id]: {
              streamUrl: entry.streamUrl,
              posterUrl: entry.posterUrl,
              loading: false,
              failed: false,
            },
          }));
        })
        .catch(() => {
          if (cancelled || !mountedRef.current) return;
          setUrls((prev) => ({
            ...prev,
            [id]: {
              streamUrl: api.getStreamUrl(id),
              posterUrl: prev[id]?.posterUrl || null,
              loading: false,
              failed: true,
            },
          }));
        });
    });

    return () => {
      cancelled = true;
    };
  }, [uniqueIds]);

  const refreshUrl = useCallback((videoId: string) => {
    const id = (videoId || '').trim();
    if (!id) return;
    setUrls((prev) => ({
      ...prev,
      [id]: { ...prev[id], loading: true, failed: false },
    }));
    resolveSignedUrlsForVideo(id, true)
      .then((entry) => {
        if (!mountedRef.current) return;
        setUrls((prev) => ({
          ...prev,
          [id]: {
            streamUrl: entry.streamUrl,
            posterUrl: entry.posterUrl,
            loading: false,
            failed: false,
          },
        }));
      })
      .catch(() => {
        if (!mountedRef.current) return;
        setUrls((prev) => ({
          ...prev,
          [id]: {
            streamUrl: api.getStreamUrl(id),
            posterUrl: prev[id]?.posterUrl || null,
            loading: false,
            failed: true,
          },
        }));
      });
  }, []);

  return { urls, refreshUrl };
}
