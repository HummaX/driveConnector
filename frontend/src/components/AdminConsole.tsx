import React, { useMemo, useState } from 'react';
import {
  Activity,
  Cpu,
  Film,
  HardDrive,
  LayoutDashboard,
  MonitorSmartphone,
  Shield,
  Users,
} from 'lucide-react';
import { Theme } from '../hooks/useTheme';
import { formatBytes, formatUptime } from '../utils/format';
import { AdminAiSection } from './admin/AdminAiSection';
import { AdminAnalyticsSection } from './admin/AdminAnalyticsSection';
import { AdminHeader } from './admin/AdminHeader';
import { AdminKpiCards } from './admin/AdminKpiCards';
import { AdminMediaSection } from './admin/AdminMediaSection';
import { AdminSessionsSection } from './admin/AdminSessionsSection';
import { AdminStorageCard } from './admin/AdminStorageCard';
import { AdminTransfersSection } from './admin/AdminTransfersSection';
import { AdminUsersSection } from './admin/AdminUsersSection';
import { AdminVpnCard } from './admin/AdminVpnCard';
import { useAdminData } from './admin/useAdminData';

type AdminSectionId = 'overview' | 'ai' | 'users' | 'media' | 'transfers' | 'sessions';

interface AdminConsoleProps {
  theme: Theme;
  onToggleTheme: (e: React.MouseEvent<HTMLElement>) => void;
  onBackToCinema: () => void;
  onNotify: (msg: string, type?: 'info' | 'success' | 'error') => void;
  onRequestConfirm: (opts: { title: string; message: string; confirmLabel?: string }) => Promise<boolean>;
}

