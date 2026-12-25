import React, { useEffect, useState } from 'react';
import {
  Check,
  Copy,
  Download,
  ExternalLink,
  File,
  FileAudio,
  Film,
  Folder,
  Globe,
  HardDriveDownload,
  Image as ImageIcon,
  Link2,
  Loader2,
  Lock,
  Play,
  Shield,
  Star,
  Trash2,
  X,
} from 'lucide-react';
import { api } from '../../api/client';
import { formatBytes, formatDuration } from '../../utils/format';
import {
  DriveBrowserItem,
  DriveSharingInfo,
  formatDriveDate,
  isDriveAudio,
  isDriveImage,
  isDriveVideo,
} from './driveTypes';

interface DriveInspectorDrawerProps {
  accountId: string;
  item: DriveBrowserItem | null;
  canVault?: boolean;
  onClose: () => void;
  onPlay: (item: DriveBrowserItem) => void;
  onDownload: (item: DriveBrowserItem) => void;
  onImportToServer: (item: DriveBrowserItem, hidden?: boolean) => void;
  onToggleStar: (item: DriveBrowserItem) => void;
  onNotify: (msg: string, type?: 'info' | 'success' | 'error') => void;
}

export const DriveInspectorDrawer: React.FC<DriveInspectorDrawerProps> = ({
  accountId,
  item,
  canVault = false,
  onClose,
  onPlay,
  onDownload,
  onImportToServer,
  onToggleStar,
  onNotify,
}) => {
  const [details, setDetails] = useState<DriveBrowserItem | null>(null);
  const [sharing, setSharing] = useState<DriveSharingInfo | null>(null);
  const [loading, setLoading] = useState(false);
  const [savingShare, setSavingShare] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);

  useEffect(() => {
    if (!item || !accountId) {
      setDetails(null);
      setSharing(null);
      return;
    }
    let alive = true;
    setLoading(true);
    setDetails(item);
    Promise.all([
      api.getDriveFileDetails(accountId, item.id).catch(() => item),
      api.getDriveFileSharing(accountId, item.id).catch(() => null),
    ]).then(([det, shr]) => {
      if (!alive) return;
      setDetails({ ...item, ...det });
      setSharing(shr);
      setLoading(false);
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

  const active = details || item;
  const canPlay = isDriveVideo(active) || isDriveImage(active) || isDriveAudio(active);

  const handleToggleAnyoneLink = async (enabled: boolean, role: 'reader' | 'commenter' | 'writer' = 'reader') => {
    setSavingShare(true);
    try {
      const updated = await api.updateDriveFileSharing(accountId, active.id, enabled, role);
      setSharing(updated);
      onNotify(enabled ? `Link sharing enabled (${role})` : 'Link sharing set to Restricted', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to update sharing', 'error');
    } finally {
      setSavingShare(false);
    }
  };

  const handleRevokePermission = async (permId: string) => {
    setSavingShare(true);
    try {
      const updated = await api.deleteDriveFilePermission(accountId, active.id, permId);
      setSharing(updated);
      onNotify('Access removed', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not remove access', 'error');
    } finally {
      setSavingShare(false);
    }
  };

  const copyShareLink = () => {
    const link = sharing?.web_view_link || active.web_view_link;
    if (!link) return;
    navigator.clipboard?.writeText(link).then(() => {
      setCopiedLink(true);
      onNotify('Drive link copied', 'success');
      window.setTimeout(() => setCopiedLink(false), 1800);
    });
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Details for ${active.name}`}
      className="fixed inset-0 z-[80] bg-black/70 backdrop-blur-sm flex justify-end"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="dc-modal-panel w-full max-w-md bg-[#121416] border-l border-green-300/20 shadow-2xl h-full flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-5 py-4 border-b border-white/10 flex items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="text-[10px] font-mono uppercase tracking-[0.18em] text-green-300">Inspector &amp; Sharing</p>
            <h2 className="text-sm font-bold text-white truncate mt-0.5">{active.name}</h2>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => onToggleStar(active)}
              aria-label={active.starred ? 'Remove star' : 'Add star'}
              className={`p-2 rounded-xl border transition ${
                active.starred
                  ? 'bg-amber-400/15 border-amber-300/40 text-amber-300'
                  : 'bg-white/5 border-white/10 text-zinc-400 hover:text-white'
              }`}
            >
              <Star className={`w-4 h-4 ${active.starred ? 'fill-current' : ''}`} />
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close details"
              className="p-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-zinc-300"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {/* Preview Box */}
          <div className="aspect-video rounded-2xl bg-[#090a0b] border border-white/10 overflow-hidden relative flex items-center justify-center">
            {active.thumbnail_url ? (
              <img src={active.thumbnail_url} alt={active.name} className="w-full h-full object-cover" />
            ) : active.is_folder ? (
              <Folder className="w-12 h-12 text-green-300" />
            ) : isDriveVideo(active) ? (
              <Film className="w-12 h-12 text-green-300" />
            ) : isDriveImage(active) ? (
              <ImageIcon className="w-12 h-12 text-emerald-300" />
            ) : isDriveAudio(active) ? (
              <FileAudio className="w-12 h-12 text-violet-300" />
            ) : (
              <File className="w-12 h-12 text-zinc-500" />
            )}
            {canPlay && (
              <button
                type="button"
                onClick={() => onPlay(active)}
                className="btn-cinema absolute bottom-3 right-3 inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-bold shadow-lg"
              >
                <Play className="w-3.5 h-3.5 fill-current" />
                <span>Stream</span>
              </button>
            )}
          </div>

          {/* Quick Actions */}
          {!active.is_folder && (
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => onDownload(active)}
                className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 text-xs font-semibold text-zinc-100 transition"
              >
                <Download className="w-3.5 h-3.5 text-green-300" />
                <span>Download</span>
              </button>
              <button
                type="button"
                onClick={() => onImportToServer(active, false)}
                className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 text-xs font-semibold text-zinc-100 transition"
              >
                <HardDriveDownload className="w-3.5 h-3.5 text-green-300" />
                <span>Save to Server</span>
              </button>
              {canVault && isDriveVideo(active) && (
                <button
                  type="button"
                  onClick={() => onImportToServer(active, true)}
                  className="col-span-2 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-violet-500/15 hover:bg-violet-500/25 border border-violet-400/30 text-xs font-semibold text-violet-200 transition"
                >
                  <Lock className="w-3.5 h-3.5" />
                  <span>Save Directly to Private Vault</span>
                </button>
              )}
            </div>
          )}

          {/* Sharing & Link Access */}
          <div className="rounded-2xl bg-white/[0.03] border border-white/10 p-4 space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Link2 className="w-4 h-4 text-green-300" />
                <h3 className="text-xs font-bold uppercase tracking-wider text-zinc-200">Link Sharing</h3>
              </div>
              {loading && <Loader2 className="w-3.5 h-3.5 animate-spin text-green-300" />}
            </div>

            {sharing ? (
              <>
                <div className="flex items-center justify-between gap-3 p-2.5 rounded-xl bg-[#090a0b]/80 border border-white/10">
                  <div className="flex items-center gap-2 min-w-0">
                    {sharing.anyone_access ? (
                      <Globe className="w-4 h-4 text-green-300 shrink-0" />
                    ) : (
                      <Shield className="w-4 h-4 text-zinc-400 shrink-0" />
                    )}
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-white">
                        {sharing.anyone_access ? 'Anyone with the link' : 'Restricted (Private)'}
                      </p>
                      <p className="text-[10px] text-zinc-400">
                        {sharing.anyone_access
                          ? `Can ${sharing.anyone_role === 'writer' ? 'edit' : sharing.anyone_role === 'commenter' ? 'comment' : 'view'}`
                          : 'Only people with access can open'}
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={savingShare}
                    onClick={() => handleToggleAnyoneLink(!sharing.anyone_access, sharing.anyone_role || 'reader')}
                    className={`px-3 py-1.5 rounded-lg text-[11px] font-bold border transition disabled:opacity-50 ${
                      sharing.anyone_access
                        ? 'bg-green-300/20 border-green-300/40 text-green-200'
                        : 'bg-white/5 border-white/15 text-zinc-200 hover:bg-white/10'
                    }`}
                  >
                    {sharing.anyone_access ? 'Disable' : 'Enable'}
                  </button>
                </div>

                {sharing.anyone_access && (
                  <div className="flex items-center gap-1.5">
                    {(['reader', 'commenter', 'writer'] as const).map((r) => (
                      <button
                        key={r}
                        type="button"
                        disabled={savingShare}
                        onClick={() => handleToggleAnyoneLink(true, r)}
                        className={`flex-1 py-1.5 rounded-lg text-[11px] font-semibold capitalize border transition ${
                          sharing.anyone_role === r
                            ? 'bg-green-300/20 border-green-300/40 text-green-200'
                            : 'bg-white/[0.04] border-white/10 text-zinc-400 hover:text-white'
                        }`}
                      >
                        {r === 'reader' ? 'Viewer' : r === 'writer' ? 'Editor' : 'Commenter'}
                      </button>
                    ))}
                  </div>
                )}

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={copyShareLink}
                    className="flex-1 inline-flex items-center justify-center gap-1.5 py-2 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 text-xs font-semibold text-white transition"
                  >
                    {copiedLink ? <Check className="w-3.5 h-3.5 text-green-300" /> : <Copy className="w-3.5 h-3.5 text-green-300" />}
                    <span>{copiedLink ? 'Copied!' : 'Copy Google Drive Link'}</span>
                  </button>
                  {sharing.web_view_link && (
                    <a
                      href={sharing.web_view_link}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="p-2 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 text-zinc-200"
                      title="Open in Google Drive"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                    </a>
                  )}
                </div>

                {sharing.permissions.length > 0 && (
                  <div className="pt-2 border-t border-white/10 space-y-1.5">
                    <p className="text-[10px] font-mono uppercase tracking-wider text-zinc-500">
                      People &amp; Access ({sharing.permissions.length})
                    </p>
                    {sharing.permissions.map((p) => (
                      <div key={p.id} className="flex items-center justify-between gap-2 text-xs py-1">
                        <div className="min-w-0">
                          <p className="text-zinc-200 truncate">
                            {p.type === 'anyone' ? 'Anyone with the link' : p.display_name || p.email || p.type}
                          </p>
                          <p className="text-[10px] text-zinc-500 capitalize">{p.role}</p>
                        </div>
                        {p.role !== 'owner' && (
                          <button
                            type="button"
                            disabled={savingShare}
                            onClick={() => handleRevokePermission(p.id)}
                            className="p-1.5 rounded-lg hover:bg-rose-500/15 text-zinc-400 hover:text-rose-300 transition"
                            title="Revoke access"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </>
            ) : (
              <p className="text-xs text-zinc-500">Sharing permissions unavailable for this item.</p>
            )}
          </div>

          {/* Metadata Table */}
          <div className="rounded-2xl bg-white/[0.03] border border-white/10 p-4 space-y-2.5 text-xs">
            <h3 className="text-xs font-bold uppercase tracking-wider text-zinc-200">File Metadata</h3>
            <dl className="space-y-2">
              <div className="flex justify-between gap-3">
                <dt className="text-zinc-500">Type</dt>
                <dd className="text-zinc-200 font-mono text-right truncate">{active.mime_type}</dd>
              </div>
              {!active.is_folder && (
                <div className="flex justify-between gap-3">
                  <dt className="text-zinc-500">Size</dt>
                  <dd className="text-zinc-200 font-mono">{formatBytes(active.size)}</dd>
                </div>
              )}
              {active.width && active.height ? (
                <div className="flex justify-between gap-3">
                  <dt className="text-zinc-500">Dimensions</dt>
                  <dd className="text-zinc-200 font-mono">{active.width} × {active.height}</dd>
                </div>
              ) : null}
              {active.duration_ms ? (
                <div className="flex justify-between gap-3">
                  <dt className="text-zinc-500">Duration</dt>
                  <dd className="text-zinc-200 font-mono">{formatDuration(active.duration_ms / 1000)}</dd>
                </div>
              ) : null}
              <div className="flex justify-between gap-3">
                <dt className="text-zinc-500">Modified</dt>
                <dd className="text-zinc-200">{formatDriveDate(active.modified_time)}</dd>
              </div>
              {active.created_time && (
                <div className="flex justify-between gap-3">
                  <dt className="text-zinc-500">Created</dt>
                  <dd className="text-zinc-200">{formatDriveDate(active.created_time)}</dd>
                </div>
              )}
              {active.owner_name || active.owner_email ? (
                <div className="flex justify-between gap-3">
                  <dt className="text-zinc-500">Owner</dt>
                  <dd className="text-zinc-200 truncate text-right">{active.owner_name || active.owner_email}</dd>
                </div>
              ) : null}
              {active.account_email && (
                <div className="flex justify-between gap-3">
                  <dt className="text-zinc-500">Account</dt>
                  <dd className="text-green-300 font-mono truncate text-right">{active.account_email}</dd>
                </div>
              )}
              {active.md5_checksum && (
                <div className="flex justify-between gap-3">
                  <dt className="text-zinc-500">MD5</dt>
                  <dd className="text-zinc-400 font-mono text-[10px] truncate">{active.md5_checksum}</dd>
                </div>
              )}
            </dl>
          </div>
        </div>
      </div>
    </div>
  );
};
