import React from 'react';
import { MonitorSmartphone } from 'lucide-react';
import { api } from '../../api/client';
import { ClientSessionInfo, DeviceSessionItem } from '../../types';
import { formatShortTimestamp } from './adminFormat';

interface AdminSessionsSectionProps {
  deviceSessions: DeviceSessionItem[];
  sessions: ClientSessionInfo[];
  onRefreshDeviceSessions: () => void;
  onRefreshSessions: () => void;
  onNotify: (msg: string, type?: 'info' | 'success' | 'error') => void;
}

export const AdminSessionsSection: React.FC<AdminSessionsSectionProps> = ({
  deviceSessions,
  sessions,
  onRefreshDeviceSessions,
  onRefreshSessions,
  onNotify,
}) => (
  <>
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
                onRefreshDeviceSessions();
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
            onClick={onRefreshDeviceSessions}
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
                    onRefreshDeviceSessions();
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

    <section className="dc-surface rounded-2xl bg-white/[0.03] border border-white/10 p-4 sm:p-5 space-y-4">
      <div className="flex items-center justify-between gap-2 pb-3 border-b border-white/10">
        <div className="flex items-center gap-2">
          <MonitorSmartphone className="w-4 h-4 text-accent" />
          <h2 className="text-sm font-bold text-white">Browser Profiles &amp; IP Login History</h2>
        </div>
        <button
          type="button"
          onClick={onRefreshSessions}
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
            <div key={s.client_id} className="p-3.5 rounded-xl bg-white/[0.04] border border-white/10 space-y-2">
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
  </>
);