export const AdminConsole: React.FC<AdminConsoleProps> = ({
  theme,
  onToggleTheme,
  onBackToCinema,
  onNotify,
  onRequestConfirm,
}) => {
  const data = useAdminData();
  const [section, setSection] = useState<AdminSectionId>('overview');

  const activeTransferCount = useMemo(
    () =>
      data.transfers.filter((t) =>
        ['DOWNLOADING', 'PROCESSING', 'PAUSED', 'UPLOADING', 'QUEUED'].includes(String(t.status || ''))
      ).length,
    [data.transfers]
  );

  const navItems: Array<{
    id: AdminSectionId;
    label: string;
    desc: string;
    Icon: typeof LayoutDashboard;
    iconColor: string;
    badge?: number;
    pulse?: boolean;
  }> = [
    { id: 'overview', label: 'Overview', desc: 'Health, VPN & storage', Icon: LayoutDashboard, iconColor: 'text-sky-400' },
    { id: 'ai', label: 'AI Compute', desc: 'Colab GPUs & OAuth', Icon: Cpu, iconColor: 'text-violet-400' },
    { id: 'users', label: 'Users & Access', desc: 'Roles & permissions', Icon: Users, iconColor: 'text-amber-400', badge: data.users.length },
    {
      id: 'media',
      label: 'Media Catalog',
      desc: 'All server titles',
      Icon: Film,
      iconColor: 'text-rose-400',
      badge: data.mediaTotal || data.media.length,
    },
    {
      id: 'transfers',
      label: 'Live Transfers',
      desc: 'Downloads & uploads',
      Icon: Activity,
      iconColor: 'text-cyan-400',
      badge: activeTransferCount,
      pulse: activeTransferCount > 0,
    },
    {
      id: 'sessions',
      label: 'Devices & Logs',
      desc: 'Active sessions',
      Icon: MonitorSmartphone,
      iconColor: 'text-indigo-400',
      badge: data.deviceSessions.length,
    },
  ];

  const activeMeta = navItems.find((n) => n.id === section) || navItems[0];
  const diskFree = Number(data.health?.storage?.free_bytes || 0);

  return (
    <div className="min-h-screen flex flex-col bg-[#090a0b]">
      <AdminHeader
        theme={theme}
        onToggleTheme={onToggleTheme}
        onBackToCinema={onBackToCinema}
        onRefresh={() => {
          data.refreshAll();
          onNotify('System telemetry synced', 'info');
        }}
      />

      <div className="flex-1 max-w-[1440px] w-full mx-auto px-3 sm:px-6 lg:px-8 py-5 sm:py-6 flex flex-col lg:flex-row gap-6 items-start">
        {/* Mobile/Tablet Horizontal Section Switcher */}
        <nav
          aria-label="Admin sections"
          className="lg:hidden w-full flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-1"
        >
          {navItems.map((item) => {
            const active = section === item.id;
            const Icon = item.Icon;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setSection(item.id)}
                className={`shrink-0 inline-flex items-center gap-2 px-3.5 py-2 rounded-full text-xs font-semibold border transition ${
                  active
                    ? 'bg-white/12 border-white/25 text-white'
                    : 'bg-[#131519] border-white/[0.08] text-zinc-400 hover:text-white'
                }`}
              >
                <Icon className={`w-3.5 h-3.5 ${item.iconColor}`} />
                <span>{item.label}</span>
                {typeof item.badge === 'number' && item.badge > 0 && (
                  <span
                    className={`px-1.5 py-0.5 rounded-full text-[10px] font-mono font-bold ${
                      active ? 'bg-zinc-100 text-[#090a0c]' : 'bg-white/10 text-zinc-200'
                    }`}
                  >
                    {item.badge}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        {/* Desktop Sticky Graphite Admin Sidebar */}
        <aside className="hidden lg:flex w-64 shrink-0 flex-col gap-4 sticky top-20">
          <div className="dc-bento-card rounded-2xl p-2.5 space-y-1">
            <p className="px-3 pt-1 pb-2 text-[10px] font-mono uppercase tracking-[0.2em] text-zinc-500">
              Control Plane
            </p>
            {navItems.map((item) => {
              const active = section === item.id;
              const Icon = item.Icon;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setSection(item.id)}
                  className={`group w-full px-3 py-2.5 rounded-xl flex items-center justify-between gap-2.5 text-left border transition ${
                    active
                      ? 'bg-white/10 border-white/25 text-white'
                      : 'border-transparent text-zinc-400 hover:text-white hover:bg-white/[0.04]'
                  }`}
                >
                  <span className="flex items-center gap-2.5 min-w-0">
                    <span
                      className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${
                        active ? 'bg-white/12' : 'bg-white/[0.04]'
                      } ${item.iconColor}`}
                    >
                      <Icon className="w-4 h-4 dc-icon-pop" />
                    </span>
                    <span className="min-w-0">
                      <span className="block text-xs font-semibold truncate">{item.label}</span>
                      <span className="block text-[10px] text-zinc-500 truncate">{item.desc}</span>
                    </span>
                  </span>
                  {typeof item.badge === 'number' && (
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-mono font-bold shrink-0 ${
                        item.pulse
                          ? 'bg-sky-400 text-[#090a0c] animate-pulse'
                          : active
                          ? 'bg-white/15 text-zinc-100 border border-white/25'
                          : 'bg-white/[0.06] text-zinc-400'
                      }`}
                    >
                      {item.badge}
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          {/* Live System Pulse Summary */}
          <div className="dc-bento-card rounded-2xl p-4 space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-[10px] font-mono uppercase tracking-[0.18em] text-zinc-500">
                Node Pulse
              </span>
              <span className="inline-flex items-center gap-1.5 text-[11px] font-mono font-semibold text-green-300">
                <span
                  className={`w-2 h-2 rounded-full ${
                    data.health ? 'bg-green-400 shadow-[0_0_8px_rgba(74,222,128,0.8)]' : 'bg-zinc-600'
                  }`}
                />
                {!data.healthLoaded ? 'Checking' : data.health ? 'Healthy' : 'Offline'}
              </span>
            </div>

            <div className="space-y-2 text-[11px] font-mono text-zinc-400 pt-2 border-t border-white/[0.07]">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5">
                  <Shield className="w-3.5 h-3.5 text-zinc-500" />
                  VPN Tunnel
                </span>
                <span className={data.vpn?.connected ? 'text-green-300 font-semibold' : 'text-zinc-500'}>
                  {data.vpn?.connected ? data.vpn.country_code || 'Connected' : 'Off'}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5">
                  <HardDrive className="w-3.5 h-3.5 text-zinc-500" />
                  Free Disk
                </span>
                <span className="text-zinc-200">{diskFree > 0 ? formatBytes(diskFree) : '—'}</span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span>Uptime</span>
                <span className="text-zinc-200">
                  {data.healthLoaded ? formatUptime(data.health?.uptime_seconds) : '—'}
                </span>
              </div>
            </div>
          </div>
        </aside>

        {/* Main Right Operations Canvas */}
        <main className="flex-1 min-w-0 w-full space-y-5">
          <div className="flex flex-wrap items-end justify-between gap-3 pb-1 border-b border-white/[0.07]">
            <div>
              <p className="text-[10px] font-mono uppercase tracking-[0.2em] text-zinc-400">
                Operations / <span className={activeMeta.iconColor}>{activeMeta.label}</span>
              </p>
              <h1 className="font-display text-2xl sm:text-3xl font-bold text-white tracking-tight mt-0.5">
                {activeMeta.label}
              </h1>
            </div>
            <p className="text-xs font-mono text-zinc-400">
              {data.health?.build?.version ? `v${data.health.build.version}` : 'Lumio Server'}
              {data.health?.build?.git_commit ? ` · ${data.health.build.git_commit}` : ''}
            </p>
          </div>

          {section === 'overview' && (
            <div className="space-y-5">
              <AdminKpiCards health={data.health} healthLoaded={data.healthLoaded} />

              <div className="grid grid-cols-1 xl:grid-cols-2 gap-5">
                <AdminVpnCard
                  vpn={data.vpn}
                  wireguard={data.wireguard}
                  onRefreshVpn={data.loadVpn}
                  onRefreshWireguard={data.loadWireguard}
                  onNotify={onNotify}
                />
                <AdminStorageCard
                  storage={data.storage}
                  onRefreshStorage={data.loadStorage}
                  onRefreshAll={data.refreshAll}
                  onNotify={onNotify}
                  onRequestConfirm={onRequestConfirm}
                />
              </div>

              {data.analytics && (
                <AdminAnalyticsSection analytics={data.analytics} onRefresh={data.loadAnalytics} />
              )}
            </div>
          )}

          {section === 'ai' && (
            <AdminAiSection onNotify={onNotify} onRequestConfirm={onRequestConfirm} />
          )}

          {section === 'users' && (
            <AdminUsersSection
              users={data.users}
              authPolicy={data.authPolicy}
              onUpdateAuthPolicy={data.setAuthPolicy}
              onRefreshUsers={data.loadUsers}
              onNotify={onNotify}
              onRequestConfirm={onRequestConfirm}
            />
          )}

          {section === 'media' && (
            <AdminMediaSection
              media={data.media}
              mediaTotal={data.mediaTotal}
              onRefreshMedia={data.loadMedia}
              onRefreshAll={data.refreshAll}
              onNotify={onNotify}
              onRequestConfirm={onRequestConfirm}
            />
          )}

          {section === 'transfers' && (
            <AdminTransfersSection transfers={data.transfers} onRefresh={data.loadTransfers} />
          )}

          {section === 'sessions' && (
            <div className="space-y-5">
              <AdminSessionsSection
                deviceSessions={data.deviceSessions}
                sessions={data.sessions}
                onRefreshDeviceSessions={data.loadDeviceSessions}
                onRefreshSessions={data.loadSessions}
                onNotify={onNotify}
              />
            </div>
          )}
        </main>
      </div>
    </div>
  );
};
