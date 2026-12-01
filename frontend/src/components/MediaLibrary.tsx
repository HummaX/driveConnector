import React from 'react';
import { motion } from 'framer-motion';
import {
  Clapperboard,
  Film,
  Folder,
  LayoutGrid,
  List,
  Plus,
  Search,
} from 'lucide-react';
import { PlaylistItem, VideoItem } from '../types';
import { MediaCard } from './MediaCard';

export type FilterType = 'all' | 'favorites' | 'watch_later' | 'unwatched' | 'REMOTE_ONLY' | 'LOCAL_READY';
export type SortType = 'newest' | 'title' | 'largest';
export type ViewMode = 'grid' | 'list' | 'folders';

interface MediaLibraryProps {
  videos: VideoItem[];
  allLoadedVideos: VideoItem[];
  loading: boolean;
  isAdmin: boolean;
  searchQuery: string;
  onSearchChange: (q: string) => void;
  statusFilter: FilterType;
  onFilterChange: (f: FilterType) => void;
  sortBy: SortType;
  onSortChange: (s: SortType) => void;
  viewMode: ViewMode;
  onViewModeChange: (v: ViewMode) => void;
  currentFolder: string;
  onSelectFolder: (folder: string) => void;
  playlists: PlaylistItem[];
  activePlaylistId: string | null;
  onTogglePlaylist: (id: string) => void;
  onDeletePlaylist: (id: string) => void;
  onOpenNewPlaylist: () => void;
  bulkMode: boolean;
  onToggleBulkMode: () => void;
  selectedIds: Set<string>;
  onToggleSelectId: (videoId: string) => void;
  page: number;
  totalPages: number;
  onPageChange: (p: number) => void;
  onPlay: (video: VideoItem) => void;
  onToggleFlag: (videoId: string, field: 'is_favorite' | 'watch_later', val: boolean) => void;
  onDownloadDevice: (video: VideoItem) => void;
  onDownloadLocal: (videoId: string) => void;
  onUploadToDrive: (videoId: string, title: string) => void;
  onDelete: (videoId: string, title: string) => void;
  onResetFilters: () => void;
  onConnectDrive: () => void;
  onScanLocal: () => void;
}

const FILTER_PILLS: Array<{ value: FilterType; label: string }> = [
  { value: 'all', label: 'All' },
  { value: 'favorites', label: 'Favorites' },
  { value: 'watch_later', label: 'Watch Later' },
  { value: 'unwatched', label: 'Unwatched' },
  { value: 'REMOTE_ONLY', label: 'Cloud' },
  { value: 'LOCAL_READY', label: 'Local' },
];

