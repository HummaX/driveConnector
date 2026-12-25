import React, { useEffect, useState } from 'react';
import { Download, Loader2, X } from 'lucide-react';
import { api } from '../../api/client';
import { formatBytes } from '../../utils/format';
import { DriveBrowserItem, isDriveAudio, isDriveImage, isDriveVideo } from './driveTypes';

interface DriveMediaPlayerModalProps {
  accountId: string;
  item: DriveBrowserItem | null;
  onClose: () => void;
}

export const DriveMediaPlayerModal: React.FC<DriveMediaPlayerModalProps> = ({
  accountId,
  item,
  onClose,
}) => {
  const [urls, setUrls] = useState<{
    stream_url: string;
    download_url: string;
    thumbnail_url: string;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!item || !accountId) {
      setUrls(null);
      setError(null);
      return;
    }
    let alive = true;
    setUrls(null);
    setError(null);
    api
      .getDriveFileSignedUrls(accountId, item.id)
      .then((res) => {
        if (alive) setUrls(res);
      })
      .catch((err) => {
        if (alive) setError(err instanceof Error ? err.message : 'Unable to prepare Drive stream');
      });
    return () => {
      alive = false;
    };
  }, [accountId, item]);

  useEffect(() => {
    if (!item) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [item, onClose]);

  if (!item) return null;

  const isVid = isDriveVideo(item);
  const isImg = isDriveImage(item);
  const isAud = isDriveAudio(item);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={item.name}
      className="fixed inset-0 z-[85] bg-black/90 backdrop-blur-md flex flex-col"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="px-4 sm:px-6 h-14 border-b border-white/10 bg-[#090a0b]/90 flex items-center justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-sm font-bold text-white truncate">{item.name}</h2>
          <p className="text-[11px] font-mono text-slate-400">
            {formatBytes(item.size)} · {item.mime_type}
          </p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          {urls?.download_url && (
            <a
              href={urls.download_url}
              download={item.name}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white/10 hover:bg-white/15 border border-white/15 text-xs font-semibold text-white transition"
            >
              <Download className="w-3.5 h-3.5 text-green-300" />
              <span className="hidden sm:inline">Download</span>
            </a>
          )}
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Drive player"
            className="p-2 rounded-xl bg-white/10 hover:bg-white/15 text-white transition"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      <div className="flex-1 flex items-center justify-center p-4 overflow-hidden">
        {error ? (
          <div className="max-w-md rounded-2xl border border-rose-500/30 bg-rose-500/10 p-6 text-center space-y-2">
            <p className="text-sm font-semibold text-white">Playback Error</p>
            <p className="text-xs text-rose-200">{error}</p>
          </div>
        ) : !urls ? (
          <div className="flex items-center gap-2.5 text-xs font-mono text-slate-300">
            <Loader2 className="w-5 h-5 animate-spin text-green-300" />
            <span>Connecting to Google Drive stream...</span>
          </div>
        ) : isVid ? (
          <video
            key={urls.stream_url}
            src={urls.stream_url}
            poster={item.thumbnail_url || urls.thumbnail_url}
            controls
            autoPlay
            playsInline
            className="max-w-full max-h-[calc(100vh-5.5rem)] rounded-2xl bg-black shadow-2xl border border-white/10"
          />
        ) : isImg ? (
          <img
            src={urls.stream_url}
            alt={item.name}
            className="max-w-full max-h-[calc(100vh-5.5rem)] object-contain rounded-2xl shadow-2xl"
          />
        ) : isAud ? (
          <div className="w-full max-w-md rounded-2xl bg-[#121416] border border-white/15 p-6 space-y-4 text-center">
            <p className="text-sm font-bold text-white truncate">{item.name}</p>
            <audio src={urls.stream_url} controls autoPlay className="w-full" />
          </div>
        ) : (
          <div className="max-w-md rounded-2xl bg-[#121416] border border-white/15 p-6 text-center space-y-3">
            <p className="text-sm font-semibold text-white">Preview not available for this file type</p>
            <a
              href={urls.download_url}
              download={item.name}
              className="btn-accent inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-semibold"
            >
              <Download className="w-4 h-4" />
              <span>Download File</span>
            </a>
          </div>
        )}
      </div>
    </div>
  );
};
