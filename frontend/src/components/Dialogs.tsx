import React, { useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { AlertCircle, AlertTriangle, CheckCircle2, Command, Compass, Film, Info, ListPlus, X } from 'lucide-react';
import { CatalogItem, ToastMessage, VideoItem } from '../types';
import { api } from '../api/client';
import { formatDisplayTitle } from '../utils/format';
import { isPlayableVideo } from '../utils/libraryGrouping';

export type { ToastMessage };

export const ToastContainer: React.FC<{
  toasts: ToastMessage[];
  onDismiss: (id: string) => void;
}> = ({ toasts, onDismiss }) => {
  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed top-16 sm:top-[68px] left-1/2 -translate-x-1/2 z-[95] flex flex-col items-center gap-2 w-full max-w-sm px-4 pointer-events-none"
    >
      <AnimatePresence>
        {toasts.map((t) => (
          <motion.div
            key={t.id}
            initial={{ opacity: 0, y: -12, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -10, scale: 0.96 }}
            transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
            className={`dc-on-dark pointer-events-auto flex items-center justify-between gap-2.5 px-4 py-2.5 rounded-xl border text-xs font-medium shadow-2xl backdrop-blur-xl w-full ${
              t.type === 'error'
                ? 'border-rose-400/40 bg-[#141210]/95 text-rose-100'
                : t.type === 'success'
                ? 'border-amber-400/40 bg-[#141210]/95 text-cyan-50'
                : 'border-white/10/60 bg-[#141210]/95 text-slate-100'
            }`}
          >
            <div className="flex items-start gap-2 min-w-0">
              {t.type === 'error' ? (
                <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
              ) : t.type === 'success' ? (
                <CheckCircle2 className="w-3.5 h-3.5 shrink-0 mt-0.5" />
              ) : (
                <Info className="w-3.5 h-3.5 shrink-0 mt-0.5" />
              )}
              <span className="leading-snug line-clamp-2 break-words">{t.message}</span>
            </div>
            <button
              type="button"
              onClick={() => onDismiss(t.id)}
              className="text-neutral-400 hover:text-white transition p-0.5 shrink-0"
              aria-label="Dismiss"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </motion.div>
        ))}
      </AnimatePresence>
    </div>
  );
};

export const ConfirmModal: React.FC<{
  isOpen: boolean;
  title: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  onConfirm: () => void;
  onCancel: () => void;
}> = ({
  isOpen,
  title,
  message,
  confirmLabel = 'Confirm',
  cancelLabel = 'Cancel',
  onConfirm,
  onCancel,
}) => {
  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onCancel();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, onCancel]);

  return (
    <AnimatePresence>
      {isOpen && (
        <motion.div
          role="dialog"
          aria-modal="true"
          aria-labelledby="confirm-modal-title"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          className="fixed inset-0 z-[80] bg-black/80 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) onCancel();
          }}
        >
          <motion.div
            initial={{ opacity: 0, y: 14, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 10, scale: 0.97 }}
            transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
            className="dc-modal-panel w-full max-w-md rounded-2xl bg-[#141210]/95 backdrop-blur-2xl border border-amber-400/25 shadow-2xl overflow-hidden"
          >
            <div className="px-5 py-4 border-b border-white/10 flex items-center gap-2.5">
              <AlertTriangle className="w-4 h-4 text-white shrink-0" />
              <h2 id="confirm-modal-title" className="text-sm font-bold text-white">
                {title}
              </h2>
            </div>
            <div className="p-5 space-y-5">
              <p className="text-xs sm:text-sm text-neutral-200 leading-relaxed">{message}</p>
              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={onCancel}
                  className="px-4 py-2 rounded-xl text-xs font-medium bg-white/5 hover:bg-white/10 text-neutral-200 border border-white/10"
                >
                  {cancelLabel}
                </button>
                <button
                  type="button"
                  onClick={onConfirm}
                  className="btn-accent px-4 py-2 rounded-xl text-xs font-bold"
                >
                  {confirmLabel}
                </button>
              </div>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};

