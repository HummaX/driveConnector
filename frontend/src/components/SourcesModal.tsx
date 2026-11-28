import React, { useState, useRef } from 'react';
import {
  X,
  Download,
  Upload,
  Link2,
  CheckCircle2,
  AlertCircle,
  Loader2,
} from 'lucide-react';
import { api } from '../api/client';

interface SourcesModalProps {
  isOpen: boolean;
  onClose: () => void;
  onJobStarted?: () => void;
  defaultTab?: 'url' | 'upload';
}

export const SourcesModal: React.FC<SourcesModalProps> = ({
  isOpen,
  onClose,
  onJobStarted,
  defaultTab = 'url',
}) => {
  const [activeTab, setActiveTab] = useState<'url' | 'upload'>(defaultTab);
  const [downloadUrl, setDownloadUrl] = useState<string>('');
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [uploadProgress, setUploadProgress] = useState<number | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [dragActive, setDragActive] = useState<boolean>(false);

  const fileInputRef = useRef<HTMLInputElement>(null);

  if (!isOpen) return null;

  const handleDownloadSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!downloadUrl.trim()) return;

    setIsSubmitting(true);
    setErrorMsg(null);
    setSuccessMsg(null);

    try {
      const res = await api.downloadUrl(downloadUrl.trim());
      setSuccessMsg(`Transfer dispatched to worker queue (${res.title || 'Video link'}).`);
      setDownloadUrl('');
      if (onJobStarted) onJobStarted();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to queue download';
      setErrorMsg(msg);
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleFiles = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setErrorMsg(null);
    setSuccessMsg(null);

    for (let i = 0; i < files.length; i++) {
      const file = files[i];
      try {
        setIsSubmitting(true);
        setUploadProgress(0);
        await api.uploadFile(file, (pct) => setUploadProgress(pct));
        setSuccessMsg(`Uploaded "${file.name}" successfully.`);
        if (onJobStarted) onJobStarted();
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : `Failed to upload "${file.name}"`;
        setErrorMsg(msg);
      } finally {
        setIsSubmitting(false);
        setUploadProgress(null);
      }
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-sm">
      <div className="w-full max-w-lg rounded-3xl bg-neutral-950 border border-neutral-800 shadow-2xl overflow-hidden animate-in fade-in zoom-in-95 duration-200">
        {/* Header */}
        <div className="p-5 border-b border-neutral-800 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-neutral-900 border border-neutral-800 flex items-center justify-center text-white">
              {activeTab === 'url' ? <Download className="w-5 h-5" /> : <Upload className="w-5 h-5" />}
            </div>
            <div>
              <h2 className="text-sm font-bold text-neutral-100">Add Media & Video Sources</h2>
              <p className="text-[11px] text-neutral-400">Download online links or upload local video files</p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-xl text-neutral-400 hover:text-white hover:bg-neutral-900 transition"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Tab selection */}
        <div className="grid grid-cols-2 p-3 gap-2 bg-neutral-900/50 border-b border-neutral-800/80">
          <button
            onClick={() => setActiveTab('url')}
            className={`py-2 rounded-xl text-xs font-semibold flex items-center justify-center gap-2 transition ${
              activeTab === 'url'
                ? 'bg-neutral-800 text-white shadow-sm'
                : 'text-neutral-400 hover:text-neutral-200'
            }`}
          >
            <Link2 className="w-3.5 h-3.5" />
            <span>Direct Video / Torrent Link</span>
          </button>
          <button
            onClick={() => setActiveTab('upload')}
            className={`py-2 rounded-xl text-xs font-semibold flex items-center justify-center gap-2 transition ${
              activeTab === 'upload'
                ? 'bg-neutral-800 text-white shadow-sm'
                : 'text-neutral-400 hover:text-neutral-200'
            }`}
          >
            <Upload className="w-3.5 h-3.5" />
            <span>Upload Video Files</span>
          </button>
        </div>

        {/* Content */}
        <div className="p-5 space-y-4">
          {errorMsg && (
            <div className="p-3.5 rounded-2xl bg-neutral-900 border border-neutral-700 text-xs text-neutral-200 flex items-start gap-2.5">
              <AlertCircle className="w-4 h-4 text-neutral-300 shrink-0 mt-0.5" />
              <div>{errorMsg}</div>
            </div>
          )}
          {successMsg && (
            <div className="p-3.5 rounded-2xl bg-neutral-900 border border-neutral-700 text-xs text-neutral-200 flex items-start gap-2.5">
              <CheckCircle2 className="w-4 h-4 text-neutral-300 shrink-0 mt-0.5" />
              <div>{successMsg}</div>
            </div>
          )}

          {activeTab === 'url' ? (
            <form onSubmit={handleDownloadSubmit} className="space-y-4">
              <div className="space-y-2">
                <label className="text-xs font-semibold text-neutral-200">
                  Video URL or Magnet Link
                </label>
                <input
                  type="text"
                  placeholder="https://... or magnet:?xt=urn:btih:..."
                  value={downloadUrl}
                  onChange={(e) => setDownloadUrl(e.target.value)}
                  className="w-full px-3.5 py-2.5 text-xs rounded-xl bg-neutral-900 border border-neutral-800 text-neutral-200 placeholder-neutral-600 focus:outline-none focus:border-neutral-500 transition font-mono"
                  disabled={isSubmitting}
                />
                <p className="text-[11px] text-neutral-500">
                  Accepts direct HTTP/HTTPS video files, community catalog streams, and magnet URIs. Downloads are securely queued to your private worker.
                </p>
              </div>

              <div className="pt-2 flex justify-end">
                <button
                  type="submit"
                  disabled={isSubmitting || !downloadUrl.trim()}
                  className="px-5 py-2.5 rounded-xl text-xs font-semibold bg-white text-neutral-950 hover:bg-neutral-200 transition shadow-lg disabled:opacity-50 flex items-center gap-2"
                >
                  {isSubmitting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />}
                  <span>{isSubmitting ? 'Queueing...' : 'Start Download'}</span>
                </button>
              </div>
            </form>
          ) : (
            <div className="space-y-4">
              <input
                ref={fileInputRef}
                type="file"
                multiple
                accept="video/*,.mp4,.mkv,.webm,.mov,.avi,.m4v,.ts"
                className="hidden"
                onChange={(e) => handleFiles(e.target.files)}
              />

              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setDragActive(true);
                }}
                onDragLeave={() => setDragActive(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setDragActive(false);
                  handleFiles(e.dataTransfer.files);
                }}
                onClick={() => fileInputRef.current?.click()}
                className={`py-12 px-6 rounded-2xl border-2 border-dashed transition flex flex-col items-center justify-center text-center cursor-pointer ${
                  dragActive
                    ? 'border-white bg-neutral-900'
                    : 'border-neutral-800 hover:border-neutral-700 bg-neutral-900/40 hover:bg-neutral-900/70'
                }`}
              >
                <div className="w-12 h-12 rounded-2xl bg-neutral-800 border border-neutral-700/60 flex items-center justify-center text-neutral-300 mb-3">
                  <Upload className="w-6 h-6" />
                </div>
                <h3 className="text-xs font-bold text-neutral-200 mb-1">
                  Click to browse or drag video files here
                </h3>
                <p className="text-[10px] text-neutral-500 max-w-xs">
                  MP4, MKV, WebM, MOV, AVI formats supported. Metadata and preview sprites are generated automatically.
                </p>

                {uploadProgress !== null && (
                  <div className="w-full max-w-xs mt-4 space-y-1.5">
                    <div className="w-full h-1.5 rounded-full bg-neutral-800 overflow-hidden">
                      <div className="h-full bg-white transition-all" style={{ width: `${uploadProgress}%` }} />
                    </div>
                    <span className="text-[10px] font-mono text-neutral-400">{uploadProgress}% uploading...</span>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
