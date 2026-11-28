import React from 'react';
import {
  X,
  Activity,
  CheckCircle2,
  AlertCircle,
  Clock,
  Trash2,
  Radio,
  ArrowDownCircle,
  ArrowUpCircle,
  FileVideo,
} from 'lucide-react';
import { TransferItem } from '../types';

interface TransfersDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  transfers: TransferItem[];
  isLive: boolean;
  onClearFinished: () => void;
}

function formatSpeed(speed?: string | number): string {
  if (!speed) return '';
  if (typeof speed === 'string') return speed;
  const kb = speed / 1024;
  if (kb < 1000) return `${kb.toFixed(1)} KB/s`;
  return `${(kb / 1024).toFixed(1)} MB/s`;
}

function formatEta(eta?: string | number): string {
  if (!eta) return '';
  if (typeof eta === 'string') return eta;
  if (eta < 60) return `${eta}s`;
  const mins = Math.floor(eta / 60);
  const secs = eta % 60;
  return `${mins}m ${secs}s`;
}

export const TransfersDrawer: React.FC<TransfersDrawerProps> = ({
  isOpen,
  onClose,
  transfers,
  isLive,
  onClearFinished,
}) => {
  if (!isOpen) return null;

  const activeTransfers = transfers.filter(
    (t) => t.status === 'processing' || t.status === 'pending'
  );
  const finishedTransfers = transfers.filter(
    (t) => t.status === 'completed' || t.status === 'failed'
  );

  return (
    <div className="fixed inset-0 z-50 overflow-hidden bg-black/60 backdrop-blur-sm flex justify-end">
      <div className="w-full max-w-md h-full bg-neutral-950 border-l border-neutral-800 shadow-2xl flex flex-col transition-transform animate-in slide-in-from-right duration-300">
        {/* Header */}
        <div className="p-4 sm:p-5 border-b border-neutral-800 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <Activity className="w-5 h-5 text-neutral-100" />
            <div>
              <h2 className="text-sm font-bold text-neutral-100">Transfers & Background Jobs</h2>
              <div className="flex items-center gap-1.5 mt-0.5">
                <Radio className={`w-3 h-3 ${isLive ? 'text-white animate-pulse' : 'text-neutral-500'}`} />
                <span className="text-[10px] text-neutral-400">
                  {isLive ? 'Real-Time SSE Stream Active' : 'Polling Sync Mode'}
                </span>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-1">
            {finishedTransfers.length > 0 && (
              <button
                onClick={onClearFinished}
                className="p-1.5 rounded-lg text-neutral-400 hover:text-white hover:bg-neutral-900 transition"
                title="Clear Finished"
              >
                <Trash2 className="w-4 h-4" />
              </button>
            )}
            <button
              onClick={onClose}
              className="p-1.5 rounded-lg text-neutral-400 hover:text-white hover:bg-neutral-900 transition"
              title="Close"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Content list */}
        <div className="flex-1 overflow-y-auto p-4 space-y-4">
          {transfers.length === 0 ? (
            <div className="h-64 flex flex-col items-center justify-center text-center text-neutral-500">
              <Clock className="w-8 h-8 opacity-40 mb-2" />
              <p className="text-xs font-medium">No active or recent transfers</p>
              <p className="text-[10px] text-neutral-600 mt-1 max-w-xs">
                Downloads, uploads, and video processing tasks will appear here with live progress updates.
              </p>
            </div>
          ) : (
            <>
              {/* Active Jobs */}
              {activeTransfers.length > 0 && (
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between text-[11px] font-semibold text-neutral-400 uppercase tracking-wider">
                    <span>In-Flight Jobs ({activeTransfers.length})</span>
                  </div>
                  {activeTransfers.map((t) => (
                    <div
                      key={t.id}
                      className="p-3.5 rounded-2xl bg-neutral-900 border border-neutral-800 shadow-md space-y-2"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          {t.type === 'download' ? (
                            <ArrowDownCircle className="w-4 h-4 text-white shrink-0" />
                          ) : t.type === 'upload' ? (
                            <ArrowUpCircle className="w-4 h-4 text-white shrink-0" />
                          ) : (
                            <FileVideo className="w-4 h-4 text-neutral-300 shrink-0" />
                          )}
                          <span className="text-xs font-semibold text-neutral-200 truncate">
                            {t.title || t.filename}
                          </span>
                        </div>
                        <span className="text-[10px] font-mono font-semibold px-2 py-0.5 rounded-full bg-white/10 text-white border border-white/20 shrink-0">
                          {Math.round(t.progress || 0)}%
                        </span>
                      </div>

                      {/* Progress Bar */}
                      <div className="w-full h-1.5 rounded-full bg-neutral-800 overflow-hidden">
                        <div
                          className="h-full bg-white transition-all duration-300"
                          style={{ width: `${Math.min(100, Math.max(0, t.progress || 0))}%` }}
                        />
                      </div>

                      {/* Details */}
                      <div className="flex items-center justify-between text-[10px] text-neutral-400 font-mono">
                        <span>{t.status === 'pending' ? 'Queued in worker pool' : 'Processing...'}</span>
                        <div className="flex items-center gap-2">
                          {t.speed ? <span>{formatSpeed(t.speed)}</span> : null}
                          {t.eta ? <span>ETA: {formatEta(t.eta)}</span> : null}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {/* Finished Jobs */}
              {finishedTransfers.length > 0 && (
                <div className="space-y-2.5 pt-2">
                  <div className="flex items-center justify-between text-[11px] font-semibold text-neutral-400 uppercase tracking-wider">
                    <span>Recent History ({finishedTransfers.length})</span>
                  </div>
                  {finishedTransfers.map((t) => (
                    <div
                      key={t.id}
                      className="p-3 rounded-xl bg-neutral-900/60 border border-neutral-850 flex items-center justify-between gap-2"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        {t.status === 'completed' ? (
                          <CheckCircle2 className="w-4 h-4 text-neutral-300 shrink-0" />
                        ) : (
                          <AlertCircle className="w-4 h-4 text-neutral-400 shrink-0" />
                        )}
                        <div className="min-w-0">
                          <p className="text-xs font-medium text-neutral-300 truncate">
                            {t.title || t.filename}
                          </p>
                          {t.error && (
                            <p className="text-[10px] text-neutral-400 truncate mt-0.5">
                              {t.error}
                            </p>
                          )}
                        </div>
                      </div>
                      <span className="text-[10px] text-neutral-500 shrink-0">
                        {t.status === 'completed' ? 'Done' : 'Failed'}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
};