export const MediaLibrary: React.FC<MediaLibraryProps> = ({
  videos,
  allLoadedVideos,
  loading,
  isAdmin,
  searchQuery,
  onSearchChange,
  statusFilter,
  onFilterChange,
  sortBy,
  onSortChange,
  viewMode,
  onViewModeChange,
  currentFolder,
  onSelectFolder,
  playlists,
  activePlaylistId,
  onTogglePlaylist,
  onDeletePlaylist,
  onOpenNewPlaylist,
  bulkMode,
  onToggleBulkMode,
  selectedIds,
  onToggleSelectId,
  page,
  totalPages,
  onPageChange,
  onPlay,
  onToggleFlag,
  onDownloadDevice,
  onDownloadLocal,
  onUploadToDrive,
  onDelete,
  onResetFilters,
  onConnectDrive,
  onScanLocal,
}) => {
  const isFiltered = Boolean(searchQuery || statusFilter !== 'all' || activePlaylistId || currentFolder);
  const folderParts = currentFolder ? currentFolder.split('/').filter(Boolean) : [];

  // Build folder summary groups for folders view
  const folderGroups = React.useMemo(() => {
    const map = new Map<string, { path: string; name: string; count: number; poster?: string | null }>();
    allLoadedVideos.forEach((v) => {
      const fp = (v.folder_path || '').trim() || 'Root Library';
      const existing = map.get(fp);
      if (!existing) {
        map.set(fp, { path: v.folder_path || '', name: fp, count: 1, poster: v.poster_url });
      } else {
        existing.count += 1;
        if (!existing.poster && v.poster_url) existing.poster = v.poster_url;
      }
    });
    return Array.from(map.values()).sort((a, b) => a.name.localeCompare(b.name));
  }, [allLoadedVideos]);

  return (
    <section className="space-y-4">
      {/* Playlists Bar */}
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-[11px] font-semibold uppercase tracking-wider text-neutral-400 mr-1">
          Playlists:
        </span>
        <div className="flex flex-wrap items-center gap-1.5">
          {playlists.length === 0 ? (
            <span className="text-xs text-neutral-500">None yet</span>
          ) : (
            playlists.map((pl) => {
              const active = activePlaylistId === pl.playlist_id;
              return (
                <span
                  key={pl.playlist_id}
                  className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs border ${
                    active
                      ? 'bg-white/15 border-white/30 text-white font-semibold'
                      : 'bg-white/5 border-white/10 text-neutral-300'
                  }`}
                >
                  <button type="button" onClick={() => onTogglePlaylist(pl.playlist_id)} className="hover:text-white">
                    {pl.name} ({(pl.video_ids || []).length})
                  </button>
                  <button
                    type="button"
                    title="Delete playlist"
                    onClick={() => onDeletePlaylist(pl.playlist_id)}
                    className="text-neutral-400 hover:text-white ml-1"
                  >
                    &times;
                  </button>
                </span>
              );
            })
          )}
        </div>
        <button
          type="button"
          onClick={onOpenNewPlaylist}
          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-medium bg-white/5 hover:bg-white/10 text-neutral-300 border border-white/10 transition"
        >
          <Plus className="w-3 h-3" />
          <span>New Playlist</span>
        </button>
      </div>

      {/* Library Toolbar */}
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5 sm:gap-3">
          <h1 className="text-lg sm:text-xl font-bold text-white tracking-tight inline-flex items-center gap-2">
            <Clapperboard className="w-5 h-5 text-accent" />
            <span>Media Library</span>
          </h1>
          <span className="px-2.5 py-0.5 rounded-full text-xs font-semibold bg-white/5 text-neutral-300 border border-white/10">
            {videos.length} {videos.length === 1 ? 'item' : 'items'}
          </span>

          {currentFolder && (
            <div className="flex items-center gap-1 text-xs text-neutral-400 font-mono">
              <button type="button" onClick={() => onSelectFolder('')} className="hover:text-white underline">
                All
              </button>
              {folderParts.map((part, idx) => {
                const target = folderParts.slice(0, idx + 1).join('/');
                return (
                  <React.Fragment key={target}>
                    <span>/</span>
                    <button type="button" onClick={() => onSelectFolder(target)} className="hover:text-white">
                      {part}
                    </button>
                  </React.Fragment>
                );
              })}
            </div>
          )}
        </div>

        <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center gap-2 w-full lg:w-auto">
          <div className="relative w-full sm:w-52">
            <Search className="w-4 h-4 sm:w-3.5 sm:h-3.5 text-neutral-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => onSearchChange(e.target.value)}
              placeholder="Search library..."
              className="w-full h-10 sm:h-8 pl-9 pr-3 rounded-xl bg-white/5 border border-white/10 text-sm sm:text-xs text-white placeholder-neutral-500 focus:outline-none focus:border-white/40"
            />
          </div>

          <div className="grid grid-cols-3 sm:inline-flex sm:flex-wrap items-center gap-1 p-1 rounded-xl bg-white/5 border border-white/10 w-full sm:w-auto">
            {FILTER_PILLS.map((pill) => {
              const active = statusFilter === pill.value;
              return (
                <button
                  key={pill.value}
                  type="button"
                  onClick={() => onFilterChange(pill.value)}
                  className={`whitespace-nowrap px-2 py-1.5 sm:px-2.5 sm:py-1 rounded-lg text-xs text-center transition ${
                    active ? 'font-semibold bg-white/10 text-white' : 'font-medium text-neutral-400 hover:text-white'
                  }`}
                >
                  {pill.label}
                </button>
              );
            })}
          </div>

          <div className="flex items-center justify-between sm:justify-start gap-2 w-full sm:w-auto">
            <select
              aria-label="Sort media"
              value={sortBy}
              onChange={(e) => onSortChange(e.target.value as SortType)}
              className="py-2 sm:py-1.5 px-3 sm:px-2.5 leading-normal rounded-xl bg-white/5 border border-white/10 text-xs text-neutral-200 focus:outline-none flex-1 sm:flex-initial"
            >
              <option value="newest">Newest</option>
              <option value="title">Title A–Z</option>
              <option value="largest">Largest</option>
            </select>

            <button
              type="button"
              aria-pressed={bulkMode}
              onClick={onToggleBulkMode}
              className={`h-9 sm:h-8 px-3 sm:px-2.5 rounded-xl text-xs font-medium border transition ${
                bulkMode
                  ? 'bg-white text-black border-white font-semibold'
                  : 'bg-white/5 hover:bg-white/10 text-neutral-300 border-white/10'
              }`}
            >
              Select
            </button>

            <div className="inline-flex items-center p-1 rounded-xl bg-white/5 border border-white/10">
              <button
                type="button"
                aria-label="Grid view"
                aria-pressed={viewMode === 'grid'}
                onClick={() => onViewModeChange('grid')}
                className={`p-1.5 rounded-lg transition ${
                  viewMode === 'grid' ? 'bg-white/10 text-white' : 'text-neutral-400 hover:text-white'
                }`}
              >
                <LayoutGrid className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
              </button>
              <button
                type="button"
                aria-label="List view"
                aria-pressed={viewMode === 'list'}
                onClick={() => onViewModeChange('list')}
                className={`p-1.5 rounded-lg transition ${
                  viewMode === 'list' ? 'bg-white/10 text-white' : 'text-neutral-400 hover:text-white'
                }`}
              >
                <List className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
              </button>
              <button
                type="button"
                aria-label="Folder view"
                aria-pressed={viewMode === 'folders'}
                onClick={() => onViewModeChange('folders')}
                className={`p-1.5 rounded-lg transition ${
                  viewMode === 'folders' ? 'bg-white/10 text-white' : 'text-neutral-400 hover:text-white'
                }`}
              >
                <Folder className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Skeleton Loader */}
      {loading && allLoadedVideos.length === 0 ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-5">
          {Array.from({ length: 8 }).map((_, idx) => (
            <div key={idx} className="rounded-2xl bg-white/[0.03] border border-white/10 overflow-hidden flex flex-col">
              <div className="aspect-video dc-skeleton" />
              <div className="p-3.5 space-y-2.5">
                <div className="h-3.5 w-3/4 rounded-md dc-skeleton" />
                <div className="h-2.5 w-1/2 rounded-md dc-skeleton" />
                <div className="pt-1 flex gap-1.5">
                  <div className="h-7 flex-1 rounded-lg dc-skeleton" />
                  <div className="h-7 w-7 rounded-lg dc-skeleton" />
                  <div className="h-7 w-7 rounded-lg dc-skeleton" />
                </div>
              </div>
            </div>
          ))}
        </div>
      ) : viewMode === 'folders' && !currentFolder ? (
        folderGroups.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-white/15 bg-white/[0.02] p-12 text-center space-y-3">
            <Film className="w-8 h-8 mx-auto text-neutral-500" />
            <p className="text-sm font-semibold text-white">No folders yet</p>
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {folderGroups.map((f) => (
              <button
                key={f.name}
                type="button"
                onClick={() => {
                  onSelectFolder(f.path);
                  onViewModeChange('grid');
                }}
                className="cinema-card text-left rounded-2xl bg-white/[0.03] hover:bg-white/[0.07] border border-white/10 hover:border-white/25 overflow-hidden transition group"
              >
                <div className="aspect-video bg-neutral-900 relative flex items-center justify-center">
                  {f.poster ? (
                    <img
                      src={f.poster}
                      alt={f.name}
                      className="w-full h-full object-cover opacity-70 group-hover:opacity-90 transition"
                    />
                  ) : (
                    <Folder className="w-10 h-10 text-accent" />
                  )}
                  <span className="dc-poster-overlay-pill absolute bottom-2 right-2 px-2 py-0.5 rounded bg-black/75 text-[11px] font-mono text-white">
                    {f.count} {f.count === 1 ? 'item' : 'items'}
                  </span>
                </div>
                <div className="p-3 flex items-center gap-2">
                  <Folder className="w-4 h-4 text-accent shrink-0" />
                  <span className="text-sm font-semibold text-white truncate">{f.name}</span>
                </div>
              </button>
            ))}
          </div>
        )
      ) : videos.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-white/15 bg-white/[0.02] p-12 text-center space-y-4">
          <div className="w-14 h-14 mx-auto rounded-2xl bg-white/5 border border-white/10 flex items-center justify-center text-accent">
            <Film className="w-7 h-7" />
          </div>
          <div className="space-y-1 max-w-md mx-auto">
            <h3 className="text-base font-semibold text-white">
              {isFiltered
                ? searchQuery
                  ? `No results for "${searchQuery}"`
                  : 'No media matches the active filter'
                : 'No matching media found'}
            </h3>
            <p className="text-xs text-neutral-400 leading-relaxed">
              {isFiltered
                ? 'Clear your search query or reset filters to view the full library.'
                : 'Connect your Google Drive, drop video files anywhere to upload, or add a video link to get started.'}
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-2 pt-2">
            {isFiltered && (
              <button
                type="button"
                onClick={onResetFilters}
                className="btn-accent px-4 py-2 rounded-xl text-xs font-semibold transition"
              >
                Clear Filters
              </button>
            )}
            <button
              type="button"
              onClick={onConnectDrive}
              className="btn-accent px-4 py-2 rounded-xl text-xs font-semibold transition"
            >
              Connect Google Drive
            </button>
            {isAdmin && (
              <button
                type="button"
                onClick={onScanLocal}
                className="px-4 py-2 rounded-xl text-xs font-medium bg-white/5 hover:bg-white/10 text-neutral-200 border border-white/10 transition"
              >
                Scan Server Folder
              </button>
            )}
          </div>
        </div>
      ) : (
        <motion.div
          layout
          transition={{ duration: 0.25, ease: [0.16, 1, 0.3, 1] }}
          className={
            viewMode === 'list'
              ? 'flex flex-col gap-2.5'
              : 'grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3.5 sm:gap-5'
          }
        >
          {videos.map((v, idx) => (
            <MediaCard
              key={v.video_id}
              video={v}
              index={idx}
              viewMode={viewMode === 'list' ? 'list' : 'grid'}
              bulkMode={bulkMode}
              selected={selectedIds.has(v.video_id)}
              onToggleSelect={onToggleSelectId}
              onPlay={onPlay}
              onToggleFlag={onToggleFlag}
              onDownloadDevice={onDownloadDevice}
              onDownloadLocal={onDownloadLocal}
              onUploadToDrive={onUploadToDrive}
              onDelete={onDelete}
            />
          ))}
        </motion.div>
      )}

      {/* Pagination */}
      {totalPages > 1 && (
        <div className="pt-4 flex items-center justify-between border-t border-white/10 text-xs text-neutral-400">
          <span>
            Page {page} of {totalPages}
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={page <= 1}
              onClick={() => onPageChange(page - 1)}
              className="px-3 py-1.5 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-neutral-200 disabled:opacity-40 disabled:pointer-events-none transition"
            >
              Previous
            </button>
            <button
              type="button"
              disabled={page >= totalPages}
              onClick={() => onPageChange(page + 1)}
              className="px-3 py-1.5 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-neutral-200 disabled:opacity-40 disabled:pointer-events-none transition"
            >
              Next
            </button>
          </div>
        </div>
      )}
    </section>
  );
};
