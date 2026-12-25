import { Platform } from 'react-native';
import {
  CatalogItem,
  CatalogStream,
  DeviceSessionItem,
  DriveAccountSummary,
  DriveBrowserItem,
  HealthInfo,
  SeasonPackResult,
  StorageBreakdownInfo,
  StreamFetchStatus,
  TransferItem,
  UserSession,
  VideoItem,
  VpnStatusInfo,
  WebLoginCodeInfo,
} from '../types';
import {
  clearAuthSession,
  getAuthToken,
  getPersistentDeviceId,
  saveAuthSession,
} from './authStorage';
import { getServerUrl } from './serverConfig';

let _onUnauthorized: (() => void) | null = null;

function getAsciiDeviceHeader(): string {
  const consts = Platform.constants as Record<string, unknown> | undefined;
  const rawModel =
    (typeof consts?.Model === 'string' && consts.Model) ||
    (typeof consts?.Brand === 'string' && consts.Brand) ||
    Platform.OS;
  const asciiModel = String(rawModel).replace(/[^\x20-\x7E]/g, '').trim() || Platform.OS;
  return `${asciiModel} - Lumio App`.slice(0, 80);
}

export function setApiUnauthorizedHandler(cb: (() => void) | null): void {
  _onUnauthorized = cb;
}

