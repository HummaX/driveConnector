import React, { useMemo } from 'react';
import { Cloud, Film, History, X } from 'lucide-react';
import { ContinueWatchingItem, VideoItem } from '../types';
import { formatDisplayTitle, formatDuration, isCloudVideo } from '../utils/format';

interface ContinueWatchingProps {
  items: ContinueWatchingItem[];
  libraryVideos: VideoItem[];
  onResume: (item: ContinueWatchingItem) => void;
  onRemove: (itemId: string) => void;
}

export const ContinueWatching: React.FC<ContinueWatchingProps> = ({
  items,
  libraryVideos,
  onResume,
  onRemove,
}) => {
  const videoById = useMemo(
    () => new Map(libraryVideos.map((v) => [v.video_id, v])),
    [libraryVideos]
  );

  if (!items || items.length === 0) return null;

  return (
    <section className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <h2 className="font-display text-base font-bold text-white flex items-center gap-2">
          <History className="w-4 h-4 text-amber-400" />
          <span>Continue Watching</span>
        </h2>
        <span className="px-2.5 py-0.5 rounded-full bg-white/[0.04] border border-white/10 text-[10px] font-mono text-stone-400">
          Synced Session
        </span>
      </div>

      <div className="flex gap-4 overflow-x-auto pb-2 no-scrollbar">
        {items.slice(0, 12).map((item) => {
          const dur = Number(item.duration_seconds || 0);
          const pos = Number(item.position_seconds || 0);
          const pct = dur > 0 ? Math.min(100, Math.round((pos / dur) * 100)) : 25;
          const remainingMin = dur > pos ? Math.max(1, Math.round((dur - pos) / 60)) : 0;
          const match = videoById.get(item.item_id);
          const poster = item.poster_url || match?.poster_url || null;
          const fromCloud = isCloudVideo(match || item);
          const displayTitle = formatDisplayTitle(item.title);

          return (
            <div
              key={item.item_id}
              onClick={() => onResume(item)}
              className="cinema-card group relative shrink-0 w-56 sm:w-64 rounded-2xl bg-[#141210]/95 border border-white/10 hover:border-amber-400/45 overflow-hidden cursor-pointer"
            >
              <div className="relative aspect-video bg-[#0a0908] flex items-center justify-center">
                {poster ? (
                  <img src={poster} alt={displayTitle} className="card-poster w-full h-full object-cover" />
                ) : (
                  <Film className="w-7 h-7 text-stone-600" />
                )}
                <div className="absolute inset-0 bg-gradient-to-t from-[#0a0908]/90 via-transparent to-transparent" />

                {fromCloud && (
                  <span
                    title="Cloud copy"
                    className="dc-poster-overlay-pill absolute top-2 left-2 inline-flex items-center px-1.5 py-0.5 rounded-md bg-black/80 text-[10px] text-white border border-white/20"
                  >
                    <Cloud className="w-3 h-3" />
                  </span>
                )}

                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onRemove(item.item_id);
                  }}
                  aria-label="Dismiss from Continue Watching"
                  title="Dismiss"
                  className="dc-poster-overlay-pill opacity-100 sm:opacity-0 sm:group-hover:opacity-100 focus-visible:opacity-100 absolute top-2 right-2 w-6 h-6 rounded-full bg-black/80 text-white border border-white/25 flex items-center justify-center transition"
                >
                  <X className="w-3 h-3" />
                </button>

                <span className="dc-poster-overlay-pill absolute bottom-2 left-2 px-2 py-0.5 rounded-md bg-black/80 text-[10px] font-mono text-amber-200 border border-amber-400/20">
                  {remainingMin > 0 ? `${remainingMin}m left` : `At ${formatDuration(pos) || '0:00'}`}
                </span>

                <div className="absolute bottom-0 inset-x-0 h-1 bg-white/15">
                  <div className="h-full bg-accent-fill" style={{ width: `${pct}%` }} />
                </div>
              </div>

              <div className="p-2.5">
                <p title={item.title} className="text-xs font-semibold text-white truncate">
                  {displayTitle}
                </p>
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
};
