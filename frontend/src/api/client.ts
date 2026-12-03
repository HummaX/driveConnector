import {
  AdminUserItem,
  AuthPolicy,
  CatalogItem,
  CatalogStream,
  ClientSessionInfo,
  ContinueWatchingItem,
  DeviceSessionItem,
  DriveAccountInfo,
  DriveConfig,
  ExternalSubtitleResult,
  HealthInfo,
  MetadataCandidate,
  PlaybackAnalyticsData,
  PlaylistItem,
  SeasonPackResult,
  SignedMediaUrls,
  StorageBreakdown,
  TransferItem,
  UserRole,
  UserSession,
  VideoItem,
  VpnStatus,
  WireguardStatus,
} from '../types';

const TOKEN_KEY = 'dc_access_token';
const CLIENT_ID_KEY = 'dc_client_id';
let _refreshInFlight: Promise<boolean> | null = null;

function readCookie(name: string): string | null {
  if (typeof document === 'undefined') return null;
  const match = document.cookie.match(new RegExp(`(?:^|; )${name}=([^;]*)`));
  return match ? decodeURIComponent(match[1]) : null;
}

export function getAuthToken(): string | null {
  return localStorage.getItem(TOKEN_KEY);
}

export function setAuthToken(token: string | null): void {
  if (token) {
    localStorage.setItem(TOKEN_KEY, token);
  } else {
    localStorage.removeItem(TOKEN_KEY);
  }
}

export function getClientId(): string {
  let cid = localStorage.getItem(CLIENT_ID_KEY);
  if (!cid || !/^[A-Za-z0-9_-]{8,64}$/.test(cid)) {
    if (window.crypto && typeof window.crypto.randomUUID === 'function') {
      cid = window.crypto.randomUUID();
    } else {
      cid = 'dc-' + Math.random().toString(16).slice(2, 10) + Date.now().toString(16);
    }
    localStorage.setItem(CLIENT_ID_KEY, cid);
  }
  return cid;
}

async function trySilentRefresh(): Promise<boolean> {
  if (_refreshInFlight) return _refreshInFlight;
  _refreshInFlight = (async () => {
    try {
      const resp = await fetch('/api/auth/refresh', {
        method: 'POST',
        headers: { Accept: 'application/json', 'X-Client-Id': getClientId() },
      });
      if (!resp.ok) return false;
      const data = await resp.json();
      if (data && data.access_token) {
        setAuthToken(data.access_token);
        return true;
      }
      return false;
    } catch {
      return false;
    } finally {
      _refreshInFlight = null;
    }
  })();
  return _refreshInFlight;
}

async function request<T>(path: string, options: RequestInit = {}, _retried = false): Promise<T> {
  const headers = new Headers(options.headers || {});
  headers.set('Accept', 'application/json');
  headers.set('X-Client-Id', getClientId());

  const method = (options.method || 'GET').toUpperCase();
  if (method !== 'GET' && method !== 'HEAD') {
    const csrf = readCookie('csrf_token');
    if (csrf && !headers.has('X-CSRF-Token')) {
      headers.set('X-CSRF-Token', csrf);
    }
  }

  const token = getAuthToken();
  if (token) {
    headers.set('Authorization', `Bearer ${token}`);
  }
  if (!headers.has('Content-Type') && !(options.body instanceof FormData)) {
    headers.set('Content-Type', 'application/json');
  }

  const response = await fetch(path, {
    ...options,
    headers,
  });

  if (
    response.status === 401 &&
    !_retried &&
    !path.includes('/api/auth/token') &&
    !path.includes('/api/auth/register') &&
    !path.includes('/api/auth/refresh') &&
    !path.includes('/api/auth/web-code/')
  ) {
    const refreshed = await trySilentRefresh();
    if (refreshed) {
      return request<T>(path, options, true);
    }
    if (token) {
      setAuthToken(null);
      window.dispatchEvent(new CustomEvent('dc-unauthorized'));
    }
  }

  if (!response.ok) {
    let errorDetail = response.statusText || 'Request failed';
    try {
      const errJson = await response.json();
      if (errJson && typeof errJson.detail === 'string') {
        errorDetail = errJson.detail;
      } else if (errJson && typeof errJson.message === 'string') {
        errorDetail = errJson.message;
      }
    } catch {
      // non-json error response
    }
    throw new Error(errorDetail);
  }

  if (response.status === 204) {
    return {} as T;
  }

  const contentType = response.headers.get('content-type') || '';
  if (contentType.includes('application/json')) {
    return (await response.json()) as T;
  }
  return (await response.text()) as unknown as T;
}

