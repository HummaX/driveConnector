import {
  VideoItem,
  TransferItem,
  DriveConfig,
  UserSession,
  ContinueWatchingItem,
  SystemHealth
} from '../types';

const TOKEN_KEY = 'dc_auth_token';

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

async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  const headers = new Headers(options.headers || {});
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

  if (response.status === 401) {
    // If unauthorized, clear token if it was an authenticated request
    if (token && !path.includes('/api/auth/login') && !path.includes('/api/auth/register')) {
      setAuthToken(null);
      window.dispatchEvent(new CustomEvent('dc:auth-expired'));
    }
  }

  if (!response.ok) {
    let errorDetail = `Request failed: ${response.statusText}`;
    try {
      const errJson = await response.json();
      if (errJson && typeof errJson.detail === 'string') {
        errorDetail = errJson.detail;
      } else if (errJson && typeof errJson.message === 'string') {
        errorDetail = errJson.message;
      } else if (errJson) {
        errorDetail = JSON.stringify(errJson);
      }
    } catch {
      // not json
    }
    throw new Error(errorDetail);
  }

  // Handle 204 or empty response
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
  // Auth
  async getCurrentUser(): Promise<UserSession | null> {
    try {
      const data = await request<UserSession>('/api/auth/me');
      return data;
    } catch {
      return null;
    }
  },

  async login(username: string, password: string): Promise<UserSession> {
    const formData = new URLSearchParams();
    formData.append('username', username);
    formData.append('password', password);

    const res = await fetch('/api/auth/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: formData.toString(),
    });

    if (!res.ok) {
      let err = 'Login failed';
      try {
        const j = await res.json();
        err = j.detail || err;
      } catch {
        // fallback
      }
      throw new Error(err);
    }

    const data = await res.json();
    if (data.access_token) {
      setAuthToken(data.access_token);
    }
    return await api.getCurrentUser() || {
      id: 'me',
      username,
      display_name: username,
      role: 'user',
      is_admin: false,
      token: data.access_token,
    };
  },

  async register(username: string, password: string, displayName?: string): Promise<UserSession> {
    const res = await request<{ access_token?: string; user?: UserSession }>('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify({
        username,
        password,
        display_name: displayName || username,
      }),
    });
    if (res.access_token) {
      setAuthToken(res.access_token);
    }
    return (await api.getCurrentUser()) || (res.user as UserSession);
  },

  logout(): void {
    setAuthToken(null);
    try {
      fetch('/api/auth/logout', { method: 'POST' }).catch(() => {});
    } catch {
      // ignore
    }
  },

  // Media Library
  async getVideos(params?: {
    search?: string;
    filter?: string;
    sort?: string;
    order?: 'asc' | 'desc';
  }): Promise<VideoItem[]> {
    const query = new URLSearchParams();
    if (params?.search) query.set('search', params.search);
    if (params?.filter && params.filter !== 'all') query.set('category', params.filter);
    if (params?.sort) query.set('sort_by', params.sort);
    if (params?.order) query.set('order', params.order);

    const url = `/api/media${query.toString() ? `?${query.toString()}` : ''}`;
    const res = await request<{ items?: VideoItem[]; videos?: VideoItem[] } | VideoItem[]>(url);
    if (Array.isArray(res)) return res;
    return res.items || res.videos || [];
  },

  async getVideo(id: string): Promise<VideoItem> {
    return await request<VideoItem>(`/api/media/${id}`);
  },

  async toggleFavorite(id: string, favorite: boolean): Promise<VideoItem> {
    return await request<VideoItem>(`/api/media/${id}/favorite`, {
      method: 'POST',
      body: JSON.stringify({ favorite }),
    });
  },

  async deleteVideo(id: string): Promise<void> {
    await request(`/api/media/${id}`, { method: 'DELETE' });
  },

  async reextractMetadata(id: string): Promise<void> {
    await request(`/api/media/${id}/metadata/extract`, { method: 'POST' });
  },

  // File Uploads
  async uploadFile(file: File, onProgress?: (pct: number) => void): Promise<{ transfer_id: string }> {
    const formData = new FormData();
    formData.append('file', file);

    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open('POST', '/api/media/upload');

      const token = getAuthToken();
      if (token) {
        xhr.setRequestHeader('Authorization', `Bearer ${token}`);
      }

      if (xhr.upload && onProgress) {
        xhr.upload.onprogress = (e) => {
          if (e.lengthComputable) {
            onProgress(Math.round((e.loaded / e.total) * 100));
          }
        };
      }

      xhr.onload = () => {
        if (xhr.status >= 200 && xhr.status < 300) {
          try {
            resolve(JSON.parse(xhr.responseText));
          } catch {
            resolve({ transfer_id: 'upload-' + Date.now() });
          }
        } else {
          reject(new Error(xhr.responseText || 'Upload failed'));
        }
      };

      xhr.onerror = () => reject(new Error('Network error during upload'));
      xhr.send(formData);
    });
  },

  // Remote URL / Community Source Download
  async downloadUrl(url: string): Promise<{ transfer_id: string; title?: string }> {
    return await request<{ transfer_id: string; title?: string }>('/api/media/download-url', {
      method: 'POST',
      body: JSON.stringify({ url }),
    });
  },

  // Transfers
  async getActiveTransfers(): Promise<TransferItem[]> {
    const res = await request<{ transfers?: TransferItem[]; items?: TransferItem[] } | TransferItem[]>(
      '/api/media/transfers/active'
    );
    if (Array.isArray(res)) return res;
    return res.transfers || res.items || [];
  },

  async clearFinishedTransfers(): Promise<{ cleared: number }> {
    return await request<{ cleared: number }>('/api/media/transfers/clear-finished', {
      method: 'POST',
    });
  },

  // Cloud Drive Sync
  async getDriveStatus(): Promise<DriveConfig> {
    return await request<DriveConfig>('/api/sync/drive/status');
  },

  async saveDriveConfig(config: Partial<DriveConfig>): Promise<DriveConfig> {
    return await request<DriveConfig>('/api/sync/drive/config', {
      method: 'POST',
      body: JSON.stringify(config),
    });
  },

  async triggerDriveSync(): Promise<{ status: string; message: string }> {
    return await request<{ status: string; message: string }>('/api/sync/drive/trigger', {
      method: 'POST',
    });
  },

  // Continue Watching & Playback Sessions
  async getContinueWatching(): Promise<ContinueWatchingItem[]> {
    try {
      const res = await request<{ items?: ContinueWatchingItem[] } | ContinueWatchingItem[]>(
        '/api/sessions/continue-watching'
      );
      if (Array.isArray(res)) return res;
      return res.items || [];
    } catch {
      return [];
    }
  },

  async updateProgress(videoId: string, positionSeconds: number, durationSeconds: number): Promise<void> {
    try {
      await request('/api/sessions/progress', {
        method: 'POST',
        body: JSON.stringify({
          video_id: videoId,
          position_seconds: Math.floor(positionSeconds),
          duration_seconds: Math.floor(durationSeconds),
        }),
      });
    } catch {
      // silent background progress update
    }
  },

  // Health
  async getHealth(): Promise<SystemHealth> {
    return await request<SystemHealth>('/api/health');
  },
};
