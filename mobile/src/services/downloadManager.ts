import { useEffect, useMemo, useState } from 'react';
import { AppState, AppStateStatus } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as FileSystem from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import { LocalDownloadItem } from '../types';
import { getAuthToken } from './authStorage';
import { nativeBrowserBridge } from './nativeBrowserBridge';
import { deleteLocalVideoThumb } from './localThumbCache';
import { getServerUrl } from './serverConfig';
import {
  looksLikeHtmlOrPlaylistPayload,
  summarizeActiveDownloadsForNotification,
} from '../utils/format';
import {
  extractLibraryVideoIdFromUrl,
  findCompletedDownloadForVideo,
  MAX_CONCURRENT_DOWNLOADS,
  selectNextQueuedDownloadIds,
} from '../utils/downloadQueue';

const DOWNLOADS_STORAGE_KEY = 'cc_mobile_downloads_v1';
const DOWNLOAD_DIR = `${FileSystem.documentDirectory || ''}downloads/`;
const STALL_TIMEOUT_MS = 15_000;
const MAX_STALL_RETRIES = 4;

class DownloadManager {
  private items: LocalDownloadItem[] = [];
  private activeResumables = new Map<string, FileSystem.DownloadResumable>();
  private startingIds = new Set<string>();
  private resume200Retried = new Set<string>();
  private speedTrack = new Map<string, { lastBytes: number; lastTime: number; lastProgressAt: number }>();
  private stallRetries = new Map<string, number>();
  private listeners = new Set<(items: LocalDownloadItem[]) => void>();
  private nativePollTimer: ReturnType<typeof setInterval> | null = null;
  private watchdogTimer: ReturnType<typeof setInterval> | null = null;
  private persistTimer: ReturnType<typeof setTimeout> | null = null;
  private lastFgSyncAt = 0;
  private lastFgActiveCount = 0;
  private initPromise: Promise<void> | null = null;
  private pollingNative = false;
  private checkingStalls = false;

  async init(): Promise<void> {
    if (this.initPromise) return this.initPromise;
    this.initPromise = (async () => {
      try {
        if (FileSystem.documentDirectory) {
          const info = await FileSystem.getInfoAsync(DOWNLOAD_DIR);
          if (!info.exists) {
            await FileSystem.makeDirectoryAsync(DOWNLOAD_DIR, { intermediates: true });
          }
          const nomediaUri = `${DOWNLOAD_DIR}.nomedia`;
          const nm = await FileSystem.getInfoAsync(nomediaUri).catch(() => ({ exists: false }));
          if (!nm.exists) {
            await FileSystem.writeAsStringAsync(nomediaUri, '').catch(() => {});
          }
        }
        const raw = await AsyncStorage.getItem(DOWNLOADS_STORAGE_KEY);
        if (raw) {
          const parsed = JSON.parse(raw) as LocalDownloadItem[];
          if (Array.isArray(parsed)) {
            this.items = parsed.map((it) => {
              if (it.status === 'downloading' && !it.nativeDownloadId) {
                return { ...it, status: 'paused', speedBps: 0 };
              }
              return it;
            });
            this.emit(true);
          }
        }
        if (this.items.some((it) => it.nativeDownloadId && it.status === 'downloading')) {
          this.ensureNativePolling();
          this.pollNativeDownloads();
        }
        this.ensureWatchdog();
        this.syncForegroundService(true);
        this.promoteQueuedDownloads();
        AppState.addEventListener('change', (state: AppStateStatus) => {
          if (state === 'active') {
            if (this.items.some((it) => it.nativeDownloadId && it.status === 'downloading')) {
              this.pollNativeDownloads();
            }
            // Resume any JS-managed download whose OS socket paused in background
            this.checkStalledFallbackDownloads(true);
          }
        });
      } catch {
        // ignore init read errors
      }
    })();
    return this.initPromise;
  }

  subscribe(listener: (items: LocalDownloadItem[]) => void): () => void {
    this.listeners.add(listener);
    listener([...this.items]);
    return () => this.listeners.delete(listener);
  }

  getItems(): LocalDownloadItem[] {
    return [...this.items];
  }

