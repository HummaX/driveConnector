import { useEffect, useState } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as FileSystem from 'expo-file-system';
import { api } from './api';
import { getAuthToken } from './authStorage';
import { getServerUrl } from './serverConfig';
import { getRgMediaHeaders, RgGifItem } from '../utils/redgifsParser';
import {
  selectTravelPackCandidates,
  TravelPackEntry,
  TravelPackManifestItem,
} from '../utils/travelPackUtils';

const TRAVEL_PACK_KEY = 'cc_travel_pack_v1';
const VAULT_PACK_DIR = `${FileSystem.documentDirectory || ''}vault_pack/`;

export interface TravelPackState {
  status: 'idle' | 'caching';
  entries: TravelPackEntry[];
  completed: number;
  total: number;
  totalBytes: number;
  lastError: string | null;
}

function buildAbsoluteDownloadUrl(rawUrl: string): string {
  const s = String(rawUrl || '').trim();
  if (/^https?:\/\//i.test(s)) return s;
  const base = getServerUrl().replace(/\/+$/, '');
  return `${base}${s.startsWith('/') ? s : `/${s}`}`;
}

class TravelPackManager {
  private state: TravelPackState = {
    status: 'idle',
    entries: [],
    completed: 0,
    total: 0,
    totalBytes: 0,
    lastError: null,
  };
  private listeners = new Set<(s: TravelPackState) => void>();
  private initialized = false;
  private cancelFlag = false;
  private buildGeneration = 0;

  async ensureHiddenVaultDir(): Promise<void> {
    if (!FileSystem.documentDirectory) return;
    const info = await FileSystem.getInfoAsync(VAULT_PACK_DIR);
    if (!info.exists) {
      await FileSystem.makeDirectoryAsync(VAULT_PACK_DIR, { intermediates: true });
    }
    const nomediaPath = `${VAULT_PACK_DIR}.nomedia`;
    const nmInfo = await FileSystem.getInfoAsync(nomediaPath).catch(() => ({ exists: false }));
    if (!nmInfo.exists) {
      await FileSystem.writeAsStringAsync(nomediaPath, '').catch(() => {});
    }
  }

  async init(): Promise<void> {
    if (this.initialized) return;
    this.initialized = true;
    try {
      await this.ensureHiddenVaultDir();
      const raw = await AsyncStorage.getItem(TRAVEL_PACK_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw) as TravelPackEntry[];
      if (!Array.isArray(parsed)) return;

      const valid: TravelPackEntry[] = [];
      for (const entry of parsed) {
        if (!entry?.localUri) continue;
        const fInfo = await FileSystem.getInfoAsync(entry.localUri).catch(() => ({ exists: false, size: 0 }));
        if (fInfo.exists) {
          const sizeBytes = typeof fInfo.size === 'number' && fInfo.size > 0 ? fInfo.size : entry.sizeBytes || 0;
          valid.push({ ...entry, sizeBytes });
        }
      }
      this.state = {
        ...this.state,
        entries: valid,
        totalBytes: valid.reduce((acc, it) => acc + (it.sizeBytes || 0), 0),
      };
      this.emit();
    } catch {
      // ignore cache init failures
    }
  }

  subscribe(cb: (s: TravelPackState) => void): () => void {
    this.listeners.add(cb);
    cb({ ...this.state });
    return () => this.listeners.delete(cb);
  }

  getState(): TravelPackState {
    return { ...this.state };
  }

  private emit(): void {
    const snap: TravelPackState = { ...this.state };
    this.listeners.forEach((cb) => cb(snap));
  }

  private async persistEntries(entries: TravelPackEntry[]): Promise<void> {
    try {
      await AsyncStorage.setItem(TRAVEL_PACK_KEY, JSON.stringify(entries));
    } catch {
      // ignore storage write error
    }
  }

  private async downloadCandidate(item: TravelPackManifestItem): Promise<TravelPackEntry | null> {
    const safeId = `${item.source}_${item.id}`.replace(/[^a-zA-Z0-9_-]/g, '_');
    const destUri = `${VAULT_PACK_DIR}${safeId}.mp4`;
    const token = getAuthToken();
    const headers: Record<string, string> = item.needs_auth
      ? token
        ? { Authorization: `Bearer ${token}` }
        : {}
      : getRgMediaHeaders();

    const urls = [item.url, item.fallback_url].filter((u): u is string => Boolean(u));
    for (const candidateUrl of urls) {
      if (this.cancelFlag) return null;
      const absUrl = buildAbsoluteDownloadUrl(candidateUrl);
      try {
        const res = await FileSystem.downloadAsync(absUrl, destUri, { headers });
        if (res.status >= 200 && res.status < 300) {
          const info = await FileSystem.getInfoAsync(destUri);
          const size = info.exists && typeof info.size === 'number' ? info.size : 0;
          if (size >= 16_384) {
            let localPosterUri = '';
            if (item.poster_url) {
              try {
                const pDest = `${VAULT_PACK_DIR}${safeId}.jpg`;
                const pUrl = buildAbsoluteDownloadUrl(item.poster_url);
                const pRes = await FileSystem.downloadAsync(pUrl, pDest, { headers });
                if (pRes.status >= 200 && pRes.status < 300) {
                  localPosterUri = pDest;
                }
              } catch {
                // poster is optional
              }
            }
            return {
              id: item.id,
              source: item.source,
              title: item.title || item.user_name || 'Clip',
              userName: item.user_name || 'vault',
              tags: item.tags || [],
              duration: Number(item.duration || 0),
              localUri: destUri,
              localPosterUri: localPosterUri || undefined,
              sizeBytes: size,
              cachedAt: Date.now(),
              remoteUrl: absUrl,
            };
          }
        }
        await FileSystem.deleteAsync(destUri, { idempotent: true }).catch(() => {});
      } catch {
        await FileSystem.deleteAsync(destUri, { idempotent: true }).catch(() => {});
      }
    }
    return null;
  }

  async buildPack(limit = 40, fallbackRgItems: RgGifItem[] = []): Promise<TravelPackEntry[]> {
    await this.init();
    if (this.state.status === 'caching') return this.state.entries;
    await this.ensureHiddenVaultDir();

    const gen = ++this.buildGeneration;
    this.cancelFlag = false;
    this.state = { ...this.state, status: 'caching', completed: 0, total: limit, lastError: null };
    this.emit();

    let serverItems: TravelPackManifestItem[] = [];
    try {
      const manifestRes = await api.getTravelPackManifest(limit);
      serverItems = manifestRes.items || [];
    } catch {
      // Offline / unreachable server: fall back cleanly to local Rg items
    }
    if (gen !== this.buildGeneration) return this.state.entries;

    const candidates = selectTravelPackCandidates(serverItems, fallbackRgItems, limit);
    if (candidates.length === 0) {
      this.state = {
        ...this.state,
        status: 'idle',
        completed: 0,
        total: 0,
        lastError: 'No clips available to cache yet',
      };
      this.emit();
      return this.state.entries;
    }

    this.state = { ...this.state, total: candidates.length };
    this.emit();

    const existingMap = new Map<string, TravelPackEntry>();
    for (const e of this.state.entries) {
      const fInfo = await FileSystem.getInfoAsync(e.localUri).catch(() => ({ exists: false }));
      if (fInfo.exists) {
        existingMap.set(`${e.source}:${e.id}`, e);
      }
    }
    if (gen !== this.buildGeneration) return this.state.entries;

    const nextEntries: TravelPackEntry[] = [];
    let cursor = 0;
    let doneCount = 0;
    const concurrency = 3;

    const runWorker = async () => {
      while (!this.cancelFlag && gen === this.buildGeneration) {
        const idx = cursor++;
        if (idx >= candidates.length) return;
        const cand = candidates[idx];
        const key = `${cand.source}:${cand.id}`;
        const reused = existingMap.get(key);
        if (reused) {
          nextEntries.push(reused);
        } else {
          const dl = await this.downloadCandidate(cand);
          if (gen !== this.buildGeneration) return;
          if (dl) nextEntries.push(dl);
        }
        doneCount += 1;
        this.state = {
          ...this.state,
          completed: doneCount,
          totalBytes: nextEntries.reduce((acc, it) => acc + (it.sizeBytes || 0), 0),
        };
        this.emit();
      }
    };

    await Promise.all(Array.from({ length: concurrency }, () => runWorker()));
    if (gen !== this.buildGeneration) return this.state.entries;

    const finalEntries = this.cancelFlag
      ? [...existingMap.values(), ...nextEntries.filter((x) => !existingMap.has(`${x.source}:${x.id}`))]
      : nextEntries;

    if (!this.cancelFlag && gen === this.buildGeneration && FileSystem.documentDirectory) {
      try {
        const keepNames = new Set<string>(['.nomedia']);
        for (const entry of finalEntries) {
          if (entry.localUri) keepNames.add(entry.localUri.split('/').pop() || '');
          if (entry.localPosterUri) keepNames.add(entry.localPosterUri.split('/').pop() || '');
        }
        const files = await FileSystem.readDirectoryAsync(VAULT_PACK_DIR).catch(() => []);
        for (const fname of files) {
          if (!keepNames.has(fname)) {
            await FileSystem.deleteAsync(`${VAULT_PACK_DIR}${fname}`, { idempotent: true }).catch(() => {});
          }
        }
      } catch {
        // non-fatal prune error
      }
    }
    if (gen !== this.buildGeneration) return this.state.entries;

    this.state = {
      status: 'idle',
      entries: finalEntries,
      completed: finalEntries.length,
      total: candidates.length,
      totalBytes: finalEntries.reduce((acc, it) => acc + (it.sizeBytes || 0), 0),
      lastError: finalEntries.length === 0 ? 'Failed to cache clips' : null,
    };
    await this.persistEntries(finalEntries);
    if (gen === this.buildGeneration) {
      this.emit();
    }
    return finalEntries;
  }

  cancelBuild(): void {
    this.cancelFlag = true;
  }

  async clearPack(): Promise<void> {
    this.buildGeneration += 1;
    this.cancelFlag = true;
    try {
      if (FileSystem.documentDirectory) {
        await FileSystem.deleteAsync(VAULT_PACK_DIR, { idempotent: true });
        await this.ensureHiddenVaultDir();
      }
      await AsyncStorage.removeItem(TRAVEL_PACK_KEY);
    } catch {
      // ignore delete errors
    }
    this.state = {
      status: 'idle',
      entries: [],
      completed: 0,
      total: 0,
      totalBytes: 0,
      lastError: null,
    };
    this.emit();
  }
}

export const travelPackManager = new TravelPackManager();

export function useTravelPack(): TravelPackState {
  const [state, setState] = useState<TravelPackState>(() => travelPackManager.getState());
  useEffect(() => {
    travelPackManager.init().catch(() => {});
    return travelPackManager.subscribe(setState);
  }, []);
  return state;
}