async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  const base = getServerUrl().replace(/\/+$/, '');
  const url = `${base}${path.startsWith('/') ? '' : '/'}${path}`;
  const token = getAuthToken();
  const headers: Record<string, string> = {
    Accept: 'application/json',
    'X-Client-Id': getPersistentDeviceId(),
    'X-Device-Name': getAsciiDeviceHeader(),
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    ...(options.headers as Record<string, string> | undefined),
  };
  if (options.body && !headers['Content-Type']) {
    headers['Content-Type'] = 'application/json';
  }
  const controller = new AbortController();
  const extSignal = options.signal;
  const onExtAbort = () => controller.abort();
  if (extSignal) {
    if (extSignal.aborted) controller.abort();
    else extSignal.addEventListener('abort', onExtAbort, { once: true });
  }
  const timer = setTimeout(() => controller.abort(), 25000);
  let resp: Response;
  try {
    resp = await fetch(url, { ...options, headers, signal: controller.signal });
  } finally {
    clearTimeout(timer);
    if (extSignal) {
      extSignal.removeEventListener('abort', onExtAbort);
    }
  }
  if (resp.status === 401 && !path.includes('/api/auth/token')) {
    await clearAuthSession();
    if (_onUnauthorized) _onUnauthorized();
  }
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
  // Auth & Web Login Code
  async login(username: string, password: string): Promise<UserSession> {
    const res = await request<{
      access_token: string;
      username: string;
      role: string;
      display_name?: string;
      permissions?: UserSession['permissions'];
    }>('/api/auth/token', {
      method: 'POST',
      body: JSON.stringify({ username: username.trim(), password }),
    });
    const sessionUser: UserSession = {
      username: res.username,
      role: res.role || 'user',
      display_name: res.display_name || res.username,
      permissions: res.permissions,
    };
    await saveAuthSession(res.access_token, sessionUser);
    return sessionUser;
  },

  async getMe(): Promise<UserSession> {
    return request<UserSession>('/api/auth/me?strict=1');
  },

  async logout(): Promise<void> {
    try {
      await request('/api/auth/logout', { method: 'POST' });
    } catch {
      // ignore network failures on sign-out
    }
    await clearAuthSession();
  },

  async generateWebCode(): Promise<WebLoginCodeInfo> {
    return request<WebLoginCodeInfo>('/api/auth/web-code/generate', { method: 'POST' });
  },
  async listMedia(params: {
    page?: number;
    limit?: number;
    status?: string;
    search?: string;
    includeHidden?: boolean;
    onlyHidden?: boolean;
    excludeSource?: string;
  } = {}): Promise<{
    items: VideoItem[];
    page: number;
    total: number;
    total_pages: number;
  }> {
    const qs = new URLSearchParams();
    if (params.page) qs.set('page', String(params.page));
    if (params.limit) qs.set('limit', String(Math.min(100, Math.max(1, Math.floor(params.limit)))));
    if (params.status) qs.set('status', params.status);
    if (params.search?.trim()) qs.set('search', params.search.trim());
    if (params.onlyHidden) {
      qs.set('only_hidden', '1');
    } else if (params.includeHidden) {
      qs.set('include_hidden', '1');
    }
    if (params.excludeSource) qs.set('exclude_source', params.excludeSource);
    const q = qs.toString();
    return request(`/api/media${q ? `?${q}` : ''}`);
  },

  async getMediaItem(videoId: string): Promise<VideoItem> {
    return request<VideoItem>(`/api/media/${encodeURIComponent(videoId)}`);
  },

  async downloadCloudToServer(videoId: string): Promise<{ status: string; video_id: string }> {
    return request(`/api/media/${encodeURIComponent(videoId)}/download`, {
      method: 'POST',
    });
  },

  async setMediaFlags(
    videoId: string,
    flags: { is_favorite?: boolean; watch_later?: boolean; is_hidden?: boolean }
  ): Promise<VideoItem> {
    return request(`/api/media/${encodeURIComponent(videoId)}/flags`, {
      method: 'POST',
      body: JSON.stringify(flags),
    });
  },

  async deleteMedia(videoId: string): Promise<void> {
    await request(`/api/media/${encodeURIComponent(videoId)}`, { method: 'DELETE' });
  },

  async uploadToDrive(
    videoId: string,
    opts: { folderId?: string; accountId?: string; deleteLocal?: boolean } = {}
  ): Promise<{ status: string; video_id: string; transfer_id?: string }> {
    const payload: Record<string, unknown> = { delete_local: Boolean(opts.deleteLocal) };
    if (opts.folderId) payload.folder_id = opts.folderId;
    if (opts.accountId) payload.account_id = opts.accountId;
    return request(`/api/media/${encodeURIComponent(videoId)}/upload-drive`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  // Google Drive File Manager APIs
  async listDriveAccounts(): Promise<DriveAccountSummary[]> {
    const res = await request<{ accounts?: DriveAccountSummary[] }>('/api/sync/accounts');
    return Array.isArray(res?.accounts) ? res.accounts : [];
  },

  async getDriveAccountQuotas(force = false): Promise<{
    accounts: DriveAccountSummary[];
    combined_quota: {
      limit_bytes: number;
      usage_bytes: number;
      usage_in_trash_bytes: number;
      free_bytes: number;
      percent_used: number;
    } | null;
  }> {
    return request(`/api/sync/accounts/quotas${force ? '?force=true' : ''}`);
  },

  async getDriveStorageInsights(accountId = 'all'): Promise<any> {
    return request(`/api/sync/storage/insights?account_id=${encodeURIComponent(accountId || 'all')}`);
  },

  async browseDriveAccount(
    accountId: string,
    folderId = 'root',
    search = '',
    opts?: {
      view?: string;
      fileType?: string;
      minSize?: number;
      modifiedDays?: number;
      owner?: string;
      pageToken?: string;
      pageSize?: number;
      fetchAll?: boolean;
    }
  ): Promise<{
    folder_id: string;
    items: DriveBrowserItem[];
    next_page_token?: string | null;
    total_count?: number;
  }> {
    const qs = new URLSearchParams();
    qs.set('folder_id', folderId || 'root');
    if (opts?.view) qs.set('view', opts.view);
    if (search.trim()) qs.set('search', search.trim());
    if (opts?.fileType && opts.fileType !== 'all') qs.set('file_type', opts.fileType);
    if (opts?.minSize && opts.minSize > 0) qs.set('min_size', String(opts.minSize));
    if (opts?.modifiedDays && opts.modifiedDays > 0) qs.set('modified_days', String(opts.modifiedDays));
    if (opts?.owner && opts.owner !== 'all') qs.set('owner', opts.owner);
    if (opts?.pageToken) qs.set('page_token', opts.pageToken);
    if (opts?.pageSize) qs.set('page_size', String(opts.pageSize));
    qs.set('fetch_all', opts?.fetchAll ? 'true' : 'false');
    return request(`/api/sync/accounts/${encodeURIComponent(accountId)}/browse?${qs.toString()}`);
  },

  async getDriveFileDetails(accountId: string, fileId: string): Promise<DriveBrowserItem> {
    return request(
      `/api/sync/accounts/${encodeURIComponent(accountId)}/files/${encodeURIComponent(fileId)}/details`
    );
  },

  async starDriveFile(accountId: string, fileId: string, starred: boolean): Promise<{ id: string; starred: boolean }> {
    return request(
      `/api/sync/accounts/${encodeURIComponent(accountId)}/files/${encodeURIComponent(fileId)}/star`,
      { method: 'PATCH', body: JSON.stringify({ starred }) }
    );
  },

  async copyDriveFile(accountId: string, fileId: string, name?: string): Promise<DriveBrowserItem> {
    return request(
      `/api/sync/accounts/${encodeURIComponent(accountId)}/files/${encodeURIComponent(fileId)}/copy`,
      { method: 'POST', body: JSON.stringify({ name: name || undefined }) }
    );
  },

  async restoreDriveFile(accountId: string, fileId: string): Promise<{ restored: boolean }> {
    return request(
      `/api/sync/accounts/${encodeURIComponent(accountId)}/files/${encodeURIComponent(fileId)}/restore`,
      { method: 'POST' }
    );
  },

  async emptyDriveTrash(accountId: string): Promise<{ emptied: boolean }> {
    return request(`/api/sync/accounts/${encodeURIComponent(accountId)}/trash`, { method: 'DELETE' });
  },

  async batchDriveAction(
    accountId: string,
    payload: {
      action: 'star' | 'unstar' | 'trash' | 'restore' | 'delete' | 'move' | 'copy';
      fileIds: string[];
      targetFolderId?: string;
      sourceFolderId?: string;
      permanent?: boolean;
    }
  ): Promise<{ processed: number }> {
    return request(`/api/sync/accounts/${encodeURIComponent(accountId)}/batch`, {
      method: 'POST',
      body: JSON.stringify({
        action: payload.action,
        file_ids: payload.fileIds,
        target_folder_id: payload.targetFolderId,
        source_folder_id: payload.sourceFolderId,
        permanent: Boolean(payload.permanent),
      }),
    });
  },

  async getDriveFileSharing(accountId: string, fileId: string): Promise<any> {
    return request(
      `/api/sync/accounts/${encodeURIComponent(accountId)}/files/${encodeURIComponent(fileId)}/sharing`
    );
  },

  async updateDriveFileSharing(
    accountId: string,
    fileId: string,
    enabled: boolean,
    role: 'reader' | 'commenter' | 'writer' = 'reader'
  ): Promise<any> {
    return request(
      `/api/sync/accounts/${encodeURIComponent(accountId)}/files/${encodeURIComponent(fileId)}/sharing`,
      { method: 'POST', body: JSON.stringify({ enabled, role }) }
    );
  },

  async prewarmDriveFile(accountId: string, fileId: string): Promise<{ warmed_bytes: number; ready: boolean }> {
    return request(
      `/api/sync/accounts/${encodeURIComponent(accountId)}/files/${encodeURIComponent(fileId)}/prewarm`,
      { method: 'POST' }
    );
  },

  // GPU Subtitles & Interactive Transcript APIs
  async generateSubtitles(payload: {
    source_type: 'drive' | 'vault' | 'local';
    source_id: string;
    account_id?: string;
    title?: string;
    language: string;
    task: 'transcribe' | 'translate';
    engine?: 'auto' | 'cohere' | 'parakeet' | 'whisperx';
    force?: boolean;
  }): Promise<{ status: string; already_exists?: boolean; track?: any; job: any | null }> {
    return request('/api/subtitles/generate', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  async listSubtitles(
    sourceType: 'drive' | 'vault' | 'local',
    sourceId: string
  ): Promise<{
    tracks: Array<{
      track_id: string;
      source_type: string;
      source_id: string;
      language: string;
      task: string;
      label: string;
      gpu_tier: string;
      engine: string;
      cue_count: number;
      vtt_url: string;
      srt_url: string;
      json_url: string;
      created_at?: string;
    }>;
    active_job: any | null;
  }> {
    return request(`/api/subtitles/${encodeURIComponent(sourceType)}/${encodeURIComponent(sourceId)}`);
  },

  async getSubtitleCuesJson(trackId: string): Promise<{
    track_id: string;
    language?: string;
    gpu_tier?: string;
    engine?: string;
    cues: Array<{ start_ms: number; end_ms: number; text: string }>;
  }> {
    return request(`/api/subtitles/${encodeURIComponent(trackId)}/content?format=json`);
  },

  async deleteSubtitleTrack(trackId: string): Promise<void> {
    await request(`/api/subtitles/${encodeURIComponent(trackId)}`, { method: 'DELETE' });
  },

  async cancelSubtitleJob(jobId: string): Promise<void> {
    await request(`/api/subtitles/jobs/${encodeURIComponent(jobId)}/cancel`, { method: 'POST' });
  },

  async createDriveFolder(
    accountId: string,
    name: string,
    parentId = 'root'
  ): Promise<{ id: string; name: string }> {
    return request(`/api/sync/accounts/${encodeURIComponent(accountId)}/folders`, {
      method: 'POST',
      body: JSON.stringify({ name, parent_id: parentId || 'root' }),
    });
  },

  async renameDriveFile(
    accountId: string,
    fileId: string,
    name: string
  ): Promise<{ id: string; name: string }> {
    return request(
      `/api/sync/accounts/${encodeURIComponent(accountId)}/files/${encodeURIComponent(fileId)}/rename`,
      { method: 'PATCH', body: JSON.stringify({ name }) }
    );
  },

  async moveDriveFile(
    accountId: string,
    fileId: string,
    targetFolderId: string,
    sourceFolderId?: string
  ): Promise<{ id: string; name: string }> {
    return request(
      `/api/sync/accounts/${encodeURIComponent(accountId)}/files/${encodeURIComponent(fileId)}/move`,
      {
        method: 'POST',
        body: JSON.stringify({
          target_folder_id: targetFolderId || 'root',
          source_folder_id: sourceFolderId || undefined,
        }),
      }
    );
  },

  async deleteDriveFile(accountId: string, fileId: string, permanent = false): Promise<void> {
    const qs = permanent ? '?permanent=true' : '';
    await request(
      `/api/sync/accounts/${encodeURIComponent(accountId)}/files/${encodeURIComponent(fileId)}${qs}`,
      { method: 'DELETE' }
    );
  },

  async getDriveFileSignedUrls(
    accountId: string,
    fileId: string
  ): Promise<{ stream_url: string; download_url: string; thumbnail_url: string }> {
    return request(
      `/api/sync/accounts/${encodeURIComponent(accountId)}/files/${encodeURIComponent(fileId)}/signed-urls`
    );
  },

  async importDriveFileToServer(
    accountId: string,
    fileId: string,
    opts: { isHidden?: boolean; folderPath?: string } = {}
  ): Promise<{ status: string; video?: VideoItem }> {
    return request(
      `/api/sync/accounts/${encodeURIComponent(accountId)}/files/${encodeURIComponent(fileId)}/import-to-server`,
      {
        method: 'POST',
        body: JSON.stringify({
          is_hidden: Boolean(opts.isHidden),
          folder_path: opts.folderPath || '',
        }),
      }
    );
  },

  async getContinueWatching(): Promise<Array<{
    item_id: string;
    title: string;
    position_seconds: number;
    duration_seconds?: number;
    poster_url?: string | null;
  }>> {
    const res = await request<{ items?: Array<{
      item_id: string;
      title: string;
      position_seconds: number;
      duration_seconds?: number;
      poster_url?: string | null;
    }> }>('/api/client/continue-watching');
    return Array.isArray(res?.items) ? res.items : [];
  },

  async saveContinueWatching(payload: {
    item_id: string;
    title: string;
    position_seconds: number;
    duration_seconds?: number;
    poster_url?: string | null;
  }): Promise<void> {
    await request('/api/client/continue-watching', {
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

  async ingestUrl(
    url: string,
    title?: string,
    headers?: Record<string, string>,
    opts?: { isHidden?: boolean; folderPath?: string }
  ): Promise<{ status: string; video?: VideoItem }> {
    return request('/api/media/ingest-url', {
      method: 'POST',
      body: JSON.stringify({
        url,
        title: title || undefined,
        headers: headers && Object.keys(headers).length > 0 ? headers : undefined,
        is_hidden: Boolean(opts?.isHidden),
        folder_path: opts?.folderPath || undefined,
      }),
    });
  },

  async getVaultInfo(): Promise<{ vault_path: string }> {
    return request<{ vault_path: string }>('/api/media/vault-info');
  },

  async getPrivacyPrefs(): Promise<{
    lock_enabled: boolean;
    pin_hash: string;
    biometric_enabled: boolean;
    recents_blackout: boolean;
    panic_enabled: boolean;
  }> {
    return request('/api/media/privacy-prefs');
  },

  async savePrivacyPrefs(prefs: {
    lock_enabled: boolean;
    pin_hash: string;
    biometric_enabled: boolean;
    recents_blackout: boolean;
    panic_enabled: boolean;
  }): Promise<void> {
    await request('/api/media/privacy-prefs', {
      method: 'PUT',
      body: JSON.stringify(prefs),
    });
  },

  async getRgFavorites(): Promise<{ items: unknown[] }> {
    return request('/api/media/rg-favorites');
  },

  async saveRgFavorites(items: unknown[]): Promise<void> {
    await request('/api/media/rg-favorites', {
      method: 'PUT',
      body: JSON.stringify({ items }),
    });
  },

  async addRgFavorite(item: unknown): Promise<void> {
    await request('/api/media/rg-favorites/item', {
      method: 'POST',
      body: JSON.stringify({ item }),
    });
  },

  async removeRgFavorite(gifId: string): Promise<void> {
    await request(`/api/media/rg-favorites/${encodeURIComponent(gifId)}`, {
      method: 'DELETE',
    });
  },

  async getTravelPackManifest(limit = 40): Promise<{
    items: Array<{
      id: string;
      source: 'rg' | 'vault';
      title: string;
      url: string;
      fallback_url?: string;
      poster_url?: string;
      duration?: number;
      user_name?: string;
      tags?: string[];
      needs_auth?: boolean;
    }>;
    count: number;
  }> {
    return request(`/api/media/travel-pack-manifest?limit=${Math.max(1, Math.min(80, limit))}`);
  },

  async getFollowedCreators(): Promise<{
    creators: Array<{ handle: string; source: string; added_at?: number }>;
  }> {
    return request('/api/media/followed-creators');
  },

  async saveFollowedCreators(
    creators: Array<{ handle: string; source: string; added_at?: number }>
  ): Promise<void> {
    await request('/api/media/followed-creators', {
      method: 'PUT',
      body: JSON.stringify({ creators }),
    });
  },

  async getBrowserData(): Promise<{
    has_saved: boolean;
    bookmarks: Array<{ id: string; url: string; title: string; addedAt: number }>;
    history: Array<{ id: string; url: string; title: string; visitedAt: number }>;
    speed_dials: Array<{
      id: string;
      label: string;
      url: string;
      short: string;
      color: string;
      folder?: string;
    }> | null;
    prefs: {
      autoMute: boolean;
      autoSkipGates: boolean;
      strictPopupLock: boolean;
      useAppPlayer?: boolean;
      appPlayerExcludedHosts?: string[];
      searchEngine: string;
    } | null;
    lifetime_blocked: number;
    custom_ad_rules?: {
      domains: string[];
      cosmetic: Record<string, string[]>;
    };
  }> {
    return request('/api/media/user-prefs/browser');
  },

  async saveBrowserData(patch: {
    bookmarks?: Array<{ id: string; url: string; title: string; addedAt: number }>;
    history?: Array<{ id: string; url: string; title: string; visitedAt: number }>;
    speed_dials?: Array<{
      id: string;
      label: string;
      url: string;
      short: string;
      color: string;
      folder?: string;
    }>;
    prefs?: {
      autoMute: boolean;
      autoSkipGates: boolean;
      strictPopupLock: boolean;
      useAppPlayer?: boolean;
      appPlayerExcludedHosts?: string[];
      searchEngine: string;
    };
    lifetime_blocked?: number;
    custom_ad_rules?: {
      domains: string[];
      cosmetic: Record<string, string[]>;
    };
  }): Promise<void> {
    await request('/api/media/user-prefs/browser', {
      method: 'PUT',
      body: JSON.stringify(patch),
    });
  },

  async getAdblockFeed(sinceVersion = ''): Promise<{
    up_to_date: boolean;
    version: string;
    refreshed_at: string;
    sources: string[];
    count: number;
    domains: string[];
  }> {
    const q = sinceVersion ? `?since=${encodeURIComponent(sinceVersion)}` : '';
    return request(`/api/media/adblock/feed${q}`);
  },

  async getVideoBookmarks(videoKey: string): Promise<{
    video_key: string;
    bookmarks: Array<{ id: string; timeSec: number; label: string; createdAt: number }>;
  }> {
    return request(`/api/media/video-bookmarks?video_key=${encodeURIComponent(videoKey)}`);
  },

  async saveVideoBookmarks(
    videoKey: string,
    bookmarks: Array<{ id: string; timeSec: number; label: string; createdAt: number }>
  ): Promise<{
    video_key: string;
    bookmarks: Array<{ id: string; timeSec: number; label: string; createdAt: number }>;
  }> {
    return request('/api/media/video-bookmarks', {
      method: 'PUT',
      body: JSON.stringify({ video_key: videoKey, bookmarks }),
    });
  },

  async getAppPrefs(): Promise<{
    has_saved: boolean;
    rg_trans_focus: boolean;
    web_view_mode: 'grid' | 'list' | 'folders';
    web_autoplay_next: boolean;
    web_theme: 'dark' | 'light';
    dismissed_update_commit: string;
  }> {
    return request('/api/media/user-prefs/app');
  },

  async saveAppPrefs(patch: {
    rg_trans_focus?: boolean;
    web_view_mode?: 'grid' | 'list' | 'folders';
    web_autoplay_next?: boolean;
    web_theme?: 'dark' | 'light';
    dismissed_update_commit?: string;
  }): Promise<void> {
    await request('/api/media/user-prefs/app', {
      method: 'PUT',
      body: JSON.stringify(patch),
    });
  },

  async fetchEpornerFeed(params: {
    query?: string;
    page?: number;
    per_page?: number;
    order?: string;
  } = {}): Promise<{
    items: Array<{
      id: string;
      title: string;
      duration_sec: number;
      views: number;
      rate: string;
      poster: string;
      embed_url: string;
      url: string;
      tags: string[];
    }>;
    page: number;
    total_pages: number;
  }> {
    const qs = new URLSearchParams();
    if (params.query) qs.set('query', params.query);
    if (params.page) qs.set('page', String(params.page));
    if (params.per_page) qs.set('per_page', String(params.per_page));
    if (params.order) qs.set('order', params.order);
    const q = qs.toString();
    return request(`/api/media/adult-feeds/eporner${q ? `?${q}` : ''}`);
  },

  async fetchRedditTransFeed(params: {
    sub?: string;
    sort?: string;
    limit?: number;
  } = {}): Promise<{
    items: Array<{
      id: string;
      canonical_key: string;
      source: string;
      title: string;
      author: string;
      subreddit: string;
      score: number;
      url: string;
      media_url: string;
      poster_url: string;
      rg_id: string;
      is_video: boolean;
    }>;
    subreddit: string;
    count: number;
  }> {
    const qs = new URLSearchParams();
    if (params.sub) qs.set('sub', params.sub);
    if (params.sort) qs.set('sort', params.sort);
    if (params.limit) qs.set('limit', String(params.limit));
    const q = qs.toString();
    return request(`/api/media/adult-feeds/reddit${q ? `?${q}` : ''}`);
  },

  async deduplicateMedia(
    includeHidden = true
  ): Promise<{ removed_count: number; kept_count: number }> {
    const q = includeHidden ? '?include_hidden=1' : '?include_hidden=0';
    return request(`/api/media/deduplicate${q}`, { method: 'POST' });
  },

  async startLocalHls(
    videoId: string,
    opts: { startSeconds?: number; quality?: string; audioTrack?: number } = {}
  ): Promise<{ session_id: string; playlist_url: string; quality?: string; duration_seconds: number }> {
    const body: Record<string, unknown> = {
      start_seconds: opts.startSeconds || 0,
      quality: opts.quality || 'auto',
    };
    if (typeof opts.audioTrack === 'number') {
      body.audio_track = opts.audioTrack;
    }
    return request(`/api/media/${encodeURIComponent(videoId)}/hls/start`, {
      method: 'POST',
      body: JSON.stringify(body),
    });
  },

  async seekHlsSession(
    sessionId: string,
    startSeconds: number
  ): Promise<{ session_id: string; playlist_url: string; stream_offset_sec: number; duration_seconds: number }> {
    return request(`/api/hls/${encodeURIComponent(sessionId)}/seek`, {
      method: 'POST',
      body: JSON.stringify({ start: Math.max(0, Math.floor(startSeconds)) }),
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

  getSubtitleUrl(videoId: string, trackIndex: number): string {
    return `${getServerUrl()}/api/media/${encodeURIComponent(videoId)}/subtitles/${trackIndex}`;
  },

  async fetchSubtitleText(videoId: string, trackIndex: number): Promise<string> {
    const token = getAuthToken();
    const resp = await fetch(this.getSubtitleUrl(videoId, trackIndex), {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    if (!resp.ok) {
      throw new Error(`HTTP ${resp.status}`);
    }
    return resp.text();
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
    return request(`/api/discover/catalog?${qs.toString()}`);
  },

  async getCatalogMeta(type: 'movie' | 'series', id: string): Promise<{
    network?: string | null;
    seasons?: number[];
    episodes?: Array<{ id: string; season: number; episode: number; title?: string; name?: string }>;
    videos?: Array<{ id: string; season: number; episode: number; title?: string; name?: string }>;
  }> {
    return request(`/api/discover/meta/${encodeURIComponent(type)}/${encodeURIComponent(id)}`);
  },

  async getCatalogStreams(params: { type: 'movie' | 'series'; id: string }): Promise<{
    streams: CatalogStream[];
    vpn_required?: boolean;
  }> {
    const qs = new URLSearchParams({ type: params.type, id: params.id });
    return request(`/api/discover/streams?${qs.toString()}`);
  },

  async downloadCatalogStream(payload: {
    infohash: string;
    file_idx?: number;
    title?: string;
    filename?: string;
    poster_url?: string;
    imdb_id?: string;
    media_type?: string;
    series_name?: string;
    season_number?: number;
    episode_number?: number;
    network?: string;
    sources?: string[];
  }): Promise<{
    status: string;
    video_id?: string;
    already_ready?: boolean;
    already_queued?: boolean;
    duplicate?: boolean;
    message?: string;
  }> {
    return request('/api/discover/download', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  // Transfers
  async getActiveTransfers(includeHidden = false): Promise<TransferItem[]> {
    const res = await request<{ transfers: TransferItem[] }>(
      `/api/media/transfers/active${includeHidden ? '?include_hidden=1' : ''}`
    );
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

  async getDeviceSessions(): Promise<DeviceSessionItem[]> {
    const res = await request<{ sessions: DeviceSessionItem[] }>('/api/auth/sessions');
    return res.sessions || [];
  },

  async revokeDeviceSession(sessionId: string): Promise<void> {
    await request(`/api/auth/sessions/${encodeURIComponent(sessionId)}`, { method: 'DELETE' });
  },

  async revokeOtherDeviceSessions(): Promise<{ revoked_count: number }> {
    return request<{ revoked_count: number }>('/api/auth/sessions/revoke-others', {
      method: 'POST',
    });
  },

  async reportPlaybackTelemetry(payload: {
    video_id: string;
    startup_ms?: number;
    rebuffer_count?: number;
    error_message?: string;
    quality?: string;
    platform?: string;
  }): Promise<void> {
    await request('/api/media/telemetry/playback', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  async prewarmVideo(videoId: string): Promise<void> {
    await request(`/api/media/${encodeURIComponent(videoId)}/prewarm`, { method: 'POST' });
  },

  async getStreamStatus(videoId: string): Promise<StreamFetchStatus> {
    return request<StreamFetchStatus>(`/api/media/${encodeURIComponent(videoId)}/stream-status`);
  },

  async getVpnStatus(force = false): Promise<VpnStatusInfo> {
    return request<VpnStatusInfo>(`/api/vpn/status${force ? '?force=true' : ''}`);
  },

  async getServerHealth(): Promise<HealthInfo> {
    return request<HealthInfo>('/api/health');
  },

  async getStorageBreakdown(): Promise<StorageBreakdownInfo | null> {
    try {
      return await request<StorageBreakdownInfo>('/api/health/storage-breakdown');
    } catch {
      return null;
    }
  },

  getThumbnailsVttUrl(videoId: string): string {
    return `${getServerUrl()}/api/media/${encodeURIComponent(videoId)}/thumbnails.vtt`;
  },

  async fetchThumbnailsVtt(
    videoId: string
  ): Promise<{ text: string; statusHeader: string }> {
    const token = getAuthToken();
    const resp = await fetch(this.getThumbnailsVttUrl(videoId), {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    if (!resp.ok) {
      throw new Error(`HTTP ${resp.status}`);
    }
    const text = await resp.text();
    const statusHeader = resp.headers.get('x-sprites-status') || '';
    return { text, statusHeader };
  },

  async downloadSeasonPack(payload: {
    imdb_id: string;
    series_name: string;
    season: number;
    poster_url?: string;
    max_episodes?: number;
  }): Promise<SeasonPackResult> {
    return request<SeasonPackResult>('/api/discover/download-season', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },
};
