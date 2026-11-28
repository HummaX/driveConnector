import React from 'react';
import { Play, Clock } from 'lucide-react';
import { ContinueWatchingItem, VideoItem } from '../types';

interface ContinueWatchingProps {
  items: ContinueWatchingItem[];
  onPlay: (video: VideoItem, resumeSeconds?: number) => void;
}

export const ContinueWatching: React.FC<ContinueWatchingProps> = ({ items, onPlay }) => {
  if (!items || items.length === 0) return null;

  return (
    <section className="mb-8">
      <div className="flex items-center justify-between mb-3.5">
        <h2 className="text-sm font-bold tracking-tight text-neutral-200 uppercase tracking-wider flex items-center gap-2">
          <Clock className="w-4 h-4 text-neutral-400" />
          Continue Watching
        </h2>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-3.5 overflow-x-auto pb-2">
        {items.map((item) => {
          const video = item.video || {
            id: item.video_id,
            title: 'Untitled Video',
            filename: item.video_id,
          };
          const posterUrl = video.has_poster ? `/metadata/${video.id}/poster.webp` : null;
          const pct = Math.min(100, Math.max(0, item.percentage || 0));

          return (
            <div
              key={item.video_id}
              onClick={() => onPlay(video, item.position_seconds)}
              className="group relative rounded-2xl overflow-hidden bg-neutral-900 border border-neutral-800 hover:border-neutral-700 cursor-pointer transition shadow-md hover:shadow-xl"
            >
              {/* Thumbnail Container */}
              <div className="aspect-video w-full bg-neutral-950 relative overflow-hidden flex items-center justify-center">
                {posterUrl ? (
                  <img
                    src={posterUrl}
                    alt={video.title}
                    className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                    loading="lazy"
                  />
                ) : (
                  <div className="w-full h-full flex items-center justify-center bg-gradient-to-br from-neutral-900 to-neutral-950 text-neutral-600">
                    <Play className="w-8 h-8 opacity-40" />
                  </div>
                )}

                {/* Hover Play Button */}
                <div className="absolute inset-0 bg-black/40 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center">
                  <div className="w-10 h-10 rounded-full bg-white text-neutral-950 flex items-center justify-center shadow-lg">
                    <Play className="w-4 h-4 fill-neutral-950 ml-0.5" />
                  </div>
                </div>

                {/* Progress Bar */}
                <div className="absolute bottom-0 left-0 right-0 h-1 bg-neutral-800">
                  <div className="h-full bg-white transition-all" style={{ width: `${pct}%` }} />
                </div>
              </div>

              {/* Title & info */}
              <div className="p-3">
                <h3 className="text-xs font-semibold text-neutral-200 truncate group-hover:text-white transition">
                  {video.title || video.filename}
                </h3>
                <p className="text-[10px] text-neutral-500 mt-0.5 truncate">
                  {pct > 0 ? `${Math.round(pct)}% watched` : 'Just started'}
                </p>
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
};
