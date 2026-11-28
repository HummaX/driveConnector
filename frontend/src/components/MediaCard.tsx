import React, { useState, useRef } from 'react';
import {
  Play,
  Star,
  Cloud,
  HardDrive,
  MoreVertical,
  Download,
  Trash2,
  RefreshCw,
} from 'lucide-react';
import { VideoItem } from '../types';

interface MediaCardProps {
  video: VideoItem;
  viewMode: 'grid' | 'list';
  onPlay: (v: VideoItem) => void;
  onToggleFavorite: (id: string, fav: boolean) => void;
  onDelete: (id: string) => void;
  onReextract: (id: string) => void;
}

function formatDuration(seconds?: number): string {
  if (!seconds || seconds <= 0) return '';
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = Math.floor(seconds % 60);
  if (h > 0) return `${h}h ${m}m`;
  return `${m}:${s < 10 ? '0' : ''}${s}`;
}

function formatBytes(bytes?: number): string {
  if (!bytes || bytes <= 0) return '';
  const k = 1024;
  const sizes = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return `${parseFloat((bytes / Math.pow(k, i)).toFixed(1))} ${sizes[i]}`;
}

export const MediaCard: React.FC<MediaCardProps> = ({
  video,
  viewMode,
  onPlay,
  onToggleFavorite,
  onDelete,
  onReextract,
}) => {
  const [showMenu, setShowMenu] = useState(false);
  const [isHovered, setIsHovered] = useState(false);
  const [spriteX, setSpriteX] = useState(0);
  const cardRef = useRef<HTMLDivElement>(null);

  const posterUrl = video.has_poster ? `/metadata/${video.id}/poster.webp` : null;
  const spriteUrl = video.has_sprite ? `/metadata/${video.id}/sprite.webp` : null;

  // Scrub thumbnail across sprite sheet when hovering over card image
  const handleMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!video.has_sprite || !cardRef.current) return;
    const rect = cardRef.current.getBoundingClientRect();
    const x = Math.max(0, Math.min(rect.width, e.clientX - rect.left));
    const pct = x / rect.width;
    // Assuming standard 10x10 or 100-frame sprite grid
    const frame = Math.floor(pct * 25);
    setSpriteX(frame);
  };

  if (viewMode === 'list') {
    return (
      <div className="flex items-center justify-between p-3 rounded-2xl bg-neutral-900 border border-neutral-800 hover:border-neutral-700 transition">
        <div className="flex items-center gap-3.5 flex-1 min-w-0" onClick={() => onPlay(video)}>
          <div className="w-20 h-12 rounded-xl bg-neutral-950 overflow-hidden shrink-0 relative cursor-pointer group">
            {posterUrl ? (
              <img src={posterUrl} alt={video.title} className="w-full h-full object-cover" loading="lazy" />
            ) : (
              <div className="w-full h-full flex items-center justify-center bg-neutral-950 text-neutral-600">
                <Play className="w-4 h-4" />
              </div>
            )}
            <div className="absolute inset-0 bg-black/40 opacity-0 group-hover:opacity-100 transition flex items-center justify-center">
              <Play className="w-4 h-4 fill-white text-white" />
            </div>
          </div>

          <div className="flex-1 min-w-0 cursor-pointer">
            <div className="flex items-center gap-2">
              <h3 className="text-xs font-semibold text-neutral-200 truncate hover:text-white">
                {video.title || video.filename}
              </h3>
              {video.drive_source && (
                <span title="Cloud Video" className="shrink-0 inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[10px] font-medium bg-white/10 text-neutral-300">
                  <Cloud className="w-3 h-3 text-neutral-300" />
                </span>
              )}
            </div>
            <div className="flex items-center gap-2 mt-0.5 text-[10px] text-neutral-500">
              {video.duration ? <span>{formatDuration(video.duration)}</span> : null}
              {video.size ? <span>• {formatBytes(video.size)}</span> : null}
              {video.resolution_label ? <span>• {video.resolution_label}</span> : null}
            </div>
          </div>
        </div>

        {/* Action icons */}
        <div className="flex items-center gap-1.5 shrink-0 pl-2">
          <button
            onClick={() => onToggleFavorite(video.id, !video.favorite)}
            className="p-2 rounded-lg text-neutral-400 hover:text-white hover:bg-neutral-800 transition"
            title="Toggle Favorite"
          >
            <Star className={`w-3.5 h-3.5 ${video.favorite ? 'fill-white text-white' : ''}`} />
          </button>
          <a
            href={`/api/media/stream/${video.id}?download=1`}
            download
            className="p-2 rounded-lg text-neutral-400 hover:text-white hover:bg-neutral-800 transition"
            title="Direct Download"
          >
            <Download className="w-3.5 h-3.5" />
          </a>
          <button
            onClick={() => onDelete(video.id)}
            className="p-2 rounded-lg text-neutral-400 hover:text-white hover:bg-neutral-800 transition"
            title="Delete Video"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="group relative rounded-2xl overflow-hidden bg-neutral-900 border border-neutral-800 hover:border-neutral-700 transition shadow-md hover:shadow-2xl flex flex-col">
      {/* Poster / Thumbnail Container */}
      <div
        ref={cardRef}
        onClick={() => onPlay(video)}
        onMouseEnter={() => setIsHovered(true)}
        onMouseLeave={() => setIsHovered(false)}
        onMouseMove={handleMouseMove}
        className="aspect-[16/10] w-full bg-neutral-950 relative overflow-hidden cursor-pointer select-none"
      >
        {posterUrl ? (
          <img
            src={posterUrl}
            alt={video.title}
            className={`w-full h-full object-cover transition-transform duration-300 ${
              isHovered && !spriteUrl ? 'scale-105' : ''
            }`}
            loading="lazy"
          />
        ) : (
          <div className="w-full h-full flex flex-col items-center justify-center bg-gradient-to-br from-neutral-900 to-neutral-950 text-neutral-600 gap-2">
            <Play className="w-8 h-8 opacity-30" />
            <span className="text-[10px] text-neutral-600 font-mono uppercase tracking-wider">No Poster</span>
          </div>
        )}

        {isHovered && spriteUrl && (
          <div
            className="absolute inset-0 bg-no-repeat bg-cover pointer-events-none"
            style={{
              backgroundImage: `url(${spriteUrl})`,
              backgroundPosition: `-${(spriteX % 5) * 100}% -${Math.floor(spriteX / 5) * 100}%`,
            }}
          />
        )}

        {/* Cloud vs Local badge on top-left of card */}
        <div className="absolute top-2.5 left-2.5 flex items-center gap-1.5 z-10 pointer-events-none">
          {video.drive_source ? (
            <span
              title="Cloud Video (Google Drive)"
              className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[10px] font-semibold bg-black/70 text-neutral-200 border border-white/20 backdrop-blur-md shadow-md"
            >
              <Cloud className="w-3 h-3 text-white" />
              <span>Cloud</span>
            </span>
          ) : (
            <span
              title="Local Server Storage"
              className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[10px] font-medium bg-black/60 text-neutral-300 border border-neutral-700/60 backdrop-blur-md"
            >
              <HardDrive className="w-3 h-3 text-neutral-400" />
              <span>Local</span>
            </span>
          )}
        </div>

        {/* Favorite Star Button on top-right */}
        <button
          onClick={(e) => {
            e.stopPropagation();
            onToggleFavorite(video.id, !video.favorite);
          }}
          className={`absolute top-2.5 right-2.5 z-10 p-1.5 rounded-lg backdrop-blur-md transition ${
            video.favorite
              ? 'bg-white/20 text-white border border-white/40'
              : 'bg-black/60 text-neutral-400 hover:text-white border border-white/10 opacity-0 group-hover:opacity-100'
          }`}
          title="Toggle Favorite"
        >
          <Star className={`w-3.5 h-3.5 ${video.favorite ? 'fill-white text-white' : ''}`} />
        </button>

        {/* Duration badge on bottom-right */}
        {video.duration ? (
          <div className="absolute bottom-2 right-2 px-2 py-0.5 rounded-md text-[10px] font-mono font-medium bg-black/70 text-neutral-200 backdrop-blur-md border border-white/10">
            {formatDuration(video.duration)}
          </div>
        ) : null}

        {/* Play Overlay */}
        <div className="absolute inset-0 bg-black/40 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center">
          <div className="w-12 h-12 rounded-full bg-white text-neutral-950 flex items-center justify-center shadow-2xl transform scale-90 group-hover:scale-100 transition-transform">
            <Play className="w-5 h-5 fill-neutral-950 ml-0.5" />
          </div>
        </div>
      </div>

      {/* Card Body */}
      <div className="p-3.5 flex flex-col flex-1 justify-between gap-2">
        <div>
          <h3
            onClick={() => onPlay(video)}
            className="text-xs font-semibold text-neutral-200 line-clamp-1 hover:text-white cursor-pointer transition"
            title={video.title || video.filename}
          >
            {video.title || video.filename}
          </h3>
          <p className="text-[10px] text-neutral-500 line-clamp-1 mt-0.5" title={video.filename}>
            {video.filename}
          </p>
        </div>

        {/* Footer info & actions */}
        <div className="flex items-center justify-between pt-1 border-t border-neutral-800/80 text-[10px] text-neutral-400">
          <div className="flex items-center gap-1.5">
            {video.size ? <span>{formatBytes(video.size)}</span> : null}
            {video.resolution_label ? (
              <span className="font-mono px-1 py-0.2 rounded bg-neutral-800 text-neutral-300">
                {video.resolution_label}
              </span>
            ) : null}
          </div>

          <div className="relative">
            <button
              onClick={() => setShowMenu((prev) => !prev)}
              className="p-1 rounded-lg text-neutral-400 hover:text-white hover:bg-neutral-800 transition"
              title="More options"
            >
              <MoreVertical className="w-3.5 h-3.5" />
            </button>

            {showMenu && (
              <>
                <div className="fixed inset-0 z-20" onClick={() => setShowMenu(false)} />
                <div className="absolute right-0 bottom-full mb-1 z-30 w-36 py-1 rounded-xl bg-neutral-900 border border-neutral-800 shadow-2xl backdrop-blur-md">
                  <a
                    href={`/api/media/stream/${video.id}?download=1`}
                    download
                    onClick={() => setShowMenu(false)}
                    className="flex items-center gap-2 px-3 py-1.5 text-xs text-neutral-300 hover:text-white hover:bg-neutral-800 transition"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Download</span>
                  </a>
                  <button
                    onClick={() => {
                      setShowMenu(false);
                      onReextract(video.id);
                    }}
                    className="w-full flex items-center gap-2 px-3 py-1.5 text-xs text-neutral-300 hover:text-white hover:bg-neutral-800 transition"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    <span>Refresh Metadata</span>
                  </button>
                  <button
                    onClick={() => {
                      setShowMenu(false);
                      onDelete(video.id);
                    }}
                    className="w-full flex items-center gap-2 px-3 py-1.5 text-xs text-neutral-300 hover:text-white hover:bg-neutral-800 transition"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Delete</span>
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
