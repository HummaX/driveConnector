import React, { useState, useEffect, useCallback } from 'react';
import { Navbar } from './components/Navbar';
import { HeroSpotlight } from './components/HeroSpotlight';
import { ContinueWatching } from './components/ContinueWatching';
import { MediaLibrary } from './components/MediaLibrary';
import { DriveModal } from './components/DriveModal';
import { SourcesModal } from './components/SourcesModal';
import { TransfersDrawer } from './components/TransfersDrawer';
import { VideoPlayerModal } from './components/VideoPlayerModal';
import { AuthGate } from './components/AuthGate';
import { ToastContainer, ToastMessage, ConfirmModal } from './components/Dialogs';
import { useTransfersSSE } from './hooks/useTransfersSSE';
import { useTheme } from './hooks/useTheme';
import { api } from './api/client';
import { VideoItem, ContinueWatchingItem, UserSession } from './types';

export const App: React.FC = () => {
  const { theme, toggleTheme } = useTheme();
  const { transfers, activeCount, isLive, clearCompleted, refresh: refreshTransfers } = useTransfersSSE();

  // User state
  const [user, setUser] = useState<UserSession | null>(null);

  // Library state
  const [videos, setVideos] = useState<VideoItem[]>([]);
  const [continueWatching, setContinueWatching] = useState<ContinueWatchingItem[]>([]);

  // Filters & sorting
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [selectedFilter, setSelectedFilter] = useState<'all' | 'cloud' | 'local' | 'favorites'>('all');
  const [sortBy, setSortBy] = useState<'created_at' | 'title' | 'size' | 'duration'>('created_at');
  const [sortOrder, setSortOrder] = useState<'asc' | 'desc'>('desc');
  const [viewMode, setViewMode] = useState<'grid' | 'list'>('grid');

  // Modals & Panels
  const [isDriveOpen, setIsDriveOpen] = useState<boolean>(false);
  const [isSourcesOpen, setIsSourcesOpen] = useState<boolean>(false);
  const [sourcesTab, setSourcesTab] = useState<'url' | 'upload'>('url');
  const [isTransfersOpen, setIsTransfersOpen] = useState<boolean>(false);
  const [isAuthOpen, setIsAuthOpen] = useState<boolean>(false);

  // Active Video Player
  const [activePlayerVideo, setActivePlayerVideo] = useState<VideoItem | null>(null);
  const [activeResumeSeconds, setActiveResumeSeconds] = useState<number>(0);

  // Confirm delete dialog
  const [deleteTargetId, setDeleteTargetId] = useState<string | null>(null);

  // Toasts
  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  const showToast = useCallback((message: string, type: 'info' | 'success' | 'error' = 'info') => {
    const id = 'toast-' + Date.now() + '-' + Math.random().toString(36).substring(2, 6);
    setToasts((prev) => [...prev, { id, message, type }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4000);
  }, []);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  // Initial data loading
  const loadData = useCallback(async () => {
    try {
      const [u, vList, cw] = await Promise.all([
        api.getCurrentUser(),
        api.getVideos(),
        api.getContinueWatching(),
      ]);
      setUser(u);
      setVideos(vList);
      setContinueWatching(cw);
    } catch {
      // fallback
    }
  }, []);

  useEffect(() => {
    loadData();

    const handleAuthExpired = () => {
      setUser(null);
      showToast('Session expired. Please sign in again.', 'info');
    };
    window.addEventListener('dc:auth-expired', handleAuthExpired);
    return () => window.removeEventListener('dc:auth-expired', handleAuthExpired);
  }, [loadData, showToast]);

  // Video Actions
  const handlePlay = (video: VideoItem, resumeSec: number = 0) => {
    setActivePlayerVideo(video);
    setActiveResumeSeconds(resumeSec);
  };

  const handleToggleFavorite = async (id: string, fav: boolean) => {
    try {
      await api.toggleFavorite(id, fav);
      setVideos((prev) =>
        prev.map((v) => (v.id === id ? { ...v, favorite: fav } : v))
      );
      showToast(fav ? 'Added to favorites' : 'Removed from favorites', 'success');
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to update favorite';
      showToast(msg, 'error');
    }
  };

  const handleDeleteConfirm = async () => {
    if (!deleteTargetId) return;
    const target = deleteTargetId;
    setDeleteTargetId(null);
    try {
      await api.deleteVideo(target);
      setVideos((prev) => prev.filter((v) => v.id !== target));
      setContinueWatching((prev) => prev.filter((c) => c.video_id !== target));
      showToast('Video removed from library', 'success');
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to delete video';
      showToast(msg, 'error');
    }
  };

  const handleReextract = async (id: string) => {
    try {
      await api.reextractMetadata(id);
      showToast('Metadata extraction queued in background worker', 'info');
      refreshTransfers();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to extract metadata';
      showToast(msg, 'error');
    }
  };

  // Hero Video: choose first favorite or latest video
  const heroVideo = videos.find((v) => v.favorite) || videos[0] || null;

  return (
    <div className="min-h-screen bg-neutral-950 text-neutral-100 flex flex-col font-sans transition-colors">
      {/* Navbar */}
      <Navbar
        user={user}
        theme={theme}
        onToggleTheme={toggleTheme}
        onOpenDrive={() => setIsDriveOpen(true)}
        onOpenSources={() => {
          setSourcesTab('url');
          setIsSourcesOpen(true);
        }}
        onOpenUpload={() => {
          setSourcesTab('upload');
          setIsSourcesOpen(true);
        }}
        onOpenTransfers={() => setIsTransfersOpen(true)}
        activeTransfersCount={activeCount}
        isTransfersLive={isLive}
        searchQuery={searchQuery}
        onSearchChange={setSearchQuery}
        onLogout={() => {
          api.logout();
          setUser(null);
          showToast('Signed out', 'info');
        }}
        onOpenAuth={() => setIsAuthOpen(true)}
      />

      {/* Main Content Area */}
      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-8">
        {/* Hero Spotlight */}
        <HeroSpotlight
          video={heroVideo}
          onPlay={handlePlay}
          onToggleFavorite={handleToggleFavorite}
          onConnectDrive={() => setIsDriveOpen(true)}
        />

        {/* Continue Watching Section */}
        <ContinueWatching items={continueWatching} onPlay={handlePlay} />

        {/* Media Library */}
        <MediaLibrary
          videos={videos}
          searchQuery={searchQuery}
          selectedFilter={selectedFilter}
          onFilterChange={setSelectedFilter}
          sortBy={sortBy}
          onSortChange={setSortBy}
          sortOrder={sortOrder}
          onToggleSortOrder={() => setSortOrder((o) => (o === 'asc' ? 'desc' : 'asc'))}
          viewMode={viewMode}
          onViewModeChange={setViewMode}
          onPlay={handlePlay}
          onToggleFavorite={handleToggleFavorite}
          onDelete={(id) => setDeleteTargetId(id)}
          onReextract={handleReextract}
        />
      </main>

      {/* Footer */}
      <footer className="w-full border-t border-neutral-900 py-6 text-center text-xs text-neutral-500">
        <div className="max-w-7xl mx-auto px-4 flex flex-col sm:flex-row items-center justify-between gap-2">
          <span>driveConnector • Resilient Cloud & Local Media Engine</span>
          <div className="flex items-center gap-4 text-[11px] text-neutral-500">
            <span>Worker Queue: {isLive ? 'Redis (Real-Time)' : 'Local Pool'}</span>
            <span>FastAPI 2.1</span>
          </div>
        </div>
      </footer>

      {/* Modals & Drawers */}
      <DriveModal
        isOpen={isDriveOpen}
        onClose={() => setIsDriveOpen(false)}
        onSyncTriggered={() => {
          showToast('Drive catalog sync dispatched', 'success');
          loadData();
        }}
      />

      <SourcesModal
        isOpen={isSourcesOpen}
        defaultTab={sourcesTab}
        onClose={() => setIsSourcesOpen(false)}
        onJobStarted={() => {
          showToast('Job queued in worker', 'info');
          refreshTransfers();
          setIsTransfersOpen(true);
        }}
      />

      <TransfersDrawer
        isOpen={isTransfersOpen}
        onClose={() => setIsTransfersOpen(false)}
        transfers={transfers}
        isLive={isLive}
        onClearFinished={clearCompleted}
      />

      {activePlayerVideo && (
        <VideoPlayerModal
          video={activePlayerVideo}
          resumeSeconds={activeResumeSeconds}
          onClose={() => {
            setActivePlayerVideo(null);
            // Refresh continue watching on close
            api.getContinueWatching().then(setContinueWatching).catch(() => {});
          }}
        />
      )}

      <AuthGate
        isOpen={isAuthOpen}
        onClose={() => setIsAuthOpen(false)}
        onSuccess={(u) => {
          setUser(u);
          showToast(`Welcome back, ${u.display_name || u.username}`, 'success');
          loadData();
        }}
      />

      <ConfirmModal
        isOpen={deleteTargetId !== null}
        title="Delete Video"
        message="Are you sure you want to remove this video from your library? If it is a cloud video, the reference in your catalog will be removed."
        confirmLabel="Delete"
        onConfirm={handleDeleteConfirm}
        onCancel={() => setDeleteTargetId(null)}
      />

      <ToastContainer toasts={toasts} onDismiss={dismissToast} />
    </div>
  );
};
