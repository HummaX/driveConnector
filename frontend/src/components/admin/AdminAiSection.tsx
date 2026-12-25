import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Check,
  CheckCircle2,
  Clock,
  Cpu,
  ExternalLink,
  KeyRound,
  Loader2,
  Plus,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Trash2,
  X,
  Zap,
} from 'lucide-react';
import { api } from '../../api/client';
import { formatDisplayTitle, formatDuration } from '../../utils/format';

interface AiAccountItem {
  account_id: string;
  email: string;
  label: string;
  plan?: string;
  is_active: boolean;
  token_status: string;
  cached_compute_units: number | null;
  ineligible_gpus: string[];
  last_checked_at?: string;
}

interface AdminAiSectionProps {
  onNotify: (msg: string, type?: 'info' | 'success' | 'error') => void;
  onRequestConfirm: (opts: { title: string; message: string; confirmLabel?: string }) => Promise<boolean>;
}

const GPU_CHOICES: Array<{ id: string; label: string; desc: string }> = [
  { id: 'auto_best', label: 'Auto: Best Available (Recommended)', desc: 'A100 / L4 · max 1-step fallback to T4' },
  { id: 'H100', label: 'H100', desc: '80 GB HBM3 · bf16 · fallback once to T4' },
  { id: 'G4', label: 'G4', desc: 'RTX PRO 6000 · bf16 · fallback once to T4' },
  { id: 'A100', label: 'A100', desc: '40 GB HBM2 · bf16 · fallback once to T4' },
  { id: 'L4', label: 'L4', desc: '24 GB · bf16 · fallback once to T4' },
  { id: 'T4', label: 'T4', desc: '16 GB · fp16 · no fallback' },
];