export const PlaylistModal: React.FC<{
  isOpen: boolean;
  selectedCount: number;
  onClose: () => void;
  onSave: (name: string) => Promise<void>;
}> = ({ isOpen, selectedCount, onClose, onSave }) => {
  const [name, setName] = useState('');
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) {
      setName('');
      setErrorMsg(null);
    }
  }, [isOpen]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    setSaving(true);
    setErrorMsg(null);
    try {
      await onSave(name.trim());
      setName('');
      onClose();
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to save playlist');
    } finally {
      setSaving(false);
    }
  };

  return (
    <AnimatePresence>
      {isOpen && (
        <motion.div
          role="dialog"
          aria-modal="true"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          className="fixed inset-0 z-[70] bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) onClose();
          }}
        >
          <motion.div
            initial={{ opacity: 0, y: 14, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 10, scale: 0.97 }}
            transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
            className="dc-modal-panel w-full max-w-sm rounded-2xl bg-[#141210]/95 backdrop-blur-2xl border border-amber-400/25 shadow-2xl overflow-hidden"
          >
            <div className="px-5 py-4 border-b border-white/10 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <ListPlus className="w-4 h-4 text-accent" />
                <h2 className="text-sm font-semibold text-white">
                  {selectedCount > 0 ? `Add ${selectedCount} Items to Playlist` : 'New Playlist'}
                </h2>
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close playlist modal"
                className="p-1.5 rounded-lg hover:bg-white/10 text-neutral-400 hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleSubmit} className="p-5 space-y-4">
              <div className="space-y-1.5">
                <label htmlFor="pl-name-input" className="block text-xs font-medium text-neutral-300">
                  Playlist Name
                </label>
                <input
                  id="pl-name-input"
                  type="text"
                  required
                  maxLength={80}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g., Weekend Watchlist"
                  className="w-full px-3 py-2 rounded-xl bg-black/40 border border-white/10 text-xs text-white placeholder-neutral-500 focus:outline-none focus:border-white/50"
                />
              </div>
              {errorMsg && (
                <p className="text-[11px] text-rose-300 bg-rose-500/10 border border-rose-400/25 rounded-lg px-3 py-2">
                  {errorMsg}
                </p>
              )}
              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={onClose}
                  className="px-3.5 py-2 rounded-xl text-xs font-medium bg-white/5 hover:bg-white/10 text-neutral-300"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="btn-accent px-4 py-2 rounded-xl text-xs font-semibold transition"
                >
                  Save Playlist
                </button>
              </div>
            </form>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};