  private schedulePersist(immediate = false): void {
    const flush = () => {
      this.persistTimer = null;
      const persistable = this.items.map((item) => {
        if (!item.headers) return item;
        const safeHeaders: Record<string, string> = {};
        for (const [k, v] of Object.entries(item.headers)) {
          const lower = k.toLowerCase();
          if (lower === 'authorization' || lower === 'cookie') continue;
          safeHeaders[k] = v;
        }
        return {
          ...item,
          headers: Object.keys(safeHeaders).length > 0 ? safeHeaders : undefined,
        };
      });
      AsyncStorage.setItem(DOWNLOADS_STORAGE_KEY, JSON.stringify(persistable)).catch(() => {});
    };

    if (immediate) {
      if (this.persistTimer) {
        clearTimeout(this.persistTimer);
        this.persistTimer = null;
      }
      flush();
      return;
    }

    if (this.persistTimer) return;
    this.persistTimer = setTimeout(flush, 1500);
  }

  private syncForegroundService(force = false): void {
    const summary = summarizeActiveDownloadsForNotification(this.items);
    const queuedCount = this.items.filter((it) => it.status === 'queued').length;
    const effectiveCount = summary.activeCount > 0 ? summary.activeCount : queuedCount;
    const title =
      summary.activeCount > 0
        ? summary.title
        : queuedCount > 0
        ? `Starting next download (${queuedCount} queued)`
        : '';
    const detailText =
      summary.activeCount > 0
        ? summary.detailText
        : queuedCount > 0
        ? 'Preparing queued download...'
        : '';
    const now = Date.now();
    const transitioned = (effectiveCount > 0) !== (this.lastFgActiveCount > 0);
    if (!force && !transitioned && now - this.lastFgSyncAt < 1000) {
      return;
    }
    this.lastFgSyncAt = now;
    this.lastFgActiveCount = effectiveCount;
    nativeBrowserBridge.updateDownloadService(
      effectiveCount,
      title,
      summary.progressPct,
      detailText
    );
  }

  private emit(immediate = false): void {
    const snap = [...this.items];
    this.listeners.forEach((fn) => fn(snap));
    this.schedulePersist(immediate);
    this.syncForegroundService(immediate);
  }