export const AdminAiSection: React.FC<AdminAiSectionProps> = ({ onNotify, onRequestConfirm }) => {
  const [cliStatus, setCliStatus] = useState<{
    colab_installed: boolean;
    colab_version: string;
    ffmpeg_installed: boolean;
    keyring_alt_installed: boolean;
    ready: boolean;
    circuit_breaker?: { open: boolean; remaining_seconds: number; reason: string };
  } | null>(null);
  const [accounts, setAccounts] = useState<AiAccountItem[]>([]);
  const [usage, setUsage] = useState<{
    total_jobs: number;
    total_runtime_seconds: number;
    total_cu_estimated: number;
    by_gpu: Array<{ gpu_tier: string; jobs: number; runtime_seconds: number; cu_estimated: number }>;
    recent_runs: Array<{
      job_id: string;
      timestamp: string;
      video_title: string;
      source_type: string;
      account_email: string;
      gpu_tier: string;
      engine: string;
      video_duration_seconds: number;
      runtime_seconds: number;
      cu_estimated: number;
      cue_count: number;
      status: string;
    }>;
  } | null>(null);
  const [gpuPref, setGpuPref] = useState<string>('auto_best');
  const [autoFallback, setAutoFallback] = useState<boolean>(true);
  const [loading, setLoading] = useState(true);
  const [savingSettings, setSavingSettings] = useState(false);
  const [refreshingId, setRefreshingId] = useState<string | null>(null);

  // Guided 3-step OAuth modal state
  const [oauthOpen, setOauthOpen] = useState(false);
  const [oauthStep, setOauthStep] = useState<1 | 2 | 3>(1);
  const [oauthBusy, setOauthBusy] = useState(false);
  const [oauthSessionId, setOauthSessionId] = useState('');
  const [oauthUrl, setOauthUrl] = useState('');
  const [oauthCode, setOauthCode] = useState('');
  const [oauthLabel, setOauthLabel] = useState('');
  const [oauthVerified, setOauthVerified] = useState<AiAccountItem | null>(null);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [st, data, usageRes] = await Promise.all([
        api.getAdminAiStatus().catch(() => null),
        api.getAdminAiAccounts(),
        api.getAdminAiUsage().catch(() => null),
      ]);
      setCliStatus(st);
      setAccounts(data.accounts || []);
      setUsage(usageRes);
      setGpuPref(data.gpu_preference || 'auto_best');
      setAutoFallback(Boolean(data.auto_fallback));
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to load AI compute settings', 'error');
    } finally {
      setLoading(false);
    }
  }, [onNotify]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const handleUpdateSettings = async (patch: {
    gpu_preference?: string;
    active_account_id?: string;
    auto_fallback?: boolean;
  }) => {
    setSavingSettings(true);
    try {
      const updated = await api.updateAdminAiSettings(patch);
      setAccounts(updated.accounts || []);
      setGpuPref(updated.gpu_preference || 'auto_best');
      setAutoFallback(Boolean(updated.auto_fallback));
      onNotify('AI compute settings updated', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to update settings', 'error');
    } finally {
      setSavingSettings(false);
    }
  };

  const handleRefreshAccount = async (accountId: string) => {
    setRefreshingId(accountId);
    try {
      await api.refreshAdminAiAccount(accountId);
      await loadAll();
      onNotify('Account balance & token verified', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Refresh failed', 'error');
    } finally {
      setRefreshingId(null);
    }
  };

  const handleDeleteAccount = async (acct: AiAccountItem) => {
    const ok = await onRequestConfirm({
      title: `Disconnect ${acct.email || acct.label}?`,
      message: 'This logs out the headless google-colab-cli profile and wipes its encrypted credentials from MongoDB.',
      confirmLabel: 'Disconnect',
    });
    if (!ok) return;
    try {
      await api.deleteAdminAiAccount(acct.account_id);
      onNotify('Google AI account disconnected', 'success');
      loadAll();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to disconnect account', 'error');
    }
  };

  const handleStartOauth = async () => {
    setOauthBusy(true);
    try {
      const res = await api.startAdminAiOauth();
      setOauthSessionId(res.session_id);
      setOauthUrl(res.auth_url);
      setOauthStep(2);
      window.open(res.auth_url, '_blank', 'noopener,noreferrer');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not start Google Colab OAuth', 'error');
    } finally {
      setOauthBusy(false);
    }
  };

  const handleCompleteOauth = async () => {
    if (!oauthCode.trim() || !oauthSessionId) return;
    setOauthBusy(true);
    try {
      const res = await api.completeAdminAiOauth({
        session_id: oauthSessionId,
        auth_code: oauthCode.trim(),
        label: oauthLabel.trim(),
      });
      setOauthVerified(res.account);
      setOauthStep(3);
      loadAll();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Authorization failed', 'error');
    } finally {
      setOauthBusy(false);
    }
  };

  const openConnectModal = () => {
    setOauthStep(1);
    setOauthSessionId('');
    setOauthUrl('');
    setOauthCode('');
    setOauthLabel('');
    setOauthVerified(null);
    setOauthOpen(true);
  };

  return (
    <div className="space-y-5">
      {/* VPS Runtime Readiness Banner */}
      <div className="dc-bento-card rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <div
            className={`w-10 h-10 rounded-xl flex items-center justify-center border shrink-0 ${
              cliStatus?.ready
                ? 'bg-violet-400/15 border-violet-400/35 text-violet-300'
                : 'bg-amber-400/15 border-amber-300/35 text-amber-300'
            }`}
          >
            {cliStatus?.ready ? <ShieldCheck className="w-5 h-5" /> : <AlertTriangle className="w-5 h-5" />}
          </div>
          <div className="min-w-0">
            <h2 className="text-sm font-bold text-white">
              {cliStatus?.ready ? 'Headless Colab GPU Engine Ready' : 'Server Dependencies Needed'}
            </h2>
            <p className="text-xs font-mono text-zinc-400 mt-0.5 truncate">
              colab CLI: {cliStatus?.colab_installed ? cliStatus.colab_version || 'OK' : 'Missing'} · ffmpeg:{' '}
              {cliStatus?.ffmpeg_installed ? 'OK' : 'Missing'} · keyring:{' '}
              {cliStatus?.keyring_alt_installed ? 'keyrings.alt' : 'Install keyrings.alt'}
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={openConnectModal}
          className="btn-cinema inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-bold shrink-0"
        >
          <Plus className="w-4 h-4" />
          <span>Connect Google AI Account</span>
        </button>
      </div>

      {/* Anti-Ban Circuit Breaker Cooldown Notice */}
      {cliStatus?.circuit_breaker?.open && (
        <div className="rounded-2xl bg-amber-500/10 border border-amber-400/35 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="text-xs text-amber-100">
            <span className="font-bold">Anti-Ban Cooldown Active:</span> Provisioning paused for{' '}
            <span className="font-mono font-bold">
              {Math.ceil(cliStatus.circuit_breaker.remaining_seconds / 60)}m
            </span>{' '}
            after a Colab 503/403 response ({cliStatus.circuit_breaker.reason}).
          </div>
          <button
            type="button"
            onClick={async () => {
              await api.resetAdminAiCircuitBreaker().catch(() => {});
              loadAll();
              onNotify('Circuit breaker reset', 'info');
            }}
            className="px-3 py-1.5 rounded-xl bg-amber-400/20 hover:bg-amber-400/30 border border-amber-300/40 text-xs font-bold text-amber-100 shrink-0"
          >
            Reset Cooldown
          </button>
        </div>
      )}

      {/* GPU Selector & Auto-Fallback Control Card */}
      <div className="dc-bento-card rounded-2xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-bold text-white flex items-center gap-2">
              <Cpu className="w-4 h-4 text-violet-300" />
              <span>Colab GPU Tier &amp; Fallback Ladder</span>
            </h3>
            <p className="text-xs text-zinc-400 mt-0.5">
              Anti-ban guarded: strictly 1 active session at a time, zero silent CLI retries, max 1-step fallback to T4, and 10-min cooldown on 503/403 blocks.
            </p>
          </div>
          <label className="inline-flex items-center gap-2.5 px-3 py-2 rounded-xl bg-[#090a0b] border border-white/10 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={autoFallback}
              disabled={savingSettings}
              onChange={(e) => handleUpdateSettings({ auto_fallback: e.target.checked })}
              className="accent-green-400 w-4 h-4"
            />
            <span className="text-xs font-semibold text-zinc-200">Account Auto-Fallback</span>
          </label>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
          {GPU_CHOICES.map((g) => {
            const active = gpuPref === g.id;
            return (
              <button
                key={g.id}
                type="button"
                disabled={savingSettings}
                onClick={() => handleUpdateSettings({ gpu_preference: g.id })}
                className={`p-3.5 rounded-xl border text-left transition ${
                  active
                    ? 'bg-violet-400/15 border-violet-400/45 text-white'
                    : 'bg-[#090a0b]/70 border-white/10 text-zinc-300 hover:border-white/25'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold flex items-center gap-1.5">
                    {g.id === 'auto_best' ? (
                      <Sparkles className="w-3.5 h-3.5 text-violet-300" />
                    ) : (
                      <Zap className="w-3.5 h-3.5 text-violet-300" />
                    )}
                    <span>{g.label}</span>
                  </span>
                  {active && <Check className="w-4 h-4 text-violet-300 shrink-0" />}
                </div>
                <p className="text-[11px] font-mono text-zinc-400 mt-1">{g.desc}</p>
              </button>
            );
          })}
        </div>
      </div>

      {/* Connected Google AI Accounts */}
      <div className="dc-bento-card rounded-2xl p-5 space-y-3.5">
        <div className="flex items-center justify-between">
          <div>
            <h3 className="text-sm font-bold text-white">Connected Google AI Accounts</h3>
            <p className="text-xs text-zinc-400">
              Isolated from Google Drive storage accounts. Encrypted keyrings persist in MongoDB across server rebuilds.
            </p>
          </div>
          <button
            type="button"
            onClick={loadAll}
            className="p-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-zinc-300"
            title="Reload accounts"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin text-violet-300' : ''}`} />
          </button>
        </div>

        {loading && accounts.length === 0 ? (
          <div className="py-10 flex items-center justify-center gap-2 text-xs text-zinc-400">
            <Loader2 className="w-4 h-4 animate-spin text-violet-300" />
            <span>Loading connected accounts...</span>
          </div>
        ) : accounts.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-white/15 bg-white/[0.02] p-8 text-center space-y-3">
            <KeyRound className="w-7 h-7 mx-auto text-violet-300" />
            <p className="text-sm font-semibold text-white">No Google AI Accounts Linked</p>
            <p className="text-xs text-zinc-400 max-w-md mx-auto">
              Link a Google Colab account once from this browser—no SSH required—to unlock GPU-accelerated Cohere Transcribe 2.0 and Whisper large-v3 subtitles.
            </p>
            <button type="button" onClick={openConnectModal} className="btn-cinema px-5 py-2 rounded-xl text-xs font-bold">
              Connect Google AI Account
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
            {accounts.map((acct) => {
              const healthy = acct.token_status !== 'reauth_required';
              return (
                <div
                  key={acct.account_id}
                  className={`rounded-2xl p-4 border space-y-3 transition ${
                    acct.is_active
                      ? 'bg-violet-300/[0.07] border-violet-400/40'
                      : 'bg-[#090a0b]/80 border-white/10'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <p className="text-sm font-bold text-white truncate">{acct.email || acct.label}</p>
                        {acct.is_active && (
                          <span className="px-2 py-0.5 rounded-full bg-violet-400/20 border border-violet-400/40 text-[10px] font-bold text-violet-200">
                            Active for AI Generation
                          </span>
                        )}
                      </div>
                      <p className="text-[11px] font-mono text-zinc-400 mt-0.5">
                        {acct.label}
                        {acct.plan ? ` · ${acct.plan}` : ''}
                      </p>
                    </div>
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-mono font-bold shrink-0 border ${
                        healthy
                          ? 'bg-emerald-500/15 border-emerald-400/35 text-emerald-300'
                          : 'bg-rose-500/15 border-rose-400/35 text-rose-300'
                      }`}
                    >
                      {healthy ? 'Connected' : 'Re-auth Required'}
                    </span>
                  </div>

                  <div className="flex items-center justify-between px-3 py-2 rounded-xl bg-black/40 border border-white/[0.07] text-xs">
                    <span className="text-zinc-400">Compute Units</span>
                    <span className="font-mono font-bold text-violet-200">
                      {acct.cached_compute_units !== null && acct.cached_compute_units !== undefined
                        ? `${acct.cached_compute_units} CU`
                        : 'Click Refresh'}
                    </span>
                  </div>

                  {acct.ineligible_gpus && acct.ineligible_gpus.length > 0 && (
                    <p className="text-[10px] font-mono text-zinc-500">
                      Auto-skipped tiers: {acct.ineligible_gpus.join(', ')}
                    </p>
                  )}

                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    {!acct.is_active && (
                      <button
                        type="button"
                        disabled={savingSettings}
                        onClick={() => handleUpdateSettings({ active_account_id: acct.account_id })}
                        className="px-3 py-1.5 rounded-xl bg-violet-400/15 hover:bg-violet-300/25 border border-violet-400/35 text-xs font-bold text-violet-200 transition"
                      >
                        Set Active
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={refreshingId === acct.account_id}
                      onClick={() => handleRefreshAccount(acct.account_id)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-semibold text-zinc-200 transition"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${refreshingId === acct.account_id ? 'animate-spin' : ''}`} />
                      <span>Refresh</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDeleteAccount(acct)}
                      className="ml-auto inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-rose-500/10 hover:bg-rose-500/20 border border-rose-400/25 text-xs font-semibold text-rose-300 transition"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Disconnect</span>
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Compute Unit Usage Breakdown */}
      <div className="dc-bento-card rounded-2xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-white/10">
          <div className="flex items-center gap-2.5">
            <span className="w-8 h-8 rounded-xl bg-gradient-to-br from-violet-500/25 via-sky-500/20 to-cyan-500/20 border border-violet-400/35 flex items-center justify-center shrink-0">
              <Activity className="w-4 h-4 text-violet-300" />
            </span>
            <div>
              <h3 className="text-sm font-bold text-white">Compute Unit Usage Breakdown</h3>
              <p className="text-[11px] text-zinc-400">
                Tracks where your Colab GPU time &amp; estimated compute units went across subtitle jobs.
              </p>
            </div>
          </div>
          <span className="px-2.5 py-1 rounded-full bg-violet-500/15 border border-violet-400/35 text-[11px] font-mono font-bold text-violet-200">
            {usage ? `${usage.total_cu_estimated.toFixed(3)} CU est.` : '0.000 CU'}
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
          <div className="p-3.5 rounded-xl bg-[#0d0f12] border border-white/10">
            <p className="text-[10px] font-mono uppercase tracking-wider text-zinc-400">Total Jobs</p>
            <p className="font-display text-xl font-bold text-white mt-1">{usage?.total_jobs ?? 0}</p>
          </div>
          <div className="p-3.5 rounded-xl bg-[#0d0f12] border border-white/10">
            <p className="text-[10px] font-mono uppercase tracking-wider text-zinc-400">Active GPU Time</p>
            <p className="font-display text-xl font-bold text-sky-300 mt-1">
              {formatDuration(usage?.total_runtime_seconds || 0) || '0:00'}
            </p>
          </div>
          <div className="p-3.5 rounded-xl bg-[#0d0f12] border border-white/10">
            <p className="text-[10px] font-mono uppercase tracking-wider text-zinc-400">Est. Compute Units</p>
            <p className="font-display text-xl font-bold text-violet-300 mt-1">
              {(usage?.total_cu_estimated ?? 0).toFixed(3)} CU
            </p>
          </div>
        </div>

        {usage && usage.by_gpu.length > 0 && (
          <div className="flex flex-wrap gap-2">
            {usage.by_gpu.map((g) => (
              <span
                key={g.gpu_tier}
                className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-white/[0.06] border border-white/15 text-[11px] font-mono text-zinc-200"
              >
                <Zap className="w-3 h-3 text-amber-400" />
                <span className="font-bold text-white">{g.gpu_tier}</span>
                <span>· {g.jobs} {g.jobs === 1 ? 'job' : 'jobs'}</span>
                <span>· {formatDuration(g.runtime_seconds) || '0:00'}</span>
                <span className="text-violet-300 font-bold">· {g.cu_estimated.toFixed(3)} CU</span>
              </span>
            ))}
          </div>
        )}

        {!usage || usage.recent_runs.length === 0 ? (
          <p className="text-xs font-mono text-zinc-400 py-2">
            No GPU subtitle runs logged yet. New runs will automatically record GPU tier, duration, and CU cost here.
          </p>
        ) : (
          <div className="space-y-2 max-h-72 overflow-y-auto pr-1">
            {usage.recent_runs.map((r) => (
              <div
                key={`${r.job_id}-${r.timestamp}`}
                className="p-3 rounded-xl bg-[#0d0f12]/90 border border-white/10 flex flex-wrap items-center justify-between gap-2 text-xs"
              >
                <div className="min-w-0 flex-1">
                  <p className="font-semibold text-white truncate">{formatDisplayTitle(r.video_title)}</p>
                  <div className="flex flex-wrap items-center gap-1.5 mt-1 text-[10px] font-mono">
                    <span className="px-1.5 py-0.5 rounded bg-violet-500/15 border border-violet-400/35 text-violet-200 font-bold">
                      {r.gpu_tier}
                    </span>
                    <span className="px-1.5 py-0.5 rounded bg-sky-500/12 border border-sky-400/30 text-sky-200 uppercase">
                      {r.source_type}
                    </span>
                    <span className="inline-flex items-center gap-1 text-zinc-400">
                      <Clock className="w-2.5 h-2.5 text-cyan-400" />
                      {Math.round(r.runtime_seconds)}s GPU
                    </span>
                    {r.cue_count > 0 && <span className="text-zinc-400">· {r.cue_count} cues</span>}
                    {r.account_email && <span className="text-zinc-500 truncate">· {r.account_email}</span>}
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0 font-mono text-[11px]">
                  <span className="font-bold text-violet-300">{Number(r.cu_estimated || 0).toFixed(3)} CU</span>
                  <span
                    className={`px-2 py-0.5 rounded-md border text-[10px] font-bold ${
                      r.status === 'COMPLETED'
                        ? 'bg-emerald-500/15 border-emerald-400/35 text-emerald-300'
                        : r.status === 'CANCELLED'
                        ? 'bg-amber-500/15 border-amber-400/35 text-amber-200'
                        : 'bg-rose-500/15 border-rose-400/35 text-rose-300'
                    }`}
                  >
                    {r.status}
                  </span>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Guided 3-Step Headless OAuth Modal */}
      {oauthOpen && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-[90] bg-black/80 backdrop-blur-md flex items-center justify-center p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget && !oauthBusy) setOauthOpen(false);
          }}
        >
          <div className="dc-modal-panel w-full max-w-md rounded-3xl bg-[#121416] border border-violet-400/30 shadow-2xl p-6 space-y-5">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-[10px] font-mono uppercase tracking-[0.2em] text-violet-300">
                  Step {oauthStep} of 3
                </p>
                <h3 className="text-base font-bold text-white mt-0.5">Connect Google AI Account</h3>
              </div>
              <button
                type="button"
                onClick={() => setOauthOpen(false)}
                className="p-2 rounded-xl bg-white/5 hover:bg-white/10 text-zinc-400"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {oauthStep === 1 && (
              <div className="space-y-4">
                <p className="text-xs text-zinc-300 leading-relaxed">
                  Lumio will launch an isolated headless <code className="text-violet-300">google-colab-cli</code> OAuth session. Sign in with the Google account that holds your Colab Pro / Pro+ compute units.
                </p>
                <button
                  type="button"
                  disabled={oauthBusy}
                  onClick={handleStartOauth}
                  className="btn-cinema w-full py-2.5 rounded-xl text-xs font-bold inline-flex items-center justify-center gap-2 disabled:opacity-50"
                >
                  {oauthBusy ? <Loader2 className="w-4 h-4 animate-spin" /> : <ExternalLink className="w-4 h-4" />}
                  <span>{oauthBusy ? 'Generating Google Sign-In URL...' : 'Generate & Open Google Sign-In URL'}</span>
                </button>
              </div>
            )}

            {oauthStep === 2 && (
              <div className="space-y-3.5">
                <div className="p-3 rounded-xl bg-[#090a0b] border border-white/10 flex items-center justify-between gap-2">
                  <span className="text-[11px] font-mono text-zinc-400 truncate">{oauthUrl}</span>
                  <a
                    href={oauthUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-violet-400/15 text-violet-200 text-[11px] font-bold shrink-0"
                  >
                    <ExternalLink className="w-3 h-3" />
                    <span>Open</span>
                  </a>
                </div>
                <div className="space-y-1.5">
                  <label className="text-xs font-semibold text-zinc-200">Authorization Code</label>
                  <input
                    autoFocus
                    type="text"
                    value={oauthCode}
                    onChange={(e) => setOauthCode(e.target.value)}
                    placeholder="Paste code from Google sign-in page..."
                    className="w-full px-3.5 py-2.5 rounded-xl bg-[#090a0b] border border-white/15 text-xs font-mono text-white focus:outline-none focus:border-violet-400/60"
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="text-xs font-semibold text-zinc-200">Account Label (Optional)</label>
                  <input
                    type="text"
                    value={oauthLabel}
                    onChange={(e) => setOauthLabel(e.target.value)}
                    placeholder="e.g. Personal Pro+ Account"
                    className="w-full px-3.5 py-2.5 rounded-xl bg-[#090a0b] border border-white/15 text-xs text-white focus:outline-none focus:border-violet-400/60"
                  />
                </div>
                <button
                  type="button"
                  disabled={oauthBusy || !oauthCode.trim()}
                  onClick={handleCompleteOauth}
                  className="btn-cinema w-full py-2.5 rounded-xl text-xs font-bold inline-flex items-center justify-center gap-2 disabled:opacity-50"
                >
                  {oauthBusy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />}
                  <span>{oauthBusy ? 'Verifying & Encrypting Credentials...' : 'Verify & Save Account'}</span>
                </button>
              </div>
            )}

            {oauthStep === 3 && oauthVerified && (
              <div className="space-y-4 text-center">
                <CheckCircle2 className="w-10 h-10 mx-auto text-violet-300" />
                <div>
                  <p className="text-sm font-bold text-white">{oauthVerified.email || oauthVerified.label}</p>
                  <p className="text-xs font-mono text-violet-300 mt-1">
                    {oauthVerified.cached_compute_units != null
                      ? `${oauthVerified.cached_compute_units} Compute Units available`
                      : 'Verified & encrypted in MongoDB'}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setOauthOpen(false)}
                  className="btn-cinema w-full py-2.5 rounded-xl text-xs font-bold"
                >
                  Done
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
