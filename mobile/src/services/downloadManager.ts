import { useEffect, useState } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as FileSystem from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import { LocalDownloadItem } from '../types';
import { getAuthToken } from './authStorage';
import { getServerUrl } from './serverConfig';

const DOWNLOADS_STORAGE_KEY = 'cc_mobile_downloads_v1';
const DOWNLOAD_DIR = `${FileSystem.documentDirectory || ''}downloads/`;

class DownloadManager {
  private items: LocalDownloadItem[] = [];
  private activeResumables = new Map<string, FileSystem.DownloadResumable>();
  private speedTrack = new Map<string, { lastBytes: number; lastTime: number }>();
  private listeners = new Set<(items: LocalDownloadItem[]) => void>();
  private initialized = false;

  async init(): Promise<void> {
    if (this.initialized) return;
    this.initialized = true;
    try {
      if (FileSystem.documentDirectory) {
        const info = await FileSystem.getInfoAsync(DOWNLOAD_DIR);
        if (!info.exists) {
          await FileSystem.makeDirectoryAsync(DOWNLOAD_DIR, { intermediates: true });
        }
      }
      const raw = await AsyncStorage.getItem(DOWNLOADS_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as LocalDownloadItem[];
        if (Array.isArray(parsed)) {
          this.items = parsed.map((it) =>
            it.status === 'downloading' ? { ...it, status: 'paused', speedBps: 0 } : it
          );
          this.emit();
        }
      }
    } catch {
      // ignore init read errors
    }
  }

  subscribe(listener: (items: LocalDownloadItem[]) => void): () => void {
    this.listeners.add(listener);
    listener([...this.items]);
    return () => this.listeners.delete(listener);
  }

  getItems(): LocalDownloadItem[] {
    return [...this.items];
  }

  private emit(): void {
    const snap = [...this.items];
    this.listeners.forEach((fn) => fn(snap));
    AsyncStorage.setItem(DOWNLOADS_STORAGE_KEY, JSON.stringify(snap)).catch(() => {});
  }

