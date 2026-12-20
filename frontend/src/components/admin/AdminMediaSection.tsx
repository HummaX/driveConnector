import React, { useMemo, useState } from 'react';
import { Download, Film } from 'lucide-react';
import { api } from '../../api/client';
import { VideoItem } from '../../types';
import { formatBytes, formatDisplayTitle } from '../../utils/format';

interface AdminMediaSectionProps {
  media: VideoItem[];
  mediaTotal: number;
  onRefreshMedia: () => void;
  onRefreshAll: () => Promise<void>;
  onNotify: (msg: string, type?: 'info' | 'success' | 'error') => void;
  onRequestConfirm: (opts: { title: string; message: string; confirmLabel?: string }) => Promise<boolean>;
}

export const AdminMediaSection: React.FC<AdminMediaSectionProps> = ({
  media,
  mediaTotal,
  onRefreshMedia,
  onRefreshAll,
  onNotify,
  onRequestConfirm,
}) => {
  const [mediaSearch, setMediaSearch] = useState('');
  const [ownerFilter, setOwnerFilter] = useState('');

  const distinctOwners = useMemo(
    () =>
      Array.from(new Set(media.map((m) => (m.owner_username || 'system').trim()).filter(Boolean))).sort((a, b) =>
        a.localeCompare(b)
      ),
    [media]
  );

  const filteredMedia = useMemo(() => {
    const q = mediaSearch.trim().toLowerCase();
    const ownerQ = ownerFilter.trim().toLowerCase();
    return media.filter((item) => {
      const owner = (item.owner_username || 'system').trim();
      if (ownerQ && owner.toLowerCase() !== ownerQ) return false;
      if (!q) return true;
      return (
        String(item.title || '').toLowerCase().includes(q) ||
        owner.toLowerCase().includes(q) ||
        String(item.source || '').toLowerCase().includes(q)
      );
    });
  }, [media, mediaSearch, ownerFilter]);

  return (
    <section className="dc-surface rounded-2xl bg-white/[0.03] border border-white/10 p-4 sm:p-5 space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-white/10">
        <div className="flex items-center gap-2 min-w-0">
          <Film className="w-4 h-4 text-accent shrink-0" />
          <h2 className="text-sm font-bold text-white truncate">All Media Library (All Users)</h2>
          <span className="px-2 py-0.5 rounded-full bg-white/10 border border-white/15 text-[10px] font-mono text-white shrink-0">
            {mediaSearch || ownerFilter ? filteredMedia.length : mediaTotal || media.length}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <input
            type="text"
            value={mediaSearch}
            onChange={(e) => setMediaSearch(e.target.value)}
            placeholder="Filter movies or users..."
            className="flex-1 sm:w-52 px-3 py-1.5 rounded-lg bg-white/5 border border-white/10 text-xs text-white placeholder-neutral-500 focus:outline-none focus:border-white/40"
          />
          <select
            aria-label="Filter library by user"
            value={ownerFilter}
            onChange={(e) => setOwnerFilter(e.target.value)}
            className="py-1.5 px-2.5 leading-normal rounded-lg bg-white/5 border border-white/10 text-xs text-neutral-200 focus:outline-none"
          >
            <option value="">All Users ({mediaTotal || media.length})</option>
            {distinctOwners.map((owner) => (
              <option key={owner} value={owner}>
                @{owner}
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={onRefreshMedia}
            className="px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/15 text-[11px] font-mono text-white border border-white/10 transition"
          >
            Refresh
          </button>
        </div>
      </div>

      {filteredMedia.length === 0 ? (
        <p className="text-xs text-neutral-400 font-mono">No matching user media found.</p>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
          {filteredMedia.map((m) => {
            const owner = (m.owner_username || 'system').trim();
            const statusLabel =
              m.status === 'REMOTE_ONLY'
                ? 'CLOUD'
                : m.status === 'LOCAL_READY' || m.status === 'READY'
                ? 'LOCAL'
                : m.status || 'MEDIA';
            return (
              <div
                key={m.video_id}
                className="p-3.5 rounded-xl bg-white/[0.04] border border-white/10 flex items-start justify-between gap-2 min-w-0"
              >
                <div className="min-w-0 flex-1">
                  <p className="font-semibold text-white truncate" title={m.title}>
                    {formatDisplayTitle(m.title)}
                  </p>
                  <div className="flex flex-wrap items-center gap-1.5 mt-1 text-[10px] font-mono text-neutral-300">
                    <span className="px-1.5 py-0.5 rounded bg-white/10 border border-white/20 text-white">
                      @{owner}
                    </span>
                    <span className="px-1.5 py-0.5 rounded bg-white/5 border border-white/15">{statusLabel}</span>
                    <span>{formatBytes(m.file_size_bytes)}</span>
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={async () => {
                      let url = api.getDeviceDownloadUrl(m.video_id);
                      try {
                        const signed = await api.getSignedMediaUrls(m.video_id);
                        if (signed.download_url) url = signed.download_url;
                      } catch {}
                      const a = document.createElement('a');
                      a.href = url;
                      a.download = '';
                      a.rel = 'noopener';
                      document.body.appendChild(a);
                      a.click();
                      document.body.removeChild(a);
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[10px] font-mono bg-white/10 hover:bg-white/20 text-white border border-white/15 transition"
                  >
                    <Download className="w-3 h-3" />
                    <span>Download</span>
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      const ok = await onRequestConfirm({
                        title: 'Delete Media',
                        message: `Remove "${formatDisplayTitle(m.title)}" from the server library?`,
                        confirmLabel: 'Delete',
                      });
                      if (!ok) return;
                      try {
                        await api.deleteMedia(m.video_id);
                        onNotify('Media deleted', 'success');
                        await onRefreshAll();
                      } catch (err: unknown) {
                        onNotify(err instanceof Error ? err.message : 'Delete failed', 'error');
                      }
                    }}
                    className="px-2.5 py-1 rounded-lg text-[10px] font-mono bg-white/5 hover:bg-white/15 text-neutral-300 hover:text-white border border-white/15 transition"
                  >
                    Delete
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
};
