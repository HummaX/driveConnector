import React, { useMemo, useState } from 'react';
import { Download, Film, Lock, RefreshCw, Search, Trash2 } from 'lucide-react';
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
    <section className="dc-bento-card rounded-2xl p-4 sm:p-5 space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3.5 border-b border-white/10">
        <div className="flex items-center gap-2.5 min-w-0">
          <span className="w-8 h-8 rounded-xl bg-gradient-to-br from-rose-500/25 via-amber-500/20 to-orange-500/20 border border-rose-400/35 flex items-center justify-center shrink-0">
            <Film className="w-4 h-4 text-rose-400" />
          </span>
          <h2 className="text-sm font-bold text-white truncate">All Media Library (All Users)</h2>
          <span className="px-2.5 py-0.5 rounded-full bg-rose-500/15 border border-rose-400/35 text-[10.5px] font-mono font-bold text-rose-200 shrink-0">
            {mediaSearch || ownerFilter ? filteredMedia.length : mediaTotal || media.length}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative flex-1 sm:w-52">
            <Search className="w-3.5 h-3.5 text-sky-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={mediaSearch}
              onChange={(e) => setMediaSearch(e.target.value)}
              placeholder="Filter movies or users..."
              className="w-full pl-8 pr-3 py-1.5 rounded-lg bg-[#0d0f12] border border-white/12 text-xs text-white placeholder-zinc-500 focus:outline-none focus:border-sky-400/50"
            />
          </div>
          <select
            aria-label="Filter library by user"
            value={ownerFilter}
            onChange={(e) => setOwnerFilter(e.target.value)}
            className="py-1.5 px-2.5 leading-normal rounded-lg bg-[#0d0f12] border border-white/12 text-xs text-zinc-200 focus:outline-none focus:border-sky-400/50"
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
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/[0.07] hover:bg-white/[0.12] text-[11px] font-mono text-zinc-100 border border-white/12 transition"
          >
            <RefreshCw className="w-3 h-3 text-sky-400" />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {filteredMedia.length === 0 ? (
        <p className="text-xs text-zinc-400 font-mono">No matching user media found.</p>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
          {filteredMedia.map((m) => {
            const owner = (m.owner_username || 'system').trim();
            const isCloud = m.status === 'REMOTE_ONLY';
            const isLocal = m.status === 'LOCAL_READY' || m.status === 'READY';
            const isFailed = m.status === 'FAILED';
            const statusLabel = isCloud ? 'CLOUD' : isLocal ? 'LOCAL' : m.status || 'MEDIA';
            const statusClasses = isLocal
              ? 'bg-emerald-500/15 border-emerald-400/35 text-emerald-300'
              : isCloud
              ? 'bg-sky-500/15 border-sky-400/35 text-sky-300'
              : isFailed
              ? 'bg-rose-500/15 border-rose-400/35 text-rose-300'
              : 'bg-cyan-500/15 border-cyan-400/35 text-cyan-200';
            return (
              <div
                key={m.video_id}
                className="group p-3.5 rounded-xl bg-[#131519]/90 hover:bg-[#191c22] border border-white/10 hover:border-white/20 flex items-start justify-between gap-2.5 min-w-0 transition"
              >
                <div className="min-w-0 flex-1">
                  <p className="font-semibold text-white truncate" title={m.title}>
                    {formatDisplayTitle(m.title)}
                  </p>
                  <div className="flex flex-wrap items-center gap-1.5 mt-1.5 text-[10px] font-mono">
                    <span className="px-1.5 py-0.5 rounded-md bg-sky-500/15 border border-sky-400/30 text-sky-200 font-semibold">
                      @{owner}
                    </span>
                    <span className={`px-1.5 py-0.5 rounded-md border font-semibold ${statusClasses}`}>
                      {statusLabel}
                    </span>
                    {m.is_hidden && (
                      <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-purple-500/15 border border-purple-400/35 text-purple-200 font-semibold">
                        <Lock className="w-2.5 h-2.5" />
                        VAULT
                      </span>
                    )}
                    {m.resolution_tag && (
                      <span className="px-1.5 py-0.5 rounded-md bg-amber-500/15 border border-amber-400/30 text-amber-200 font-semibold">
                        {m.resolution_tag}
                      </span>
                    )}
                    <span className="text-zinc-400">{formatBytes(m.file_size_bytes)}</span>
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
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[10px] font-mono bg-sky-500/12 hover:bg-sky-500/22 text-sky-200 border border-sky-400/30 transition"
                  >
                    <Download className="w-3 h-3 text-sky-400" />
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
                    className="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg text-[10px] font-mono bg-rose-500/10 hover:bg-rose-500/20 text-rose-300 border border-rose-400/25 transition"
                    title="Delete Media"
                  >
                    <Trash2 className="w-3 h-3" />
                    <span className="hidden sm:inline">Delete</span>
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