export const CommandPalette: React.FC<{
  isOpen: boolean;
  videos: VideoItem[];
  catalogItems?: CatalogItem[];
  canDiscover?: boolean;
  onClose: () => void;
  onPlayVideo: (v: VideoItem) => void;
  onSelectCatalog?: (item: CatalogItem) => void;
  onSelectTab?: (tab: 'home' | 'library' | 'discover') => void;
  onOpenDrive?: () => void;
  onOpenUpload?: () => void;
  onOpenUrl?: () => void;
  onOpenTransfers?: () => void;
}> = ({
  isOpen,
  videos,
  catalogItems = [],
  canDiscover = true,
  onClose,
  onPlayVideo,
  onSelectCatalog,
  onSelectTab,
  onOpenDrive,
  onOpenUpload,
  onOpenUrl,
  onOpenTransfers,
}) => {
  const [query, setQuery] = useState('');
  const [remoteCatalog, setRemoteCatalog] = useState<CatalogItem[]>([]);
  const [brokenImgs, setBrokenImgs] = useState<Record<string, boolean>>({});

  useEffect(() => {
    if (!isOpen) {
      setQuery('');
      setRemoteCatalog([]);
    }
  }, [isOpen]);

  const term = query.trim().toLowerCase();

  useEffect(() => {
    if (!isOpen || !onSelectCatalog) return;
    const q = query.trim();
    if (q.length < 2) {
      setRemoteCatalog([]);
      return;
    }
    let active = true;
    const timer = window.setTimeout(() => {
      Promise.all([
        api.getCatalog({ type: 'movie', search: q, limit: 5 }).catch(() => ({ items: [] as CatalogItem[] })),
        api.getCatalog({ type: 'series', search: q, limit: 4 }).catch(() => ({ items: [] as CatalogItem[] })),
      ]).then(([movRes, serRes]) => {
        if (!active) return;
        const merged = [...(movRes.items || []), ...(serRes.items || [])];
        setRemoteCatalog(merged);
      });
    }, 260);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [isOpen, query, onSelectCatalog]);

  const actions = [
    ...(onSelectTab
      ? [
          { label: 'Go to Home', hint: 'Tab', fn: () => onSelectTab('home') },
          { label: 'Go to Library', hint: 'Tab', fn: () => onSelectTab('library') },
          ...(canDiscover ? [{ label: 'Go to Discover', hint: 'Tab', fn: () => onSelectTab('discover') }] : []),
        ]
      : []),
    ...(onOpenDrive ? [{ label: 'Google Drive Sync', hint: 'Cloud', fn: onOpenDrive }] : []),
    ...(onOpenUpload ? [{ label: 'Upload Video Files', hint: 'Upload', fn: onOpenUpload }] : []),
    ...(onOpenUrl ? [{ label: 'Paste Video or Magnet Link', hint: 'Link', fn: onOpenUrl }] : []),
    ...(onOpenTransfers ? [{ label: 'Open Active Transfers', hint: 'Activity', fn: onOpenTransfers }] : []),
  ].filter((a) => !term || a.label.toLowerCase().includes(term));

  const playableLookups = useMemo(() => {
    const byImdb = new Map<string, VideoItem>();
    const bySeries = new Map<string, VideoItem>();
    const byTitle = new Map<string, VideoItem>();
    for (const v of videos) {
      if (!isPlayableVideo(v)) continue;
      if (v.imdb_id && !byImdb.has(v.imdb_id)) byImdb.set(v.imdb_id, v);
      const sn = (v.series_name || '').trim().toLowerCase();
      if (sn && !bySeries.has(sn)) bySeries.set(sn, v);
      const dt = formatDisplayTitle(v.title).trim().toLowerCase();
      if (dt && !byTitle.has(dt)) byTitle.set(dt, v);
    }
    return { byImdb, bySeries, byTitle };
  }, [videos]);

  const findMatchingLibraryVideo = (c: CatalogItem): VideoItem | undefined => {
    const cname = (c.name || '').trim().toLowerCase();
    return (
      playableLookups.byImdb.get(c.id) ||
      playableLookups.bySeries.get(cname) ||
      playableLookups.byTitle.get(cname)
    );
  };

  const matchedVideos = [...videos]
    .filter((v) => !term || (v.title || '').toLowerCase().includes(term) || (v.series_name || '').toLowerCase().includes(term))
    .sort((a, b) => Number(isPlayableVideo(b)) - Number(isPlayableVideo(a)))
    .slice(0, 6);

  const localCatalogMatches = (term.length >= 2 && remoteCatalog.length > 0 ? remoteCatalog : catalogItems)
    .filter((c) => !term || (c.name || '').toLowerCase().includes(term))
    .slice(0, 8);

  const firstPlayableVideo = matchedVideos.find((v) => isPlayableVideo(v));
  const firstCatalogItem = localCatalogMatches[0];
  const firstCatalogExisting = firstCatalogItem ? findMatchingLibraryVideo(firstCatalogItem) : undefined;
  const firstEntry: (() => void) | null = firstPlayableVideo
    ? () => onPlayVideo(firstPlayableVideo)
    : firstCatalogExisting
    ? () => onPlayVideo(firstCatalogExisting)
    : firstCatalogItem && onSelectCatalog
    ? () => onSelectCatalog(firstCatalogItem)
    : actions[0]?.fn || null;

  return (
    <AnimatePresence>
      {isOpen && (
        <motion.div
          role="dialog"
          aria-modal="true"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          className="fixed inset-0 z-[70] bg-black/75 backdrop-blur-sm flex items-start justify-center pt-16 sm:pt-20 p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) onClose();
          }}
        >
          <motion.div
            initial={{ opacity: 0, y: -12, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -10, scale: 0.97 }}
            transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
            className="dc-modal-panel w-full max-w-lg rounded-2xl bg-[#141210]/95 backdrop-blur-2xl border border-amber-400/25 shadow-2xl overflow-hidden"
          >
            <div className="px-4 py-3 border-b border-white/10 flex items-center gap-2.5">
              <Command className="w-4 h-4 text-accent" />
              <input
                type="text"
                autoFocus
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && firstEntry) {
                    onClose();
                    firstEntry();
                  }
                }}
                placeholder="Search library, movies, or run command..."
                className="w-full bg-transparent text-sm text-white placeholder-neutral-500 focus:outline-none"
              />
              <span className="text-[10px] font-mono text-neutral-500">ESC</span>
            </div>
            <div className="max-h-80 overflow-y-auto p-2 space-y-2 text-xs">
              {matchedVideos.length > 0 && (
                <div className="space-y-0.5">
                  <p className="px-3 pt-1 text-[10px] font-semibold uppercase tracking-wider text-neutral-400">
                    In Your Library
                  </p>
                  {matchedVideos.map((v) => {
                    const playable = isPlayableVideo(v);
                    const isFailed = v.status === 'FAILED';
                    return (
                      <button
                        key={v.video_id}
                        type="button"
                        disabled={!playable}
                        onClick={() => {
                          if (!playable) return;
                          onClose();
                          onPlayVideo(v);
                        }}
                        className={`w-full px-3 py-2 rounded-xl text-left flex items-center justify-between gap-2.5 text-neutral-200 transition ${
                          playable ? 'hover:bg-white/10' : 'opacity-65 cursor-not-allowed'
                        }`}
                      >
                        <span className="flex items-center gap-2.5 min-w-0">
                          {v.poster_url && !brokenImgs[`v-${v.video_id}`] ? (
                            <img
                              src={v.poster_url}
                              alt=""
                              onError={() => setBrokenImgs((p) => ({ ...p, [`v-${v.video_id}`]: true }))}
                              className="w-5 h-7 rounded object-cover shrink-0"
                            />
                          ) : (
                            <Film className="w-4 h-4 text-sky-400 shrink-0" />
                          )}
                          <span className="truncate font-medium">{formatDisplayTitle(v.title)}</span>
                        </span>
                        <span
                          className={`text-[10px] font-mono shrink-0 ${
                            isFailed
                              ? 'text-rose-300 font-bold'
                              : !playable
                              ? 'text-amber-300 font-bold'
                              : 'text-neutral-400'
                          }`}
                        >
                          {v.status === 'REMOTE_ONLY'
                            ? 'CLOUD'
                            : playable
                            ? 'PLAY'
                            : isFailed
                            ? 'FAILED'
                            : v.status || 'PENDING'}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}

              {localCatalogMatches.length > 0 && onSelectCatalog && (
                <div className="space-y-0.5">
                  <p className="px-3 pt-1 text-[10px] font-semibold uppercase tracking-wider text-neutral-400">
                    Available to Add
                  </p>
                  {localCatalogMatches.map((c) => {
                    const existing = findMatchingLibraryVideo(c);
                    return (
                      <button
                        key={`${c.type}:${c.id}`}
                        type="button"
                        onClick={() => {
                          onClose();
                          if (existing) {
                            onPlayVideo(existing);
                          } else {
                            onSelectCatalog(c);
                          }
                        }}
                        className="w-full px-3 py-2 rounded-xl hover:bg-white/10 text-left flex items-center justify-between gap-2.5 text-neutral-200 transition"
                      >
                        <span className="flex items-center gap-2.5 min-w-0">
                          {c.poster && !brokenImgs[`c-${c.id}`] ? (
                            <img
                              src={c.poster}
                              alt=""
                              onError={() => setBrokenImgs((p) => ({ ...p, [`c-${c.id}`]: true }))}
                              className="w-5 h-7 rounded object-cover shrink-0"
                            />
                          ) : (
                            <Compass className="w-4 h-4 text-amber-400 shrink-0" />
                          )}
                          <span className="truncate font-medium">{c.name}</span>
                        </span>
                        <span className="flex items-center gap-1.5 shrink-0">
                          {existing ? (
                            <span className="px-1.5 py-0.5 rounded bg-white/15 border border-white/25 text-[9px] font-bold text-white">
                              IN LIBRARY
                            </span>
                          ) : (
                            <span className="px-1.5 py-0.5 rounded bg-white/5 border border-white/10 text-[9px] font-semibold text-neutral-300">
                              GET BEST
                            </span>
                          )}
                          <span className="text-[10px] font-mono text-neutral-400">
                            {c.release_info || c.type.toUpperCase()}
                          </span>
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}

              {actions.length > 0 && (
                <div className="space-y-0.5">
                  <p className="px-3 pt-1 text-[10px] font-semibold uppercase tracking-wider text-neutral-400">
                    Quick Actions
                  </p>
                  {actions.map((item, idx) => (
                    <button
                      key={idx}
                      type="button"
                      onClick={() => {
                        onClose();
                        item.fn();
                      }}
                      className="w-full px-3 py-2 rounded-xl hover:bg-white/10 text-left flex items-center justify-between gap-2 text-neutral-200 transition"
                    >
                      <span className="truncate font-medium">{item.label}</span>
                      <span className="text-[10px] font-mono text-neutral-400 shrink-0">{item.hint}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};
