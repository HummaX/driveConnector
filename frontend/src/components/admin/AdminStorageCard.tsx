import React from 'react';
import { Database, FolderSearch, Trash2 } from 'lucide-react';
import { api } from '../../api/client';
import { StorageBreakdown } from '../../types';
import { formatBytes } from '../../utils/format';

interface AdminStorageCardProps {
  storage: StorageBreakdown | null;
  onRefreshStorage: () => Promise<void>;
  onRefreshAll: () => Promise<void>;
  onNotify: (msg: string, type?: 'info' | 'success' | 'error') => void;
  onRequestConfirm: (opts: { title: string; message: string; confirmLabel?: string }) => Promise<boolean>;
}

export const AdminStorageCard: React.FC<AdminStorageCardProps> = ({
  storage,
  onRefreshStorage,
  onRefreshAll,
  onNotify,
  onRequestConfirm,
}) => {
  const storageTotal = Number(storage?.total_bytes || 0) || 1;
  const videosPct = Math.min(100, (Number(storage?.videos_bytes || 0) / storageTotal) * 100);
  const metaPct = Math.min(100, (Number(storage?.metadata_bytes || 0) / storageTotal) * 100);
  const dbPct = Math.min(100, (Number(storage?.db_bytes || 0) / storageTotal) * 100);

  return (
    <section className="dc-surface rounded-2xl bg-white/[0.03] border border-white/10 p-4 sm:p-5 space-y-4 flex flex-col justify-between">
      <div className="space-y-4">
        <div className="flex items-center justify-between gap-2 pb-3 border-b border-white/10">
          <div className="flex items-center gap-2">
            <Database className="w-4 h-4 text-accent" />
            <h2 className="text-sm font-bold text-white">Storage Analytics &amp; Cache</h2>
          </div>
          <button
            type="button"
            onClick={onRefreshStorage}
            className="px-2.5 py-1 rounded-lg bg-white/10 hover:bg-white/15 text-[11px] font-mono text-white border border-white/10 transition"
          >
            Refresh
          </button>
        </div>

        <div className="h-3 rounded-full bg-white/10 overflow-hidden flex">
          <div className="h-full bg-accent-fill transition-all duration-300" style={{ width: `${videosPct}%` }} />
          <div className="h-full bg-neutral-400 transition-all duration-300" style={{ width: `${metaPct}%` }} />
          <div className="h-full bg-neutral-600 transition-all duration-300" style={{ width: `${dbPct}%` }} />
        </div>

        <div className="space-y-1.5 text-xs font-mono text-neutral-300">
          <div className="flex justify-between">
            <span>Videos ({Number(storage?.video_count || 0)} files)</span>
            <span>{formatBytes(storage?.videos_bytes)}</span>
          </div>
          <div className="flex justify-between">
            <span>Posters, Audio &amp; Sprites</span>
            <span>{formatBytes(storage?.metadata_bytes)}</span>
          </div>
          <div className="flex justify-between">
            <span>Database &amp; Index</span>
            <span>{formatBytes(storage?.db_bytes)}</span>
          </div>
        </div>
      </div>

      <div className="pt-3 border-t border-white/10 flex flex-wrap items-center justify-between gap-2">
        <button
          type="button"
          onClick={async () => {
            try {
              const res = await api.scanLocal();
              onNotify(`Scan complete (${res.added ?? res.added_count ?? 0} new)`, 'success');
              await onRefreshAll();
            } catch (err: unknown) {
              onNotify(err instanceof Error ? err.message : 'Local scan failed', 'error');
            }
          }}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-medium bg-white/10 hover:bg-white/15 text-white border border-white/15 transition"
        >
          <FolderSearch className="w-3.5 h-3.5" />
          <span>Scan Local Storage</span>
        </button>
        <button
          type="button"
          onClick={async () => {
            try {
              const res = await api.deduplicateLibrary();
              onNotify(
                res.removed_count > 0
                  ? `Removed ${res.removed_count} duplicate item(s)`
                  : 'No duplicate items found',
                'success'
              );
              await onRefreshAll();
            } catch (err: unknown) {
              onNotify(err instanceof Error ? err.message : 'Deduplication failed', 'error');
            }
          }}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold bg-white/10 hover:bg-white/20 text-white border border-white/15 transition"
        >
          <Trash2 className="w-3.5 h-3.5" />
          <span>Remove Duplicates</span>
        </button>
        <button
          type="button"
          onClick={async () => {
            const ok = await onRequestConfirm({
              title: 'Clear Cloud Cache',
              message: 'Clear locally cached Google Drive files? Catalog records and progress remain intact.',
              confirmLabel: 'Clear Cache',
            });
            if (!ok) return;
            try {
              const res = await api.clearCloudCache();
              onNotify(`Cleared ${res.cleared_count} cached files (${formatBytes(res.freed_bytes)} freed)`, 'success');
              await onRefreshAll();
            } catch (err: unknown) {
              onNotify(err instanceof Error ? err.message : 'Clear cache failed', 'error');
            }
          }}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold bg-white/10 hover:bg-white/20 text-white border border-white/15 transition"
        >
          <Trash2 className="w-3.5 h-3.5" />
          <span>Clear Cloud Cache</span>
        </button>
        <button
          type="button"
          onClick={async () => {
            const ok = await onRequestConfirm({
              title: 'Clear Cloud Catalog',
              message: 'Remove all cloud-only Google Drive catalog entries from the library? All local downloaded videos on disk stay safe.',
              confirmLabel: 'Clear Cloud Catalog',
            });
            if (!ok) return;
            try {
              const res = await api.purgeDisconnectedCloudVideos(true);
              onNotify(`Removed ${res.removed_count} cloud-only catalog entries`, 'success');
              await onRefreshAll();
            } catch (err: unknown) {
              onNotify(err instanceof Error ? err.message : 'Clear cloud catalog failed', 'error');
            }
          }}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold bg-white/10 hover:bg-white/20 text-white border border-white/15 transition"
        >
          <Trash2 className="w-3.5 h-3.5" />
          <span>Clear Cloud Catalog</span>
        </button>
      </div>
    </section>
  );
};
