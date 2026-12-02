import AsyncStorage from '@react-native-async-storage/async-storage';
import { HealthInfo } from '../types';

export const DEFAULT_SERVER_URL = 'https://app.driveconnector.site';
const STORAGE_KEY = 'cc_mobile_server_url_v1';
const LEGACY_URLS = new Set([
  'http://51.195.233.244',
  'https://www.driveconnector.site',
  'http://www.driveconnector.site',
]);

let _currentServerUrl = DEFAULT_SERVER_URL;
const _listeners = new Set<(url: string) => void>();

/**
 * Normalize a user-supplied domain or VM IP into an HTTP(S) origin with no trailing slash.
 * Defaults bare domain names to `https://` and bare IPv4 / localhost addresses to `http://`.
 */
export function normalizeServerUrl(rawInput: string): string {
  let clean = (rawInput || '').trim();
  if (!clean) return DEFAULT_SERVER_URL;
  clean = clean.replace(/\/+$/, '');
  if (!/^https?:\/\//i.test(clean)) {
    const hostOnly = clean.split('/')[0].split(':')[0];
    const isIpOrLocal =
      hostOnly === 'localhost' ||
      /^\d{1,3}(?:\.\d{1,3}){3}$/.test(hostOnly) ||
      hostOnly.endsWith('.local');
    clean = `${isIpOrLocal ? 'http' : 'https'}://${clean}`;
  }
  return clean.replace(/\/+$/, '');
}

export function getServerUrl(): string {
  return _currentServerUrl;
}

export function subscribeServerUrl(listener: (url: string) => void): () => void {
  _listeners.add(listener);
  return () => _listeners.delete(listener);
}

export async function loadServerUrl(): Promise<string> {
  try {
    const saved = await AsyncStorage.getItem(STORAGE_KEY);
    if (saved && saved.trim()) {
      const normalized = normalizeServerUrl(saved);
      if (LEGACY_URLS.has(normalized)) {
        _currentServerUrl = DEFAULT_SERVER_URL;
        await AsyncStorage.setItem(STORAGE_KEY, DEFAULT_SERVER_URL).catch(() => {});
      } else {
        _currentServerUrl = normalized;
      }
    }
  } catch {
    // ignore storage read error
  }
  return _currentServerUrl;
}

export async function setServerUrl(nextRaw: string): Promise<string> {
  const normalized = normalizeServerUrl(nextRaw);
  _currentServerUrl = normalized;
  try {
    await AsyncStorage.setItem(STORAGE_KEY, normalized);
  } catch {
    // ignore storage write error
  }
  _listeners.forEach((fn) => fn(normalized));
  return normalized;
}

export async function checkServerHealth(
  baseUrl: string,
  timeoutMs = 5000
): Promise<{ ok: boolean; health?: HealthInfo; error?: string; latencyMs: number }> {
  const clean = normalizeServerUrl(baseUrl);
  const start = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(`${clean}/api/health`, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal: controller.signal,
    });
    const latencyMs = Date.now() - start;
    if (!res.ok) {
      return { ok: false, error: `HTTP ${res.status}`, latencyMs };
    }
    const health = (await res.json()) as HealthInfo;
    return { ok: true, health, latencyMs };
  } catch (err: unknown) {
    const latencyMs = Date.now() - start;
    const msg =
      err instanceof Error
        ? err.name === 'AbortError'
          ? 'Connection timed out'
          : err.message
        : 'Server unreachable';
    return { ok: false, error: msg, latencyMs };
  } finally {
    clearTimeout(timer);
  }
}
