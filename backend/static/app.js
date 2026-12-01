/**
 * driveConnector Modern Web UI API Client
 * Unified client aligned 1:1 with FastAPI routes in backend/routes/*.
 */

class DriveConnectorAPI {
  constructor(baseUrl = '') {
    this.baseUrl = baseUrl;
    this.token = localStorage.getItem('dc_access_token') || null;
    this.clientId = this._ensureClientId();
  }

  _ensureClientId() {
    let cid = localStorage.getItem('dc_client_id');
    if (!cid || !/^[A-Za-z0-9_-]{8,64}$/.test(cid)) {
      if (window.crypto && typeof window.crypto.randomUUID === 'function') {
        cid = window.crypto.randomUUID();
      } else {
        cid = 'dc-' + Math.random().toString(16).slice(2, 10) + Date.now().toString(16);
      }
      localStorage.setItem('dc_client_id', cid);
    }
    return cid;
  }

  setToken(token) {
    this.token = token;
    if (token) {
      localStorage.setItem('dc_access_token', token);
    } else {
      localStorage.removeItem('dc_access_token');
    }
  }

  getHeaders(extraHeaders = {}) {
    const headers = { Accept: 'application/json', 'X-Client-Id': this.clientId, ...extraHeaders };
    if (this.token) {
      headers['Authorization'] = `Bearer ${this.token}`;
    }
    return headers;
  }

  async request(path, options = {}) {
    const url = `${this.baseUrl}${path}`;
    const headers = this.getHeaders(options.headers || {});
    const resp = await fetch(url, { ...options, headers });
    if (resp.status === 401) {
      this.setToken(null);
      window.dispatchEvent(new CustomEvent('dc-unauthorized'));
    }
    return resp;
  }

  async _jsonOrThrow(res, fallbackMsg) {
    let data = null;
    try {
      data = await res.json();
    } catch (_) {
      data = null;
    }
    if (!res.ok) {
      throw new Error((data && (data.detail || data.message)) || fallbackMsg);
    }
    return data;
  }

  async getHealth() {
    const res = await this.request('/api/health');
    return this._jsonOrThrow(res, 'Health check failed');
  }

  async getAuthStatus() {
    const res = await this.request('/api/auth/status');
    return this._jsonOrThrow(res, 'Failed to check sign-in status');
  }

