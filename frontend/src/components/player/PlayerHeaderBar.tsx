import React from 'react';
import { ArrowLeft, Cloud, Download, HardDriveDownload, X } from 'lucide-react';
import { SignedMediaUrls, VideoItem } from '../../types';
import { api } from '../../api/client';
import { formatBytes, formatDisplayTitle, isCloudVideo } from '../../utils/format';

interface PlayerHeaderBarProps {
  activeVideo: VideoItem;
  hudVisible: boolean;
  playbackMode: 'direct' | 'hls';
  hlsQuality?: string;
  selectedQuality: string;
  signedUrls: SignedMediaUrls | null;
  onClose: () => void;
  onDownloadDevice?: (video: VideoItem) => void;
  onDownloadLocal?: (videoId: string) => void;
}

export const PlayerHeaderBar: React.FC<PlayerHeaderBarProps> = ({
  activeVideo,
  hudVisible,
  playbackMode,
  hlsQuality,
  selectedQuality,
  signedUrls,
  onClose,
  onDownloadDevice,
  onDownloadLocal,
}) => (
  <div
    className={`absolute inset-x-0 top-0 z-20 bg-gradient-to-b from-black/90 via-black/45 to-transparent px-3.5 sm:px-6 pt-3.5 sm:pt-5 pb-10 flex items-center justify-between gap-2.5 transition-opacity duration-300 ${
      hudVisible ? 'opacity-100' : 'opacity-0 pointer-events-none'
    }`}
  >
    <div className="flex items-center gap-2.5 sm:gap-3 min-w-0 flex-1">
      <button
        type="button"
        onClick={onClose}
        aria-label="Back to library"
        className="min-h-[38px] min-w-[38px] rounded-full bg-[#121416]/75 hover:bg-green-400/20 text-white border border-green-300/25 flex items-center justify-center shrink-0 backdrop-blur-md transition"
      >
        <ArrowLeft className="w-4 h-4" />
      </button>

      <div className="min-w-0 flex-1">
        <h2 className="text-sm sm:text-base font-bold text-white truncate flex items-center gap-2">
          {isCloudVideo(activeVideo) && <Cloud className="w-4 h-4 shrink-0 text-neutral-300" />}
          <span className="truncate">{formatDisplayTitle(activeVideo.title)}</span>
        </h2>
        <p className="text-[11px] text-neutral-300 font-mono flex items-center gap-1.5 min-w-0">
          <span className="truncate min-w-0">
            {playbackMode === 'hls'
              ? `HLS · ${(hlsQuality || selectedQuality).toUpperCase()}`
              : activeVideo.status === 'REMOTE_ONLY'
                ? 'Cloud Streaming'
                : 'Direct Play'}{' '}
            • {formatBytes(activeVideo.file_size_bytes)}
            {activeVideo.resolution_tag ? ` • ${activeVideo.resolution_tag}` : ''}
          </span>
        </p>
      </div>
    </div>

    <div className="flex items-center gap-1.5 shrink-0">
      <a
        href={signedUrls?.download_url || api.getDeviceDownloadUrl(activeVideo.video_id)}
        download
        onClick={(e) => {
          if (onDownloadDevice) {
            e.preventDefault();
            onDownloadDevice(activeVideo);
          }
        }}
        title="Download to this device"
        aria-label="Download to device"
        className="inline-flex items-center gap-1.5 min-h-[36px] px-2.5 sm:px-3 py-1.5 rounded-full text-xs font-medium bg-white/10 hover:bg-white/20 text-white border border-white/15 backdrop-blur-md transition"
      >
        <Download className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
        <span className="hidden sm:inline">Download</span>
      </a>
      {activeVideo.status === 'REMOTE_ONLY' && onDownloadLocal && (
        <button
          type="button"
          onClick={() => onDownloadLocal(activeVideo.video_id)}
          title="Save copy to server"
          aria-label="Cache on server"
          className="inline-flex items-center gap-1.5 min-h-[36px] px-2.5 sm:px-3 py-1.5 rounded-full text-xs font-medium bg-white/10 hover:bg-white/20 text-white border border-white/15 backdrop-blur-md transition"
        >
          <HardDriveDownload className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
          <span className="hidden sm:inline">Save to Server</span>
        </button>
      )}
      <button
        type="button"
        onClick={onClose}
        aria-label="Close player"
        className="min-h-[36px] min-w-[36px] hidden sm:flex items-center justify-center p-2 rounded-full bg-white/10 hover:bg-white/20 text-white border border-white/15 backdrop-blur-md transition"
      >
        <X className="w-4 h-4" />
      </button>
    </div>
  </div>
);
