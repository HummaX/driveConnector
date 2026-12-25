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
  HealthInfo,
  HlsSessionResponse,
  PlaybackAnalyticsData,
  PlaylistItem,
  SeasonPackResult,
  SignedMediaUrls,
  StorageBreakdown,
  StreamStatusInfo,
  TransferItem,
  UserPermissions,
  UserRole,
  UserSession,
  VideoItem,
  VpnStatus,
  WireguardStatus,
} from '../types';

const TOKEN_KEY = 'dc_access_token';
const CLIENT_ID_KEY = 'dc_client_id';
let _refreshInFlight: Promise<boolean> | null = null;

// Purge any legacy JS-readable JWT from localStorage; web sessions authenticate strictly via HttpOnly cookies.
try {
  if (typeof localStorage !== 'undefined') localStorage.removeItem(TOKEN_KEY);
} catch {
  // ignore
}

function readCookie(name: string): string | null {
  if (typeof document === 'undefined') return null;
  const match = document.cookie.match(new RegExp(`(?:^|; )${name}=([^;]*)`));
  return match ? decodeURIComponent(match[1]) : null;
}

export function getAuthToken(): string | null {
  return null;
}

function setAuthToken(_token: string | null): void {
  try {
    if (typeof localStorage !== 'undefined') localStorage.removeItem(TOKEN_KEY);
  } catch {
    // ignore
  }
}