  async login(username, password) {
    const res = await this.request('/api/auth/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password }),
    });
    const data = await this._jsonOrThrow(res, 'Sign-in failed');
    if (data && data.access_token) this.setToken(data.access_token);
    return data;
  }

  async register({ username, password, displayName = '' }) {
    const res = await this.request('/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password, display_name: displayName || undefined }),
    });
    const data = await this._jsonOrThrow(res, 'Could not create account');
    if (data && data.access_token) this.setToken(data.access_token);
    return data;
  }

  async logout() {
    try {
      await this.request('/api/auth/logout', { method: 'POST' });
    } catch (_) {}
    this.setToken(null);
  }

  async getMe() {
    const res = await this.request('/api/auth/me');
    return this._jsonOrThrow(res, 'Not signed in');
  }

  async getDriveInfo() {
    const res = await this.request('/api/sync/drive-info');
    return this._jsonOrThrow(res, 'Failed to fetch Drive account details');
  }

  async listMedia(params = {}) {
    const clean = {};
    Object.entries(params).forEach(([k, v]) => {
      if (v !== undefined && v !== null && v !== '') clean[k] = v;
    });
    const qs = new URLSearchParams(clean).toString();
    const res = await this.request(`/api/media${qs ? `?${qs}` : ''}`);
    return this._jsonOrThrow(res, 'Failed to fetch media library');
  }

  async getMedia(videoId) {
    const res = await this.request(`/api/media/${encodeURIComponent(videoId)}`);
    return this._jsonOrThrow(res, 'Failed to fetch media details');
  }

  async deleteMedia(videoId) {
    const res = await this.request(`/api/media/${encodeURIComponent(videoId)}`, {
      method: 'DELETE',
    });
    return this._jsonOrThrow(res, 'Failed to delete media');
  }

  async saveProgress(videoId, { positionSeconds, durationSeconds = null, watched = null }) {
    const body = { position_seconds: positionSeconds };
    if (durationSeconds !== null) body.duration_seconds = durationSeconds;
    if (watched !== null) body.watched = watched;
    const res = await this.request(`/api/media/${encodeURIComponent(videoId)}/progress`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    return this._jsonOrThrow(res, 'Failed to save watch progress');
  }

  async downloadToLocal(videoId) {
    const res = await this.request(`/api/media/${encodeURIComponent(videoId)}/download`, {
      method: 'POST',
    });
    return this._jsonOrThrow(res, 'Failed to start local download');
  }

  async uploadToDrive(videoId, { folderId = null, deleteLocal = false } = {}) {
    const payload = { delete_local: Boolean(deleteLocal) };
    if (folderId) payload.folder_id = folderId;
    const res = await this.request(`/api/media/${encodeURIComponent(videoId)}/upload-drive`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    return this._jsonOrThrow(res, 'Failed to start Google Drive upload');
  }

  async scanLocal() {
    const res = await this.request('/api/media/scan-local', { method: 'POST' });
    return this._jsonOrThrow(res, 'Failed to scan local folder');
  }

  async ingestUrl(url, title = null) {
    const payload = { url };
    if (title) payload.title = title;
    const res = await this.request('/api/media/ingest-url', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    return this._jsonOrThrow(res, 'Failed to queue URL download');
  }

  async getActiveTransfers() {
    const res = await this.request('/api/media/transfers/active');
    return this._jsonOrThrow(res, 'Failed to fetch transfers');
  }

  async pauseTransfer(videoId) {
    const res = await this.request(`/api/media/transfers/${encodeURIComponent(videoId)}/pause`, { method: 'POST' });
    return this._jsonOrThrow(res, 'Failed to pause transfer');
  }

  async resumeTransfer(videoId) {
    const res = await this.request(`/api/media/transfers/${encodeURIComponent(videoId)}/resume`, { method: 'POST' });
    return this._jsonOrThrow(res, 'Failed to resume transfer');
  }

  async cancelTransfer(videoId) {
    const res = await this.request(`/api/media/transfers/${encodeURIComponent(videoId)}`, { method: 'DELETE' });
    return this._jsonOrThrow(res, 'Failed to cancel transfer');
  }

  async clearFinishedTransfers() {
    const res = await this.request('/api/media/transfers/clear-finished', { method: 'POST' });
    return this._jsonOrThrow(res, 'Failed to clear finished transfers');
  }

  getStreamUrl(videoId) {
    return `${this.baseUrl}/api/media/${encodeURIComponent(videoId)}/stream`;
  }

  getDeviceDownloadUrl(videoId) {
    return `${this.baseUrl}/api/media/${encodeURIComponent(videoId)}/stream?download=1`;
  }

  getAudioUrl(videoId, trackIndex) {
    return `${this.baseUrl}/api/media/${encodeURIComponent(videoId)}/audio/${encodeURIComponent(trackIndex)}`;
  }

  getSubtitleUrl(videoId, trackIndex) {
    return `${this.baseUrl}/api/media/${encodeURIComponent(videoId)}/subtitles/${encodeURIComponent(trackIndex)}`;
  }

  async probeMedia(videoId) {
    const res = await this.request(`/api/media/${encodeURIComponent(videoId)}/probe`, {
      method: 'POST',
    });
    return this._jsonOrThrow(res, 'Failed to probe media tracks');
  }

  getThumbnailsVttUrl(videoId) {
    return `${this.baseUrl}/api/media/${encodeURIComponent(videoId)}/thumbnails.vtt`;
  }

  getPosterUrl(videoId) {
    return `${this.baseUrl}/metadata/${encodeURIComponent(videoId)}/poster.jpg`;
  }

  async getSyncConfig() {
    const res = await this.request('/api/sync/config');
    return this._jsonOrThrow(res, 'Failed to fetch Drive config');
  }

  async updateSyncConfig(config) {
    const res = await this.request('/api/sync/config', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(config),
    });
    return this._jsonOrThrow(res, 'Failed to save Drive config');
  }

  async testSyncConnection(config = null) {
    const res = await this.request('/api/sync/test', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(config || {}),
    });
    return this._jsonOrThrow(res, 'Connection test failed');
  }

  async triggerSync(folderId = null) {
    const res = await this.request('/api/sync/trigger', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ folder_id: folderId }),
    });
    return this._jsonOrThrow(res, 'Drive sync failed');
  }

  async getSyncStatus() {
    const res = await this.request('/api/sync/status');
    return this._jsonOrThrow(res, 'Failed to fetch sync status');
  }

  async getRcloneAuthStatus() {
    const res = await this.request('/api/sync/rclone/status');
    return this._jsonOrThrow(res, 'Failed to check Google Sign-In status');
  }

  async startRcloneAuth() {
    const res = await this.request('/api/sync/rclone/start', { method: 'POST' });
    return this._jsonOrThrow(res, 'Failed to start Google Sign-In');
  }

  async finishRcloneAuth({ callbackUrl, sessionId = null, folderId = null }) {
    const payload = { callback_url: callbackUrl };
    if (sessionId) payload.session_id = sessionId;
    if (folderId) payload.folder_id = folderId;
    const res = await this.request('/api/sync/rclone/finish', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    return this._jsonOrThrow(res, 'Failed to complete Google Sign-In');
  }

  async cancelRcloneAuth() {
    const res = await this.request('/api/sync/rclone/cancel', { method: 'POST' });
    return this._jsonOrThrow(res, 'Failed to cancel Google Sign-In');
  }

  uploadFile(file, folderPath = '', onProgress = null) {
    return new Promise((resolve, reject) => {
      const form = new FormData();
      form.append('file', file);
      form.append('folder_path', folderPath || '');
      const xhr = new XMLHttpRequest();
      xhr.open('POST', `${this.baseUrl}/api/media/upload`);
      if (this.token) xhr.setRequestHeader('Authorization', `Bearer ${this.token}`);
      let lastTime = performance.now();
      let lastLoaded = 0;
      xhr.upload.onprogress = (ev) => {
        if (!ev.lengthComputable || !onProgress) return;
        const now = performance.now();
        const dt = (now - lastTime) / 1000;
        const bps = dt > 0.15 ? (ev.loaded - lastLoaded) / dt : 0;
        if (dt > 0.15) { lastTime = now; lastLoaded = ev.loaded; }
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
  }

  async setMediaFlags(videoId, flags) {
    const res = await this.request(`/api/media/${encodeURIComponent(videoId)}/flags`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(flags),
    });
    return this._jsonOrThrow(res, 'Failed to update media flags');
  }

  async bulkAction(action, videoIds) {
    const res = await this.request('/api/media/bulk', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action, video_ids: videoIds }),
    });
    return this._jsonOrThrow(res, 'Bulk action failed');
  }

  async clearCloudCache() {
    const res = await this.request('/api/media/clear-cache', { method: 'POST' });
    return this._jsonOrThrow(res, 'Failed to clear cloud cache');
  }

  async getFolders() {
    const res = await this.request('/api/media/folders');
    return this._jsonOrThrow(res, 'Failed to load folders');
  }

  async getPlaylists() {
    const res = await this.request('/api/playlists');
    return this._jsonOrThrow(res, 'Failed to load playlists');
  }

  async createPlaylist(name, videoIds = []) {
    const res = await this.request('/api/playlists', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, video_ids: videoIds }),
    });
    return this._jsonOrThrow(res, 'Failed to create playlist');
  }

  async deletePlaylist(playlistId) {
    const res = await this.request(`/api/playlists/${encodeURIComponent(playlistId)}`, { method: 'DELETE' });
    return this._jsonOrThrow(res, 'Failed to delete playlist');
  }

  async updatePlaylistItems(playlistId, videoIds, mode = 'add') {
    const res = await this.request(`/api/playlists/${encodeURIComponent(playlistId)}/items`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ video_ids: videoIds, mode }),
    });
    return this._jsonOrThrow(res, 'Failed to update playlist');
  }

  async getSyncFolders() {
    const res = await this.request('/api/sync/folders');
    return this._jsonOrThrow(res, 'Failed to fetch Drive folders');
  }

  async addSyncFolder(name, folderId) {
    const res = await this.request('/api/sync/folders', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, folder_id: folderId }),
    });
    return this._jsonOrThrow(res, 'Failed to add Drive folder');
  }

  async removeSyncFolder(entryId) {
    const res = await this.request(`/api/sync/folders/${encodeURIComponent(entryId)}`, { method: 'DELETE' });
    return this._jsonOrThrow(res, 'Failed to remove Drive folder');
  }

  async setSyncSchedule(intervalMinutes) {
    const res = await this.request('/api/sync/schedule', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ interval_minutes: intervalMinutes }),
    });
    return this._jsonOrThrow(res, 'Failed to save sync schedule');
  }

  async getStorageBreakdown() {
    const res = await this.request('/api/health/storage-breakdown');
    return this._jsonOrThrow(res, 'Failed to load storage breakdown');
  }

  async getStremioCatalog({ type = 'movie', search = '', limit = 24 } = {}) {
    const clean = { type, limit: String(limit) };
    if (search && String(search).trim()) clean.search = String(search).trim();
    const qs = new URLSearchParams(clean).toString();
    const res = await this.request(`/api/stremio/catalog?${qs}`);
    return this._jsonOrThrow(res, 'Failed to fetch Stremio catalog');
  }

  async getStremioMeta(type, id) {
    const res = await this.request(`/api/stremio/meta/${encodeURIComponent(type)}/${encodeURIComponent(id)}`);
    return this._jsonOrThrow(res, 'Failed to fetch Stremio series details');
  }

  async getStremioStreams({ type = 'movie', id, addonUrl = '' }) {
    const clean = { type, id };
    if (addonUrl) clean.addon_url = addonUrl;
    const qs = new URLSearchParams(clean).toString();
    const res = await this.request(`/api/stremio/streams?${qs}`);
    return this._jsonOrThrow(res, 'Failed to fetch Stremio streams');
  }

  async downloadStremioStream(payload) {
    const res = await this.request('/api/stremio/download', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    return this._jsonOrThrow(res, 'Failed to queue Stremio download');
  }

  async startHlsSession(payload) {
    const res = await this.request('/api/hls/start', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    return this._jsonOrThrow(res, 'Failed to start HLS stream');
  }

  async seekHlsSession(sessionId, startSec) {
    const res = await this.request(`/api/hls/${encodeURIComponent(sessionId)}/seek?start=${encodeURIComponent(startSec)}`, {
      method: 'POST',
    });
    return this._jsonOrThrow(res, 'Failed to seek HLS stream');
  }

  async stopHlsSession(sessionId) {
    const res = await this.request(`/api/hls/${encodeURIComponent(sessionId)}/stop`, { method: 'POST' });
    return this._jsonOrThrow(res, 'Failed to stop HLS stream');
  }

  async enqueueSprites(payload) {
    const res = await this.request('/api/sprites/enqueue', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    return this._jsonOrThrow(res, 'Failed to enqueue WebP sprites');
  }

  async getSpriteStatus(mediaKey) {
    const res = await this.request(`/api/sprites/${encodeURIComponent(mediaKey)}/status`);
    return this._jsonOrThrow(res, 'Failed to fetch sprite status');
  }

  getSpriteSheetUrl(mediaKey, sheetNumber) {
    const padded = String(sheetNumber).padStart(3, '0');
    return `${this.baseUrl}/api/sprites/${encodeURIComponent(mediaKey)}/sheet_${padded}.webp`;
  }

  async getVpnStatus(force = false) {
    const url = force ? '/api/vpn/status?force=true' : '/api/vpn/status';
    const res = await this.request(url);
    return this._jsonOrThrow(res, 'Failed to fetch VPN status');
  }

  async getWireguardConfig() {
    const res = await this.request('/api/vpn/wireguard');
    return this._jsonOrThrow(res, 'Failed to load WireGuard config status');
  }

  async uploadWireguardConfig(file) {
    const fd = new FormData();
    fd.append('file', file);
    const res = await this.request('/api/vpn/wireguard', {
      method: 'POST',
      body: fd,
    });
    return this._jsonOrThrow(res, 'Failed to upload WireGuard config');
  }

  async registerClientSession(meta = {}) {
    const res = await this.request('/api/client/session', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ client_id: this.clientId, ...meta }),
    });
    return this._jsonOrThrow(res, 'Failed to register browser session');
  }

  async getClientSessions() {
    const res = await this.request('/api/client/sessions');
    return this._jsonOrThrow(res, 'Failed to fetch browser sessions');
  }

  async getContinueWatching() {
    const res = await this.request('/api/client/continue-watching');
    return this._jsonOrThrow(res, 'Failed to load browser Continue Watching');
  }

  async saveContinueWatching(payload) {
    const res = await this.request('/api/client/continue-watching', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ client_id: this.clientId, ...payload }),
    });
    return this._jsonOrThrow(res, 'Failed to save Continue Watching progress');
  }

  async removeContinueWatching(itemId) {
    const res = await this.request(`/api/client/continue-watching/${encodeURIComponent(itemId)}`, {
      method: 'DELETE',
    });
    return this._jsonOrThrow(res, 'Failed to remove Continue Watching item');
  }
}

window.dcApi = new DriveConnectorAPI();
