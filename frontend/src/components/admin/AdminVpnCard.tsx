import React, { useRef, useState } from 'react';
import { Shield, Upload } from 'lucide-react';
import { api } from '../../api/client';
import { VpnStatus, WireguardStatus } from '../../types';
import { formatBytes, formatUptime } from '../../utils/format';
import { formatBps } from './adminFormat';

interface AdminVpnCardProps {
  vpn: VpnStatus | null;
  wireguard: WireguardStatus | null;
  onRefreshVpn: (force?: boolean) => Promise<void>;
  onRefreshWireguard: () => Promise<void>;
  onNotify: (msg: string, type?: 'info' | 'success' | 'error') => void;
}

export const AdminVpnCard: React.FC<AdminVpnCardProps> = ({
  vpn,
  wireguard,
  onRefreshVpn,
  onRefreshWireguard,
  onNotify,
}) => {
  const [uploadingWg, setUploadingWg] = useState(false);
  const wgInputRef = useRef<HTMLInputElement>(null);

  return (
    <section id="vpn" className="dc-surface rounded-2xl bg-white/[0.03] border border-white/10 p-4 sm:p-5 space-y-4">
      <div className="flex items-center justify-between gap-2 pb-3 border-b border-white/10">
        <div className="flex items-center gap-2 min-w-0">
          <Shield className="w-4 h-4 text-accent shrink-0" />
          <h2 className="text-sm font-bold text-white truncate">WireGuard VPN &amp; Engine</h2>
        </div>
        <button
          type="button"
          onClick={() => onRefreshVpn(true)}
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
              await Promise.all([onRefreshWireguard(), onRefreshVpn(true)]);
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
  );
};
