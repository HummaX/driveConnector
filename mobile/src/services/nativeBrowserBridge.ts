import { DeviceEventEmitter, NativeModules, Platform } from 'react-native';
import {
  NativeWebViewDownloadEvent,
  NativeWebViewMediaEvent,
  parseNativeWebViewDownloadPayload,
  parseNativeWebViewMediaPayload,
} from '../utils/format';

export type { NativeWebViewDownloadEvent, NativeWebViewMediaEvent };
export { parseNativeWebViewDownloadPayload, parseNativeWebViewMediaPayload };

export interface NativeDownloadSnapshot {
  status: 'pending' | 'running' | 'paused' | 'successful' | 'failed';
  downloadedBytes: number;
  totalBytes: number;
  localUri: string;
  reason: number;
}

interface CCBrowserBridgeNative {
  setAdblockEnabled(enabled: boolean): void;
  setCustomBlockedDomains?(domainsJson: string): void;
  setRemoteBlockedDomains?(domainsJson: string): void;
  getNativeBlockedCount(): Promise<number>;
  getCookiesForUrl(url: string): Promise<string>;
  enqueueNativeDownload(
    url: string,
    title: string,
    filename: string,
    headersJson: string
  ): Promise<string>;
  queryNativeDownloads(idsJson: string): Promise<string>;
  cancelNativeDownload(downloadId: string): Promise<boolean>;
  installDownloadedApk(fileUri: string): Promise<string>;
  getActualSystemBrightness?(): Promise<number>;
  getVideoDimensions?(fileUri: string): Promise<string>;
  generateVideoThumbnail?(fileUri: string, outputPath: string): Promise<string>;
  setKeepScreenOn?(enabled: boolean): void;
  setSecureWindow?(enabled: boolean): void;
  canUseBiometrics?(): Promise<boolean>;
  authenticateBiometric?(title: string, subtitle: string): Promise<boolean>;
  updateDownloadService?(
    activeCount: number,
    title: string,
    progressPct: number,
    detailText: string
  ): void;
}

const nativeBridge: CCBrowserBridgeNative | undefined =
  Platform.OS === 'android'
    ? (NativeModules?.CCBrowserBridge as CCBrowserBridgeNative | undefined)
    : undefined;