  private sanitizeFilename(title: string, url: string): string {
    const extRegex = /\.(mp4|mkv|webm|mov|m4v|ts|zip|pdf|apk)\/?(?:[?#]|$)/i;
    const urlExtMatch = url.match(extRegex);
    const titleExtMatch = (title || '').match(extRegex);
    const ext = urlExtMatch
      ? `.${urlExtMatch[1].toLowerCase()}`
      : titleExtMatch
      ? `.${titleExtMatch[1].toLowerCase()}`
      : '.mp4';
    const cleanTitle = (title || 'video').replace(/\.(mp4|mkv|webm|mov|m4v|ts|zip|pdf|apk)$/i, '');
    const stem = cleanTitle
      .replace(/[^A-Za-z0-9._ -]+/g, '_')
      .replace(/\s+/g, '_')
      .slice(0, 60);
    return `${stem || 'video'}_${Date.now().toString(36)}${ext}`;
  }

  private async detectInvalidVideoFile(
    fileUri: string,
    contentType?: string,
    sizeBytes?: number
  ): Promise<string | null> {
    const errMsg = 'Link returned a webpage instead of a video. Play the video first, then tap Download.';
    if (contentType && /text\/html|application\/xhtml/i.test(contentType)) {
      return errMsg;
    }
    if (
      fileUri &&
      sizeBytes !== undefined &&
      sizeBytes > 0 &&
      sizeBytes < 256 * 1024 &&
      /\.(?:mp4|mkv|webm|mov|m4v)(?:[?#]|$)/i.test(fileUri)
    ) {
      try {
        const sample = await FileSystem.readAsStringAsync(fileUri, {
          encoding: FileSystem.EncodingType.UTF8,
          length: 512,
          position: 0,
        });
        if (looksLikeHtmlOrPlaylistPayload(sample.slice(0, 512))) {
          return errMsg;
        }
      } catch {
        // ignore binary / unreadable URIs
      }
    }
    return null;
  }

  private async buildRequestHeaders(
    url: string,
    extraHeaders?: Record<string, string>
  ): Promise<Record<string, string>> {
    const reqHeaders: Record<string, string> = {};
    if (extraHeaders) {
      for (const [k, v] of Object.entries(extraHeaders)) {
        if (typeof v === 'string' && v.trim()) {
          reqHeaders[k] = v.trim();
        }
      }
    }

    if (!reqHeaders.Accept && !reqHeaders.accept) {
      reqHeaders.Accept = '*/*';
    }

    const referer = reqHeaders.Referer || reqHeaders.referer;
    if (referer && !reqHeaders.Origin && !reqHeaders.origin) {
      try {
        reqHeaders.Origin = new URL(referer).origin;
      } catch {
        // ignore invalid referer URL
      }
    }

    const serverBase = getServerUrl().replace(/\/+$/, '');
    const token = getAuthToken();
    if (token && serverBase && url.startsWith(serverBase)) {
      reqHeaders.Authorization = `Bearer ${token}`;
    }

    if (
      /^https?:\/\//i.test(url) &&
      !reqHeaders.Cookie &&
      !reqHeaders.cookie &&
      nativeBrowserBridge.isAvailable()
    ) {
      // Only send cookies belonging to the exact target download URL — never leak Referer origin cookies cross-domain
      const cookie = await nativeBrowserBridge.getCookiesForUrl(url);
      if (cookie) {
        reqHeaders.Cookie = cookie;
      }
    }

    return reqHeaders;
  }

  private ensureNativePolling(): void {
    if (this.nativePollTimer) return;
    this.nativePollTimer = setInterval(() => {
      this.pollNativeDownloads();
    }, 1000);
  }

  private ensureWatchdog(): void {
    if (this.watchdogTimer) return;
    this.watchdogTimer = setInterval(() => {
      this.checkStalledFallbackDownloads(false);
    }, 5000);
  }

  private async pollNativeDownloads(): Promise<void> {
    if (this.pollingNative) return;
    const activeNative = this.items.filter(
      (it) => it.status === 'downloading' && Boolean(it.nativeDownloadId)
    );
    if (activeNative.length === 0) {
      if (this.nativePollTimer) {
        clearInterval(this.nativePollTimer);
        this.nativePollTimer = null;
      }
      return;
    }

    this.pollingNative = true;
    try {
      const ids = activeNative.map((it) => it.nativeDownloadId as string);
      const snapshots = await nativeBrowserBridge.queryNativeDownloads(ids);
      if (!snapshots) return;
      const now = Date.now();
      let changed = false;

    for (const item of activeNative) {
      const nid = item.nativeDownloadId;
      if (!nid) continue;
      const snap = snapshots[nid];
      if (!snap) {
        if (item.fileUri) {
          const info = await FileSystem.getInfoAsync(item.fileUri).catch(() => ({ exists: false, size: 0 }));
          if (info.exists && (info as { size?: number }).size) {
            this.items = this.items.map((x) =>
              x.id === item.id
                ? {
                    ...x,
                    status: 'completed',
                    speedBps: 0,
                    etaSeconds: 0,
                    downloadedBytes: (info as { size?: number }).size || x.downloadedBytes,
                    totalBytes: (info as { size?: number }).size || x.totalBytes,
                  }
                : x
            );
            this.speedTrack.delete(item.id);
            changed = true;
            continue;
          }
        }
        this.items = this.items.map((x) =>
          x.id === item.id
            ? { ...x, status: 'failed', speedBps: 0, etaSeconds: 0, error: 'Download cancelled' }
            : x
        );
        this.speedTrack.delete(item.id);
        changed = true;
        continue;
      }

      if (snap.status === 'successful') {
        const finalBytes = Math.max(snap.totalBytes || 0, snap.downloadedBytes || 0, item.downloadedBytes);
        const targetUri = snap.localUri || item.fileUri;
        const invalidReason = await this.detectInvalidVideoFile(targetUri, undefined, finalBytes);
        if (invalidReason) {
          await FileSystem.deleteAsync(targetUri, { idempotent: true }).catch(() => {});
          this.items = this.items.map((x) =>
            x.id === item.id
              ? {
                  ...x,
                  status: 'failed',
                  speedBps: 0,
                  etaSeconds: 0,
                  error: invalidReason,
                }
              : x
          );
          this.speedTrack.delete(item.id);
          changed = true;
          continue;
        }
        this.items = this.items.map((x) =>
          x.id === item.id
            ? {
                ...x,
                status: 'completed',
                fileUri: targetUri,
                downloadedBytes: finalBytes,
                totalBytes: finalBytes,
                speedBps: 0,
                etaSeconds: 0,
                error: undefined,
              }
            : x
        );
        this.speedTrack.delete(item.id);
        changed = true;
        continue;
      }

      if (snap.status === 'failed') {
        this.items = this.items.map((x) =>
          x.id === item.id
            ? {
                ...x,
                status: 'failed',
                speedBps: 0,
                etaSeconds: 0,
                error: snap.reason ? `Download interrupted (code ${snap.reason})` : 'Download failed',
              }
            : x
        );
        this.speedTrack.delete(item.id);
        changed = true;
        continue;
      }

      const prevTrack = this.speedTrack.get(item.id) || {
        lastBytes: item.downloadedBytes || 0,
        lastTime: now,
        lastProgressAt: now,
      };
      const dt = Math.max(0.1, (now - prevTrack.lastTime) / 1000);
      const delta = Math.max(0, snap.downloadedBytes - prevTrack.lastBytes);
      const speedBps = dt >= 0.35 ? delta / dt : item.speedBps;
      if (dt >= 0.35) {
        this.speedTrack.set(item.id, {
          lastBytes: snap.downloadedBytes,
          lastTime: now,
          lastProgressAt: delta > 0 ? now : prevTrack.lastProgressAt,
        });
      }
      const total = Math.max(0, snap.totalBytes || item.totalBytes);
      const etaSeconds =
        speedBps > 0 && total > snap.downloadedBytes
          ? Math.ceil((total - snap.downloadedBytes) / speedBps)
          : 0;

      if (
        snap.downloadedBytes !== item.downloadedBytes ||
        total !== item.totalBytes ||
        Math.round(speedBps) !== Math.round(item.speedBps) ||
        (snap.localUri && snap.localUri !== item.fileUri)
      ) {
        this.items = this.items.map((x) =>
          x.id === item.id
            ? {
                ...x,
                fileUri: snap.localUri || x.fileUri,
                downloadedBytes: snap.downloadedBytes,
                totalBytes: total,
                speedBps,
                etaSeconds,
              }
            : x
        );
        changed = true;
      }
    }

      if (changed) {
        this.emit();
        this.promoteQueuedDownloads();
      }
    } finally {
      this.pollingNative = false;
    }
  }

  private async checkStalledFallbackDownloads(fromForegroundWake: boolean): Promise<void> {
    if (this.checkingStalls) return;
    this.checkingStalls = true;
    try {
      const now = Date.now();
      const candidates = this.items.filter(
        (it) => it.status === 'downloading' && !it.nativeDownloadId && !this.startingIds.has(it.id)
      );
      for (const item of candidates) {
        const tr = this.speedTrack.get(item.id);
        const stalledMs = tr ? now - tr.lastProgressAt : 0;
        const retries = this.stallRetries.get(item.id) || 0;
        if ((fromForegroundWake && !this.activeResumables.has(item.id)) || stalledMs >= STALL_TIMEOUT_MS) {
          if (retries >= MAX_STALL_RETRIES) {
            const stuckRes = this.activeResumables.get(item.id);
            this.activeResumables.delete(item.id);
            this.speedTrack.delete(item.id);
            this.stallRetries.delete(item.id);
            if (stuckRes) {
              await stuckRes.pauseAsync().catch(() => {});
            }
            this.items = this.items.map((x) =>
              x.id === item.id
                ? {
                    ...x,
                    status: 'failed',
                    speedBps: 0,
                    etaSeconds: 0,
                    error: 'Download stalled — tap Retry to resume',
                  }
                : x
            );
            this.emit(true);
            this.promoteQueuedDownloads();
            continue;
          }
          this.stallRetries.set(item.id, retries + 1);
          const res = this.activeResumables.get(item.id);
          this.activeResumables.delete(item.id);
          let resumeSnapshot: string | undefined = item.resumeData;
          if (res) {
            try {
              const paused = await res.pauseAsync();
              resumeSnapshot = paused.resumeData || resumeSnapshot;
            } catch {
              // ignore pause error on dead socket
            }
          }
          if (!resumeSnapshot && item.fileUri) {
            try {
              const info = await FileSystem.getInfoAsync(item.fileUri);
              if (info.exists && 'size' in info && typeof info.size === 'number' && info.size > 0) {
                resumeSnapshot = String(info.size);
              }
            } catch {
              // ignore stat error
            }
          }
          const refreshedHeaders = await this.buildRequestHeaders(item.url, item.headers);
          const latest = this.items.find((x) => x.id === item.id);
          if (!latest || latest.status !== 'downloading') continue;
          this.items = this.items.map((x) =>
            x.id === item.id
              ? { ...x, headers: Object.keys(refreshedHeaders).length > 0 ? refreshedHeaders : x.headers }
              : x
          );
          this.runFallbackDownload(item.id, latest.url, latest.fileUri, resumeSnapshot, refreshedHeaders);
        }
      }
    } finally {
      this.checkingStalls = false;
    }
  }

  private getActiveDownloadSlotsUsed(): number {
    let count = 0;
    const seen = new Set<string>();
    for (const it of this.items) {
      if (it.status === 'downloading') {
        seen.add(it.id);
        count += 1;
      }
    }
    for (const sid of this.startingIds) {
      if (!seen.has(sid)) count += 1;
    }
    return count;
  }

  private promoteQueuedDownloads(): void {
    const remainingSlots = Math.max(0, MAX_CONCURRENT_DOWNLOADS - this.getActiveDownloadSlotsUsed());
    if (remainingSlots <= 0) return;
    const eligible = this.items.filter((it) => !this.startingIds.has(it.id));
    const idsToStart = selectNextQueuedDownloadIds(eligible, MAX_CONCURRENT_DOWNLOADS).slice(
      0,
      remainingSlots
    );
    if (idsToStart.length === 0) return;
    for (const qid of idsToStart) {
      this.resumeDownload(qid, true).catch(() => {});
    }
  }

  async findOfflineCopy(videoId: string): Promise<LocalDownloadItem | null> {
    await this.init();
    const match = findCompletedDownloadForVideo(this.items, videoId);
    if (!match?.fileUri) return null;
    try {
      const info = await FileSystem.getInfoAsync(match.fileUri);
      if (info.exists && (!('size' in info) || Number(info.size || 0) > 0)) {
        return match;
      }
    } catch {
      // treat unreadable file as missing
    }
    return null;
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
    // Reserve concurrency slot BEFORE async header/cookie lookup to prevent rapid-tap concurrency overflow
    const activeCount = this.getActiveDownloadSlotsUsed();
    const shouldQueue = activeCount >= MAX_CONCURRENT_DOWNLOADS;
    if (!shouldQueue) {
      this.startingIds.add(id);
    }
    try {
      const reqHeaders = await this.buildRequestHeaders(url, headers);
      const item: LocalDownloadItem = {
        id,
        url,
        title: title || filename,
        fileUri,
        status: shouldQueue ? 'queued' : 'downloading',
        downloadedBytes: 0,
        totalBytes: 0,
        speedBps: 0,
        etaSeconds: 0,
        videoId: extractLibraryVideoIdFromUrl(url) || undefined,
        headers: Object.keys(reqHeaders).length > 0 ? reqHeaders : undefined,
        createdAt: Date.now(),
      };
      this.items = [item, ...this.items];
      this.startingIds.delete(id);
      this.emit(true);

      if (!shouldQueue) {
        await this.dispatchDownload(item, filename, reqHeaders);
      }
      return item;
    } catch (err) {
      this.startingIds.delete(id);
      throw err;
    }
  }

  private async dispatchDownload(
    item: LocalDownloadItem,
    _filename: string,
    reqHeaders: Record<string, string>,
    resumeData?: string,
    initialBytes = 0
  ): Promise<void> {
    this.runFallbackDownload(
      item.id,
      item.url,
      item.fileUri,
      resumeData,
      reqHeaders,
      initialBytes
    );
  }

  private runFallbackDownload(
    id: string,
    url: string,
    fileUri: string,
    resumeData?: string,
    extraHeaders?: Record<string, string>,
    initialBytes = 0
  ): void {
    const startOffset =
      initialBytes > 0
        ? initialBytes
        : resumeData && /^\d+$/.test(resumeData)
        ? Number(resumeData)
        : 0;
    const nowInit = Date.now();
    this.speedTrack.set(id, {
      lastBytes: startOffset,
      lastTime: nowInit,
      lastProgressAt: nowInit,
    });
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
        if (this.activeResumables.get(id) !== resumable) return;
        const now = Date.now();
        const tracker = this.speedTrack.get(id) || {
          lastBytes: 0,
          lastTime: now,
          lastProgressAt: now,
        };
        const dt = (now - tracker.lastTime) / 1000;
        let speedBps = 0;
        let etaSeconds = 0;
        const hasNewBytes = prog.totalBytesWritten > tracker.lastBytes;
        const expectedTotal =
          typeof prog.totalBytesExpectedToWrite === 'number' && prog.totalBytesExpectedToWrite > 0
            ? prog.totalBytesExpectedToWrite
            : 0;
        if (dt >= 0.35) {
          const delta = Math.max(0, prog.totalBytesWritten - tracker.lastBytes);
          speedBps = delta / dt;
          this.speedTrack.set(id, {
            lastBytes: prog.totalBytesWritten,
            lastTime: now,
            lastProgressAt: hasNewBytes ? now : tracker.lastProgressAt,
          });
          if (hasNewBytes) {
            this.stallRetries.delete(id);
          }
          if (speedBps > 0 && expectedTotal > prog.totalBytesWritten) {
            etaSeconds = Math.ceil((expectedTotal - prog.totalBytesWritten) / speedBps);
          }
        } else {
          const cur = this.items.find((x) => x.id === id);
          speedBps = cur?.speedBps || 0;
          etaSeconds = cur?.etaSeconds || 0;
          if (hasNewBytes) {
            this.speedTrack.set(id, { ...tracker, lastProgressAt: now });
            this.stallRetries.delete(id);
          }
        }
        this.items = this.items.map((it) =>
          it.id === id
            ? {
                ...it,
                downloadedBytes: prog.totalBytesWritten,
                totalBytes: expectedTotal > 0 ? expectedTotal : it.totalBytes,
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
        if (this.activeResumables.get(id) !== resumable) return;
        this.activeResumables.delete(id);
        this.speedTrack.delete(id);
        this.stallRetries.delete(id);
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
          this.emit(true);
          this.promoteQueuedDownloads();
          return;
        }
        if (result && result.uri) {
          let finalSize = cur.downloadedBytes;
          try {
            const info = await FileSystem.getInfoAsync(result.uri);
            if (info.exists && 'size' in info && typeof info.size === 'number') {
              finalSize = Math.max(finalSize, info.size);
            }
          } catch {
            // ignore stat error
          }
          if (
            Boolean(resumeData) &&
            startOffset > 0 &&
            status === 200 &&
            cur.totalBytes > 0 &&
            finalSize > cur.totalBytes + 4096
          ) {
            await FileSystem.deleteAsync(result.uri, { idempotent: true }).catch(() => {});
            if (!this.resume200Retried.has(id)) {
              this.resume200Retried.add(id);
              this.retryDownload(id).catch(() => {});
              return;
            }
            this.items = this.items.map((it) =>
              it.id === id
                ? {
                    ...it,
                    status: 'failed',
                    speedBps: 0,
                    etaSeconds: 0,
                    downloadedBytes: 0,
                    resumeData: undefined,
                    error: 'Server does not support byte-range resume',
                  }
                : it
            );
            this.emit(true);
            this.promoteQueuedDownloads();
            return;
          }
          const respCt =
            result.headers?.['content-type'] || result.headers?.['Content-Type'];
          const invalidReason = await this.detectInvalidVideoFile(
            result.uri,
            respCt,
            finalSize
          );
          if (invalidReason) {
            await FileSystem.deleteAsync(result.uri, { idempotent: true }).catch(() => {});
            this.items = this.items.map((it) =>
              it.id === id
                ? {
                    ...it,
                    status: 'failed',
                    speedBps: 0,
                    etaSeconds: 0,
                    resumeData: undefined,
                    error: invalidReason,
                  }
                : it
            );
            this.emit(true);
            this.promoteQueuedDownloads();
            return;
          }
          const resolvedTotal = Math.max(cur.totalBytes, finalSize);
          this.resume200Retried.delete(id);
          this.items = this.items.map((it) =>
            it.id === id
              ? {
                  ...it,
                  fileUri: result.uri,
                  downloadedBytes: resolvedTotal > 0 ? resolvedTotal : finalSize,
                  totalBytes: resolvedTotal,
                  status: 'completed',
                  speedBps: 0,
                  etaSeconds: 0,
                  resumeData: undefined,
                }
              : it
          );
          this.emit(true);
          this.promoteQueuedDownloads();
        } else {
          this.items = this.items.map((it) =>
            it.id === id
              ? {
                  ...it,
                  status: 'failed',
                  speedBps: 0,
                  etaSeconds: 0,
                  error: 'Download interrupted before completion',
                }
              : it
          );
          this.emit(true);
          this.promoteQueuedDownloads();
        }
      })
      .catch((err: unknown) => {
        if (this.activeResumables.get(id) !== resumable) return;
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
        this.emit(true);
        this.promoteQueuedDownloads();
      });
  }

  async pauseDownload(id: string): Promise<void> {
    const target = this.items.find((x) => x.id === id);
    const res = this.activeResumables.get(id);
    if (res) this.activeResumables.delete(id);
    this.stallRetries.delete(id);
    this.items = this.items.map((it) =>
      it.id === id ? { ...it, status: 'paused', speedBps: 0, etaSeconds: 0 } : it
    );
    this.emit(true);
    if (target?.nativeDownloadId) {
      await nativeBrowserBridge.cancelNativeDownload(target.nativeDownloadId);
    }
    let snapshotData: string | undefined = target?.resumeData;
    if (res) {
      try {
        const snapshot = await res.pauseAsync();
        if (snapshot?.resumeData) {
          snapshotData = snapshot.resumeData;
        }
      } catch {
        // ignore pause errors on already closed socket
      }
    }
    let diskBytes = target?.downloadedBytes || 0;
    if (target?.fileUri) {
      try {
        const info = await FileSystem.getInfoAsync(target.fileUri);
        if (info.exists && 'size' in info && typeof info.size === 'number' && info.size > 0) {
          diskBytes = info.size;
        }
      } catch {
        // ignore stat errors
      }
    }
    const latest = this.items.find((x) => x.id === id);
    if (!latest || latest.status !== 'paused') return;
    const resumeOffset =
      diskBytes > 0 ? String(diskBytes) : snapshotData && /^\d+$/.test(snapshotData) ? snapshotData : snapshotData;
    this.items = this.items.map((it) =>
      it.id === id
        ? {
            ...it,
            status: 'paused',
            nativeDownloadId: undefined,
            downloadedBytes: Math.max(diskBytes, it.downloadedBytes),
            resumeData: resumeOffset,
            speedBps: 0,
            etaSeconds: 0,
          }
        : it
    );
    this.emit(true);
    this.promoteQueuedDownloads();
  }

  async pauseAll(): Promise<void> {
    const targets = this.items.filter(
      (it) => it.status === 'downloading' || it.status === 'queued'
    );
    if (targets.length === 0) return;
    // Pause queued first so they don't get promoted as active items stop
    const queuedIds = new Set(targets.filter((t) => t.status === 'queued').map((t) => t.id));
    if (queuedIds.size > 0) {
      this.items = this.items.map((it) =>
        queuedIds.has(it.id) ? { ...it, status: 'paused', speedBps: 0, etaSeconds: 0 } : it
      );
      this.emit(true);
    }
    const active = targets.filter((t) => t.status === 'downloading');
    await Promise.all(active.map((t) => this.pauseDownload(t.id)));
  }

  async resumeAll(): Promise<void> {
    await this.init();
    const paused = this.items.filter((it) => it.status === 'paused');
    if (paused.length === 0) return;
    const pausedIds = new Set(paused.map((it) => it.id));
    this.items = this.items.map((it) =>
      pausedIds.has(it.id) ? { ...it, status: 'queued', speedBps: 0, etaSeconds: 0 } : it
    );
    this.emit(true);
    this.promoteQueuedDownloads();
  }

  async resumeDownload(id: string, fromQueuePromotion = false): Promise<void> {
    await this.init();
    if (this.startingIds.has(id) || this.activeResumables.has(id)) return;
    const cur = this.items.find((x) => x.id === id);
    if (!cur) return;
    if (!fromQueuePromotion && this.getActiveDownloadSlotsUsed() >= MAX_CONCURRENT_DOWNLOADS) {
      this.items = this.items.map((it) =>
        it.id === id ? { ...it, status: 'queued', speedBps: 0, etaSeconds: 0, error: undefined } : it
      );
      this.emit(true);
      return;
    }
    this.startingIds.add(id);
    this.stallRetries.delete(id);

    try {
      let existingBytes = 0;
      if (cur.fileUri) {
        try {
          const info = await FileSystem.getInfoAsync(cur.fileUri);
          if (info.exists && 'size' in info && typeof info.size === 'number') {
            existingBytes = Math.max(0, info.size);
          }
        } catch {
          existingBytes = 0;
        }
      }

      if (existingBytes > 0 && cur.totalBytes > 0 && existingBytes >= cur.totalBytes) {
        this.items = this.items.map((it) =>
          it.id === id
            ? {
                ...it,
                status: 'completed',
                downloadedBytes: existingBytes,
                totalBytes: Math.max(it.totalBytes, existingBytes),
                speedBps: 0,
                etaSeconds: 0,
                resumeData: undefined,
              }
            : it
        );
        this.startingIds.delete(id);
        this.emit(true);
        this.promoteQueuedDownloads();
        return;
      }

      const reqHeaders = await this.buildRequestHeaders(cur.url, cur.headers);
      const latest = this.items.find((x) => x.id === id);
      if (!latest || latest.status === 'paused' || latest.status === 'completed') return;
      const resumeOffset = existingBytes > 0 ? String(existingBytes) : undefined;
      const updatedItem: LocalDownloadItem = {
        ...latest,
        status: 'downloading',
        nativeDownloadId: undefined,
        downloadedBytes: existingBytes > 0 ? existingBytes : 0,
        resumeData: resumeOffset,
        speedBps: 0,
        etaSeconds: 0,
        error: undefined,
        headers: Object.keys(reqHeaders).length > 0 ? reqHeaders : latest.headers,
      };
      this.items = this.items.map((it) => (it.id === id ? updatedItem : it));
      this.emit(true);

      const filename = this.sanitizeFilename(latest.title, latest.url);
      await this.dispatchDownload(
        updatedItem,
        filename,
        reqHeaders,
        resumeOffset,
        existingBytes
      );
    } finally {
      this.startingIds.delete(id);
    }
  }

  async retryDownload(id: string): Promise<void> {
    await this.init();
    if (this.startingIds.has(id)) return;
    const cur = this.items.find((x) => x.id === id);
    if (!cur) return;
    this.startingIds.add(id);
    this.stallRetries.delete(id);
    try {
      const active = this.activeResumables.get(id);
      if (active) {
        this.activeResumables.delete(id);
        await active.pauseAsync().catch(() => {});
      }
      if (cur.nativeDownloadId) {
        await nativeBrowserBridge.cancelNativeDownload(cur.nativeDownloadId);
      }
      if (cur.fileUri) {
        await FileSystem.deleteAsync(cur.fileUri, { idempotent: true }).catch(() => {});
      }
      const reqHeaders = await this.buildRequestHeaders(cur.url, cur.headers);
      if (!this.items.some((x) => x.id === id)) return;
      const filename = this.sanitizeFilename(cur.title, cur.url);
      const fileUri = `${DOWNLOAD_DIR}${filename}`;
      const slotsUsedExcludingSelf = this.items.filter(
        (it) => it.id !== id && it.status === 'downloading'
      ).length;
      const shouldQueue = slotsUsedExcludingSelf >= MAX_CONCURRENT_DOWNLOADS;
      const updatedItem: LocalDownloadItem = {
        ...cur,
        fileUri,
        status: shouldQueue ? 'queued' : 'downloading',
        downloadedBytes: 0,
        speedBps: 0,
        etaSeconds: 0,
        nativeDownloadId: undefined,
        resumeData: undefined,
        error: undefined,
        headers: Object.keys(reqHeaders).length > 0 ? reqHeaders : cur.headers,
      };
      this.items = this.items.map((it) => (it.id === id ? updatedItem : it));
      this.emit(true);
      if (!shouldQueue) {
        await this.dispatchDownload(updatedItem, filename, reqHeaders);
      }
    } finally {
      this.startingIds.delete(id);
    }
  }

  async deleteDownload(id: string): Promise<void> {
    const target = this.items.find((x) => x.id === id);
    const res = this.activeResumables.get(id);
    if (res) {
      this.activeResumables.delete(id);
    }
    this.speedTrack.delete(id);
    this.stallRetries.delete(id);
    this.resume200Retried.delete(id);
    this.items = this.items.filter((x) => x.id !== id);
    this.emit(true);
    if (res) {
      await res.pauseAsync().catch(() => {});
    }
    if (target?.nativeDownloadId) {
      await nativeBrowserBridge.cancelNativeDownload(target.nativeDownloadId);
    }
    if (target?.fileUri) {
      await FileSystem.deleteAsync(target.fileUri, { idempotent: true }).catch(() => {});
    }
    await deleteLocalVideoThumb(id);
    this.promoteQueuedDownloads();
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

export function useCompletedDownloadVideoIds(): Set<string> {
  const computeIds = (list: LocalDownloadItem[]): string[] => {
    const out: string[] = [];
    for (const d of list) {
      if (d.status !== 'completed' || !d.fileUri) continue;
      const vid = d.videoId || extractLibraryVideoIdFromUrl(d.url);
      if (vid) out.push(vid);
    }
    out.sort();
    return out;
  };
  const [idsKey, setIdsKey] = useState<string>(() => computeIds(downloadManager.getItems()).join('|'));

  useEffect(() => {
    downloadManager.init();
    return downloadManager.subscribe((next) => {
      const nextKey = computeIds(next).join('|');
      setIdsKey((prev) => (prev === nextKey ? prev : nextKey));
    });
  }, []);

  return useMemo(() => new Set(idsKey ? idsKey.split('|') : []), [idsKey]);
}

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
    pauseAll: () => downloadManager.pauseAll(),
    resumeAll: () => downloadManager.resumeAll(),
    retryDownload: (id: string) => downloadManager.retryDownload(id),
    deleteDownload: (id: string) => downloadManager.deleteDownload(id),
    shareDownload: (id: string) => downloadManager.shareDownload(id),
  };
}
