import React, { useRef, useState } from 'react';
import { Link2, Loader2, Upload, X } from 'lucide-react';
import { api } from '../api/client';
import { parseMagnetLink } from '../utils/format';

interface SourcesModalProps {
  isOpen: boolean;
  defaultTab?: 'url' | 'upload';
  onClose: () => void;
  onFilesSelected: (files: FileList | File[]) => void;
  onJobQueued: (msg: string) => void;
}

export const SourcesModal: React.FC<SourcesModalProps> = ({
  isOpen,
  defaultTab = 'url',
  onClose,
  onFilesSelected,
  onJobQueued,
}) => {
  const [activeTab, setActiveTab] = useState<'url' | 'upload'>(defaultTab);
  const [urlInput, setUrlInput] = useState('');
  const [titleInput, setTitleInput] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [dragActive, setDragActive] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  React.useEffect(() => {
    if (isOpen) {
      setActiveTab(defaultTab);
      setErrorMsg(null);
    }
  }, [isOpen, defaultTab]);

  if (!isOpen) return null;

  const parsed = parseMagnetLink(urlInput);

  const handleUrlSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanUrl = urlInput.trim();
    if (!cleanUrl) return;
    setSubmitting(true);
    setErrorMsg(null);
    try {
      if (parsed.isTorrent) {
        await api.downloadCatalogStream({
          infohash: parsed.infohash,
          title: titleInput.trim() || parsed.title || undefined,
          sources: parsed.sources,
        });
      } else {
        await api.ingestUrl(cleanUrl, titleInput.trim() || null);
      }
      setUrlInput('');
      setTitleInput('');
      onJobQueued('Download queued');
      onClose();
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to start download');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={activeTab === 'upload' ? 'Upload Video Files' : 'Add Video Link'}
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4 dc-backdrop"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="dc-modal-panel w-full max-w-md rounded-2xl bg-[#121416]/95 backdrop-blur-2xl border border-green-300/25 shadow-2xl overflow-hidden max-h-[92dvh] flex flex-col">
        <div className="px-4 sm:px-5 py-3.5 sm:py-4 border-b border-white/10 flex items-center justify-between">
          <div className="flex items-center gap-2">
            {activeTab === 'upload' ? <Upload className="w-4 h-4 text-accent" /> : <Link2 className="w-4 h-4 text-accent" />}
            <h2 className="text-sm font-semibold text-white">
              {activeTab === 'upload' ? 'Upload Video Files' : 'Add Video Link'}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="p-1.5 rounded-lg hover:bg-white/10 text-neutral-400 hover:text-white transition"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="px-5 pt-4 grid grid-cols-2 gap-1.5">
          <button
            type="button"
            onClick={() => setActiveTab('url')}
            className={`py-2 rounded-xl text-xs font-semibold transition ${
              activeTab === 'url' ? 'bg-white/15 text-white' : 'bg-white/5 text-neutral-400 hover:text-white'
            }`}
          >
            Video Link
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('upload')}
            className={`py-2 rounded-xl text-xs font-semibold transition ${
              activeTab === 'upload' ? 'bg-white/15 text-white' : 'bg-white/5 text-neutral-400 hover:text-white'
            }`}
          >
            Upload Files
          </button>
        </div>

        {activeTab === 'url' ? (
          <form onSubmit={handleUrlSubmit} className="p-5 space-y-4">
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <label htmlFor="sources-url-input" className="block text-xs font-medium text-neutral-300">
                  Paste a video link
                </label>
                <span className="px-2 py-0.5 rounded-md bg-white/10 border border-white/15 text-[10px] font-mono text-neutral-200">
                  {parsed.isTorrent ? 'Cloud Link' : 'Direct URL'}
                </span>
              </div>
              <input
                id="sources-url-input"
                type="text"
                required
                value={urlInput}
                onChange={(e) => setUrlInput(e.target.value)}
                placeholder="https://example.com/movie.mp4"
                className="w-full px-3 py-2 rounded-xl bg-black/40 border border-white/10 text-sm sm:text-xs text-white placeholder-neutral-600 focus:outline-none focus:border-white/40"
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="sources-title-input" className="block text-xs font-medium text-neutral-300">
                Title (optional)
              </label>
              <input
                id="sources-title-input"
                type="text"
                value={titleInput}
                onChange={(e) => setTitleInput(e.target.value)}
                placeholder="Auto-detected from link if blank"
                className="w-full px-3 py-2 rounded-xl bg-black/40 border border-white/10 text-sm sm:text-xs text-white placeholder-neutral-600 focus:outline-none focus:border-white/40"
              />
            </div>

            {errorMsg && (
              <p className="p-3 rounded-xl bg-white/5 border border-white/25 text-xs text-neutral-200">{errorMsg}</p>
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
                disabled={submitting}
                className="btn-accent px-4 py-2 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 transition disabled:opacity-60"
              >
                {submitting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>Start Download</span>
              </button>
            </div>
          </form>
        ) : (
          <div className="p-5">
            <input
              ref={fileInputRef}
              type="file"
              multiple
              accept=".mp4,.mkv,.webm,.mov,.avi,.m4v,.ts,video/*"
              className="hidden"
              onChange={(e) => {
                if (e.target.files?.length) {
                  onFilesSelected(e.target.files);
                  e.target.value = '';
                  onClose();
                }
              }}
            />
            <div
              onDragOver={(e) => {
                e.preventDefault();
                e.stopPropagation();
                setDragActive(true);
              }}
              onDragLeave={(e) => {
                e.stopPropagation();
                setDragActive(false);
              }}
              onDrop={(e) => {
                e.preventDefault();
                e.stopPropagation();
                setDragActive(false);
                if (e.dataTransfer.files?.length) {
                  onFilesSelected(e.dataTransfer.files);
                  onClose();
                }
              }}
              onClick={() => fileInputRef.current?.click()}
              className={`py-10 px-6 rounded-2xl border-2 border-dashed transition flex flex-col items-center justify-center text-center cursor-pointer ${
                dragActive ? 'border-white bg-white/10' : 'border-white/15 bg-white/[0.03] hover:border-white/35'
              }`}
            >
              <div className="w-12 h-12 rounded-2xl bg-white/10 border border-white/15 flex items-center justify-center text-white mb-3">
                <Upload className="w-6 h-6" />
              </div>
              <h3 className="text-xs font-bold text-white mb-1">Click to browse or drag video files</h3>
              <p className="text-[11px] text-neutral-400 max-w-xs">
                MP4, MKV, WebM, MOV, AVI, TS — automatically prepared for instant streaming.
              </p>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
