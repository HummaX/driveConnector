import { TransferItem } from '../types';

interface CompiledTransferEntry {
  id: string;
  isPack: boolean;
  title: string;
  owner_username?: string;
  status: string;
  stage: string;
  percentage: number;
  downloaded_bytes: number;
  total_bytes: number;
  speed_bytes_sec: number;
  speed_mbs: number;
  eta_seconds: number;
  seeds?: number;
  leechers?: number;
  peers?: number;
  isTorrent: boolean;
  error?: string | null;
  children: TransferItem[];
  videoIds: string[];
  readyCount: number;
  failedCount: number;
  activeCount: number;
}

const ACTIVE_STATUSES = new Set(['DOWNLOADING', 'PROCESSING', 'UPLOADING', 'PAUSED']);
const EP_TAG_RE = /^(.+?)[.\s_-]+S(\d{1,2})[\s._-]*E\d{1,3}\b/i;

export function getTransferPackKey(t: TransferItem): { key: string | null; title: string | null } {
  if (t.pack_id) {
    return {
      key: t.pack_id,
      title: t.pack_title || (t.series_name && t.season_number != null ? `${t.series_name} · Season ${t.season_number}` : null),
    };
  }
  const sName = (t.series_name || '').trim();
  if (sName && t.season_number != null) {
    return {
      key: `season:${sName.toLowerCase()}:s${t.season_number}`,
      title: `${sName} · Season ${t.season_number}`,
    };
  }
  const match = (t.title || '').match(EP_TAG_RE);
  if (match) {
    const show = match[1].replace(/[._]+/g, ' ').trim();
    const season = Number(match[2]);
    if (show) {
      return {
        key: `season:${show.toLowerCase()}:s${season}`,
        title: `${show} · Season ${season}`,
      };
    }
  }
  return { key: null, title: null };
}

function isTorrentItem(t: TransferItem): boolean {
  return Boolean(
    t.source === 'TORRENT' ||
      t.source === 'DISCOVER_VPN' ||
      t.source === 'STREMIO_VPN' ||
      t.seeds !== undefined ||
      t.leechers !== undefined ||
      t.infohash
  );
}

function toSingleEntry(t: TransferItem): CompiledTransferEntry {
  const id = t.video_id || t.id || '';
  return {
    id,
    isPack: false,
    title: t.title || id,
    owner_username: t.owner_username,
    status: t.status,
    stage: t.stage || t.status,
    percentage: Math.min(100, Math.max(0, Number(t.percentage || 0))),
    downloaded_bytes: Number(t.downloaded_bytes || 0),
    total_bytes: Number(t.total_bytes || 0),
    speed_bytes_sec: Number(t.speed_bytes_sec || 0),
    speed_mbs: Number(t.speed_mbs || 0),
    eta_seconds: Number(t.eta_seconds || 0),
    seeds: t.seeds,
    leechers: t.leechers,
    peers: t.peers,
    isTorrent: isTorrentItem(t),
    error: t.error,
    children: [t],
    videoIds: id ? [id] : [],
    readyCount: t.status === 'LOCAL_READY' ? 1 : 0,
    failedCount: t.status === 'FAILED' || t.status === 'CANCELLED' ? 1 : 0,
    activeCount: ACTIVE_STATUSES.has(t.status) ? 1 : 0,
  };
}

