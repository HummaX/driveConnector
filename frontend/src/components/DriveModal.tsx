import React, { useState, useEffect } from 'react';
import {
  X,
  Cloud,
  CheckCircle2,
  AlertCircle,
  Plus,
  Trash2,
  RefreshCw,
  Clock,
  Folder,
} from 'lucide-react';
import { DriveConfig } from '../types';
import { api } from '../api/client';

interface DriveModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSyncTriggered?: () => void;
}

export const DriveModal: React.FC<DriveModalProps> = ({ isOpen, onClose, onSyncTriggered }) => {
  const [config, setConfig] = useState<DriveConfig | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [isSaving, setIsSaving] = useState<boolean>(false);
  const [isSyncing, setIsSyncing] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  // New folder inputs
  const [newFolderUrl, setNewFolderUrl] = useState<string>('');
  const [newFolderName, setNewFolderName] = useState<string>('');

  useEffect(() => {
    if (!isOpen) return;
    loadStatus();
  }, [isOpen]);

  const loadStatus = async () => {
    setIsLoading(true);
    setErrorMsg(null);
    try {
      const data = await api.getDriveStatus();
      setConfig(data);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to load drive status';
      setErrorMsg(msg);
    } finally {
      setIsLoading(false);
    }
  };

  const handleTriggerSync = async () => {
    setIsSyncing(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      await api.triggerDriveSync();
      setSuccessMsg('Cloud sync started in background. Your library will update automatically.');
      if (onSyncTriggered) onSyncTriggered();
    } catch (err: unknown) {
      const raw = err instanceof Error ? err.message : String(err);
      if (raw.includes('403') || raw.includes('Quota exceeded') || raw.includes('rateLimitExceeded')) {
        setErrorMsg('Google Drive temporary rate limit reached. The background worker is gracefully pacing requests to protect your quota.');
      } else {
        setErrorMsg(raw);
      }
    } finally {
      setIsSyncing(false);
    }
  };

  const handleAddFolder = () => {
    if (!newFolderUrl.trim()) return;
    const folders = [...(config?.folders || [])];
    folders.push({
      id: newFolderUrl.trim(),
      name: newFolderName.trim() || `Folder ${folders.length + 1}`,
      is_primary: false,
    });
    setConfig((prev) => (prev ? { ...prev, folders } : null));
    setNewFolderUrl('');
    setNewFolderName('');
  };

  const handleRemoveFolder = (idx: number) => {
    const folders = [...(config?.folders || [])];
    folders.splice(idx, 1);
    setConfig((prev) => (prev ? { ...prev, folders } : null));
  };

  const handleSaveConfig = async () => {
    if (!config) return;
    setIsSaving(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      const saved = await api.saveDriveConfig(config);
      setConfig(saved);
      setSuccessMsg('Cloud Drive settings updated.');
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to save settings';
      setErrorMsg(msg);
    } finally {
      setIsSaving(false);
    }
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-sm">
      <div className="w-full max-w-xl max-h-[90vh] flex flex-col rounded-3xl bg-neutral-950 border border-neutral-800 shadow-2xl overflow-hidden animate-in fade-in zoom-in-95 duration-200">
        {/* Header */}
        <div className="p-5 border-b border-neutral-800 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-neutral-900 border border-neutral-800 flex items-center justify-center text-white">
              <Cloud className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-sm font-bold text-neutral-100">Cloud Storage Connection</h2>
              <p className="text-[11px] text-neutral-400">Google Drive multi-folder streaming & catalog sync</p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-xl text-neutral-400 hover:text-white hover:bg-neutral-900 transition"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 space-y-5 overflow-y-auto flex-1">
          {/* Notifications */}
          {errorMsg && (
            <div className="p-3.5 rounded-2xl bg-neutral-900 border border-neutral-700/80 text-xs text-neutral-200 flex items-start gap-2.5">
              <AlertCircle className="w-4 h-4 text-neutral-300 shrink-0 mt-0.5" />
              <div className="leading-relaxed">{errorMsg}</div>
            </div>
          )}
          {successMsg && (
            <div className="p-3.5 rounded-2xl bg-neutral-900 border border-neutral-700/80 text-xs text-neutral-200 flex items-start gap-2.5">
              <CheckCircle2 className="w-4 h-4 text-neutral-300 shrink-0 mt-0.5" />
              <div>{successMsg}</div>
            </div>
          )}

          {isLoading ? (
            <div className="py-12 flex flex-col items-center justify-center text-neutral-500">
              <RefreshCw className="w-6 h-6 animate-spin mb-2" />
              <p className="text-xs">Loading Cloud Connection...</p>
            </div>
          ) : (
            <>
              {/* Account / Drive Status Card */}
              <div className="p-4 rounded-2xl bg-neutral-900/90 border border-neutral-800 space-y-3">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <span className="w-2.5 h-2.5 rounded-full bg-white shadow-sm" />
                    <span className="text-xs font-semibold text-neutral-200">
                      {config?.connected ? 'Google Drive Connected' : 'Google Drive Ready to Connect'}
                    </span>
                  </div>
                  {config?.connected && (
                    <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-neutral-800 text-neutral-300 border border-neutral-700">
                      {config.account_email || 'Authenticated'}
                    </span>
                  )}
                </div>

                <p className="text-xs text-neutral-400 leading-relaxed">
                  {config?.connected
                    ? 'Syncs movies and series directly from your Google Drive into the streaming catalog. Videos stream directly without using server disk storage.'
                    : 'Sign in to your Google Account to stream movies and series directly from your Google Drive folders without downloading them.'}
                </p>

                <div className="flex items-center gap-2.5 pt-1">
                  <button
                    onClick={handleTriggerSync}
                    disabled={isSyncing}
                    className="inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-semibold bg-white text-neutral-950 hover:bg-neutral-200 transition shadow-sm disabled:opacity-50"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${isSyncing ? 'animate-spin' : ''}`} />
                    <span>{isSyncing ? 'Syncing...' : 'Sync Videos Now'}</span>
                  </button>

                  <a
                    href="/admin#drive-config"
                    className="px-3 py-2 rounded-xl text-xs font-medium bg-neutral-800 hover:bg-neutral-700 text-neutral-300 border border-neutral-700 transition"
                  >
                    Manage Credentials
                  </a>
                </div>
              </div>

              {/* Primary Folder Link or ID */}
              <div className="space-y-2">
                <label className="text-xs font-semibold text-neutral-200 flex items-center justify-between">
                  <span>Primary Google Drive Folder (Link or ID)</span>
                  <span className="text-[10px] text-neutral-500 font-normal">Leave blank for entire My Drive</span>
                </label>
                <input
                  type="text"
                  placeholder="https://drive.google.com/drive/folders/... or folder ID"
                  value={config?.primary_folder_id || ''}
                  onChange={(e) =>
                    setConfig((prev) => (prev ? { ...prev, primary_folder_id: e.target.value } : null))
                  }
                  className="w-full px-3.5 py-2.5 text-xs rounded-xl bg-neutral-900 border border-neutral-800 text-neutral-200 placeholder-neutral-600 focus:outline-none focus:border-neutral-500 transition"
                />
              </div>

              {/* Auto Sync Interval */}
              <div className="space-y-2">
                <label className="text-xs font-semibold text-neutral-200 flex items-center gap-1.5">
                  <Clock className="w-3.5 h-3.5 text-neutral-400" />
                  <span>Automatic Background Catalog Refresh</span>
                </label>
                <div className="grid grid-cols-4 gap-2 text-xs">
                  {[
                    { label: 'Manual', val: 0 },
                    { label: 'Every 15m', val: 15 },
                    { label: 'Every 30m', val: 30 },
                    { label: 'Hourly', val: 60 },
                  ].map((opt) => (
                    <button
                      key={opt.val}
                      type="button"
                      onClick={() =>
                        setConfig((prev) =>
                          prev ? { ...prev, auto_sync_interval_minutes: opt.val } : null
                        )
                      }
                      className={`py-2 px-1 rounded-xl text-center text-xs font-medium transition ${
                        (config?.auto_sync_interval_minutes || 0) === opt.val
                          ? 'bg-white text-neutral-950 font-bold shadow-sm'
                          : 'bg-neutral-900 text-neutral-400 hover:text-white border border-neutral-800'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Saved Additional Folders */}
              <div className="space-y-2.5">
                <label className="text-xs font-semibold text-neutral-200 flex items-center justify-between">
                  <span>Additional Shared Folders</span>
                  <span className="text-[10px] text-neutral-500">{config?.folders?.length || 0} configured</span>
                </label>

                {config?.folders && config.folders.length > 0 ? (
                  <div className="space-y-2 max-h-36 overflow-y-auto">
                    {config.folders.map((f, idx) => (
                      <div
                        key={idx}
                        className="flex items-center justify-between p-2.5 rounded-xl bg-neutral-900 border border-neutral-800 text-xs"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <Folder className="w-3.5 h-3.5 text-neutral-400 shrink-0" />
                          <span className="font-medium text-neutral-200 truncate">{f.name}</span>
                          <span className="text-[10px] text-neutral-500 truncate max-w-[140px]">
                            ({f.id})
                          </span>
                        </div>
                        <button
                          onClick={() => handleRemoveFolder(idx)}
                          className="p-1 rounded text-neutral-400 hover:text-white transition"
                          title="Remove folder"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="text-[11px] text-neutral-500 italic">No additional folders configured.</p>
                )}

                {/* Add Folder Inputs */}
                <div className="flex items-center gap-2 pt-1">
                  <input
                    type="text"
                    placeholder="Folder Label (e.g. 4K Cinema)"
                    value={newFolderName}
                    onChange={(e) => setNewFolderName(e.target.value)}
                    className="w-1/3 px-3 py-2 text-xs rounded-xl bg-neutral-900 border border-neutral-800 text-neutral-200 placeholder-neutral-600 focus:outline-none focus:border-neutral-500"
                  />
                  <input
                    type="text"
                    placeholder="Google Drive Folder URL or ID"
                    value={newFolderUrl}
                    onChange={(e) => setNewFolderUrl(e.target.value)}
                    className="flex-1 px-3 py-2 text-xs rounded-xl bg-neutral-900 border border-neutral-800 text-neutral-200 placeholder-neutral-600 focus:outline-none focus:border-neutral-500"
                  />
                  <button
                    type="button"
                    onClick={handleAddFolder}
                    className="px-3 py-2 rounded-xl text-xs font-semibold bg-neutral-800 hover:bg-neutral-700 text-white transition flex items-center gap-1 shrink-0"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Add</span>
                  </button>
                </div>
              </div>
            </>
          )}
        </div>

        {/* Footer */}
        <div className="p-4 border-t border-neutral-800 bg-neutral-950 flex items-center justify-end gap-3">
          <button
            onClick={onClose}
            className="px-4 py-2 rounded-xl text-xs font-medium text-neutral-400 hover:text-white transition"
          >
            Cancel
          </button>
          <button
            onClick={handleSaveConfig}
            disabled={isSaving}
            className="px-5 py-2.5 rounded-xl text-xs font-semibold bg-white text-neutral-950 hover:bg-neutral-200 transition shadow-lg disabled:opacity-50"
          >
            {isSaving ? 'Saving...' : 'Save Settings'}
          </button>
        </div>
      </div>
    </div>
  );
};
