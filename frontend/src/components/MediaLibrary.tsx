import React from 'react';
import {
  LayoutGrid,
  List,
  ArrowUpDown,
  Filter,
  Film,
  Cloud,
  HardDrive,
  Star,
} from 'lucide-react';
import { VideoItem } from '../types';
import { MediaCard } from './MediaCard';

interface MediaLibraryProps {
  videos: VideoItem[];
  searchQuery: string;
  selectedFilter: 'all' | 'cloud' | 'local' | 'favorites';
  onFilterChange: (f: 'all' | 'cloud' | 'local' | 'favorites') => void;
  sortBy: 'created_at' | 'title' | 'size' | 'duration';
  onSortChange: (s: 'created_at' | 'title' | 'size' | 'duration') => void;
  sortOrder: 'asc' | 'desc';
  onToggleSortOrder: () => void;
  viewMode: 'grid' | 'list';
  onViewModeChange: (m: 'grid' | 'list') => void;
  onPlay: (v: VideoItem) => void;
  onToggleFavorite: (id: string, fav: boolean) => void;
  onDelete: (id: string) => void;
  onReextract: (id: string) => void;
}

export const MediaLibrary: React.FC<MediaLibraryProps> = ({
  videos,
  searchQuery,
  selectedFilter,
  onFilterChange,
  sortBy,
  onSortChange,
  sortOrder,
  onToggleSortOrder,
  viewMode,
  onViewModeChange,
  onPlay,
  onToggleFavorite,
  onDelete,
  onReextract,
}) => {
  // Filter videos client side for instant responsiveness
  const filteredVideos = videos.filter((v) => {
    if (selectedFilter === 'cloud' && !v.drive_source) return false;
    if (selectedFilter === 'local' && v.drive_source) return false;
    if (selectedFilter === 'favorites' && !v.favorite) return false;
    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase();
      const matchTitle = (v.title || '').toLowerCase().includes(q);
      const matchFile = (v.filename || '').toLowerCase().includes(q);
      if (!matchTitle && !matchFile) return false;
    }
    return true;
  });

  // Sort videos
  filteredVideos.sort((a, b) => {
    let cmp = 0;
    if (sortBy === 'title') {
      cmp = (a.title || a.filename).localeCompare(b.title || b.filename);
    } else if (sortBy === 'size') {
      cmp = (a.size || 0) - (b.size || 0);
    } else if (sortBy === 'duration') {
      cmp = (a.duration || 0) - (b.duration || 0);
    } else {
      cmp = (a.created_at || '').localeCompare(b.created_at || '');
    }
    return sortOrder === 'asc' ? cmp : -cmp;
  });

  const cloudCount = videos.filter((v) => v.drive_source).length;
  const localCount = videos.filter((v) => !v.drive_source).length;
  const favCount = videos.filter((v) => v.favorite).length;

  return (
    <section>
      {/* Control Bar: Filters, Sorting, Views */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-6">
        {/* Filter Pills */}
        <div className="flex items-center gap-1.5 overflow-x-auto pb-1 sm:pb-0">
          <button
            onClick={() => onFilterChange('all')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold transition ${
              selectedFilter === 'all'
                ? 'bg-white text-neutral-950 shadow-sm'
                : 'bg-neutral-900 text-neutral-400 hover:text-white border border-neutral-800'
            }`}
          >
            <Film className="w-3.5 h-3.5" />
            <span>All</span>
            <span className="text-[10px] opacity-70">({videos.length})</span>
          </button>

          <button
            onClick={() => onFilterChange('cloud')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold transition ${
              selectedFilter === 'cloud'
                ? 'bg-white text-neutral-950 shadow-sm'
                : 'bg-neutral-900 text-neutral-400 hover:text-white border border-neutral-800'
            }`}
          >
            <Cloud className="w-3.5 h-3.5" />
            <span>Cloud</span>
            <span className="text-[10px] opacity-70">({cloudCount})</span>
          </button>

          <button
            onClick={() => onFilterChange('local')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold transition ${
              selectedFilter === 'local'
                ? 'bg-white text-neutral-950 shadow-sm'
                : 'bg-neutral-900 text-neutral-400 hover:text-white border border-neutral-800'
            }`}
          >
            <HardDrive className="w-3.5 h-3.5" />
            <span>Local</span>
            <span className="text-[10px] opacity-70">({localCount})</span>
          </button>

          <button
            onClick={() => onFilterChange('favorites')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold transition ${
              selectedFilter === 'favorites'
                ? 'bg-white text-neutral-950 shadow-sm'
                : 'bg-neutral-900 text-neutral-400 hover:text-white border border-neutral-800'
            }`}
          >
            <Star className="w-3.5 h-3.5" />
            <span>Favorites</span>
            <span className="text-[10px] opacity-70">({favCount})</span>
          </button>
        </div>

        {/* Sorting & View Toggle */}
        <div className="flex items-center gap-2 self-end sm:self-auto">
          {/* Sort Selector */}
          <div className="flex items-center gap-1 bg-neutral-900 border border-neutral-800 rounded-xl px-2.5 py-1 text-xs">
            <Filter className="w-3.5 h-3.5 text-neutral-500" />
            <select
              value={sortBy}
              onChange={(e) => onSortChange(e.target.value as 'created_at' | 'title' | 'size' | 'duration')}
              className="bg-transparent text-neutral-300 text-xs focus:outline-none cursor-pointer pr-1"
            >
              <option value="created_at" className="bg-neutral-900 text-neutral-200">
                Date Added
              </option>
              <option value="title" className="bg-neutral-900 text-neutral-200">
                Title
              </option>
              <option value="size" className="bg-neutral-900 text-neutral-200">
                File Size
              </option>
              <option value="duration" className="bg-neutral-900 text-neutral-200">
                Duration
              </option>
            </select>
            <button
              onClick={onToggleSortOrder}
              className="p-1 rounded text-neutral-400 hover:text-white transition"
              title={`Sort ${sortOrder === 'asc' ? 'Ascending' : 'Descending'}`}
            >
              <ArrowUpDown className="w-3 h-3" />
            </button>
          </div>

          {/* Grid / List Toggle */}
          <div className="flex items-center bg-neutral-900 border border-neutral-800 rounded-xl p-0.5">
            <button
              onClick={() => onViewModeChange('grid')}
              className={`p-1.5 rounded-lg transition ${
                viewMode === 'grid' ? 'bg-neutral-800 text-white shadow-sm' : 'text-neutral-500 hover:text-neutral-300'
              }`}
              title="Grid View"
            >
              <LayoutGrid className="w-3.5 h-3.5" />
            </button>
            <button
              onClick={() => onViewModeChange('list')}
              className={`p-1.5 rounded-lg transition ${
                viewMode === 'list' ? 'bg-neutral-800 text-white shadow-sm' : 'text-neutral-500 hover:text-neutral-300'
              }`}
              title="List View"
            >
              <List className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>

      {/* Videos List / Grid */}
      {filteredVideos.length === 0 ? (
        <div className="py-20 text-center rounded-3xl border border-dashed border-neutral-800/80 bg-neutral-900/30">
          <Film className="w-10 h-10 text-neutral-600 mx-auto mb-3" />
          <h3 className="text-sm font-semibold text-neutral-300">No videos found</h3>
          <p className="text-xs text-neutral-500 mt-1 max-w-sm mx-auto">
            {searchQuery
              ? `No media items matching "${searchQuery}". Try clearing search filter.`
              : 'Add videos by syncing Google Drive, downloading URLs, or uploading files.'}
          </p>
        </div>
      ) : viewMode === 'grid' ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-4">
          {filteredVideos.map((video) => (
            <MediaCard
              key={video.id}
              video={video}
              viewMode="grid"
              onPlay={onPlay}
              onToggleFavorite={onToggleFavorite}
              onDelete={onDelete}
              onReextract={onReextract}
            />
          ))}
        </div>
      ) : (
        <div className="flex flex-col gap-2.5">
          {filteredVideos.map((video) => (
            <MediaCard
              key={video.id}
              video={video}
              viewMode="list"
              onPlay={onPlay}
              onToggleFavorite={onToggleFavorite}
              onDelete={onDelete}
              onReextract={onReextract}
            />
          ))}
        </div>
      )}
    </section>
  );
};
