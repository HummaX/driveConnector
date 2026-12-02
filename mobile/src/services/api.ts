import {
  CatalogItem,
  CatalogStream,
  MetadataCandidate,
  SignedMediaUrls,
  TransferItem,
  VideoItem,
} from '../types';
import { getServerUrl } from './serverConfig';

let _clientId = `mobile-${Math.random().toString(16).slice(2, 10)}`;

async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  const base = getServerUrl().replace(/\/+$/, '');
  const url = `${base}${path.startsWith('/') ? '' : '/'}${path}`;
  const headers: Record<string, string> = {
    Accept: 'application/json',
    'X-Client-Id': _clientId,
    ...(options.headers as Record<string, string> | undefined),
  };
  if (options.body && !headers['Content-Type']) {
    headers['Content-Type'] = 'application/json';
  }
  const resp = await fetch(url, { ...options, headers });
  if (!resp.ok) {
    let detail = `HTTP ${resp.status}`;
    try {
      const data = await resp.json();
      if (data && typeof data.detail === 'string') detail = data.detail;
    } catch {
      // non-json error
    }
    throw new Error(detail);
  }
  if (resp.status === 204) return {} as T;
  return (await resp.json()) as T;
}

export const api = {
  async listMedia(params: { page?: number; limit?: number; status?: string; search?: string } = {}): Promise<{
    items: VideoItem[];
    page: number;
    total: number;
    total_pages: number;
  }> {
    const qs = new URLSearchParams();
    if (params.page) qs.set('page', String(params.page));
    if (params.limit) qs.set('limit', String(params.limit));
    if (params.status) qs.set('status', params.status);
    if (params.search?.trim()) qs.set('search', params.search.trim());
    const q = qs.toString();
    return request(`/api/media${q ? `?${q}` : ''}`);
  },

  async setMediaFlags(videoId: string, flags: { is_favorite?: boolean }): Promise<VideoItem> {
    return request(`/api/media/${encodeURIComponent(videoId)}/flags`, {
      method: 'POST',
      body: JSON.stringify(flags),
    });
  },

  async deleteMedia(videoId: string): Promise<void> {
    await request(`/api/media/${encodeURIComponent(videoId)}`, { method: 'DELETE' });
  },

  async enrichLibrary(): Promise<{ checked: number; enriched: number }> {
    return request('/api/media/enrich-library', { method: 'POST' });
  },

  async searchMetadataCandidates(
    videoId: string,
    opts: { q: string; mediaType?: 'movie' | 'series' }
  ): Promise<MetadataCandidate[]> {
    const qs = new URLSearchParams({ q: opts.q.trim() });
    if (opts.mediaType) qs.set('media_type', opts.mediaType);
    const res = await request<{ candidates: MetadataCandidate[] }>(
      `/api/media/${encodeURIComponent(videoId)}/metadata-search?${qs.toString()}`
    );
    return res.candidates || [];
  },

  async enrichVideo(videoId: string, payload: Record<string, unknown>): Promise<VideoItem> {
    return request(`/api/media/${encodeURIComponent(videoId)}/metadata-enrich`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  async saveProgress(
    videoId: string,
    payload: { positionSeconds: number; durationSeconds?: number | null }
  ): Promise<void> {
    await request(`/api/media/${encodeURIComponent(videoId)}/progress`, {
      method: 'POST',
      body: JSON.stringify({
        position_seconds: Math.max(0, Math.floor(payload.positionSeconds)),
        duration_seconds: payload.durationSeconds || undefined,
      }),
    });
  },

  async ingestUrl(url: string, title?: string): Promise<{ status: string; video?: VideoItem }> {
    return request('/api/media/ingest-url', {
      method: 'POST',
      body: JSON.stringify({ url, title: title || undefined }),
    });
  },

  async downloadToLocal(videoId: string): Promise<{ status: string }> {
    return request(`/api/media/${encodeURIComponent(videoId)}/download`, { method: 'POST' });
  },

  async getSignedMediaUrls(videoId: string): Promise<SignedMediaUrls> {
    return request(`/api/media/${encodeURIComponent(videoId)}/signed-urls`, { method: 'POST' });
  },

  async startLocalHls(
    videoId: string,
    opts: { startSeconds?: number; quality?: string } = {}
  ): Promise<{ session_id: string; playlist_url: string; duration_seconds: number }> {
    return request(`/api/media/${encodeURIComponent(videoId)}/hls/start`, {
      method: 'POST',
      body: JSON.stringify({
        start_seconds: opts.startSeconds || 0,
        quality: opts.quality || 'auto',
      }),
    });
  },

  async stopHlsSession(sessionId: string): Promise<void> {
    await request(`/api/hls/${encodeURIComponent(sessionId)}/stop`, { method: 'POST' });
  },

  getStreamUrl(videoId: string): string {
    return `${getServerUrl()}/api/media/${encodeURIComponent(videoId)}/stream`;
  },

  getDeviceDownloadUrl(videoId: string): string {
    return `${getServerUrl()}/api/media/${encodeURIComponent(videoId)}/stream?download=1`;
  },

  // Catalog / Discover
  async getCatalog(params: { type?: 'movie' | 'series'; search?: string; limit?: number } = {}): Promise<{
    items: CatalogItem[];
    error?: string | null;
  }> {
    const qs = new URLSearchParams({
      type: params.type || 'movie',
      limit: String(params.limit || 24),
    });
    if (params.search?.trim()) qs.set('search', params.search.trim());
    return request(`/api/stremio/catalog?${qs.toString()}`);
  },

  async getCatalogMeta(type: 'movie' | 'series', id: string): Promise<{
    videos?: Array<{ id: string; season: number; episode: number; title?: string; name?: string }>;
  }> {
    return request(`/api/stremio/meta/${encodeURIComponent(type)}/${encodeURIComponent(id)}`);
  },

  async getCatalogStreams(params: { type: 'movie' | 'series'; id: string }): Promise<{
    streams: CatalogStream[];
    vpn_required?: boolean;
  }> {
    const qs = new URLSearchParams({ type: params.type, id: params.id });
    return request(`/api/stremio/streams?${qs.toString()}`);
  },

  async downloadCatalogStream(payload: {
    infohash: string;
    file_idx?: number;
    title?: string;
    filename?: string;
    poster_url?: string;
    sources?: string[];
  }): Promise<{ status: string; video_id?: string }> {
    return request('/api/stremio/download', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  // Transfers
  async getActiveTransfers(): Promise<TransferItem[]> {
    const res = await request<{ transfers: TransferItem[] }>('/api/media/transfers/active');
    return res.transfers || [];
  },

  async pauseTransfer(videoId: string): Promise<void> {
    await request(`/api/media/transfers/${encodeURIComponent(videoId)}/pause`, { method: 'POST' });
  },

  async resumeTransfer(videoId: string): Promise<void> {
    await request(`/api/media/transfers/${encodeURIComponent(videoId)}/resume`, { method: 'POST' });
  },

  async cancelTransfer(videoId: string): Promise<void> {
    await request(`/api/media/transfers/${encodeURIComponent(videoId)}`, { method: 'DELETE' });
  },

  async clearFinishedTransfers(): Promise<void> {
    await request('/api/media/transfers/clear-finished', { method: 'POST' });
  },
};
