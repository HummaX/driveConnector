import React, { useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { AlertCircle, AlertTriangle, CheckCircle2, Command, Info, ListPlus, X } from 'lucide-react';
import { ToastMessage, VideoItem } from '../types';
import { formatDisplayTitle } from '../utils/format';

export type { ToastMessage };

export const ToastContainer: React.FC<{
  toasts: ToastMessage[];
  onDismiss: (id: string) => void;
}> = ({ toasts, onDismiss }) => {
  return (
    <div className="fixed top-3 left-1/2 -translate-x-1/2 z-[95] flex flex-col items-center gap-2 w-full max-w-sm px-4 pointer-events-none">
      <AnimatePresence>
        {toasts.map((t) => (
          <motion.div
            key={t.id}
            initial={{ opacity: 0, y: -12, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -10, scale: 0.96 }}
            transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
            className={`pointer-events-auto flex items-center justify-between gap-2.5 px-4 py-2.5 rounded-xl border text-xs font-medium shadow-2xl backdrop-blur-xl w-full ${
              t.type === 'error'
                ? 'border-white/40 bg-[#18181b]/95 text-white'
                : t.type === 'success'
                ? 'border-white/30 bg-[#18181b]/95 text-white'
                : 'border-white/20 bg-[#111114]/95 text-neutral-100'
            }`}
          >
            <div className="flex items-center gap-2 min-w-0">
              {t.type === 'error' ? (
                <AlertCircle className="w-3.5 h-3.5 shrink-0" />
              ) : t.type === 'success' ? (
                <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
              ) : (
                <Info className="w-3.5 h-3.5 shrink-0" />
              )}
              <span className="leading-snug truncate">{t.message}</span>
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
            className="dc-modal-panel w-full max-w-md rounded-2xl bg-[#111114] border border-white/20 shadow-2xl overflow-hidden"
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

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    setSaving(true);
    try {
      await onSave(name.trim());
      setName('');
      onClose();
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
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) onClose();
          }}
        >
          <motion.div
            initial={{ opacity: 0, y: 14, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 10, scale: 0.97 }}
            transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
            className="dc-modal-panel w-full max-w-sm rounded-2xl bg-[#111114] border border-white/15 shadow-2xl overflow-hidden"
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
  onClose: () => void;
  onPlayVideo: (v: VideoItem) => void;
  onOpenDrive: () => void;
  onOpenUpload: () => void;
  onOpenUrl: () => void;
  onOpenTransfers: () => void;
}> = ({
  isOpen,
  videos,
  onClose,
  onPlayVideo,
  onOpenDrive,
  onOpenUpload,
  onOpenUrl,
  onOpenTransfers,
}) => {
  const [query, setQuery] = useState('');

  const term = query.trim().toLowerCase();
  const actions = [
    { label: 'Google Drive Settings', hint: 'Cloud', fn: onOpenDrive },
    { label: 'Upload Video Files', hint: 'Upload', fn: onOpenUpload },
    { label: 'Add Video Link', hint: 'Link', fn: onOpenUrl },
    { label: 'Open Transfers', hint: 'Activity', fn: onOpenTransfers },
  ].filter((a) => !term || a.label.toLowerCase().includes(term));

  const matchedVideos = videos
    .filter((v) => !term || (v.title || '').toLowerCase().includes(term))
    .slice(0, 6)
    .map((v) => ({
      label: formatDisplayTitle(v.title),
      hint: v.status === 'REMOTE_ONLY' ? 'CLOUD' : 'PLAY',
      fn: () => onPlayVideo(v),
    }));

  const combined = [...matchedVideos, ...actions];

  return (
    <AnimatePresence>
      {isOpen && (
        <motion.div
          role="dialog"
          aria-modal="true"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          className="fixed inset-0 z-[70] bg-black/70 backdrop-blur-sm flex items-start justify-center pt-20 p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) onClose();
          }}
        >
          <motion.div
            initial={{ opacity: 0, y: -12, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -10, scale: 0.97 }}
            transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
            className="dc-modal-panel w-full max-w-lg rounded-2xl bg-[#111114] border border-white/20 shadow-2xl overflow-hidden"
          >
            <div className="px-4 py-3 border-b border-white/10 flex items-center gap-2.5">
              <Command className="w-4 h-4 text-accent" />
              <input
                type="text"
                autoFocus
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && combined[0]) {
                    onClose();
                    combined[0].fn();
                  }
                }}
                placeholder="Jump to video or run command..."
                className="w-full bg-transparent text-sm text-white placeholder-neutral-500 focus:outline-none"
              />
              <span className="text-[10px] font-mono text-neutral-500">ESC</span>
            </div>
            <div className="max-h-72 overflow-y-auto p-2 space-y-1 text-xs">
              {combined.map((item, idx) => (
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
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};
