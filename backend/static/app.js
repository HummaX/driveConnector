/**
 * driveConnector Modern Web UI Client
 * Handles authentication, catalog browsing, media streaming, and cloud synchronization.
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
    const headers = { 'Accept': 'application/json', ...extraHeaders };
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

  async getHealth() {
    const res = await this.request('/api/health');
    return res.json();
  }

  async login(username, password) {
    const res = await fetch(`${this.baseUrl}/api/auth/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password })
    });
    if (!res.ok) {
      const err = await res.json();
      throw new Error(err.detail || 'Login failed');
    }
    const data = await res.json();
    this.setToken(data.access_token);
    return data;
  }

  async getMe() {
    const res = await this.request('/api/auth/me');
    if (!res.ok) throw new Error('Not authenticated');
    return res.json();
  }

  async listMedia(params = {}) {
    const qs = new URLSearchParams(params).toString();
    const res = await this.request(`/api/media?${qs}`);
    if (!res.ok) throw new Error('Failed to fetch media');
    return res.json();
  }

  async getMedia(videoId) {
    const res = await this.request(`/api/media/${encodeURIComponent(videoId)}`);
    if (!res.ok) throw new Error('Failed to fetch video details');
    return res.json();
  }

  async deleteMedia(videoId) {
    const res = await this.request(`/api/media/${encodeURIComponent(videoId)}`, {
      method: 'DELETE'
    });
    if (!res.ok) throw new Error('Failed to delete media');
    return res.json();
  }

  getStreamUrl(videoId) {
    return `${this.baseUrl}/api/media/${encodeURIComponent(videoId)}/stream`;
  }

  getThumbnailsVttUrl(videoId) {
    return `${this.baseUrl}/api/media/${encodeURIComponent(videoId)}/thumbnails.vtt`;
  }

  getPosterUrl(videoId) {
    return `${this.baseUrl}/metadata/${encodeURIComponent(videoId)}/poster.jpg`;
  }

  async getSyncConfig() {
    const res = await this.request('/api/sync/config');
    return res.json();
  }

  async updateSyncConfig(config) {
    const res = await this.request('/api/sync/config', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(config)
    });
    return res.json();
  }

  async triggerSync(folderId = null) {
    const res = await this.request('/api/sync/trigger', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ folder_id: folderId })
    });
    return res.json();
  }

  async getSyncStatus() {
    const res = await this.request('/api/sync/status');
    return res.json();
  }
}

// Global API client instance
window.dcApi = new DriveConnectorAPI();