  private sanitizeFilename(title: string, url: string): string {
    let ext = '.mp4';
    const extMatch = url.match(/\.(mp4|mkv|webm|mov|m4v|ts|zip|pdf)(?:[?#]|$)/i);
    if (extMatch) ext = `.${extMatch[1].toLowerCase()}`;
    const stem = (title || 'video')
      .replace(/[^A-Za-z0-9._ -]+/g, '_')
      .replace(/\s+/g, '_')
      .slice(0, 60);
    return `${stem || 'video'}_${Date.now().toString(36)}${ext}`;
  }

  async startDownload(
    url: string,
    title: string,
    headers?: Record<string, string>
  ): Promise<LocalDownloadItem> {
    await this.init();
    const id = `dl_${Date.now()}_${Math.random().toString(16).slice(2, 6)}`;
    const filename = this.sanitizeFilename(title, url);
    const fileUri = `${DOWNLOAD_DIR}${filename}`;
    const item: LocalDownloadItem = {
      id,
      url,
      title: title || filename,
      fileUri,
      status: 'downloading',
      downloadedBytes: 0,
      totalBytes: 0,
      speedBps: 0,
      etaSeconds: 0,
      createdAt: Date.now(),
    };
    this.items = [item, ...this.items];
    this.emit();
    this.runDownload(id, url, fileUri, undefined, headers);
    return item;
  }

  private runDownload(
    id: string,
    url: string,
    fileUri: string,
    resumeData?: string,
    extraHeaders?: Record<string, string>
  ): void {
    this.speedTrack.set(id, { lastBytes: 0, lastTime: Date.now() });
    const reqHeaders: Record<string, string> = { ...(extraHeaders || {}) };
    const serverBase = getServerUrl().replace(/\/+$/, '');
    const token = getAuthToken();
    if (token && serverBase && url.startsWith(serverBase)) {
      reqHeaders.Authorization = `Bearer ${token}`;
    }
    const resumable = FileSystem.createDownloadResumable(
      url,
      fileUri,
      Object.keys(reqHeaders).length > 0 ? { headers: reqHeaders } : {},
      (prog) => {
        const now = Date.now();
        const tracker = this.speedTrack.get(id) || { lastBytes: 0, lastTime: now };
        const dt = (now - tracker.lastTime) / 1000;
        let speedBps = 0;
        let etaSeconds = 0;
        if (dt >= 0.35) {
          const delta = Math.max(0, prog.totalBytesWritten - tracker.lastBytes);
          speedBps = delta / dt;
          this.speedTrack.set(id, { lastBytes: prog.totalBytesWritten, lastTime: now });
          if (speedBps > 0 && prog.totalBytesExpectedToWrite > prog.totalBytesWritten) {
            etaSeconds = Math.ceil((prog.totalBytesExpectedToWrite - prog.totalBytesWritten) / speedBps);
          }
        } else {
          const cur = this.items.find((x) => x.id === id);
          speedBps = cur?.speedBps || 0;
          etaSeconds = cur?.etaSeconds || 0;
        }
        this.items = this.items.map((it) =>
          it.id === id
            ? {
                ...it,
                downloadedBytes: prog.totalBytesWritten,
                totalBytes: Math.max(0, prog.totalBytesExpectedToWrite),
                speedBps,
                etaSeconds,
              }
            : it
        );
        if (dt >= 0.35) this.emit();
      },
      resumeData
    );

    this.activeResumables.set(id, resumable);
    const runPromise = resumeData ? resumable.resumeAsync() : resumable.downloadAsync();
    runPromise
      .then(async (result) => {
        this.activeResumables.delete(id);
        this.speedTrack.delete(id);
        const cur = this.items.find((x) => x.id === id);
        if (!cur || cur.status === 'paused') return;
        const status = result && typeof result.status === 'number' ? result.status : 200;
        if (status < 200 || status >= 300) {
          if (result?.uri) {
            await FileSystem.deleteAsync(result.uri, { idempotent: true }).catch(() => {});
          }
          this.items = this.items.map((it) =>
            it.id === id
              ? { ...it, status: 'failed', speedBps: 0, etaSeconds: 0, error: `HTTP ${status}` }
              : it
          );
          this.emit();
          return;
        }
        if (result && result.uri) {
          this.items = this.items.map((it) =>
            it.id === id
              ? {
                  ...it,
                  fileUri: result.uri,
                  status: 'completed',
                  speedBps: 0,
                  etaSeconds: 0,
                  resumeData: undefined,
                }
              : it
          );
          this.emit();
        }
      })
      .catch((err: unknown) => {
        this.activeResumables.delete(id);
        this.speedTrack.delete(id);
        const cur = this.items.find((x) => x.id === id);
        if (!cur || cur.status === 'paused') return;
        this.items = this.items.map((it) =>
          it.id === id
            ? {
                ...it,
                status: 'failed',
                speedBps: 0,
                etaSeconds: 0,
                error: err instanceof Error ? err.message : 'Download interrupted',
              }
            : it
        );
        this.emit();
      });
  }

  async pauseDownload(id: string): Promise<void> {
    const res = this.activeResumables.get(id);
    this.items = this.items.map((it) => (it.id === id ? { ...it, status: 'paused', speedBps: 0 } : it));
    this.emit();
    if (res) {
      try {
        const snapshot = await res.pauseAsync();
        this.activeResumables.delete(id);
        this.items = this.items.map((it) =>
          it.id === id ? { ...it, status: 'paused', resumeData: snapshot.resumeData, speedBps: 0 } : it
        );
        this.emit();
      } catch {
        this.activeResumables.delete(id);
      }
    }
  }

  async resumeDownload(id: string): Promise<void> {
    const cur = this.items.find((x) => x.id === id);
    if (!cur) return;
    this.items = this.items.map((it) =>
      it.id === id ? { ...it, status: 'downloading', error: undefined } : it
    );
    this.emit();
    this.runDownload(id, cur.url, cur.fileUri, cur.resumeData);
  }

  async retryDownload(id: string): Promise<void> {
    const cur = this.items.find((x) => x.id === id);
    if (!cur) return;
    this.items = this.items.map((it) =>
      it.id === id
        ? { ...it, status: 'downloading', downloadedBytes: 0, speedBps: 0, resumeData: undefined, error: undefined }
        : it
    );
    this.emit();
    this.runDownload(id, cur.url, cur.fileUri);
  }

  async deleteDownload(id: string): Promise<void> {
    const res = this.activeResumables.get(id);
    if (res) {
      await res.pauseAsync().catch(() => {});
      this.activeResumables.delete(id);
    }
    const target = this.items.find((x) => x.id === id);
    this.items = this.items.filter((x) => x.id !== id);
    this.emit();
    if (target?.fileUri) {
      await FileSystem.deleteAsync(target.fileUri, { idempotent: true }).catch(() => {});
    }
  }

  async shareDownload(id: string): Promise<void> {
    const target = this.items.find((x) => x.id === id);
    if (!target || target.status !== 'completed') return;
    const canShare = await Sharing.isAvailableAsync();
    if (canShare) {
      await Sharing.shareAsync(target.fileUri);
    }
  }
}

export const downloadManager = new DownloadManager();

export function useDownloads() {
  const [items, setItems] = useState<LocalDownloadItem[]>(() => downloadManager.getItems());

  useEffect(() => {
    downloadManager.init();
    return downloadManager.subscribe(setItems);
  }, []);

  return {
    items,
    startDownload: (url: string, title: string, headers?: Record<string, string>) =>
      downloadManager.startDownload(url, title, headers),
    pauseDownload: (id: string) => downloadManager.pauseDownload(id),
    resumeDownload: (id: string) => downloadManager.resumeDownload(id),
    retryDownload: (id: string) => downloadManager.retryDownload(id),
    deleteDownload: (id: string) => downloadManager.deleteDownload(id),
    shareDownload: (id: string) => downloadManager.shareDownload(id),
  };
}