function getClientId(): string {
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
      const headers: Record<string, string> = {
        Accept: 'application/json',
        'X-Client-Id': getClientId(),
      };
      const csrf = readCookie('csrf_token');
      if (csrf) headers['X-CSRF-Token'] = csrf;
      const resp = await fetch('/api/auth/refresh', {
        method: 'POST',
        credentials: 'same-origin',
        headers,
      });
      if (!resp.ok) return false;
      return true;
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

  if (!headers.has('Content-Type') && !(options.body instanceof FormData)) {
    headers.set('Content-Type', 'application/json');
  }

  const response = await fetch(path, {
    credentials: 'same-origin',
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
    setAuthToken(null);
    window.dispatchEvent(new CustomEvent('dc-unauthorized'));
  }

  if (!response.ok) {
    let errorDetail = response.statusText || 'Request failed';
    try {
      const errJson = await response.json();
      if (errJson && typeof errJson.detail === 'string') {
        errorDetail = errJson.detail;
      } else if (errJson && Array.isArray(errJson.detail)) {
        const msgs = errJson.detail
          .map((d: unknown) =>
            typeof d === 'string'
              ? d
              : d && typeof d === 'object' && 'msg' in d
              ? String((d as { msg: unknown }).msg)
              : ''
          )
          .filter(Boolean);
        if (msgs.length > 0) errorDetail = msgs.join('; ');
      } else if (errJson && typeof errJson.message === 'string') {
        errorDetail = errJson.message;
      }
    } catch {
      // non-json error response
    }
    const err = new Error(errorDetail) as Error & { status?: number };
    err.status = response.status;
    throw err;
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
    permissions?: Partial<UserPermissions>;
  }): Promise<AdminUserItem> {
    return await request<AdminUserItem>('/api/auth/admin/users', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  async adminUpdateUser(
    username: string,
    patch: {
      role?: UserRole;
      display_name?: string;
      password?: string;
      disabled?: boolean;
      permissions?: Partial<UserPermissions>;
    }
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

  async logout(): Promise<void> {
    try {
      await request('/api/auth/logout', { method: 'POST' });
    } catch {
      // ignore network error during sign out
    }
    setAuthToken(null);
  },

  // -------------------- Media Library --------------------
  async listMedia(
    params: {
      page?: number;
      limit?: number;
      status?: string;
      search?: string;
      include_hidden?: boolean;
      only_hidden?: boolean;
      exclude_source?: string;
    } = {},
    signal?: AbortSignal
  ): Promise<{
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
    if (params.include_hidden) qs.set('include_hidden', '1');
    if (params.only_hidden) qs.set('only_hidden', '1');
    if (params.exclude_source) qs.set('exclude_source', params.exclude_source);
    const query = qs.toString();
    return await request(`/api/media${query ? `?${query}` : ''}`, { signal });
  },

  async getMedia(videoId: string): Promise<VideoItem> {
    return await request<VideoItem>(`/api/media/${encodeURIComponent(videoId)}`);
  },

  async deleteMedia(videoId: string): Promise<void> {
    await request(`/api/media/${encodeURIComponent(videoId)}`, { method: 'DELETE' });
  },

  async setMediaFlags(
    videoId: string,
    flags: { is_favorite?: boolean; watch_later?: boolean; watched?: boolean; folder_path?: string; is_hidden?: boolean }
  ): Promise<VideoItem> {
    return await request<VideoItem>(`/api/media/${encodeURIComponent(videoId)}/flags`, {
      method: 'POST',
      body: JSON.stringify(flags),
    });
  },

  async moveDriveToVault(): Promise<{ moved_count: number }> {
    return await request<{ moved_count: number }>('/api/media/vault/move-drive-to-vault', {
      method: 'POST',
    });
  },

  async bulkAction(action: string, videoIds: string[]): Promise<{ action?: string; processed?: number; failed?: string[] }> {
    return await request('/api/media/bulk', {
      method: 'POST',
      body: JSON.stringify({ action, video_ids: videoIds }),
    });
  },

  async saveProgress(
    videoId: string,
    payload: { positionSeconds: number; durationSeconds?: number | null; watched?: boolean | null; keepalive?: boolean }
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
      keepalive: Boolean(payload.keepalive),
      body: JSON.stringify(body),
    });
  },

  async downloadToLocal(videoId: string): Promise<{ status: string }> {
    return await request(`/api/media/${encodeURIComponent(videoId)}/download`, { method: 'POST' });
  },

  async uploadToDrive(
    videoId: string,
    opts: { folderId?: string; accountId?: string; deleteLocal?: boolean } = {}
  ): Promise<{ status: string; transfer_id?: string }> {
    const payload: Record<string, unknown> = { delete_local: Boolean(opts.deleteLocal) };
    if (opts.folderId) payload.folder_id = opts.folderId;
    if (opts.accountId) payload.account_id = opts.accountId;
    return await request(`/api/media/${encodeURIComponent(videoId)}/upload-drive`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  async scanLocal(): Promise<{ scanned?: number; added?: number; added_count?: number }> {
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
    onProgress?: (stats: { loaded: number; total: number; speedBps: number }) => void,
    signal?: AbortSignal,
    _retried = false
  ): Promise<{ status: string; video?: VideoItem }> {
    return new Promise((resolve, reject) => {
      if (signal?.aborted) {
        reject(new Error('Upload cancelled'));
        return;
      }
      const form = new FormData();
      form.append('file', file);
      form.append('folder_path', folderPath || '');
      const xhr = new XMLHttpRequest();
      xhr.open('POST', '/api/media/upload');
      xhr.withCredentials = true;
      const csrf = readCookie('csrf_token');
      if (csrf) xhr.setRequestHeader('X-CSRF-Token', csrf);
      xhr.setRequestHeader('X-Client-Id', getClientId());

      const onAbort = () => xhr.abort();
      signal?.addEventListener('abort', onAbort, { once: true });

      let lastTime = performance.now();
      let lastLoaded = 0;
      let lastBps = 0;
      xhr.upload.onprogress = (ev) => {
        if (!ev.lengthComputable || !onProgress) return;
        const now = performance.now();
        const dt = (now - lastTime) / 1000;
        if (dt < 0.18 && ev.loaded < ev.total) return;
        if (dt > 0.05 && ev.loaded >= lastLoaded) {
          lastBps = (ev.loaded - lastLoaded) / dt;
          lastTime = now;
          lastLoaded = ev.loaded;
        }
        onProgress({ loaded: ev.loaded, total: ev.total, speedBps: lastBps });
      };
      xhr.onload = async () => {
        signal?.removeEventListener('abort', onAbort);
        if (xhr.status === 401 && !_retried) {
          const refreshed = await trySilentRefresh();
          if (refreshed) {
            api.uploadFile(file, folderPath, onProgress, signal, true).then(resolve, reject);
            return;
          }
          setAuthToken(null);
          window.dispatchEvent(new CustomEvent('dc-unauthorized'));
        }
        let data: { status?: string; video?: VideoItem; detail?: string } = {};
        if (xhr.responseText) {
          try {
            data = JSON.parse(xhr.responseText);
          } catch {
            // Non-JSON proxy/server error body (e.g. 413 Request Entity Too Large HTML)
          }
        }
        if (xhr.status >= 200 && xhr.status < 300) {
          resolve({ status: data.status || 'ok', video: data.video });
        } else {
          reject(new Error(data.detail || `Upload failed (${xhr.status || 'network'})`));
        }
      };
      xhr.onabort = () => {
        signal?.removeEventListener('abort', onAbort);
        reject(new Error('Upload cancelled'));
      };
      xhr.onerror = () => {
        signal?.removeEventListener('abort', onAbort);
        reject(new Error('Network error during upload'));
      };
      xhr.send(form);
    });
  },

  // -------------------- Transfers --------------------
  async getActiveTransfers(includeHidden = false): Promise<TransferItem[]> {
    const suffix = includeHidden ? '?include_hidden=1' : '';
    const res = await request<{ transfers: TransferItem[] }>(`/api/media/transfers/active${suffix}`);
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

  async clearFinishedTransfers(includeHidden = false): Promise<TransferItem[]> {
    const suffix = includeHidden ? '?include_hidden=1' : '';
    const res = await request<{ transfers: TransferItem[] }>(`/api/media/transfers/clear-finished${suffix}`, {
      method: 'POST',
    });
    return res.transfers || [];
  },

  // -------------------- Google Drive --------------------
  async getSyncConfig(): Promise<DriveConfig> {
    return await request<DriveConfig>('/api/sync/config');
  },

  async updateSyncConfig(payload: { folder_id?: string; clear_credentials?: boolean }): Promise<DriveConfig & { removed_cloud_videos?: number }> {
    return await request<DriveConfig & { removed_cloud_videos?: number }>('/api/sync/config', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  async purgeDisconnectedCloudVideos(includeAllCloud = false): Promise<{
    removed_count: number;
    remaining_cloud_count: number;
  }> {
    return await request('/api/sync/purge-disconnected', {
      method: 'POST',
      body: JSON.stringify({ include_all_cloud: includeAllCloud }),
    });
  },

  async getDriveInfo(): Promise<{ connected: boolean; drive_account: DriveAccountInfo | null; config: DriveConfig }> {
    return await request('/api/sync/drive-info');
  },

  async triggerSync(
    folderId?: string | null,
    accountId?: string | null
  ): Promise<{ status: string; total_cataloged: number }> {
    return await request('/api/sync/trigger', {
      method: 'POST',
      body: JSON.stringify({
        folder_id: folderId || null,
        account_id: accountId || undefined,
      }),
    });
  },

  async setSyncSchedule(intervalMinutes: number): Promise<{ auto_sync_interval_minutes: number }> {
    return await request('/api/sync/schedule', {
      method: 'POST',
      body: JSON.stringify({ interval_minutes: intervalMinutes }),
    });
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

  async removeDriveAccount(accountId: string): Promise<{ deleted: boolean; account_id?: string; removed_cloud_videos?: number }> {
    return await request(`/api/sync/accounts/${encodeURIComponent(accountId)}`, {
      method: 'DELETE',
    });
  },

  async browseDriveAccount(
    accountId: string,
    folderId: string = 'root',
    search: string = '',
    pageToken: string = '',
    fetchAll: boolean = true,
    opts?: {
      view?: string;
      fileType?: string;
      minSize?: number;
      modifiedDays?: number;
      owner?: string;
      starredOnly?: boolean;
      pageSize?: number;
    }
  ): Promise<{
    account_id?: string;
    view?: string;
    folder_id: string;
    search: string;
    next_page_token?: string | null;
    total_count?: number;
    items: Array<{
      id: string;
      name: string;
      mime_type: string;
      is_folder: boolean;
      is_shared_drive?: boolean;
      is_workspace_doc?: boolean;
      size: number;
      created_time?: string | null;
      modified_time?: string | null;
      viewed_time?: string | null;
      parents?: string[];
      starred?: boolean;
      trashed?: boolean;
      shared?: boolean;
      web_view_link?: string | null;
      has_thumbnail?: boolean;
      thumbnail_url?: string | null;
      md5_checksum?: string | null;
      description?: string;
      owner_name?: string;
      owner_email?: string;
      owners?: Array<{ display_name: string; email: string; photo_url?: string | null }>;
      can_edit?: boolean;
      can_trash?: boolean;
      can_delete?: boolean;
      can_share?: boolean;
      can_copy?: boolean;
      width?: number | null;
      height?: number | null;
      duration_ms?: number | null;
      account_id?: string;
      account_email?: string;
      account_label?: string;
    }>;
  }> {
    const params = new URLSearchParams();
    params.set('folder_id', folderId || 'root');
    if (opts?.view) params.set('view', opts.view);
    if (search.trim()) params.set('search', search.trim());
    if (opts?.fileType && opts.fileType !== 'all') params.set('file_type', opts.fileType);
    if (opts?.minSize && opts.minSize > 0) params.set('min_size', String(opts.minSize));
    if (opts?.modifiedDays && opts.modifiedDays > 0) params.set('modified_days', String(opts.modifiedDays));
    if (opts?.owner && opts.owner !== 'all') params.set('owner', opts.owner);
    if (opts?.starredOnly) params.set('starred_only', 'true');
    if (opts?.pageSize) params.set('page_size', String(opts.pageSize));
    if (pageToken) params.set('page_token', pageToken);
    params.set('fetch_all', fetchAll ? 'true' : 'false');
    return await request(`/api/sync/accounts/${encodeURIComponent(accountId)}/browse?${params.toString()}`);
  },

  async getDriveAccountQuotas(force: boolean = false): Promise<{
    accounts: Array<{
      account_id: string;
      label: string;
      email: string;
      display_name: string;
      is_primary: boolean;
      quota: {
        limit_bytes: number;
        usage_bytes: number;
        usage_in_drive_bytes: number;
        usage_in_trash_bytes: number;
        free_bytes: number;
        percent_used: number;
      };
    }>;
    combined_quota: {
      limit_bytes: number;
      usage_bytes: number;
      usage_in_trash_bytes: number;
      free_bytes: number;
      percent_used: number;
    };
  }> {
    return await request(`/api/sync/accounts/quotas${force ? '?force=true' : ''}`);
  },

  async getDriveStorageInsights(accountId: string = 'all'): Promise<any> {
    return await request(`/api/sync/storage/insights?account_id=${encodeURIComponent(accountId || 'all')}`);
  },

  async getDriveFileDetails(accountId: string, fileId: string): Promise<any> {
    return await request(
      `/api/sync/accounts/${encodeURIComponent(accountId)}/files/${encodeURIComponent(fileId)}/details`
    );
  },

  async starDriveFile(accountId: string, fileId: string, starred: boolean): Promise<{ id: string; starred: boolean }> {
    return await request(
      `/api/sync/accounts/${encodeURIComponent(accountId)}/files/${encodeURIComponent(fileId)}/star`,
      { method: 'PATCH', body: JSON.stringify({ starred }) }
    );
  },

  async copyDriveFile(
    accountId: string,
    fileId: string,
    opts?: { name?: string; targetFolderId?: string }
  ): Promise<any> {
    return await request(
      `/api/sync/accounts/${encodeURIComponent(accountId)}/files/${encodeURIComponent(fileId)}/copy`,
      {
        method: 'POST',
        body: JSON.stringify({
          name: opts?.name || undefined,
          target_folder_id: opts?.targetFolderId || undefined,
        }),
      }
    );
  },

  async restoreDriveFile(accountId: string, fileId: string): Promise<{ restored: boolean; id: string }> {
    return await request(
      `/api/sync/accounts/${encodeURIComponent(accountId)}/files/${encodeURIComponent(fileId)}/restore`,
      { method: 'POST' }
    );
  },

  async emptyDriveTrash(accountId: string): Promise<{ emptied: boolean }> {
    return await request(`/api/sync/accounts/${encodeURIComponent(accountId)}/trash`, {
      method: 'DELETE',
    });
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
  ): Promise<{ action: string; processed: number; succeeded_ids: string[]; failed: Array<{ id: string; error: string }> }> {
    return await request(`/api/sync/accounts/${encodeURIComponent(accountId)}/batch`, {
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
    return await request(
      `/api/sync/accounts/${encodeURIComponent(accountId)}/files/${encodeURIComponent(fileId)}/sharing`
    );
  },

  async updateDriveFileSharing(
    accountId: string,
    fileId: string,
    enabled: boolean,
    role: 'reader' | 'commenter' | 'writer' = 'reader'
  ): Promise<any> {
    return await request(
      `/api/sync/accounts/${encodeURIComponent(accountId)}/files/${encodeURIComponent(fileId)}/sharing`,
      { method: 'POST', body: JSON.stringify({ enabled, role }) }
    );
  },

  async deleteDriveFilePermission(accountId: string, fileId: string, permissionId: string): Promise<any> {
    return await request(
      `/api/sync/accounts/${encodeURIComponent(accountId)}/files/${encodeURIComponent(fileId)}/sharing/${encodeURIComponent(permissionId)}`,
      { method: 'DELETE' }
    );
  },

  async prewarmDriveFile(accountId: string, fileId: string): Promise<{ warmed_bytes: number; ready: boolean }> {
    return await request(
      `/api/sync/accounts/${encodeURIComponent(accountId)}/files/${encodeURIComponent(fileId)}/prewarm`,
      { method: 'POST' }
    );
  },

  async getDriveFileTelemetry(accountId: string, fileId: string): Promise<{
    fetching: boolean;
    speed_bytes_sec: number;
    speed_mbs: number;
    cached_bytes: number;
    total_bytes: number;
    active_workers: number;
  }> {
    return await request(
      `/api/sync/accounts/${encodeURIComponent(accountId)}/files/${encodeURIComponent(fileId)}/telemetry`
    );
  },

  async pauseDriveTransfer(transferId: string): Promise<{ paused: boolean }> {
    return await request(`/api/sync/transfer/${encodeURIComponent(transferId)}/pause`, { method: 'POST' });
  },

  async resumeDriveTransfer(transferId: string): Promise<{ resumed: boolean }> {
    return await request(`/api/sync/transfer/${encodeURIComponent(transferId)}/resume`, { method: 'POST' });
  },

  async retryDriveTransfer(transferId: string): Promise<{ transfer: Record<string, unknown> }> {
    return await request(`/api/sync/transfer/${encodeURIComponent(transferId)}/retry`, { method: 'POST' });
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

  async renameDriveFile(
    accountId: string,
    fileId: string,
    name: string
  ): Promise<{ id: string; name: string; modified_time?: string | null }> {
    return await request(
      `/api/sync/accounts/${encodeURIComponent(accountId)}/files/${encodeURIComponent(fileId)}/rename`,
      {
        method: 'PATCH',
        body: JSON.stringify({ name }),
      }
    );
  },

  async moveDriveFile(
    accountId: string,
    fileId: string,
    targetFolderId: string,
    sourceFolderId?: string
  ): Promise<{ id: string; name: string; parents?: string[] }> {
    return await request(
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

  async deleteDriveFile(
    accountId: string,
    fileId: string,
    permanent: boolean = false
  ): Promise<{ deleted: boolean; trashed: boolean; id: string }> {
    const qs = permanent ? '?permanent=true' : '';
    return await request(
      `/api/sync/accounts/${encodeURIComponent(accountId)}/files/${encodeURIComponent(fileId)}${qs}`,
      { method: 'DELETE' }
    );
  },

  async uploadFileToDriveFolder(
    accountId: string,
    file: File,
    parentId: string = 'root'
  ): Promise<{ uploaded: boolean; id: string; name: string; size: number }> {
    const fd = new FormData();
    fd.append('file', file);
    fd.append('parent_id', parentId || 'root');
    return await request(`/api/sync/accounts/${encodeURIComponent(accountId)}/upload`, {
      method: 'POST',
      body: fd,
    });
  },

  async getDriveFileSignedUrls(
    accountId: string,
    fileId: string
  ): Promise<{
    file_id: string;
    account_id: string;
    stream_url: string;
    download_url: string;
    thumbnail_url: string;
  }> {
    return await request(
      `/api/sync/accounts/${encodeURIComponent(accountId)}/files/${encodeURIComponent(fileId)}/signed-urls`
    );
  },

  async importDriveFileToServer(
    accountId: string,
    fileId: string,
    opts: { isHidden?: boolean; folderPath?: string } = {}
  ): Promise<{ status: string; video?: VideoItem }> {
    return await request(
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

  // -------------------- Admin Colab AI Accounts & GPU Settings --------------------
  async getAdminAiStatus(): Promise<{
    colab_installed: boolean;
    colab_version: string;
    ffmpeg_installed: boolean;
    ffmpeg_version: string;
    keyring_alt_installed: boolean;
    ready: boolean;
    gpu_ladder: string[];
    circuit_breaker?: { open: boolean; remaining_seconds: number; reason: string };
  }> {
    return await request('/api/admin/ai-accounts/status');
  },

  async resetAdminAiCircuitBreaker(): Promise<{ reset: boolean }> {
    return await request('/api/admin/ai-accounts/circuit-reset', { method: 'POST' });
  },

  async getAdminAiAccounts(): Promise<{
    accounts: Array<{
      account_id: string;
      email: string;
      label: string;
      plan?: string;
      is_active: boolean;
      token_status: 'connected' | 'reauth_required' | string;
      cached_compute_units: number | null;
      ineligible_gpus: string[];
      last_checked_at?: string;
      created_at?: string;
    }>;
    gpu_preference: string;
    active_account_id: string;
    auto_fallback: boolean;
    gpu_ladder: string[];
  }> {
    return await request('/api/admin/ai-accounts');
  },

  async getAdminAiUsage(): Promise<{
    total_jobs: number;
    total_runtime_seconds: number;
    total_cu_estimated: number;
    by_gpu: Array<{ gpu_tier: string; jobs: number; runtime_seconds: number; cu_estimated: number }>;
    by_account: Array<{ account: string; jobs: number; runtime_seconds: number; cu_estimated: number }>;
    recent_runs: Array<{
      job_id: string;
      timestamp: string;
      video_title: string;
      source_type: string;
      owner_username: string;
      account_email: string;
      gpu_tier: string;
      engine: string;
      video_duration_seconds: number;
      runtime_seconds: number;
      cu_estimated: number;
      cue_count: number;
      status: string;
    }>;
  }> {
    return await request('/api/admin/ai-accounts/usage');
  },

  async startAdminAiOauth(): Promise<{ session_id: string; auth_url: string; expires_in: number }> {
    return await request('/api/admin/ai-accounts/oauth/start', { method: 'POST' });
  },

  async completeAdminAiOauth(payload: {
    session_id: string;
    auth_code: string;
    label?: string;
  }): Promise<{ account: any }> {
    return await request('/api/admin/ai-accounts/oauth/complete', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  async refreshAdminAiAccount(accountId: string): Promise<{ account: any }> {
    return await request(`/api/admin/ai-accounts/${encodeURIComponent(accountId)}/refresh`, {
      method: 'POST',
    });
  },

  async updateAdminAiSettings(payload: {
    gpu_preference?: string;
    active_account_id?: string;
    auto_fallback?: boolean;
  }): Promise<any> {
    return await request('/api/admin/ai-accounts/settings', {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
  },

  async deleteAdminAiAccount(accountId: string): Promise<{ deleted: boolean }> {
    return await request(`/api/admin/ai-accounts/${encodeURIComponent(accountId)}`, {
      method: 'DELETE',
    });
  },

  // -------------------- GPU Subtitles & Interactive Transcripts --------------------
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
    return await request('/api/subtitles/generate', {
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
      fallback_reason?: string;
      cue_count: number;
      duration_seconds?: number;
      vtt_url: string;
      srt_url: string;
      json_url: string;
      created_at?: string;
    }>;
    active_job: any | null;
  }> {
    return await request(
      `/api/subtitles/${encodeURIComponent(sourceType)}/${encodeURIComponent(sourceId)}`
    );
  },

  async deleteSubtitleTrack(trackId: string): Promise<{ deleted: boolean }> {
    return await request(`/api/subtitles/${encodeURIComponent(trackId)}`, { method: 'DELETE' });
  },

  async cancelSubtitleJob(jobId: string): Promise<{ cancelled: boolean }> {
    return await request(`/api/subtitles/jobs/${encodeURIComponent(jobId)}/cancel`, { method: 'POST' });
  },

  // -------------------- Playlists --------------------
  async getPlaylists(): Promise<PlaylistItem[]> {
    const res = await request<{ playlists: PlaylistItem[] }>('/api/playlists');
    return res.playlists || [];
  },

  async createPlaylist(name: string, videoIds: string[] = []): Promise<PlaylistItem> {
    const res = await request<PlaylistItem | { playlist: PlaylistItem }>('/api/playlists', {
      method: 'POST',
      body: JSON.stringify({ name, video_ids: videoIds }),
    });
    return ('playlist' in res && res.playlist ? res.playlist : res) as PlaylistItem;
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

  async saveContinueWatching(
    payload: {
      item_id: string;
      title: string;
      position_seconds: number;
      duration_seconds: number;
      poster_url?: string | null;
      source_type?: string;
    },
    opts?: { keepalive?: boolean }
  ): Promise<void> {
    await request('/api/client/continue-watching', {
      method: 'POST',
      keepalive: Boolean(opts?.keepalive),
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
  async getCatalog(
    params: { type?: 'movie' | 'series'; search?: string; limit?: number } = {},
    signal?: AbortSignal
  ): Promise<{
    items: CatalogItem[];
    error?: string | null;
  }> {
    const qs = new URLSearchParams({
      type: params.type || 'movie',
      limit: String(params.limit || 24),
    });
    if (params.search && params.search.trim()) qs.set('search', params.search.trim());
    return await request(`/api/discover/catalog?${qs.toString()}`, { signal });
  },

  async getCatalogMeta(
    type: 'movie' | 'series',
    id: string,
    signal?: AbortSignal
  ): Promise<{
    network?: string | null;
    seasons?: number[];
    episodes?: Array<{ id: string; season: number; episode: number; title?: string; name?: string; released?: string }>;
    videos?: Array<{ id: string; season: number; episode: number; title?: string; name?: string }>;
  }> {
    return await request(`/api/discover/meta/${encodeURIComponent(type)}/${encodeURIComponent(id)}`, {
      signal,
    });
  },

  async getCatalogStreams(
    params: { type: 'movie' | 'series'; id: string },
    signal?: AbortSignal
  ): Promise<{
    streams: CatalogStream[];
    vpn_required?: boolean;
  }> {
    const qs = new URLSearchParams({ type: params.type, id: params.id });
    return await request(`/api/discover/streams?${qs.toString()}`, { signal });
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

  // -------------------- Asset & Signed Stream URLs + HLS --------------------
  async getSignedMediaUrls(videoId: string): Promise<SignedMediaUrls> {
    return await request<SignedMediaUrls>(`/api/media/${encodeURIComponent(videoId)}/signed-urls`, {
      method: 'POST',
    });
  },

  async startLocalHls(
    videoId: string,
    opts: { startSeconds?: number; quality?: string; audioTrack?: number | null } = {},
    signal?: AbortSignal
  ): Promise<HlsSessionResponse> {
    return await request<HlsSessionResponse>(`/api/media/${encodeURIComponent(videoId)}/hls/start`, {
      method: 'POST',
      signal,
      body: JSON.stringify({
        start_seconds: Math.max(0, Number(opts.startSeconds || 0)),
        quality: opts.quality || 'auto',
        audio_track: opts.audioTrack != null && opts.audioTrack >= 0 ? opts.audioTrack : null,
      }),
    });
  },

  async seekHlsSession(
    sessionId: string,
    startSeconds: number
  ): Promise<{
    session_id: string;
    playlist_url: string;
    stream_offset_sec: number;
    duration_seconds: number;
  }> {
    return await request(`/api/hls/${encodeURIComponent(sessionId)}/seek`, {
      method: 'POST',
      body: JSON.stringify({ start: Math.max(0, Number(startSeconds || 0)) }),
    });
  },

  async stopHlsSession(sessionId: string, opts: { keepalive?: boolean } = {}): Promise<void> {
    await request(`/api/hls/${encodeURIComponent(sessionId)}/stop`, {
      method: 'POST',
      keepalive: opts.keepalive,
    });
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

  async deduplicateMedia(
    includeHidden = true
  ): Promise<{ removed_count: number; kept_count: number }> {
    const q = includeHidden ? '?include_hidden=1' : '?include_hidden=0';
    return await request(`/api/media/deduplicate${q}`, { method: 'POST' });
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

  async revokeOtherDeviceSessions(): Promise<{ revoked_count: number }> {
    return await request('/api/auth/sessions/revoke-others', { method: 'POST' });
  },

  async cleanupAdminDeviceSessions(): Promise<{ removed_duplicates: number; remaining: number }> {
    return await request('/api/auth/admin/sessions/cleanup', { method: 'POST' });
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

  async getStreamStatus(videoId: string): Promise<StreamStatusInfo> {
    return await request<StreamStatusInfo>(`/api/media/${encodeURIComponent(videoId)}/stream-status`);
  },

  async getAppPrefs(): Promise<{
    has_saved: boolean;
    rg_trans_focus: boolean;
    web_view_mode: 'grid' | 'list' | 'folders';
    web_autoplay_next: boolean;
    web_theme: 'dark' | 'light';
    dismissed_update_commit: string;
  }> {
    return await request('/api/media/user-prefs/app');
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