export const api = {
  // -------------------- Auth --------------------
  async getAuthStatus(): Promise<{ auth_required: boolean; web_code_required?: boolean }> {
    return await request<{ auth_required: boolean; web_code_required?: boolean }>('/api/auth/status');
  },

  async getMe(strict = false): Promise<UserSession> {
    return await request<UserSession>(`/api/auth/me${strict ? '?strict=1' : ''}`);
  },

  async verifyWebCode(code: string): Promise<UserSession> {
    const data = await request<{ access_token?: string }>('/api/auth/web-code/verify', {
      method: 'POST',
      body: JSON.stringify({ code: code.replace(/\D/g, '') }),
    });
    if (data && data.access_token) {
      setAuthToken(data.access_token);
    }
    return await api.getMe(true);
  },

  async adminListUsers(): Promise<{ users: AdminUserItem[]; policy: AuthPolicy }> {
    return await request<{ users: AdminUserItem[]; policy: AuthPolicy }>('/api/auth/admin/users');
  },

  async adminCreateUser(payload: {
    username: string;
    password: string;
    display_name?: string;
    role: UserRole;
  }): Promise<AdminUserItem> {
    return await request<AdminUserItem>('/api/auth/admin/users', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  async adminUpdateUser(
    username: string,
    patch: { role?: UserRole; display_name?: string; password?: string; disabled?: boolean }
  ): Promise<AdminUserItem> {
    return await request<AdminUserItem>(`/api/auth/admin/users/${encodeURIComponent(username)}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    });
  },

  async adminDeleteUser(username: string): Promise<{ deleted: boolean; username: string }> {
    return await request<{ deleted: boolean; username: string }>(
      `/api/auth/admin/users/${encodeURIComponent(username)}`,
      { method: 'DELETE' }
    );
  },

  async adminUpdateAuthPolicy(policy: AuthPolicy): Promise<AuthPolicy> {
    return await request<AuthPolicy>('/api/auth/admin/policy', {
      method: 'POST',
      body: JSON.stringify(policy),
    });
  },

  async login(username: string, password: string): Promise<UserSession> {
    const data = await request<{ access_token?: string }>('/api/auth/token', {
      method: 'POST',
      body: JSON.stringify({ username, password }),
    });
    if (data && data.access_token) {
      setAuthToken(data.access_token);
    }
    return await api.getMe();
  },

  async register(payload: { username: string; password: string; displayName?: string }): Promise<UserSession> {
    const data = await request<{ access_token?: string }>('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify({
        username: payload.username,
        password: payload.password,
        display_name: payload.displayName || undefined,
      }),
    });
    if (data && data.access_token) {
      setAuthToken(data.access_token);
    }
    return await api.getMe();
  },

  async logout(): Promise<void> {
    try {
      await request('/api/auth/logout', { method: 'POST' });
    } catch {
      // ignore network error during sign out
    }
    setAuthToken(null);
  },

  // -------------------- Media Library --------------------
  async listMedia(params: { page?: number; limit?: number; status?: string; search?: string } = {}): Promise<{
    items: VideoItem[];
    page: number;
    limit: number;
    total: number;
    total_pages: number;
  }> {
    const qs = new URLSearchParams();
    if (params.page) qs.set('page', String(params.page));
    if (params.limit) qs.set('limit', String(params.limit));
    if (params.status) qs.set('status', params.status);
    if (params.search && params.search.trim()) qs.set('search', params.search.trim());
    const query = qs.toString();
    return await request(`/api/media${query ? `?${query}` : ''}`);
  },

  async getMedia(videoId: string): Promise<VideoItem> {
    return await request<VideoItem>(`/api/media/${encodeURIComponent(videoId)}`);
  },

  async deleteMedia(videoId: string): Promise<void> {
    await request(`/api/media/${encodeURIComponent(videoId)}`, { method: 'DELETE' });
  },

  async setMediaFlags(
    videoId: string,
    flags: { is_favorite?: boolean; watch_later?: boolean; watched?: boolean; folder_path?: string }
  ): Promise<VideoItem> {
    return await request<VideoItem>(`/api/media/${encodeURIComponent(videoId)}/flags`, {
      method: 'POST',
      body: JSON.stringify(flags),
    });
  },

  async bulkAction(action: string, videoIds: string[]): Promise<{ updated?: number; deleted?: number }> {
    return await request('/api/media/bulk', {
      method: 'POST',
      body: JSON.stringify({ action, video_ids: videoIds }),
    });
  },

  async saveProgress(
    videoId: string,
    payload: { positionSeconds: number; durationSeconds?: number | null; watched?: boolean | null }
  ): Promise<void> {
    const body: Record<string, unknown> = { position_seconds: payload.positionSeconds };
    if (payload.durationSeconds !== undefined && payload.durationSeconds !== null) {
      body.duration_seconds = payload.durationSeconds;
    }
    if (payload.watched !== undefined && payload.watched !== null) {
      body.watched = payload.watched;
    }
    await request(`/api/media/${encodeURIComponent(videoId)}/progress`, {
      method: 'POST',
      body: JSON.stringify(body),
    });
  },

  async downloadToLocal(videoId: string): Promise<{ status: string }> {
    return await request(`/api/media/${encodeURIComponent(videoId)}/download`, { method: 'POST' });
  },

  async uploadToDrive(videoId: string, opts: { folderId?: string; deleteLocal?: boolean } = {}): Promise<{ status: string; transfer_id?: string }> {
    const payload: Record<string, unknown> = { delete_local: Boolean(opts.deleteLocal) };
    if (opts.folderId) payload.folder_id = opts.folderId;
    return await request(`/api/media/${encodeURIComponent(videoId)}/upload-drive`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  async probeMedia(videoId: string): Promise<VideoItem> {
    return await request<VideoItem>(`/api/media/${encodeURIComponent(videoId)}/probe`, { method: 'POST' });
  },

  async scanLocal(): Promise<{ added_count: number }> {
    return await request('/api/media/scan-local', { method: 'POST' });
  },

  async ingestUrl(url: string, title?: string | null): Promise<{ status: string; video?: VideoItem }> {
    const payload: Record<string, unknown> = { url };
    if (title) payload.title = title;
    return await request('/api/media/ingest-url', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  uploadFile(
    file: File,
    folderPath = '',
    onProgress?: (stats: { loaded: number; total: number; speedBps: number }) => void
  ): Promise<{ status: string; video?: VideoItem }> {
    return new Promise((resolve, reject) => {
      const form = new FormData();
      form.append('file', file);
      form.append('folder_path', folderPath || '');
      const xhr = new XMLHttpRequest();
      xhr.open('POST', '/api/media/upload');
      const token = getAuthToken();
      if (token) xhr.setRequestHeader('Authorization', `Bearer ${token}`);
      xhr.setRequestHeader('X-Client-Id', getClientId());

      let lastTime = performance.now();
      let lastLoaded = 0;
      xhr.upload.onprogress = (ev) => {
        if (!ev.lengthComputable || !onProgress) return;
        const now = performance.now();
        const dt = (now - lastTime) / 1000;
        const bps = dt > 0.15 ? (ev.loaded - lastLoaded) / dt : 0;
        if (dt > 0.15) {
          lastTime = now;
          lastLoaded = ev.loaded;
        }
        onProgress({ loaded: ev.loaded, total: ev.total, speedBps: bps });
      };
      xhr.onload = () => {
        try {
          const data = JSON.parse(xhr.responseText || '{}');
          if (xhr.status >= 200 && xhr.status < 300) resolve(data);
          else reject(new Error(data.detail || 'Upload failed'));
        } catch (err) {
          reject(err);
        }
      };
      xhr.onerror = () => reject(new Error('Network error during upload'));
      xhr.send(form);
    });
  },

  // -------------------- Transfers --------------------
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

  async clearFinishedTransfers(): Promise<TransferItem[]> {
    const res = await request<{ transfers: TransferItem[] }>('/api/media/transfers/clear-finished', {
      method: 'POST',
    });
    return res.transfers || [];
  },

  // -------------------- Google Drive --------------------
  async getSyncConfig(): Promise<DriveConfig> {
    return await request<DriveConfig>('/api/sync/config');
  },

  async updateSyncConfig(payload: { folder_id?: string; clear_credentials?: boolean }): Promise<DriveConfig> {
    return await request<DriveConfig>('/api/sync/config', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  async getDriveInfo(): Promise<{ connected: boolean; drive_account: DriveAccountInfo | null; config: DriveConfig }> {
    return await request('/api/sync/drive-info');
  },

  async triggerSync(folderId?: string | null): Promise<{ status: string; total_cataloged: number }> {
    return await request('/api/sync/trigger', {
      method: 'POST',
      body: JSON.stringify({ folder_id: folderId || null }),
    });
  },

  async setSyncSchedule(intervalMinutes: number): Promise<{ auto_sync_interval_minutes: number }> {
    return await request('/api/sync/schedule', {
      method: 'POST',
      body: JSON.stringify({ interval_minutes: intervalMinutes }),
    });
  },

  async getRcloneAuthStatus(): Promise<{ active: boolean; auth_url?: string | null; session_id?: string | null }> {
    return await request('/api/sync/rclone/status');
  },

  async getGoogleOAuthStatus(): Promise<{
    configured: boolean;
    client_id_hint?: string;
    redirect_uri: string;
    source?: string;
  }> {
    return await request('/api/sync/oauth/status');
  },

  async saveGoogleOAuthClient(payload: {
    clientJson?: string;
    clientId?: string;
    clientSecret?: string;
    redirectUri?: string;
  }): Promise<{ configured: boolean; client_id_hint?: string; redirect_uri: string; source?: string }> {
    return await request('/api/sync/oauth/client', {
      method: 'POST',
      body: JSON.stringify({
        client_json: payload.clientJson || undefined,
        client_id: payload.clientId || undefined,
        client_secret: payload.clientSecret || undefined,
        redirect_uri: payload.redirectUri || undefined,
      }),
    });
  },

  async startGoogleOAuth(
    folderId?: string | null,
    targetSlot: 'primary' | 'additional' = 'primary'
  ): Promise<{
    auth_url: string;
    state: string;
    redirect_uri: string;
  }> {
    return await request('/api/sync/oauth/start', {
      method: 'POST',
      body: JSON.stringify({
        ...(folderId ? { folder_id: folderId } : {}),
        target_slot: targetSlot,
      }),
    });
  },

  async listDriveAccounts(): Promise<Array<{
    account_id: string;
    label: string;
    email: string;
    display_name: string;
    photo_url?: string | null;
    quota?: { limit?: number; usage?: number; free?: number } | null;
    auth_type: string;
    is_primary: boolean;
  }>> {
    const res = await request<{ accounts: Array<{
      account_id: string;
      label: string;
      email: string;
      display_name: string;
      photo_url?: string | null;
      quota?: { limit?: number; usage?: number; free?: number } | null;
      auth_type: string;
      is_primary: boolean;
    }> }>('/api/sync/accounts');
    return res.accounts || [];
  },

  async removeDriveAccount(accountId: string): Promise<{ deleted: boolean }> {
    return await request(`/api/sync/accounts/${encodeURIComponent(accountId)}`, {
      method: 'DELETE',
    });
  },

  async browseDriveAccount(
    accountId: string,
    folderId: string = 'root',
    search: string = ''
  ): Promise<{
    folder_id: string;
    search: string;
    next_page_token?: string | null;
    items: Array<{
      id: string;
      name: string;
      mime_type: string;
      is_folder: boolean;
      is_workspace_doc?: boolean;
      size: number;
      modified_time?: string | null;
    }>;
  }> {
    const params = new URLSearchParams();
    params.set('folder_id', folderId || 'root');
    if (search.trim()) params.set('search', search.trim());
    return await request(`/api/sync/accounts/${encodeURIComponent(accountId)}/browse?${params.toString()}`);
  },

  async createDriveAccountFolder(
    accountId: string,
    name: string,
    parentId: string = 'root'
  ): Promise<{ id: string; name: string }> {
    return await request(`/api/sync/accounts/${encodeURIComponent(accountId)}/folders`, {
      method: 'POST',
      body: JSON.stringify({ name, parent_id: parentId || 'root' }),
    });
  },

  async startDriveTransfer(payload: {
    sourceAccountId: string;
    destAccountId: string;
    items: Array<{ id: string; name: string; mime_type?: string; size: number; is_folder: boolean }>;
    destFolderId: string;
    mode: 'copy' | 'move';
  }): Promise<{ transfer: Record<string, unknown> }> {
    return await request('/api/sync/transfer/start', {
      method: 'POST',
      body: JSON.stringify({
        source_account_id: payload.sourceAccountId,
        dest_account_id: payload.destAccountId,
        items: payload.items,
        dest_folder_id: payload.destFolderId || 'root',
        mode: payload.mode,
      }),
    });
  },

  async getDriveTransferJobs(): Promise<Array<{
    transfer_id: string;
    title: string;
    mode: string;
    source_label: string;
    dest_label: string;
    status: string;
    stage: string;
    percentage: number;
    downloaded_bytes: number;
    total_bytes: number;
    speed_mbs: number;
    eta_seconds: number;
    files_completed: number;
    files_total: number;
    current_file?: string;
  }>> {
    const res = await request<{ jobs: Array<{
      transfer_id: string;
      title: string;
      mode: string;
      source_label: string;
      dest_label: string;
      status: string;
      stage: string;
      percentage: number;
      downloaded_bytes: number;
      total_bytes: number;
      speed_mbs: number;
      eta_seconds: number;
      files_completed: number;
      files_total: number;
      current_file?: string;
    }> }>('/api/sync/transfer/jobs');
    return res.jobs || [];
  },

  async cancelDriveTransfer(transferId: string): Promise<{ cancelled: boolean }> {
    return await request(`/api/sync/transfer/${encodeURIComponent(transferId)}/cancel`, {
      method: 'POST',
    });
  },

  async startRcloneAuth(): Promise<{ auth_url: string; session_id?: string | null }> {
    return await request('/api/sync/rclone/start', { method: 'POST' });
  },

  async finishRcloneAuth(payload: {
    callbackUrl: string;
    sessionId?: string | null;
    folderId?: string | null;
  }): Promise<{ connected: boolean; config: DriveConfig }> {
    const body: Record<string, unknown> = { callback_url: payload.callbackUrl };
    if (payload.sessionId) body.session_id = payload.sessionId;
    if (payload.folderId) body.folder_id = payload.folderId;
    return await request('/api/sync/rclone/finish', {
      method: 'POST',
      body: JSON.stringify(body),
    });
  },

  // -------------------- Playlists --------------------
  async getPlaylists(): Promise<PlaylistItem[]> {
    const res = await request<{ playlists: PlaylistItem[] }>('/api/playlists');
    return res.playlists || [];
  },

  async createPlaylist(name: string, videoIds: string[] = []): Promise<PlaylistItem> {
    const res = await request<{ playlist: PlaylistItem }>('/api/playlists', {
      method: 'POST',
      body: JSON.stringify({ name, video_ids: videoIds }),
    });
    return res.playlist;
  },

  async deletePlaylist(playlistId: string): Promise<void> {
    await request(`/api/playlists/${encodeURIComponent(playlistId)}`, { method: 'DELETE' });
  },

  async updatePlaylistItems(playlistId: string, videoIds: string[], mode: 'add' | 'remove' = 'add'): Promise<void> {
    await request(`/api/playlists/${encodeURIComponent(playlistId)}/items`, {
      method: 'POST',
      body: JSON.stringify({ video_ids: videoIds, mode }),
    });
  },

  // -------------------- Client Session & Continue Watching --------------------
  async registerClientSession(meta: Record<string, unknown> = {}): Promise<{
    browser_name?: string;
    continue_watching?: ContinueWatchingItem[];
  }> {
    return await request('/api/client/session', {
      method: 'POST',
      body: JSON.stringify({ client_id: getClientId(), ...meta }),
    });
  },

  async getContinueWatching(): Promise<ContinueWatchingItem[]> {
    const res = await request<{ items: ContinueWatchingItem[] }>('/api/client/continue-watching');
    return res.items || [];
  },

  async saveContinueWatching(payload: {
    item_id: string;
    title: string;
    position_seconds: number;
    duration_seconds: number;
    poster_url?: string | null;
    source_type?: string;
  }): Promise<void> {
    await request('/api/client/continue-watching', {
      method: 'POST',
      body: JSON.stringify({ client_id: getClientId(), ...payload }),
    });
  },

  async removeContinueWatching(itemId: string): Promise<ContinueWatchingItem[]> {
    const res = await request<{ items: ContinueWatchingItem[] }>(
      `/api/client/continue-watching/${encodeURIComponent(itemId)}`,
      { method: 'DELETE' }
    );
    return res.items || [];
  },

  // -------------------- Discover Catalog & Streams --------------------
  async getCatalog(params: { type?: 'movie' | 'series'; search?: string; limit?: number } = {}): Promise<{
    items: CatalogItem[];
    error?: string | null;
  }> {
    const qs = new URLSearchParams({
      type: params.type || 'movie',
      limit: String(params.limit || 24),
    });
    if (params.search && params.search.trim()) qs.set('search', params.search.trim());
    return await request(`/api/discover/catalog?${qs.toString()}`);
  },

  async getCatalogMeta(type: 'movie' | 'series', id: string): Promise<{
    network?: string | null;
    seasons?: number[];
    episodes?: Array<{ id: string; season: number; episode: number; title?: string; name?: string; released?: string }>;
    videos?: Array<{ id: string; season: number; episode: number; title?: string; name?: string }>;
  }> {
    return await request(`/api/discover/meta/${encodeURIComponent(type)}/${encodeURIComponent(id)}`);
  },

  async getCatalogStreams(params: { type: 'movie' | 'series'; id: string }): Promise<{
    streams: CatalogStream[];
    vpn_required?: boolean;
  }> {
    const qs = new URLSearchParams({ type: params.type, id: params.id });
    return await request(`/api/discover/streams?${qs.toString()}`);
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
    video?: VideoItem;
    video_id?: string;
    already_ready?: boolean;
    already_queued?: boolean;
    duplicate?: boolean;
    message?: string;
  }> {
    return await request('/api/discover/download', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  // -------------------- Asset & Signed Stream URLs --------------------
  async getSignedMediaUrls(videoId: string): Promise<SignedMediaUrls> {
    return await request<SignedMediaUrls>(`/api/media/${encodeURIComponent(videoId)}/signed-urls`, {
      method: 'POST',
    });
  },

  async startLocalHls(
    videoId: string,
    opts: { startSeconds?: number; quality?: string } = {}
  ): Promise<{
    session_id: string;
    playlist_url: string;
    quality: string;
    direct_play_compatible: boolean;
    hw_encoder: string;
    duration_seconds: number;
  }> {
    return await request(`/api/media/${encodeURIComponent(videoId)}/hls/start`, {
      method: 'POST',
      body: JSON.stringify({
        start_seconds: opts.startSeconds || 0,
        quality: opts.quality || 'source',
      }),
    });
  },

  async stopHlsSession(sessionId: string): Promise<void> {
    await request(`/api/hls/${encodeURIComponent(sessionId)}/stop`, { method: 'POST' });
  },

  getStreamUrl(videoId: string): string {
    return `/api/media/${encodeURIComponent(videoId)}/stream`;
  },

  getDeviceDownloadUrl(videoId: string): string {
    return `/api/media/${encodeURIComponent(videoId)}/stream?download=1`;
  },

  getAudioUrl(videoId: string, trackIndex: number): string {
    return `/api/media/${encodeURIComponent(videoId)}/audio/${encodeURIComponent(String(trackIndex))}`;
  },

  getSubtitleUrl(videoId: string, trackIndex: number): string {
    return `/api/media/${encodeURIComponent(videoId)}/subtitles/${encodeURIComponent(String(trackIndex))}`;
  },

  getThumbnailsVttUrl(videoId: string): string {
    return `/api/media/${encodeURIComponent(videoId)}/thumbnails.vtt`;
  },

  // -------------------- Enrichment & Subtitles --------------------
  async searchMetadataCandidates(
    videoId: string,
    opts: { q: string; mediaType?: 'movie' | 'series'; year?: number | null }
  ): Promise<MetadataCandidate[]> {
    const qs = new URLSearchParams({ q: opts.q.trim() });
    if (opts.mediaType) qs.set('media_type', opts.mediaType);
    if (opts.year) qs.set('year', String(opts.year));
    const res = await request<{ candidates: MetadataCandidate[] }>(
      `/api/media/${encodeURIComponent(videoId)}/metadata-search?${qs.toString()}`
    );
    return res.candidates || [];
  },

  async enrichVideo(
    videoId: string,
    payload?: {
      query?: string;
      year?: number | null;
      media_type?: string;
      force?: boolean;
      clean_title?: string;
      poster_url?: string | null;
      imdb_id?: string | null;
      tmdb_id?: string | null;
      imdb_rating?: string | null;
      release_year?: number | null;
      overview?: string | null;
      genres?: string[];
    }
  ): Promise<VideoItem> {
    return await request<VideoItem>(`/api/media/${encodeURIComponent(videoId)}/metadata-enrich`, {
      method: 'POST',
      body: JSON.stringify(payload || {}),
    });
  },

  async enrichLibrary(): Promise<{ checked: number; enriched: number }> {
    return await request('/api/media/enrich-library', { method: 'POST' });
  },

  async searchSubtitles(
    videoId: string,
    opts: { q?: string; lang?: string } = {}
  ): Promise<ExternalSubtitleResult[]> {
    const qs = new URLSearchParams();
    if (opts.q && opts.q.trim()) qs.set('q', opts.q.trim());
    if (opts.lang && opts.lang.trim()) qs.set('lang', opts.lang.trim());
    const query = qs.toString();
    const res = await request<{ subtitles: ExternalSubtitleResult[] }>(
      `/api/media/${encodeURIComponent(videoId)}/subtitles/search${query ? `?${query}` : ''}`
    );
    return res.subtitles || [];
  },

  async fetchSubtitle(
    videoId: string,
    payload: { url: string; language?: string; label?: string }
  ): Promise<{ track: { index: number; language?: string; title?: string }; subtitle_url: string; video: VideoItem }> {
    return await request(`/api/media/${encodeURIComponent(videoId)}/subtitles/fetch`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  // -------------------- Admin Operations & Telemetry --------------------
  async getHealth(): Promise<HealthInfo> {
    return await request<HealthInfo>('/api/health');
  },

  async getStorageBreakdown(): Promise<StorageBreakdown> {
    return await request<StorageBreakdown>('/api/health/storage-breakdown');
  },

  async clearCloudCache(): Promise<{ cleared_count: number; freed_bytes: number }> {
    return await request('/api/media/clear-cache', { method: 'POST' });
  },

  async deduplicateLibrary(): Promise<{ removed_count: number; kept_count: number }> {
    return await request('/api/media/deduplicate', { method: 'POST' });
  },

  async getVpnStatus(force = false): Promise<VpnStatus> {
    return await request<VpnStatus>(`/api/vpn/status${force ? '?force=true' : ''}`);
  },

  async getWireguardStatus(): Promise<WireguardStatus> {
    return await request<WireguardStatus>('/api/vpn/wireguard');
  },

  async uploadWireguardConfig(file: File): Promise<{ message?: string }> {
    const form = new FormData();
    form.append('file', file);
    return await request('/api/vpn/wireguard', {
      method: 'POST',
      body: form,
    });
  },

  async getClientSessions(): Promise<ClientSessionInfo[]> {
    const res = await request<{ sessions: ClientSessionInfo[] }>('/api/client/sessions');
    return res.sessions || [];
  },

  async getDeviceSessions(): Promise<DeviceSessionItem[]> {
    const res = await request<{ sessions: DeviceSessionItem[] }>('/api/auth/sessions');
    return res.sessions || [];
  },

  async getAdminDeviceSessions(): Promise<DeviceSessionItem[]> {
    const res = await request<{ sessions: DeviceSessionItem[] }>('/api/auth/admin/sessions');
    return res.sessions || [];
  },

  async revokeDeviceSession(sessionId: string): Promise<void> {
    await request(`/api/auth/sessions/${encodeURIComponent(sessionId)}`, { method: 'DELETE' });
  },

  async reportPlaybackTelemetry(payload: {
    video_id: string;
    startup_ms?: number;
    rebuffer_count?: number;
    error_message?: string;
    quality?: string;
    platform?: 'web' | 'android';
  }): Promise<void> {
    await request('/api/media/telemetry/playback', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  async getAdminAnalytics(): Promise<PlaybackAnalyticsData> {
    return await request<PlaybackAnalyticsData>('/api/media/admin/analytics');
  },

  async prewarmVideo(videoId: string): Promise<void> {
    await request(`/api/media/${encodeURIComponent(videoId)}/prewarm`, { method: 'POST' });
  },

  async downloadSeasonPack(payload: {
    imdb_id: string;
    series_name: string;
    season: number;
    poster_url?: string;
  }): Promise<SeasonPackResult> {
    return await request<SeasonPackResult>('/api/discover/download-season', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },
};
