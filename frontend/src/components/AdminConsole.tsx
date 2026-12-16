import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  ArrowLeft,
  Cpu,
  Database,
  Download,
  Film,
  FolderSearch,
  HardDrive,
  KeyRound,
  Lock,
  MemoryStick,
  MonitorSmartphone,
  Moon,
  RefreshCw,
  Shield,
  ShieldCheck,
  Sun,
  Trash2,
  Unlock,
  Upload,
  UserPlus,
  Users,
} from 'lucide-react';
import { BrandLogo } from './BrandLogo';
import { api } from '../api/client';
import { Theme } from '../hooks/useTheme';
import {
  AdminUserItem,
  AuthPolicy,
  ClientSessionInfo,
  DeviceSessionItem,
  HealthInfo,
  PlaybackAnalyticsData,
  StorageBreakdown,
  TransferItem,
  UserRole,
  VideoItem,
  VpnStatus,
  WireguardStatus,
} from '../types';
import { formatBytes, formatDisplayTitle, formatEta, formatUptime } from '../utils/format';

interface AdminConsoleProps {
  theme: Theme;
  onToggleTheme: (e: React.MouseEvent<HTMLElement>) => void;
  onBackToCinema: () => void;
  onNotify: (msg: string, type?: 'info' | 'success' | 'error') => void;
  onRequestConfirm: (opts: { title: string; message: string; confirmLabel?: string }) => Promise<boolean>;
}

function formatBps(bps?: number | null): string {
  const v = Number(bps || 0);
  if (!Number.isFinite(v) || v <= 0) return '';
  if (v >= 1024 * 1024) return `${(v / (1024 * 1024)).toFixed(1)} MB/s`;
  if (v >= 1024) return `${Math.round(v / 1024)} KB/s`;
  return `${Math.round(v)} B/s`;
}

