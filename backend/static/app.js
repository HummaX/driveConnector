/**
 * driveConnector Modern Web UI API Client
 * Unified client aligned 1:1 with FastAPI routes in backend/routes/*.
 */

class DriveConnectorAPI {
  constructor(baseUrl = '') {
    this.baseUrl = baseUrl;
    this.token = localStorage.getItem('dc_access_token') || null;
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
    const headers = { Accept: 'application/json', ...extraHeaders };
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

  getStreamUrl(videoId) {
    return `${this.baseUrl}/api/media/${encodeURIComponent(videoId)}/stream`;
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
}

window.dcApi = new DriveConnectorAPI();