export function compileTransferPacks(transfers: TransferItem[]): CompiledTransferEntry[] {
  const buckets = new Map<string, { title: string; items: TransferItem[]; firstIdx: number }>();
  const standalone: Array<{ idx: number; item: TransferItem }> = [];

  transfers.forEach((item, idx) => {
    const { key, title } = getTransferPackKey(item);
    if (!key) {
      standalone.push({ idx, item });
      return;
    }
    const existing = buckets.get(key);
    if (!existing) {
      buckets.set(key, { title: title || item.title || key, items: [item], firstIdx: idx });
    } else {
      existing.items.push(item);
      if (title && !existing.title) existing.title = title;
    }
  });

  const combined: Array<{ order: number; entry: CompiledTransferEntry }> = [];

  standalone.forEach(({ idx, item }) => {
    combined.push({ order: idx, entry: toSingleEntry(item) });
  });

  buckets.forEach((bucket, key) => {
    const items = bucket.items;
    if (items.length === 1 && !items[0].pack_id) {
      combined.push({ order: bucket.firstIdx, entry: toSingleEntry(items[0]) });
      return;
    }
    const videoIds = items.map((i) => i.video_id || i.id || '').filter(Boolean);
    const readyCount = items.filter((i) => i.status === 'LOCAL_READY').length;
    const failedCount = items.filter((i) => i.status === 'FAILED' || i.status === 'CANCELLED').length;
    const activeItems = items.filter((i) => ACTIVE_STATUSES.has(i.status));
    const activeCount = activeItems.length;
    const pausedCount = items.filter((i) => i.status === 'PAUSED').length;

    const downloadedBytes = items.reduce((acc, i) => acc + Math.max(0, Number(i.downloaded_bytes || 0)), 0);
    const totalBytes = items.reduce((acc, i) => acc + Math.max(0, Number(i.total_bytes || 0)), 0);
    const avgPct =
      totalBytes > 0
        ? Math.min(100, (downloadedBytes / totalBytes) * 100)
        : items.reduce((acc, i) => acc + Math.min(100, Math.max(0, Number(i.percentage || 0))), 0) /
          Math.max(1, items.length);

    // Deduplicate speed/eta across sibling items sharing the same torrent infohash
    const speedByHash = new Map<string, { bps: number; mbs: number; eta: number; seeds: number; leechers: number }>();
    let fallbackBps = 0;
    let fallbackEta = 0;
    let maxSeeds: number | undefined;
    let maxLeechers: number | undefined;

    activeItems.forEach((i) => {
      const bps = Math.max(0, Number(i.speed_bytes_sec || 0));
      const mbs = Math.max(0, Number(i.speed_mbs || 0));
      const eta = Math.max(0, Number(i.eta_seconds || 0));
      const s = i.seeds !== undefined ? Math.max(0, Number(i.seeds)) : undefined;
      const l = i.leechers !== undefined ? Math.max(0, Number(i.leechers)) : undefined;
      if (s !== undefined) maxSeeds = Math.max(maxSeeds ?? 0, s);
      if (l !== undefined) maxLeechers = Math.max(maxLeechers ?? 0, l);

      const ih = (i.infohash || '').trim().toLowerCase();
      if (ih) {
        const prev = speedByHash.get(ih);
        if (!prev || bps > prev.bps) {
          speedByHash.set(ih, { bps, mbs, eta, seeds: s ?? 0, leechers: l ?? 0 });
        }
      } else {
        fallbackBps += bps;
        fallbackEta = Math.max(fallbackEta, eta);
      }
    });

    let totalBps = fallbackBps;
    let maxEta = fallbackEta;
    speedByHash.forEach((v) => {
      totalBps += v.bps || Math.round(v.mbs * 1024 * 1024);
      maxEta = Math.max(maxEta, v.eta);
    });
    const totalMbs = totalBps > 0 ? totalBps / (1024 * 1024) : 0;

    let status = 'DOWNLOADING';
    let stage = `${readyCount}/${items.length} episodes ready`;
    if (readyCount === items.length) {
      status = 'LOCAL_READY';
      stage = `All ${items.length} episodes ready`;
    } else if (activeCount === 0 && failedCount > 0) {
      status = 'FAILED';
      stage = `${readyCount}/${items.length} ready · ${failedCount} failed`;
    } else if (activeCount > 0 && pausedCount === activeCount) {
      status = 'PAUSED';
      stage = `Paused (${readyCount}/${items.length} ready)`;
    } else if (activeCount > 0) {
      const firstActive = activeItems.find((i) => i.stage && !/queued/i.test(i.stage)) || activeItems[0];
      stage = `${readyCount}/${items.length} episodes · ${firstActive?.stage || 'Downloading'}`;
    }

    const firstErr = items.find((i) => i.error)?.error || null;
    combined.push({
      order: bucket.firstIdx,
      entry: {
        id: key,
        isPack: true,
        title: bucket.title,
        owner_username: items[0].owner_username,
        status,
        stage,
        percentage: avgPct,
        downloaded_bytes: downloadedBytes,
        total_bytes: totalBytes,
        speed_bytes_sec: totalBps,
        speed_mbs: totalMbs,
        eta_seconds: maxEta,
        seeds: maxSeeds,
        leechers: maxLeechers,
        peers: maxSeeds !== undefined ? maxSeeds + (maxLeechers || 0) : undefined,
        isTorrent: items.some(isTorrentItem),
        error: firstErr,
        children: items,
        videoIds,
        readyCount,
        failedCount,
        activeCount,
      },
    });
  });

  combined.sort((a, b) => a.order - b.order);
  return combined.map((c) => c.entry);
}

export function countActiveTransferEntries(transfers: TransferItem[]): number {
  return compileTransferPacks(transfers).filter((e) => e.activeCount > 0).length;
}