function formatShortTimestamp(iso?: string): string {
  if (!iso) return '--';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso).slice(0, 16);
  return d.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export const AdminConsole: React.FC<AdminConsoleProps> = ({
  theme,
  onToggleTheme,
  onBackToCinema,
  onNotify,
  onRequestConfirm,
}) => {
  const [health, setHealth] = useState<HealthInfo | null>(null);
  const [healthLoaded, setHealthLoaded] = useState(false);
  const [storage, setStorage] = useState<StorageBreakdown | null>(null);
  const [vpn, setVpn] = useState<VpnStatus | null>(null);
  const [wireguard, setWireguard] = useState<WireguardStatus | null>(null);
  const [transfers, setTransfers] = useState<TransferItem[]>([]);
  const [media, setMedia] = useState<VideoItem[]>([]);
  const [mediaTotal, setMediaTotal] = useState(0);
  const [sessions, setSessions] = useState<ClientSessionInfo[]>([]);
  const [deviceSessions, setDeviceSessions] = useState<DeviceSessionItem[]>([]);
  const [analytics, setAnalytics] = useState<PlaybackAnalyticsData | null>(null);
  const [users, setUsers] = useState<AdminUserItem[]>([]);
  const [authPolicy, setAuthPolicy] = useState<AuthPolicy>({ web_code_required: false });
  const [newUsername, setNewUsername] = useState('');
  const [newDisplayName, setNewDisplayName] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [newRole, setNewRole] = useState<UserRole>('member');
  const [creatingUser, setCreatingUser] = useState(false);
  const [resetTarget, setResetTarget] = useState<string | null>(null);
  const [resetPasswordVal, setResetPasswordVal] = useState('');

  const [mediaSearch, setMediaSearch] = useState('');
  const [ownerFilter, setOwnerFilter] = useState('');
  const [uploadingWg, setUploadingWg] = useState(false);
  const wgInputRef = useRef<HTMLInputElement>(null);

  const loadHealth = useCallback(async () => {
    try {
      setHealth(await api.getHealth());
    } catch {
      setHealth(null);
    } finally {
      setHealthLoaded(true);
    }
  }, []);

  const loadStorage = useCallback(async () => {
    try {
      setStorage(await api.getStorageBreakdown());
    } catch {
      // ignore
    }
  }, []);

  const loadVpn = useCallback(async (force = false) => {
    try {
      setVpn(await api.getVpnStatus(force));
    } catch {
      // ignore
    }
  }, []);

  const loadWireguard = useCallback(async () => {
    try {
      setWireguard(await api.getWireguardStatus());
    } catch {
      // ignore
    }
  }, []);

  const loadTransfers = useCallback(async () => {
    try {
      setTransfers(await api.getActiveTransfers());
    } catch {
      // ignore
    }
  }, []);

  const loadMedia = useCallback(async () => {
    try {
      const res = await api.listMedia({ page: 1, limit: 100 });
      setMedia(res.items || []);
      setMediaTotal(Number(res.total ?? (res.items ? res.items.length : 0)));
    } catch {
      // ignore
    }
  }, []);

  const loadSessions = useCallback(async () => {
    try {
      setSessions(await api.getClientSessions());
    } catch {
      // ignore
    }
  }, []);

  const loadAnalytics = useCallback(async () => {
    try {
      setAnalytics(await api.getAdminAnalytics());
    } catch {
      // ignore
    }
  }, []);

  const loadDeviceSessions = useCallback(async () => {
    try {
      setDeviceSessions(await api.getAdminDeviceSessions());
    } catch {
      // ignore
    }
  }, []);

  const loadUsers = useCallback(async () => {
    try {
      const res = await api.adminListUsers();
      setUsers(res.users || []);
      if (res.policy) setAuthPolicy(res.policy);
    } catch {
      // ignore
    }
  }, []);

  const refreshAll = useCallback(async () => {
    await Promise.all([
      loadHealth(),
      loadStorage(),
      loadVpn(true),
      loadWireguard(),
      loadTransfers(),
      loadMedia(),
      loadSessions(),
      loadAnalytics(),
      loadDeviceSessions(),
      loadUsers(),
    ]);
  }, [
    loadHealth,
    loadStorage,
    loadVpn,
    loadWireguard,
    loadTransfers,
    loadMedia,
    loadSessions,
    loadAnalytics,
    loadDeviceSessions,
    loadUsers,
  ]);

  useEffect(() => {
    loadHealth();
    loadStorage();
    loadVpn(false);
    loadWireguard();
    loadTransfers();
    loadMedia();
    loadSessions();
    loadAnalytics();
    loadDeviceSessions();
    loadUsers();

    const runIfVisible = (fn: () => void) => {
      if (!document.hidden) fn();
    };
    const hTimer = window.setInterval(() => runIfVisible(loadHealth), 5000);
    const vTimer = window.setInterval(() => runIfVisible(() => loadVpn(false)), 10000);
    const tTimer = window.setInterval(() => runIfVisible(loadTransfers), 2500);
    const aTimer = window.setInterval(() => runIfVisible(loadAnalytics), 8000);
    const onVisibility = () => {
      if (!document.hidden) {
        loadHealth();
        loadVpn(false);
        loadTransfers();
        loadAnalytics();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.clearInterval(hTimer);
      window.clearInterval(vTimer);
      window.clearInterval(tTimer);
      window.clearInterval(aTimer);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [
    loadHealth,
    loadStorage,
    loadVpn,
    loadWireguard,
    loadTransfers,
    loadMedia,
    loadSessions,
    loadAnalytics,
    loadDeviceSessions,
    loadUsers,
  ]);

  const distinctOwners = useMemo(() => {
    return Array.from(new Set(media.map((m) => (m.owner_username || 'system').trim()).filter(Boolean))).sort((a, b) =>
      a.localeCompare(b)
    );
  }, [media]);

  const filteredMedia = useMemo(() => {
    const q = mediaSearch.trim().toLowerCase();
    const ownerQ = ownerFilter.trim().toLowerCase();
    return media.filter((item) => {
      const owner = (item.owner_username || 'system').trim();
      if (ownerQ && owner.toLowerCase() !== ownerQ) return false;
      if (!q) return true;
      return (
        String(item.title || '').toLowerCase().includes(q) ||
        owner.toLowerCase().includes(q) ||
        String(item.source || '').toLowerCase().includes(q)
      );
    });
  }, [media, mediaSearch, ownerFilter]);

  const { activeTransfersList, finishedTransfersList } = useMemo(() => {
    const active: TransferItem[] = [];
    const finished: TransferItem[] = [];
    for (const t of transfers) {
      if (['DOWNLOADING', 'PROCESSING', 'PAUSED', 'UPLOADING', 'QUEUED'].includes(t.status)) {
        active.push(t);
      } else {
        finished.push(t);
      }
    }
    return { activeTransfersList: active, finishedTransfersList: finished };
  }, [transfers]);
  const activeTransferCount = activeTransfersList.length;

  const renderTransferCard = (t: TransferItem) => {
    const id = t.video_id || t.id || '';
    const pct = Math.min(100, Math.max(0, Number(t.percentage || 0)));
    const isTorrent =
      t.source === 'TORRENT' ||
      t.source === 'DISCOVER_VPN' ||
      t.source === 'STREMIO_VPN' ||
      t.seeds !== undefined ||
      t.leechers !== undefined;
    const seedsCount = Math.max(0, Number(t.seeds ?? 0));
    const leechersCount = Math.max(0, Number(t.leechers ?? Math.max(0, Number(t.peers ?? 0) - seedsCount)));
    const speedMb =
      Number(t.speed_mbs || 0) > 0 ? `${Number(t.speed_mbs).toFixed(2)} MB/s` : `${pct.toFixed(0)}%`;
    return (
      <div
        key={id}
        className={`p-3.5 rounded-xl bg-white/[0.04] border border-white/10 space-y-2 ${
          isTorrent ? (seedsCount > 0 ? 'dc-torrent-row-ok' : 'dc-torrent-row-dead') : ''
        }`}
      >
        <div className="flex items-center justify-between gap-2">
          <span className="font-semibold text-white truncate">{formatDisplayTitle(t.title || id)}</span>
          <div className="flex items-center gap-1.5 shrink-0">
            {isTorrent && (
              <>
                <span
                  title="Seeders"
                  className={`text-[10px] font-mono px-1.5 py-0.5 rounded font-semibold ${
                    seedsCount > 0 ? 'dc-torrent-seed' : 'dc-torrent-leech'
                  }`}
                >
                  ▲ {seedsCount}
                </span>
                <span
                  title="Leechers"
                  className="text-[10px] font-mono px-1.5 py-0.5 rounded font-semibold dc-torrent-leech"
                >
                  ▼ {leechersCount}
                </span>
              </>
            )}
            {t.owner_username && (
              <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-white/5 border border-white/15 text-neutral-200">
                @{t.owner_username}
              </span>
            )}
            <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-white/10 border border-white/15 text-white">
              {t.status}
            </span>
          </div>
        </div>
        <p className="text-[11px] text-neutral-300 truncate">{t.stage || t.status}</p>
        <div className="h-1.5 rounded-full bg-white/10 overflow-hidden">
          <div className="h-full bg-accent-fill transition-all" style={{ width: `${pct}%` }} />
        </div>
        <div className="flex items-center justify-between text-[10px] font-mono text-neutral-400">
          <span>{t.total_bytes ? `${formatBytes(t.downloaded_bytes)} / ${formatBytes(t.total_bytes)}` : ''}</span>
          <span className="text-white">{[speedMb, formatEta(t.eta_seconds)].filter(Boolean).join(' · ')}</span>
        </div>
      </div>
    );
  };

  const storageTotal = Number(storage?.total_bytes || 0) || 1;
  const videosPct = Math.min(100, (Number(storage?.videos_bytes || 0) / storageTotal) * 100);
  const metaPct = Math.min(100, (Number(storage?.metadata_bytes || 0) / storageTotal) * 100);
  const dbPct = Math.min(100, (Number(storage?.db_bytes || 0) / storageTotal) * 100);

  const cpuPct = Number(health?.system?.cpu_percent || 0);
  const ramPct = Number(health?.system?.ram_percent || 0);
  const diskTotal = Number(health?.storage?.total_bytes || 0);
  const diskFree = Number(health?.storage?.free_bytes || 0);
  const diskUsedPct = diskTotal > 0 ? ((diskTotal - diskFree) / diskTotal) * 100 : 0;

  return (
    <div className="min-h-screen flex flex-col">
      {/* Sticky Unified Header */}
      <header className="sticky top-0 z-40 border-b border-white/10 bg-[#09090b]/90 backdrop-blur-xl">
        <div className="max-w-7xl mx-auto px-3 sm:px-6 lg:px-8 py-2.5 sm:py-3 flex flex-nowrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <a
              href="/"
              onClick={(e) => {
                e.preventDefault();
                onBackToCinema();
              }}
              className="group flex items-center gap-2.5 focus:outline-none min-w-0"
            >
              <div className="w-8 h-8 sm:w-9 sm:h-9 rounded-xl bg-white/5 border border-white/15 flex items-center justify-center shadow-lg shrink-0">
                <BrandLogo className="w-5 h-5 sm:w-6 sm:h-6 text-white" />
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-1.5">
                  <span className="text-sm sm:text-base font-bold tracking-tight text-white truncate">
                    Cloud Cinema
                  </span>
                  <span className="text-[10px] font-semibold uppercase tracking-wider px-1.5 py-0.5 rounded-md bg-white/10 text-accent border border-white/15 font-mono shrink-0">
                    Admin
                  </span>
                </div>
                <p className="text-[11px] text-neutral-400 hidden sm:block">Server Telemetry, Users &amp; Operations</p>
              </div>
            </a>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <a
              href="/"
              onClick={(e) => {
                e.preventDefault();
                onBackToCinema();
              }}
              aria-label="Back to Cinema"
              className="inline-flex items-center gap-1.5 min-h-[38px] px-2.5 sm:px-3 py-1.5 rounded-xl text-xs font-semibold bg-white/5 hover:bg-white/10 text-neutral-200 border border-white/10 transition"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Cinema</span>
            </a>
            <button
              type="button"
              onClick={() => {
                refreshAll();
                onNotify('Server telemetry refreshed', 'info');
              }}
              aria-label="Refresh telemetry"
              className="inline-flex items-center gap-1.5 min-h-[38px] px-2.5 sm:px-3 py-1.5 rounded-xl text-xs font-medium bg-white/5 hover:bg-white/10 text-neutral-200 border border-white/10 transition"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Refresh</span>
            </button>
            <button
              type="button"
              onClick={onToggleTheme}
              aria-label="Toggle dark or light mode"
              className="inline-flex items-center gap-1.5 min-h-[38px] bg-white/5 hover:bg-white/10 border border-white/10 rounded-xl px-2.5 sm:px-3 py-1.5 text-xs text-neutral-200 transition"
            >
              {theme === 'dark' ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
              <span>{theme === 'dark' ? 'Light' : 'Dark'}</span>
            </button>
          </div>
        </div>
      </header>

      <main className="flex-1 max-w-7xl w-full mx-auto px-3 sm:px-6 lg:px-8 py-5 sm:py-6 space-y-5 sm:space-y-6">
        {/* Top KPI Cards */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5 sm:gap-4">
          <section className="dc-surface rounded-2xl bg-white/[0.03] border border-white/10 p-4 space-y-2.5">
            <div className="flex items-center justify-between text-[11px] font-mono text-neutral-400">
              <span>SERVICE &amp; DATABASE</span>
              <span className="px-1.5 py-0.5 rounded bg-white/5 border border-white/10 text-neutral-200">
                DB: {(health?.db_backend || 'ready').toUpperCase()}
              </span>
            </div>
            <div className="flex items-center gap-2">
              <span
                className={`w-2.5 h-2.5 rounded-full shrink-0 ${
                  !healthLoaded
                    ? 'border border-neutral-500 animate-pulse'
                    : health
                    ? 'bg-accent-fill animate-pulse'
                    : 'border border-neutral-400'
                }`}
              />
              <span className="text-xl font-bold text-white">
                {!healthLoaded ? 'Loading...' : health ? 'Online' : 'Offline'}
              </span>
            </div>
            <div className="flex items-center justify-between text-[11px] font-mono text-neutral-400 pt-1 border-t border-white/10">
              <span>Uptime: {healthLoaded ? formatUptime(health?.uptime_seconds) : '—'}</span>
              <span>{healthLoaded ? `${Number(health?.media_count || 0)} media` : '—'}</span>
            </div>
            <p className="text-[10px] font-mono text-neutral-500 truncate">
              v{health?.build?.version || health?.version || '2.1.0'}
              {health?.build?.git_commit ? ` · ${health.build.git_commit}` : ''}
            </p>
          </section>

          <section className="dc-surface rounded-2xl bg-white/[0.03] border border-white/10 p-4 space-y-2.5">
            <div className="flex items-center justify-between text-[11px] font-mono text-neutral-400">
              <span>CPU LOAD</span>
              <Cpu className="w-4 h-4 text-neutral-400" />
            </div>
            <p className="text-2xl font-bold font-mono text-white">
              {healthLoaded ? `${cpuPct.toFixed(1)}%` : '—'}
            </p>
            <div className="h-1.5 rounded-full bg-white/10 overflow-hidden">
              <div className="h-full bg-accent-fill transition-all duration-300" style={{ width: `${Math.min(100, cpuPct)}%` }} />
            </div>
            <p className="text-[11px] font-mono text-neutral-400 truncate">
              Worker threads: {health?.system?.budget?.cpu_threads ?? health?.system?.budget?.processing_cpu_threads ?? '--'}
            </p>
          </section>

          <section className="dc-surface rounded-2xl bg-white/[0.03] border border-white/10 p-4 space-y-2.5">
            <div className="flex items-center justify-between text-[11px] font-mono text-neutral-400">
              <span>MEMORY (RAM)</span>
              <MemoryStick className="w-4 h-4 text-neutral-400" />
            </div>
            <p className="text-2xl font-bold font-mono text-white">
              {healthLoaded ? `${health?.system?.ram_used_gb || 0} / ${health?.system?.ram_total_gb || 0} GB` : '—'}
            </p>
            <div className="h-1.5 rounded-full bg-white/10 overflow-hidden">
              <div className="h-full bg-accent-fill transition-all duration-300" style={{ width: `${Math.min(100, ramPct)}%` }} />
            </div>
            <p className="text-[11px] font-mono text-neutral-400 truncate">
              Cap: {health?.system?.budget?.ram_limit_gb ?? health?.system?.budget?.processing_ram_limit_gb ?? '--'} GB
            </p>
          </section>

          <section className="dc-surface rounded-2xl bg-white/[0.03] border border-white/10 p-4 space-y-2.5">
            <div className="flex items-center justify-between text-[11px] font-mono text-neutral-400">
              <span>STORAGE DISK</span>
              <HardDrive className="w-4 h-4 text-neutral-400" />
            </div>
            <p className="text-2xl font-bold font-mono text-white">
              {healthLoaded ? `${formatBytes(diskFree)} free` : '—'}
            </p>
            <div className="h-1.5 rounded-full bg-white/10 overflow-hidden">
              <div
                className="h-full bg-accent-fill transition-all duration-300"
                style={{ width: `${Math.min(100, Math.max(0, diskUsedPct))}%` }}
              />
            </div>
            <p className="text-[11px] font-mono text-neutral-400 truncate">{health?.storage_path || '--'}</p>
          </section>
        </div>

        {/* VPN & Storage Grid */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          <section id="vpn" className="dc-surface rounded-2xl bg-white/[0.03] border border-white/10 p-4 sm:p-5 space-y-4">
            <div className="flex items-center justify-between gap-2 pb-3 border-b border-white/10">
              <div className="flex items-center gap-2 min-w-0">
                <Shield className="w-4 h-4 text-accent shrink-0" />
                <h2 className="text-sm font-bold text-white truncate">WireGuard VPN &amp; Engine</h2>
              </div>
              <button
                type="button"
                onClick={() => loadVpn(true)}
                className="px-2.5 py-1 rounded-lg bg-white/10 hover:bg-white/15 text-[11px] font-mono text-white border border-white/10 transition"
              >
                Refresh
              </button>
            </div>

            <div className="p-3.5 rounded-xl bg-white/[0.03] border border-white/10 space-y-3">
              <div className="flex items-center gap-2 min-w-0">
                <span
                  className={`w-2.5 h-2.5 rounded-full shrink-0 ${
                    vpn?.connected ? 'bg-accent-fill' : 'border border-neutral-400'
                  }`}
                />
                <p className="text-xs font-semibold text-white truncate">
                  {vpn?.connected ? `VPN Connected (${formatUptime(vpn.connected_seconds)})` : 'VPN: Disconnected'}
                </p>
              </div>
              <div className="grid grid-cols-2 gap-3 pt-2.5 border-t border-white/10 text-xs">
                <div>
                  <p className="text-[10px] font-mono uppercase text-neutral-500">Provider</p>
                  <p className="font-mono text-white truncate">{vpn?.vpn_name || '--'}</p>
                </div>
                <div>
                  <p className="text-[10px] font-mono uppercase text-neutral-500">Location</p>
                  <p className="font-mono text-white truncate">
                    {[vpn?.city, vpn?.country].filter(Boolean).join(', ') || '--'}
                  </p>
                </div>
                <div>
                  <p className="text-[10px] font-mono uppercase text-neutral-500">Public IP</p>
                  <p className="font-mono text-neutral-200 truncate">{vpn?.ip || '--'}</p>
                </div>
                <div>
                  <p className="text-[10px] font-mono uppercase text-neutral-500">Engine</p>
                  <p className="font-mono text-neutral-200 truncate">
                    {vpn?.engines?.torrent_engine ? 'Ready' : 'Offline'}
                  </p>
                </div>
              </div>

              <div className="pt-2.5 border-t border-white/10 space-y-1.5">
                <div className="flex items-center justify-between gap-2 text-[10px] font-mono uppercase text-neutral-500">
                  <span>VPN Data Used</span>
                  <span className="truncate">
                    {vpn?.traffic?.interface ? `${vpn.traffic.interface} · ` : ''}
                    {vpn?.traffic?.session_total_bytes &&
                    vpn.traffic.session_total_bytes !== vpn.traffic.total_bytes
                      ? `Session ${formatBytes(vpn.traffic.session_total_bytes)}`
                      : vpn?.traffic?.source === 'stored'
                      ? 'Saved Total'
                      : 'Lifetime'}
                  </span>
                </div>
                <div className="grid grid-cols-3 gap-2.5 text-xs">
                  <div className="px-2.5 py-2 rounded-lg bg-white/[0.03] border border-white/10">
                    <p className="text-[10px] font-mono uppercase text-neutral-500">Total</p>
                    <p className="font-mono font-semibold text-white truncate">
                      {formatBytes(vpn?.traffic?.total_bytes)}
                    </p>
                  </div>
                  <div className="px-2.5 py-2 rounded-lg bg-emerald-500/10 border border-emerald-400/20">
                    <p className="text-[10px] font-mono uppercase text-emerald-300/80">In (↓)</p>
                    <p className="font-mono font-semibold text-emerald-200 truncate">
                      {formatBytes(vpn?.traffic?.rx_bytes)}
                    </p>
                    {Number(vpn?.traffic?.rx_rate_bps || 0) > 0 && (
                      <p className="text-[10px] font-mono text-emerald-300/80 truncate">
                        {formatBps(vpn?.traffic?.rx_rate_bps)}
                      </p>
                    )}
                  </div>
                  <div className="px-2.5 py-2 rounded-lg bg-sky-500/10 border border-sky-400/20">
                    <p className="text-[10px] font-mono uppercase text-sky-300/80">Out (↑)</p>
                    <p className="font-mono font-semibold text-sky-200 truncate">
                      {formatBytes(vpn?.traffic?.tx_bytes)}
                    </p>
                    {Number(vpn?.traffic?.tx_rate_bps || 0) > 0 && (
                      <p className="text-[10px] font-mono text-sky-300/80 truncate">
                        {formatBps(vpn?.traffic?.tx_rate_bps)}
                      </p>
                    )}
                  </div>
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 p-3 rounded-xl bg-white/[0.03] border border-white/10">
              <div className="min-w-0 flex-1">
                <p className="text-xs font-medium text-neutral-200">WireGuard Config (wg0.conf)</p>
                <p className="text-[11px] font-mono text-neutral-400 truncate">
                  {wireguard?.configured
                    ? `Configured (${wireguard.original_endpoint || wireguard.endpoint || wireguard.vpn_name || 'active'})`
                    : wireguard?.message || 'Not uploaded'}
                </p>
              </div>
              <input
                ref={wgInputRef}
                type="file"
                accept=".conf,.wireguard,.txt"
                className="hidden"
                onChange={async (e) => {
                  const file = e.target.files?.[0];
                  if (!file) return;
                  setUploadingWg(true);
                  try {
                    const res = await api.uploadWireguardConfig(file);
                    onNotify(res.message || 'WireGuard config uploaded', 'success');
                    await Promise.all([loadWireguard(), loadVpn(true)]);
                  } catch (err: unknown) {
                    onNotify(err instanceof Error ? err.message : 'WireGuard upload failed', 'error');
                  } finally {
                    setUploadingWg(false);
                    e.target.value = '';
                  }
                }}
              />
              <button
                type="button"
                disabled={uploadingWg}
                onClick={() => wgInputRef.current?.click()}
                className="btn-accent inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold transition disabled:opacity-60"
              >
                <Upload className="w-3.5 h-3.5" />
                <span>{uploadingWg ? 'Uploading...' : 'Upload .conf'}</span>
              </button>
            </div>
          </section>

          <section className="dc-surface rounded-2xl bg-white/[0.03] border border-white/10 p-4 sm:p-5 space-y-4 flex flex-col justify-between">
            <div className="space-y-4">
              <div className="flex items-center justify-between gap-2 pb-3 border-b border-white/10">
                <div className="flex items-center gap-2">
                  <Database className="w-4 h-4 text-accent" />
                  <h2 className="text-sm font-bold text-white">Storage Analytics &amp; Cache</h2>
                </div>
                <button
                  type="button"
                  onClick={loadStorage}
                  className="px-2.5 py-1 rounded-lg bg-white/10 hover:bg-white/15 text-[11px] font-mono text-white border border-white/10 transition"
                >
                  Refresh
                </button>
              </div>

              <div className="h-3 rounded-full bg-white/10 overflow-hidden flex">
                <div className="h-full bg-accent-fill transition-all duration-300" style={{ width: `${videosPct}%` }} />
                <div className="h-full bg-neutral-400 transition-all duration-300" style={{ width: `${metaPct}%` }} />
                <div className="h-full bg-neutral-600 transition-all duration-300" style={{ width: `${dbPct}%` }} />
              </div>

              <div className="space-y-1.5 text-xs font-mono text-neutral-300">
                <div className="flex justify-between">
                  <span>Videos ({Number(storage?.video_count || 0)} files)</span>
                  <span>{formatBytes(storage?.videos_bytes)}</span>
                </div>
                <div className="flex justify-between">
                  <span>Posters, Audio &amp; Sprites</span>
                  <span>{formatBytes(storage?.metadata_bytes)}</span>
                </div>
                <div className="flex justify-between">
                  <span>Database &amp; Index</span>
                  <span>{formatBytes(storage?.db_bytes)}</span>
                </div>
              </div>
            </div>

            <div className="pt-3 border-t border-white/10 flex flex-wrap items-center justify-between gap-2">
              <button
                type="button"
                onClick={async () => {
                  try {
                    const res = await api.scanLocal();
                    onNotify(`Scan complete (${res.added ?? res.added_count ?? 0} new)`, 'success');
                    await refreshAll();
                  } catch (err: unknown) {
                    onNotify(err instanceof Error ? err.message : 'Local scan failed', 'error');
                  }
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-medium bg-white/10 hover:bg-white/15 text-white border border-white/15 transition"
              >
                <FolderSearch className="w-3.5 h-3.5" />
                <span>Scan Local Storage</span>
              </button>
              <button
                type="button"
                onClick={async () => {
                  try {
                    const res = await api.deduplicateLibrary();
                    onNotify(
                      res.removed_count > 0
                        ? `Removed ${res.removed_count} duplicate item(s)`
                        : 'No duplicate items found',
                      'success'
                    );
                    await refreshAll();
                  } catch (err: unknown) {
                    onNotify(err instanceof Error ? err.message : 'Deduplication failed', 'error');
                  }
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold bg-white/10 hover:bg-white/20 text-white border border-white/15 transition"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Remove Duplicates</span>
              </button>
              <button
                type="button"
                onClick={async () => {
                  const ok = await onRequestConfirm({
                    title: 'Clear Cloud Cache',
                    message: 'Clear locally cached Google Drive files? Catalog records and progress remain intact.',
                    confirmLabel: 'Clear Cache',
                  });
                  if (!ok) return;
                  try {
                    const res = await api.clearCloudCache();
                    onNotify(`Cleared ${res.cleared_count} cached files (${formatBytes(res.freed_bytes)} freed)`, 'success');
                    await refreshAll();
                  } catch (err: unknown) {
                    onNotify(err instanceof Error ? err.message : 'Clear cache failed', 'error');
                  }
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold bg-white/10 hover:bg-white/20 text-white border border-white/15 transition"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Clear Cloud Cache</span>
              </button>
              <button
                type="button"
                onClick={async () => {
                  const ok = await onRequestConfirm({
                    title: 'Clear Cloud Catalog',
                    message: 'Remove all cloud-only Google Drive catalog entries from the library? All local downloaded videos on disk stay safe.',
                    confirmLabel: 'Clear Cloud Catalog',
                  });
                  if (!ok) return;
                  try {
                    const res = await api.purgeDisconnectedCloudVideos(true);
                    onNotify(`Removed ${res.removed_count} cloud-only catalog entries`, 'success');
                    await refreshAll();
                  } catch (err: unknown) {
                    onNotify(err instanceof Error ? err.message : 'Clear cloud catalog failed', 'error');
                  }
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold bg-white/10 hover:bg-white/20 text-white border border-white/15 transition"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Clear Cloud Catalog</span>
              </button>
            </div>
          </section>
        </div>

        {/* Playback Health & Per-User Storage Quotas */}
        {analytics && (
          <section className="dc-surface rounded-2xl bg-white/[0.03] border border-white/10 p-4 sm:p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-white/10">
              <div className="flex items-center gap-2">
                <Activity className="w-4 h-4 text-accent" />
                <h2 className="text-sm font-bold text-white">Playback Health &amp; User Storage Quotas</h2>
              </div>
              <button
                type="button"
                onClick={loadAnalytics}
                className="px-3 py-1 rounded-lg bg-white/10 hover:bg-white/15 text-[11px] font-mono text-white border border-white/10 transition"
              >
                Refresh
              </button>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2.5 text-xs">
              <div className="p-3 rounded-xl bg-white/[0.04] border border-white/10">
                <p className="text-[10px] uppercase tracking-wider text-neutral-400">Avg Startup</p>
                <p className="text-sm font-bold text-white font-mono mt-0.5">{analytics.avg_startup_ms} ms</p>
              </div>
              <div className="p-3 rounded-xl bg-white/[0.04] border border-white/10">
                <p className="text-[10px] uppercase tracking-wider text-neutral-400">P95 Startup</p>
                <p className="text-sm font-bold text-white font-mono mt-0.5">{analytics.p95_startup_ms} ms</p>
              </div>
              <div className="p-3 rounded-xl bg-white/[0.04] border border-white/10">
                <p className="text-[10px] uppercase tracking-wider text-neutral-400">Total Plays</p>
                <p className="text-sm font-bold text-white font-mono mt-0.5">{analytics.total_plays}</p>
              </div>
              <div className="p-3 rounded-xl bg-white/[0.04] border border-white/10">
                <p className="text-[10px] uppercase tracking-wider text-neutral-400">Rebuffers</p>
                <p className="text-sm font-bold text-white font-mono mt-0.5">{analytics.total_rebuffers}</p>
              </div>
              <div className="p-3 rounded-xl bg-white/[0.04] border border-white/10">
                <p className="text-[10px] uppercase tracking-wider text-neutral-400">Errors</p>
                <p className="text-sm font-bold text-white font-mono mt-0.5">{analytics.total_errors}</p>
              </div>
              <div className="p-3 rounded-xl bg-white/[0.04] border border-white/10">
                <p className="text-[10px] uppercase tracking-wider text-neutral-400">Active Streams</p>
                <p className="text-sm font-bold text-white font-mono mt-0.5">{analytics.active_hls_streams}</p>
              </div>
              <div className="p-3 rounded-xl bg-white/[0.04] border border-white/10">
                <p className="text-[10px] uppercase tracking-wider text-neutral-400">Bandwidth</p>
                <p className="text-sm font-bold text-white font-mono mt-0.5">
                  {Number(analytics.bandwidth_mbs || 0).toFixed(2)} MB/s
                </p>
              </div>
            </div>

            {analytics.user_storage.length > 0 && (
              <div className="space-y-2 pt-2">
                <p className="text-[11px] font-bold uppercase tracking-wider text-neutral-400">
                  Per-User Storage Quotas
                </p>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                  {analytics.user_storage.map((u) => {
                    const quota = Math.max(1, Number(u.quota_bytes || 1));
                    const used = Number(u.total_bytes || 0);
                    const pct = Math.min(100, (used / quota) * 100);
                    return (
                      <div
                        key={u.username}
                        className="p-3 rounded-xl bg-white/[0.04] border border-white/10 space-y-1.5 text-xs"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold text-white">@{u.username}</span>
                          <span className="font-mono text-[11px] text-neutral-300">
                            {formatBytes(used)} / {formatBytes(quota)} ({u.video_count} titles)
                          </span>
                        </div>
                        <div className="h-1.5 w-full rounded-full bg-white/10 overflow-hidden">
                          <div
                            className="h-full rounded-full bg-white transition-all"
                            style={{ width: `${Math.max(pct, used > 0 ? 3 : 0)}%` }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </section>
        )}

        {/* Active Transfers Across All Users */}
        <section className="dc-surface rounded-2xl bg-white/[0.03] border border-white/10 p-4 sm:p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-white/10">
            <div className="flex items-center gap-2">
              <Activity className="w-4 h-4 text-accent" />
              <h2 className="text-sm font-bold text-white">Active Transfers (All Users)</h2>
              <span className="px-2 py-0.5 rounded-full bg-white/10 border border-white/15 text-[10px] font-mono text-white">
                {activeTransferCount}
              </span>
            </div>
            <button
              type="button"
              onClick={async () => {
                await api.clearFinishedTransfers().catch(() => {});
                loadTransfers();
              }}
              className="px-3 py-1 rounded-lg bg-white/10 hover:bg-white/15 text-[11px] font-mono text-neutral-200 border border-white/10 transition"
            >
              Clear Finished
            </button>
          </div>

          {transfers.length === 0 ? (
            <p className="text-xs text-neutral-400 font-mono">No active or recent server transfers.</p>
          ) : (
            <div className="space-y-4">
              {activeTransfersList.length === 0 ? (
                <p className="text-xs text-neutral-400 font-mono">No active downloads in progress.</p>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                  {activeTransfersList.map((t) => renderTransferCard(t))}
                </div>
              )}

              {finishedTransfersList.length > 0 && (
                <div className="space-y-2 pt-2 border-t border-white/10">
                  <p className="text-[10px] font-mono uppercase tracking-wider text-neutral-400">
                    Recent Completed ({finishedTransfersList.length})
                  </p>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                    {finishedTransfersList.map((t) => renderTransferCard(t))}
                  </div>
                </div>
              )}
            </div>
          )}
        </section>

        {/* All User Media Library */}
        <section className="dc-surface rounded-2xl bg-white/[0.03] border border-white/10 p-4 sm:p-5 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-white/10">
            <div className="flex items-center gap-2 min-w-0">
              <Film className="w-4 h-4 text-accent shrink-0" />
              <h2 className="text-sm font-bold text-white truncate">All Media Library (All Users)</h2>
              <span className="px-2 py-0.5 rounded-full bg-white/10 border border-white/15 text-[10px] font-mono text-white shrink-0">
                {mediaSearch || ownerFilter ? filteredMedia.length : mediaTotal || media.length}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <input
                type="text"
                value={mediaSearch}
                onChange={(e) => setMediaSearch(e.target.value)}
                placeholder="Filter movies or users..."
                className="flex-1 sm:w-52 px-3 py-1.5 rounded-lg bg-white/5 border border-white/10 text-xs text-white placeholder-neutral-500 focus:outline-none focus:border-white/40"
              />
              <select
                aria-label="Filter library by user"
                value={ownerFilter}
                onChange={(e) => setOwnerFilter(e.target.value)}
                className="py-1.5 px-2.5 leading-normal rounded-lg bg-white/5 border border-white/10 text-xs text-neutral-200 focus:outline-none"
              >
                <option value="">All Users ({mediaTotal || media.length})</option>
                {distinctOwners.map((owner) => (
                  <option key={owner} value={owner}>
                    @{owner}
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={loadMedia}
                className="px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/15 text-[11px] font-mono text-white border border-white/10 transition"
              >
                Refresh
              </button>
            </div>
          </div>

          {filteredMedia.length === 0 ? (
            <p className="text-xs text-neutral-400 font-mono">No matching user media found.</p>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
              {filteredMedia.map((m) => {
                const owner = (m.owner_username || 'system').trim();
                const statusLabel =
                  m.status === 'REMOTE_ONLY'
                    ? 'CLOUD'
                    : m.status === 'LOCAL_READY' || m.status === 'READY'
                    ? 'LOCAL'
                    : m.status || 'MEDIA';
                return (
                  <div
                    key={m.video_id}
                    className="p-3.5 rounded-xl bg-white/[0.04] border border-white/10 flex items-start justify-between gap-2 min-w-0"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="font-semibold text-white truncate" title={m.title}>
                        {formatDisplayTitle(m.title)}
                      </p>
                      <div className="flex flex-wrap items-center gap-1.5 mt-1 text-[10px] font-mono text-neutral-300">
                        <span className="px-1.5 py-0.5 rounded bg-white/10 border border-white/20 text-white">
                          @{owner}
                        </span>
                        <span className="px-1.5 py-0.5 rounded bg-white/5 border border-white/15">{statusLabel}</span>
                        <span>{formatBytes(m.file_size_bytes)}</span>
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={async () => {
                          let url = api.getDeviceDownloadUrl(m.video_id);
                          try {
                            const signed = await api.getSignedMediaUrls(m.video_id);
                            if (signed.download_url) url = signed.download_url;
                          } catch {
                            // fallback to session cookie URL
                          }
                          const a = document.createElement('a');
                          a.href = url;
                          a.download = '';
                          a.rel = 'noopener';
                          document.body.appendChild(a);
                          a.click();
                          document.body.removeChild(a);
                        }}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[10px] font-mono bg-white/10 hover:bg-white/20 text-white border border-white/15 transition"
                      >
                        <Download className="w-3 h-3" />
                        <span>Download</span>
                      </button>
                      <button
                        type="button"
                        onClick={async () => {
                          const ok = await onRequestConfirm({
                            title: 'Delete Media',
                            message: `Remove "${formatDisplayTitle(m.title)}" from the server library?`,
                            confirmLabel: 'Delete',
                          });
                          if (!ok) return;
                          try {
                            await api.deleteMedia(m.video_id);
                            onNotify('Media deleted', 'success');
                            await refreshAll();
                          } catch (err: unknown) {
                            onNotify(err instanceof Error ? err.message : 'Delete failed', 'error');
                          }
                        }}
                        className="px-2.5 py-1 rounded-lg text-[10px] font-mono bg-white/5 hover:bg-white/15 text-neutral-300 hover:text-white border border-white/15 transition"
                      >
                        Delete
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* Users, Roles & Website App-Code Gate */}
        <section className="dc-surface rounded-2xl bg-white/[0.03] border border-white/10 p-4 sm:p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-white/10">
            <div className="flex items-center gap-2">
              <Users className="w-4 h-4 text-accent" />
              <h2 className="text-sm font-bold text-white">Users &amp; Roles</h2>
              <span className="font-mono text-[11px] text-neutral-400">({users.length})</span>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={async () => {
                  const next = !authPolicy.web_code_required;
                  try {
                    const saved = await api.adminUpdateAuthPolicy({ web_code_required: next });
                    setAuthPolicy(saved);
                    onNotify(
                      saved.web_code_required
                        ? 'Website App-Code Gate enabled (code required on open)'
                        : 'Website App-Code Gate disabled',
                      'success'
                    );
                  } catch (err: unknown) {
                    onNotify(err instanceof Error ? err.message : 'Failed to update policy', 'error');
                  }
                }}
                className={`px-3 py-1.5 rounded-lg text-[11px] font-mono border flex items-center gap-1.5 transition ${
                  authPolicy.web_code_required
                    ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                    : 'bg-white/5 border-white/15 text-neutral-300 hover:bg-white/10'
                }`}
              >
                {authPolicy.web_code_required ? (
                  <Lock className="w-3.5 h-3.5" />
                ) : (
                  <Unlock className="w-3.5 h-3.5" />
                )}
                Website Code Gate: {authPolicy.web_code_required ? 'ON' : 'OFF'}
              </button>
              <button
                type="button"
                onClick={loadUsers}
                className="px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/15 text-[11px] font-mono text-white border border-white/10 transition"
              >
                Refresh
              </button>
            </div>
          </div>

          {/* Add User Form */}
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (!newUsername.trim() || !newPassword) return;
              setCreatingUser(true);
              try {
                await api.adminCreateUser({
                  username: newUsername.trim().toLowerCase(),
                  display_name: newDisplayName.trim() || undefined,
                  password: newPassword,
                  role: newRole,
                });
                setNewUsername('');
                setNewDisplayName('');
                setNewPassword('');
                setNewRole('member');
                onNotify('User account created', 'success');
                loadUsers();
              } catch (err: unknown) {
                onNotify(err instanceof Error ? err.message : 'Failed to create user', 'error');
              } finally {
                setCreatingUser(false);
              }
            }}
            className="grid grid-cols-1 sm:grid-cols-5 gap-2 p-3 rounded-xl bg-black/25 border border-white/10"
          >
            <input
              type="text"
              required
              minLength={3}
              maxLength={32}
              value={newUsername}
              onChange={(e) => setNewUsername(e.target.value)}
              placeholder="Username (e.g. alex)"
              className="px-3 py-1.5 rounded-lg bg-black/40 border border-white/15 text-xs text-white placeholder-neutral-500 focus:outline-none focus:border-white/40"
            />
            <input
              type="text"
              maxLength={64}
              value={newDisplayName}
              onChange={(e) => setNewDisplayName(e.target.value)}
              placeholder="Display name (optional)"
              className="px-3 py-1.5 rounded-lg bg-black/40 border border-white/15 text-xs text-white placeholder-neutral-500 focus:outline-none focus:border-white/40"
            />
            <input
              type="password"
              required
              minLength={6}
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              placeholder="Password (min 6 chars)"
              className="px-3 py-1.5 rounded-lg bg-black/40 border border-white/15 text-xs text-white placeholder-neutral-500 focus:outline-none focus:border-white/40"
            />
            <select
              value={newRole}
              onChange={(e) => setNewRole(e.target.value)}
              className="px-2.5 py-1.5 rounded-lg bg-black/40 border border-white/15 text-xs font-mono text-white focus:outline-none"
            >
              <option value="admin" className="bg-zinc-900">
                admin (Full + Admin)
              </option>
              <option value="member" className="bg-zinc-900">
                member (Stream &amp; Upload)
              </option>
              <option value="viewer" className="bg-zinc-900">
                viewer (Read-Only)
              </option>
            </select>
            <button
              type="submit"
              disabled={creatingUser}
              className="btn-accent px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 disabled:opacity-50"
            >
              <UserPlus className="w-3.5 h-3.5" />
              {creatingUser ? 'Adding...' : 'Add User'}
            </button>
          </form>

          {users.length === 0 ? (
            <p className="text-xs text-neutral-400 font-mono">No user accounts found.</p>
          ) : (
            <div className="space-y-2">
              {users.map((u) => (
                <div
                  key={u.username}
                  className="p-3 rounded-xl bg-white/[0.04] border border-white/10 space-y-2"
                >
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-xs font-bold text-white">
                          {u.display_name || u.username}
                        </span>
                        <span className="font-mono text-[11px] text-neutral-400">@{u.username}</span>
                        <span
                          className={`px-2 py-0.5 rounded-md font-mono text-[10px] border ${
                            u.role === 'admin'
                              ? 'bg-white/15 border-white/30 text-white'
                              : u.role === 'viewer'
                              ? 'bg-white/5 border-white/10 text-neutral-400'
                              : 'bg-white/10 border-white/20 text-neutral-200'
                          }`}
                        >
                          {u.role}
                        </span>
                        {u.disabled && (
                          <span className="px-2 py-0.5 rounded-md font-mono text-[10px] bg-red-500/15 border border-red-500/40 text-red-300">
                            disabled
                          </span>
                        )}
                      </div>
                      <p className="font-mono text-[10px] text-neutral-400 mt-0.5">
                        Videos: {Number(u.video_count || 0)} · Created: {formatShortTimestamp(u.created_at)}
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <select
                        value={u.role === 'user' ? 'member' : u.role}
                        aria-label={`Role for ${u.username}`}
                        onChange={async (e) => {
                          const nextRole = e.target.value;
                          try {
                            await api.adminUpdateUser(u.username, { role: nextRole });
                            onNotify(`Updated ${u.username} role to ${nextRole}`, 'success');
                            loadUsers();
                          } catch (err: unknown) {
                            onNotify(err instanceof Error ? err.message : 'Role update failed', 'error');
                          }
                        }}
                        className="px-2 py-1 rounded-lg bg-black/40 border border-white/15 text-[11px] font-mono text-white"
                      >
                        <option value="admin" className="bg-zinc-900">
                          admin
                        </option>
                        <option value="member" className="bg-zinc-900">
                          member
                        </option>
                        <option value="viewer" className="bg-zinc-900">
                          viewer
                        </option>
                      </select>

                      <button
                        type="button"
                        onClick={() => {
                          setResetTarget(resetTarget === u.username ? null : u.username);
                          setResetPasswordVal('');
                        }}
                        className="px-2.5 py-1 rounded-lg text-[10px] font-mono bg-white/5 hover:bg-white/15 text-neutral-200 border border-white/15 flex items-center gap-1 transition"
                      >
                        <KeyRound className="w-3 h-3" />
                        Password
                      </button>

                      <button
                        type="button"
                        onClick={async () => {
                          try {
                            await api.adminUpdateUser(u.username, { disabled: !u.disabled });
                            onNotify(
                              u.disabled ? `Re-enabled ${u.username}` : `Disabled ${u.username}`,
                              'success'
                            );
                            loadUsers();
                          } catch (err: unknown) {
                            onNotify(err instanceof Error ? err.message : 'Status update failed', 'error');
                          }
                        }}
                        className="px-2.5 py-1 rounded-lg text-[10px] font-mono bg-white/5 hover:bg-white/15 text-neutral-200 border border-white/15 flex items-center gap-1 transition"
                      >
                        <ShieldCheck className="w-3 h-3" />
                        {u.disabled ? 'Enable' : 'Disable'}
                      </button>

                      <button
                        type="button"
                        onClick={async () => {
                          const ok = await onRequestConfirm({
                            title: 'Remove User',
                            message: `Permanently delete user "@${u.username}"? They will no longer be able to log into the app or website.`,
                            confirmLabel: 'Remove User',
                          });
                          if (!ok) return;
                          try {
                            await api.adminDeleteUser(u.username);
                            onNotify(`Removed user @${u.username}`, 'success');
                            loadUsers();
                          } catch (err: unknown) {
                            onNotify(err instanceof Error ? err.message : 'Delete failed', 'error');
                          }
                        }}
                        className="px-2.5 py-1 rounded-lg text-[10px] font-mono bg-white/5 hover:bg-red-500/20 text-neutral-300 hover:text-red-200 border border-white/15 transition"
                      >
                        Remove
                      </button>
                    </div>
                  </div>

                  {resetTarget === u.username && (
                    <form
                      onSubmit={async (e) => {
                        e.preventDefault();
                        if (resetPasswordVal.length < 6) return;
                        try {
                          await api.adminUpdateUser(u.username, { password: resetPasswordVal });
                          onNotify(`Password updated for @${u.username}`, 'success');
                          setResetTarget(null);
                          setResetPasswordVal('');
                        } catch (err: unknown) {
                          onNotify(err instanceof Error ? err.message : 'Password update failed', 'error');
                        }
                      }}
                      className="flex flex-wrap items-center gap-2 pt-2 border-t border-white/10"
                    >
                      <input
                        type="password"
                        required
                        minLength={6}
                        value={resetPasswordVal}
                        onChange={(e) => setResetPasswordVal(e.target.value)}
                        placeholder={`New password for @${u.username} (min 6 chars)`}
                        className="flex-1 min-w-[200px] px-3 py-1.5 rounded-lg bg-black/40 border border-white/15 text-xs text-white placeholder-neutral-500 focus:outline-none"
                      />
                      <button
                        type="submit"
                        className="btn-accent px-3 py-1.5 rounded-lg text-xs font-semibold"
                      >
                        Save Password
                      </button>
                    </form>
                  )}
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Active Authenticated Devices */}
        <section className="dc-surface rounded-2xl bg-white/[0.03] border border-white/10 p-4 sm:p-5 space-y-4">
          <div className="flex items-center justify-between gap-2 pb-3 border-b border-white/10">
            <div className="flex items-center gap-2">
              <MonitorSmartphone className="w-4 h-4 text-accent" />
              <h2 className="text-sm font-bold text-white">Active Authenticated Devices</h2>
              <span className="px-2 py-0.5 rounded-full bg-white/10 border border-white/15 text-[10px] font-mono text-white">
                {deviceSessions.length}
              </span>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={async () => {
                  try {
                    const res = await api.cleanupAdminDeviceSessions();
                    onNotify(
                      res.removed_duplicates > 0
                        ? `Merged ${res.removed_duplicates} duplicate device session(s)`
                        : 'No duplicate device sessions found',
                      'success'
                    );
                    loadDeviceSessions();
                  } catch (err: unknown) {
                    onNotify(err instanceof Error ? err.message : 'Device cleanup failed', 'error');
                  }
                }}
                className="px-3 py-1 rounded-lg bg-white/10 hover:bg-white/15 text-[11px] font-mono text-white border border-white/10 transition"
              >
                Merge Duplicates
              </button>
              <button
                type="button"
                onClick={loadDeviceSessions}
                className="px-3 py-1 rounded-lg bg-white/10 hover:bg-white/15 text-[11px] font-mono text-white border border-white/10 transition"
              >
                Refresh
              </button>
            </div>
          </div>

          {deviceSessions.length === 0 ? (
            <p className="text-xs text-neutral-400 font-mono">No active authenticated devices recorded yet.</p>
          ) : (
            <div className="space-y-2.5 text-xs text-neutral-200">
              {deviceSessions.map((d) => (
                <div
                  key={d.session_id}
                  className="p-3.5 rounded-xl bg-white/[0.04] border border-white/10 flex flex-wrap items-center justify-between gap-3"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-bold text-white">{d.device_label}</span>
                      <span className="px-2 py-0.5 rounded-full bg-white/10 border border-white/15 text-[10px] font-mono text-neutral-200">
                        @{d.username}
                      </span>
                      {d.is_current && (
                        <span className="px-2 py-0.5 rounded-full bg-emerald-500/15 border border-emerald-400/30 text-[10px] font-semibold text-emerald-200">
                          Current Session
                        </span>
                      )}
                    </div>
                    <p className="text-[11px] font-mono text-neutral-400">
                      {[
                        d.platform.toUpperCase(),
                        `IP: ${d.ip || '--'}`,
                        (d.ip_history?.length || 0) > 1 ? `${d.ip_history!.length} IPs` : '',
                        `${Number(d.login_count || 1)} ${Number(d.login_count || 1) === 1 ? 'login' : 'logins'}`,
                        `Last Seen: ${formatShortTimestamp(d.last_seen)}`,
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={async () => {
                      try {
                        await api.revokeDeviceSession(d.session_id);
                        onNotify(`Signed out ${d.device_label}`, 'success');
                        if (d.is_current) {
                          await api.logout();
                          window.dispatchEvent(new CustomEvent('dc-unauthorized'));
                          return;
                        }
                        loadDeviceSessions();
                      } catch (err: unknown) {
                        onNotify(err instanceof Error ? err.message : 'Sign out failed', 'error');
                      }
                    }}
                    className="px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-xs font-semibold text-white border border-white/15 transition"
                  >
                    Sign Out
                  </button>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Browser Sessions */}
        <section className="dc-surface rounded-2xl bg-white/[0.03] border border-white/10 p-4 sm:p-5 space-y-4">
          <div className="flex items-center justify-between gap-2 pb-3 border-b border-white/10">
            <div className="flex items-center gap-2">
              <MonitorSmartphone className="w-4 h-4 text-accent" />
              <h2 className="text-sm font-bold text-white">Browser Profiles &amp; IP Login History</h2>
            </div>
            <button
              type="button"
              onClick={loadSessions}
              className="px-3 py-1 rounded-lg bg-white/10 hover:bg-white/15 text-[11px] font-mono text-white border border-white/10 transition"
            >
              Refresh
            </button>
          </div>

          {sessions.length === 0 ? (
            <p className="text-xs text-neutral-400 font-mono">No browser sessions recorded yet.</p>
          ) : (
            <div className="space-y-3 text-xs text-neutral-200">
              {sessions.map((s) => (
                <div
                  key={s.client_id}
                  className="p-3.5 rounded-xl bg-white/[0.04] border border-white/10 space-y-2"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-bold text-white">
                      {s.browser_name} · {s.os_name}
                    </span>
                    <span className="font-mono text-[11px] text-neutral-300">
                      Visits: {Number(s.visit_count || 1)} · CW: {Number(s.continue_watching_count || 0)}
                    </span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 font-mono text-[11px] text-neutral-300">
                    <div>
                      Current IP: <span className="text-white">{s.current_ip || '--'}</span>
                    </div>
                    <div>
                      Last Seen: <span className="text-white">{formatShortTimestamp(s.last_seen)}</span>
                    </div>
                    <div>
                      Screen: <span className="text-neutral-200">{s.screen || '--'}</span>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      </main>
    </div>
  );
};