export const nativeBrowserBridge = {
  isAvailable(): boolean {
    return Boolean(
      nativeBridge &&
        typeof nativeBridge.enqueueNativeDownload === 'function' &&
        typeof nativeBridge.queryNativeDownloads === 'function'
    );
  },

  setAdblockEnabled(enabled: boolean): void {
    try {
      nativeBridge?.setAdblockEnabled(Boolean(enabled));
    } catch {
      // ignore when native module is absent
    }
  },

  setCustomBlockedDomains(domains: string[]): void {
    try {
      nativeBridge?.setCustomBlockedDomains?.(JSON.stringify(domains || []));
    } catch {
      // ignore when native module is absent
    }
  },

  setRemoteBlockedDomains(domains: string[]): void {
    try {
      nativeBridge?.setRemoteBlockedDomains?.(JSON.stringify(domains || []));
    } catch {
      // ignore when native module is absent
    }
  },

  async getNativeBlockedCount(): Promise<number> {
    if (!nativeBridge?.getNativeBlockedCount) return 0;
    try {
      const val = await nativeBridge.getNativeBlockedCount();
      return Number.isFinite(val) ? val : 0;
    } catch {
      return 0;
    }
  },

  async getCookiesForUrl(url: string): Promise<string> {
    if (!nativeBridge?.getCookiesForUrl || !url) return '';
    try {
      return (await nativeBridge.getCookiesForUrl(url)) || '';
    } catch {
      return '';
    }
  },

  async enqueueNativeDownload(
    url: string,
    title: string,
    filename: string,
    headers: Record<string, string>
  ): Promise<string> {
    if (!nativeBridge?.enqueueNativeDownload) {
      throw new Error('Native DownloadManager bridge unavailable');
    }
    return nativeBridge.enqueueNativeDownload(
      url,
      title,
      filename,
      JSON.stringify(headers || {})
    );
  },

  async queryNativeDownloads(
    ids: string[]
  ): Promise<Record<string, NativeDownloadSnapshot> | null> {
    if (!nativeBridge?.queryNativeDownloads || ids.length === 0) return {};
    try {
      const raw = await nativeBridge.queryNativeDownloads(JSON.stringify(ids));
      const parsed = JSON.parse(raw || '{}');
      return parsed && typeof parsed === 'object' ? parsed : {};
    } catch {
      return null;
    }
  },

  async cancelNativeDownload(downloadId: string): Promise<boolean> {
    if (!nativeBridge?.cancelNativeDownload || !downloadId) return false;
    try {
      return Boolean(await nativeBridge.cancelNativeDownload(downloadId));
    } catch {
      return false;
    }
  },

  async installDownloadedApk(
    fileUri: string
  ): Promise<'launched' | 'permission_required' | 'unavailable'> {
    if (!nativeBridge?.installDownloadedApk || !fileUri) return 'unavailable';
    const res = await nativeBridge.installDownloadedApk(fileUri);
    return res === 'permission_required' ? 'permission_required' : 'launched';
  },

  async getActualSystemBrightness(): Promise<number> {
    if (!nativeBridge?.getActualSystemBrightness) return -1;
    try {
      const val = await nativeBridge.getActualSystemBrightness();
      return typeof val === 'number' && Number.isFinite(val) && val >= 0 && val <= 1 ? val : -1;
    } catch {
      return -1;
    }
  },

  setKeepScreenOn(enabled: boolean): void {
    try {
      nativeBridge?.setKeepScreenOn?.(Boolean(enabled));
    } catch {
      // ignore when native module is absent
    }
  },

  setSecureWindow(enabled: boolean): void {
    try {
      nativeBridge?.setSecureWindow?.(Boolean(enabled));
    } catch {
      // ignore when native module is absent
    }
  },

  updateDownloadService(
    activeCount: number,
    title: string,
    progressPct: number,
    detailText: string
  ): void {
    try {
      nativeBridge?.updateDownloadService?.(
        Math.max(0, Math.floor(activeCount)),
        String(title || ''),
        Math.max(0, Math.min(100, Math.round(progressPct || 0))),
        String(detailText || '')
      );
    } catch {
      // ignore when native module is absent
    }
  },

  async canUseBiometrics(): Promise<boolean> {
    if (!nativeBridge?.canUseBiometrics) return false;
    try {
      return Boolean(await nativeBridge.canUseBiometrics());
    } catch {
      return false;
    }
  },

  async getVideoDimensions(fileUri: string): Promise<{ width: number; height: number } | null> {
    if (!nativeBridge?.getVideoDimensions || !fileUri) return null;
    try {
      const raw = await nativeBridge.getVideoDimensions(fileUri);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      const w = Number(parsed?.width || 0);
      const h = Number(parsed?.height || 0);
      return w > 0 && h > 0 ? { width: w, height: h } : null;
    } catch {
      return null;
    }
  },

  async generateVideoThumbnail(fileUri: string, outputPath: string): Promise<string | null> {
    if (!nativeBridge?.generateVideoThumbnail || !fileUri || !outputPath) return null;
    try {
      const res = await nativeBridge.generateVideoThumbnail(fileUri, outputPath);
      return res && res.trim() ? res.trim() : null;
    } catch {
      return null;
    }
  },

  async authenticateBiometric(
    title = 'Unlock Lumio',
    subtitle = 'Verify your identity'
  ): Promise<boolean> {
    if (!nativeBridge?.authenticateBiometric) return false;
    try {
      return Boolean(await nativeBridge.authenticateBiometric(title, subtitle));
    } catch {
      return false;
    }
  },

  addWebViewDownloadListener(cb: (ev: NativeWebViewDownloadEvent) => void): () => void {
    const sub = DeviceEventEmitter.addListener('CCWebViewDownload', (raw: unknown) => {
      const ev = parseNativeWebViewDownloadPayload(raw);
      if (ev) cb(ev);
    });
    return () => sub.remove();
  },

  addWebViewMediaListener(cb: (ev: NativeWebViewMediaEvent) => void): () => void {
    const sub = DeviceEventEmitter.addListener('CCWebViewMedia', (raw: unknown) => {
      const ev = parseNativeWebViewMediaPayload(raw);
      if (ev) cb(ev);
    });
    return () => sub.remove();
  },
};
