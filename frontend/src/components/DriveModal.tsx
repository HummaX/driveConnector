import React, { useCallback, useEffect, useState } from 'react';
import { ArrowLeftRight, Check, Cloud, Copy, ExternalLink, KeyRound, RefreshCw, X } from 'lucide-react';
import { api } from '../api/client';
import { DriveAccountInfo, DriveConfig } from '../types';
import { formatBytes } from '../utils/format';
import { DriveTransferPanel } from './DriveTransferPanel';

interface DriveModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSyncComplete: (count: number) => void;
  onRequestConfirm: (opts: {
    title: string;
    message: string;
    confirmLabel: string;
  }) => Promise<boolean>;
}

export const DriveModal: React.FC<DriveModalProps> = ({
  isOpen,
  onClose,
  onSyncComplete,
  onRequestConfirm,
}) => {
  const [config, setConfig] = useState<DriveConfig | null>(null);
  const [account, setAccount] = useState<DriveAccountInfo | null>(null);
  const [folderId, setFolderId] = useState('');
  const [scheduleMinutes, setScheduleMinutes] = useState(0);
  const [switchAccountView, setSwitchAccountView] = useState(false);

  // Interactive Google Sign-In state (OAuth 2.0 + rclone fallback)
  const [oauthStatus, setOauthStatus] = useState<{
    configured: boolean;
    client_id_hint?: string;
    redirect_uri: string;
    source?: string;
  } | null>(null);
  const [showOAuthSetup, setShowOAuthSetup] = useState(false);
  const [oauthClientJson, setOauthClientJson] = useState('');
  const [savingOAuthClient, setSavingOAuthClient] = useState(false);
  const [copiedRedirect, setCopiedRedirect] = useState(false);

  const [sessionId, setSessionId] = useState<string | null>(null);
  const [authUrl, setAuthUrl] = useState<string | null>(null);
  const [callbackUrl, setCallbackUrl] = useState('');

  // Loading & feedback
  const [startingAuth, setStartingAuth] = useState(false);
  const [finishingAuth, setFinishingAuth] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [feedback, setFeedback] = useState<{ msg: string; ok: boolean } | null>(null);
  const [activeTab, setActiveTab] = useState<'sync' | 'transfer'>('sync');

  const loadModalState = useCallback(async () => {
    setFeedback(null);
    setSwitchAccountView(false);
    try {
      const [cfg, oStatus] = await Promise.all([
        api.getSyncConfig(),
        api.getGoogleOAuthStatus().catch(() => null),
      ]);
      setConfig(cfg);
      setAccount(cfg.drive_account || null);
      setFolderId(cfg.folder_id ? String(cfg.folder_id).trim() : '');
      setScheduleMinutes(Number(cfg.auto_sync_interval_minutes || 0));
      if (oStatus) setOauthStatus(oStatus);

      if (cfg.configured) {
        api
          .getDriveInfo()
          .then((info) => {
            if (info?.connected && info.drive_account) {
              setAccount(info.drive_account);
            }
          })
          .catch(() => {});
      }

      if (!oStatus?.configured) {
        try {
          const pending = await api.getRcloneAuthStatus();
          if (pending?.active && pending.auth_url) {
            setSessionId(pending.session_id || null);
            setAuthUrl(pending.auth_url);
          } else {
            setSessionId(null);
            setAuthUrl(null);
          }
        } catch {
          // ignore pending check error
        }
      }
    } catch (err: unknown) {
      setFeedback({
        msg: err instanceof Error ? err.message : 'Could not load Google Drive settings.',
        ok: false,
      });
    }
  }, []);

  useEffect(() => {
    if (isOpen) {
      loadModalState();
    }
  }, [isOpen, loadModalState]);

  useEffect(() => {
    if (!isOpen) return;
    const onMsg = async (ev: MessageEvent) => {
      if (ev.origin !== window.location.origin || !ev.data || typeof ev.data !== 'object') return;
      if (ev.data.target_slot === 'additional') return;
      if (ev.data.type === 'GDRIVE_OAUTH_ERROR') {
        setStartingAuth(false);
        setFeedback({ msg: String(ev.data.error || 'Google Sign-In failed.'), ok: false });
        return;
      }
      if (ev.data.type === 'GDRIVE_OAUTH_SUCCESS') {
        setStartingAuth(false);
        setSwitchAccountView(false);
        setFeedback({ msg: 'Google Drive connected! Syncing videos...', ok: true });
        try {
          const cfg = await api.getSyncConfig();
          setConfig(cfg);
          setAccount(cfg.drive_account || null);
          const syncRes = await api.triggerSync(folderId.trim() || null);
          const count = Number(syncRes.total_cataloged || 0);
          setFeedback({
            msg: `Connected! Synced ${count} ${count === 1 ? 'video' : 'videos'} from Google Drive.`,
            ok: true,
          });
          onSyncComplete(count);
          api.getDriveInfo().then((info) => {
            if (info?.connected && info.drive_account) setAccount(info.drive_account);
          }).catch(() => {});
        } catch (err: unknown) {
          setFeedback({
            msg: err instanceof Error ? err.message : 'Connected, but initial sync failed.',
            ok: false,
          });
        }
      }
    };
    window.addEventListener('message', onMsg);
    return () => window.removeEventListener('message', onMsg);
  }, [isOpen, folderId, onSyncComplete]);

  if (!isOpen) return null;

  const isConnected = Boolean(config?.configured) && !switchAccountView;

  const handleStartOAuthSignIn = async () => {
    setStartingAuth(true);
    setFeedback(null);
    try {
      const res = await api.startGoogleOAuth(folderId.trim() || null);
      const popup = window.open(res.auth_url, 'cc_google_oauth', 'width=520,height=660');
      if (!popup) {
        window.location.href = res.auth_url;
        return;
      }
      setFeedback({ msg: 'Complete sign-in in the Google popup window...', ok: true });
    } catch (err: unknown) {
      setFeedback({ msg: err instanceof Error ? err.message : 'Failed to start Google Sign-In', ok: false });
      setStartingAuth(false);
    }
  };

  const handleSaveOAuthClient = async () => {
    const raw = oauthClientJson.trim();
    if (!raw) {
      setFeedback({ msg: 'Upload or paste your client_secret_*.json first.', ok: false });
      return;
    }
    setSavingOAuthClient(true);
    setFeedback(null);
    try {
      const saved = await api.saveGoogleOAuthClient({ clientJson: raw });
      setOauthStatus(saved);
      setShowOAuthSetup(false);
      setOauthClientJson('');
      setFeedback({ msg: 'Google OAuth Client saved! Click "Sign in with Google" to connect.', ok: true });
    } catch (err: unknown) {
      setFeedback({ msg: err instanceof Error ? err.message : 'Invalid OAuth client JSON', ok: false });
    } finally {
      setSavingOAuthClient(false);
    }
  };

  const handleStartSignIn = async () => {
    setStartingAuth(true);
    setFeedback(null);
    try {
      const res = await api.startRcloneAuth();
      setSessionId(res.session_id || null);
      setAuthUrl(res.auth_url);
      setCallbackUrl('');
      setFeedback({
        msg: 'Click "Open Google Sign-In", allow access, then paste the redirected link below.',
        ok: true,
      });
    } catch (err: unknown) {
      setFeedback({ msg: err instanceof Error ? err.message : 'Failed to start Google Sign-In', ok: false });
    } finally {
      setStartingAuth(false);
    }
  };

  const handleFinishSignIn = async () => {
    const trimmedCallback = callbackUrl.trim();
    if (!trimmedCallback) {
      setFeedback({ msg: 'Paste the redirected http://127.0.0.1:53682/... URL first.', ok: false });
      return;
    }
    setFinishingAuth(true);
    setFeedback(null);
    try {
      const finishRes = await api.finishRcloneAuth({
        callbackUrl: trimmedCallback,
        sessionId,
        folderId: folderId.trim() || null,
      });
      setSessionId(null);
      setAuthUrl(null);
      setCallbackUrl('');
      setSwitchAccountView(false);
      if (finishRes.config) {
        setConfig(finishRes.config);
        setAccount(finishRes.config.drive_account || null);
      }
      const syncRes = await api.triggerSync(folderId.trim() || null);
      const count = Number(syncRes.total_cataloged || 0);
      setFeedback({
        msg: `Connected! Synced ${count} ${count === 1 ? 'video' : 'videos'} from Google Drive.`,
        ok: true,
      });
      onSyncComplete(count);
      api
        .getDriveInfo()
        .then((info) => {
          if (info?.connected && info.drive_account) setAccount(info.drive_account);
        })
        .catch(() => {});
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Google Sign-In failed';
      if (msg.includes('No active Google Sign-In session') || msg.includes('expired') || msg.includes('exited')) {
        setSessionId(null);
        setAuthUrl(null);
      }
      setFeedback({ msg, ok: false });
    } finally {
      setFinishingAuth(false);
    }
  };

  const handleSyncNow = async () => {
    setSyncing(true);
    setFeedback(null);
    try {
      const res = await api.triggerSync(folderId.trim() || null);
      const count = Number(res.total_cataloged || 0);
      setFeedback({
        msg: `Synced ${count} ${count === 1 ? 'video' : 'videos'} from Google Drive.`,
        ok: true,
      });
      onSyncComplete(count);
      api
        .getDriveInfo()
        .then((info) => {
          if (info?.connected && info.drive_account) setAccount(info.drive_account);
        })
        .catch(() => {});
    } catch (err: unknown) {
      setFeedback({ msg: err instanceof Error ? err.message : 'Drive sync failed', ok: false });
    } finally {
      setSyncing(false);
    }
  };

  const handleSaveFolder = async () => {
    try {
      const updated = await api.updateSyncConfig({ folder_id: folderId.trim() });
      setConfig(updated);
      setAccount(updated.drive_account || account);
      setFeedback({ msg: 'Folder setting saved.', ok: true });
    } catch (err: unknown) {
      setFeedback({ msg: err instanceof Error ? err.message : 'Could not save folder setting', ok: false });
    }
  };

  const handleScheduleChange = async (val: number) => {
    setScheduleMinutes(val);
    try {
      await api.setSyncSchedule(val);
      setFeedback({ msg: 'Auto-sync schedule updated.', ok: true });
    } catch (err: unknown) {
      setFeedback({ msg: err instanceof Error ? err.message : 'Failed to update schedule', ok: false });
    }
  };

  const handleDisconnect = async () => {
    const ok = await onRequestConfirm({
      title: 'Disconnect Google Drive',
      message: 'Disconnect your Google Drive account from Cloud Cinema?',
      confirmLabel: 'Disconnect',
    });
    if (!ok) return;
    try {
      await api.updateSyncConfig({ clear_credentials: true });
      setSessionId(null);
      setAuthUrl(null);
      setConfig({ configured: false, folder_id: '' });
      setAccount(null);
      setSwitchAccountView(false);
      setFeedback({ msg: 'Google Drive disconnected.', ok: true });
    } catch (err: unknown) {
      setFeedback({ msg: err instanceof Error ? err.message : 'Failed to disconnect', ok: false });
    }
  };

  const displayName = account?.display_name || 'Google Drive';
  const email = account?.email || 'Personal Google Account';
  const initial = displayName.trim().charAt(0).toUpperCase() || 'G';
  const limitBytes = Number(account?.storage_limit_bytes || 0);
  const usedBytes = Number(account?.storage_used_bytes || 0);
  const freeBytes = account?.storage_free_bytes != null ? Number(account.storage_free_bytes) : Math.max(0, limitBytes - usedBytes);
  const storagePct = limitBytes > 0 ? Math.min(100, Math.max(0, (usedBytes / limitBytes) * 100)) : 0;
  const folderLabel = account?.folder_name || (folderId ? 'Selected Folder' : 'Entire My Drive');

  return (
    <div
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4 dc-backdrop"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className={`dc-modal-panel w-full ${activeTab === 'transfer' ? 'max-w-4xl' : 'max-w-md'} rounded-2xl bg-[#111114] border border-white/15 shadow-2xl overflow-hidden max-h-[92dvh] flex flex-col transition-all`}>
        <div className="px-4 sm:px-5 py-3.5 sm:py-4 border-b border-white/10 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Cloud className="w-4 h-4 text-accent" />
            <h2 className="text-sm font-semibold text-white">Google Drive</h2>
          </div>
          <div className="flex items-center gap-1 rounded-xl bg-black/40 border border-white/10 p-0.5">
            <button
              type="button"
              onClick={() => setActiveTab('sync')}
              className={`px-2.5 py-1 rounded-lg text-[11px] font-medium transition ${
                activeTab === 'sync'
                  ? 'bg-white/15 text-white'
                  : 'text-neutral-400 hover:text-white'
              }`}
            >
              Drive Sync
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('transfer')}
              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-medium transition ${
                activeTab === 'transfer'
                  ? 'bg-white/15 text-white'
                  : 'text-neutral-400 hover:text-white'
              }`}
            >
              <ArrowLeftRight className="w-3 h-3" />
              Drive ↔ Drive
            </button>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Google Drive modal"
            className="p-1.5 rounded-lg hover:bg-white/10 text-neutral-400 hover:text-white transition"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 sm:p-5 space-y-4 overflow-y-auto">
          {activeTab === 'transfer' ? (
            <DriveTransferPanel oauthConfigured={Boolean(oauthStatus?.configured)} />
          ) : (
          <>
          {!isConnected ? (
            <div className="space-y-4">
              <div className="p-4 rounded-2xl bg-white/[0.03] border border-white/10 text-center space-y-2.5">
                <div className="w-11 h-11 mx-auto rounded-2xl bg-white/10 border border-white/15 flex items-center justify-center text-accent">
                  <Cloud className="w-5 h-5" />
                </div>
                <div className="space-y-1">
                  <h3 className="text-sm font-semibold text-white">Connect your Google Drive</h3>
                  <p className="text-xs text-neutral-300 leading-relaxed">
                    Sync, stream, download, and upload videos straight to your Gmail Drive.
                  </p>
                </div>
              </div>

              {oauthStatus?.configured ? (
                <div className="space-y-2.5">
                  <button
                    type="button"
                    disabled={startingAuth}
                    onClick={handleStartOAuthSignIn}
                    className="btn-accent w-full py-2.5 rounded-xl text-xs font-semibold transition disabled:opacity-60"
                  >
                    {startingAuth ? 'Opening Google Sign-In...' : 'Sign in with Google'}
                  </button>
                  <div className="flex items-center justify-between text-[11px] text-neutral-400 px-1">
                    <span>1-click OAuth 2.0 enabled</span>
                    <button
                      type="button"
                      onClick={() => setShowOAuthSetup((v) => !v)}
                      className="text-neutral-300 hover:text-white underline"
                    >
                      {showOAuthSetup ? 'Hide Client JSON' : 'Update Client JSON'}
                    </button>
                  </div>
                </div>
              ) : (
                <div className="space-y-2.5">
                  <button
                    type="button"
                    disabled={startingAuth}
                    onClick={handleStartSignIn}
                    className="btn-accent w-full py-2.5 rounded-xl text-xs font-semibold transition disabled:opacity-60"
                  >
                    {startingAuth ? 'Starting Google Sign-In...' : 'Sign in with Google (rclone)'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowOAuthSetup((v) => !v)}
                    className="w-full py-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-medium text-neutral-200 inline-flex items-center justify-center gap-1.5 transition"
                  >
                    <KeyRound className="w-3.5 h-3.5 text-amber-300" />
                    <span>{showOAuthSetup ? 'Hide 1-Click OAuth Setup' : 'Setup 1-Click Google OAuth Client JSON'}</span>
                  </button>
                </div>
              )}

              {showOAuthSetup && (
                <div className="space-y-2.5 p-3.5 rounded-2xl bg-white/[0.03] border border-white/10 text-xs">
                  <div className="space-y-1">
                    <p className="font-semibold text-white">Authorized Redirect URI (add to Google Cloud):</p>
                    <div className="flex items-center gap-1.5">
                      <code className="flex-1 px-2.5 py-1.5 rounded-lg bg-black/50 border border-white/10 text-[11px] text-emerald-300 truncate">
                        {oauthStatus?.redirect_uri || `${window.location.origin}/api/sync/oauth/callback`}
                      </code>
                      <button
                        type="button"
                        onClick={() => {
                          navigator.clipboard?.writeText(
                            oauthStatus?.redirect_uri || `${window.location.origin}/api/sync/oauth/callback`
                          );
                          setCopiedRedirect(true);
                          setTimeout(() => setCopiedRedirect(false), 1800);
                        }}
                        className="px-2.5 py-1.5 rounded-lg bg-white/10 hover:bg-white/15 text-white shrink-0 inline-flex items-center gap-1"
                      >
                        {copiedRedirect ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                        <span>{copiedRedirect ? 'Copied' : 'Copy'}</span>
                      </button>
                    </div>
                  </div>
                  <div className="space-y-1.5">
                    <label className="block text-[11px] text-neutral-300">
                      Upload or paste <span className="font-mono text-white">client_secret_*.json</span>:
                    </label>
                    <input
                      type="file"
                      accept=".json,application/json"
                      onChange={async (e) => {
                        const file = e.target.files?.[0];
                        if (!file) return;
                        setOauthClientJson(await file.text());
                      }}
                      className="block w-full text-[11px] text-neutral-300 file:mr-2 file:py-1 file:px-2.5 file:rounded-lg file:border-0 file:bg-white/10 file:text-white file:font-semibold"
                    />
                    <textarea
                      rows={3}
                      value={oauthClientJson}
                      onChange={(e) => setOauthClientJson(e.target.value)}
                      placeholder='{"web":{"client_id":"...","client_secret":"..."}}'
                      className="w-full px-3 py-2 rounded-xl bg-black/40 border border-white/10 text-[11px] font-mono text-white placeholder-neutral-600 focus:outline-none focus:border-white/40"
                    />
                  </div>
                  <button
                    type="button"
                    disabled={savingOAuthClient}
                    onClick={handleSaveOAuthClient}
                    className="btn-accent w-full py-2 rounded-xl text-xs font-semibold transition disabled:opacity-60"
                  >
                    {savingOAuthClient ? 'Saving Client...' : 'Save OAuth Client JSON'}
                  </button>
                </div>
              )}

              {authUrl && (
                <div className="space-y-3 p-3.5 rounded-2xl bg-white/[0.03] border border-white/10">
                  <div className="space-y-1.5">
                    <p className="text-[11px] font-medium text-neutral-200">
                      1. Choose your Gmail and click Allow:
                    </p>
                    <a
                      href={authUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="btn-accent inline-flex items-center justify-center gap-1.5 w-full py-2 rounded-xl text-xs font-semibold text-center transition"
                    >
                      <span>Open Google Sign-In</span>
                      <ExternalLink className="w-3.5 h-3.5" />
                    </a>
                  </div>
                  <div className="space-y-1.5 pt-2 border-t border-white/10">
                    <p className="text-[11px] text-neutral-300 leading-relaxed">
                      2. Copy the link from the <span className="font-mono text-white">127.0.0.1</span> page address bar and paste it below:
                    </p>
                    <textarea
                      rows={2}
                      value={callbackUrl}
                      onChange={(e) => setCallbackUrl(e.target.value)}
                      placeholder="Paste http://127.0.0.1:53682/?state=...&code=..."
                      className="w-full px-3 py-2 rounded-xl bg-black/40 border border-white/10 text-xs font-mono text-white placeholder-neutral-600 focus:outline-none focus:border-white/40"
                    />
                  </div>
                  <button
                    type="button"
                    disabled={finishingAuth}
                    onClick={handleFinishSignIn}
                    className="btn-accent w-full py-2.5 rounded-xl text-xs font-semibold transition disabled:opacity-60"
                  >
                    {finishingAuth ? 'Connecting...' : 'Connect & Sync Drive'}
                  </button>
                </div>
              )}
            </div>
          ) : (
            <div className="space-y-4">
              <div className="p-4 rounded-2xl bg-white/[0.04] border border-white/15 space-y-3">
                <div className="flex items-center gap-3">
                  <div className="relative w-10 h-10 rounded-full bg-white/10 border border-white/20 flex items-center justify-center text-white font-bold text-sm overflow-hidden shrink-0">
                    {account?.photo_url ? (
                      <img src={account.photo_url} alt={displayName} className="w-full h-full object-cover" />
                    ) : (
                      <span>{initial}</span>
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="text-sm font-semibold text-white truncate">{displayName}</h3>
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-white/15 text-white border border-white/20 shrink-0">
                        Connected
                      </span>
                    </div>
                    <p className="text-xs text-neutral-300 truncate">{email}</p>
                  </div>
                </div>

                {limitBytes > 0 && (
                  <div className="pt-2 border-t border-white/10 space-y-1.5">
                    <div className="flex items-center justify-between text-[11px] text-neutral-300">
                      <span>
                        {formatBytes(usedBytes)} used of {formatBytes(limitBytes)}
                      </span>
                      <span>{formatBytes(freeBytes)} free</span>
                    </div>
                    <div className="h-1.5 rounded-full bg-white/10 overflow-hidden">
                      <div
                        className="h-full bg-accent-fill transition-all duration-300"
                        style={{ width: `${storagePct.toFixed(1)}%` }}
                      />
                    </div>
                  </div>
                )}

                <p className="text-[11px] text-neutral-400 pt-1">Syncing: {folderLabel}</p>
              </div>

              <button
                type="button"
                disabled={syncing}
                onClick={handleSyncNow}
                className="btn-accent w-full py-2.5 rounded-xl text-xs font-semibold inline-flex items-center justify-center gap-2 transition disabled:opacity-60"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${syncing ? 'animate-spin' : ''}`} />
                <span>{syncing ? 'Syncing...' : 'Sync Videos Now'}</span>
              </button>

              <div className="flex items-center justify-between px-3.5 py-2.5 rounded-xl bg-white/[0.03] border border-white/10 text-xs">
                <span className="font-medium text-neutral-200">Auto-Sync</span>
                <select
                  aria-label="Auto-Sync schedule"
                  value={scheduleMinutes}
                  onChange={(e) => handleScheduleChange(Number(e.target.value))}
                  className="px-2.5 py-1 rounded-lg bg-black/40 border border-white/10 text-xs text-neutral-200 focus:outline-none"
                >
                  <option value={0}>Off</option>
                  <option value={15}>Every 15m</option>
                  <option value={30}>Every 30m</option>
                  <option value={60}>Hourly</option>
                  <option value={360}>Every 6h</option>
                </select>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setSwitchAccountView(true);
                    setFeedback(null);
                  }}
                  className="py-2 rounded-xl text-xs font-medium bg-white/5 hover:bg-white/10 text-neutral-200 border border-white/10 transition"
                >
                  Switch Account
                </button>
                <button
                  type="button"
                  onClick={handleDisconnect}
                  className="py-2 rounded-xl text-xs font-medium bg-white/5 hover:bg-white/10 text-neutral-200 border border-white/10 transition"
                >
                  Disconnect
                </button>
              </div>
            </div>
          )}

          <details className="rounded-xl bg-white/[0.02] border border-white/10 px-3.5 py-2.5">
            <summary className="text-xs font-medium text-neutral-300 cursor-pointer select-none">
              Folder Settings (Optional)
            </summary>
            <div className="pt-3 space-y-2">
              <label htmlFor="drive-folder-id-input" className="block text-[11px] text-neutral-400">
                Limit to a specific Google Drive folder
              </label>
              <div className="flex gap-2">
                <input
                  id="drive-folder-id-input"
                  type="text"
                  value={folderId}
                  onChange={(e) => setFolderId(e.target.value)}
                  placeholder="Leave blank for entire My Drive"
                  className="flex-1 px-3 py-1.5 rounded-xl bg-black/40 border border-white/10 text-xs text-white placeholder-neutral-600 focus:outline-none focus:border-white/40"
                />
                <button
                  type="button"
                  onClick={handleSaveFolder}
                  className="px-3 py-1.5 rounded-xl text-xs font-semibold bg-white/10 hover:bg-white/15 text-white border border-white/10 transition"
                >
                  Save
                </button>
              </div>
            </div>
          </details>

          {feedback && (
            <div
              className={`p-3 rounded-xl text-xs border ${
                feedback.ok
                  ? 'bg-white/10 border-white/30 text-white'
                  : 'bg-white/5 border-white/40 text-neutral-200'
              }`}
            >
              {feedback.msg}
            </div>
          )}
          </>
          )}
        </div>
      </div>
    </div>
  );
};
