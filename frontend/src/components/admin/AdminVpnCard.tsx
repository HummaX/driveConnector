import React, { useRef, useState } from 'react';
import { RefreshCw, Shield, Upload } from 'lucide-react';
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
    <section id="vpn" className="dc-bento-card rounded-2xl p-5 space-y-4">
      <div className="flex items-center justify-between gap-2 pb-3 border-b border-white/[0.08]">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-8 h-8 rounded-xl bg-green-300/12 border border-green-300/30 flex items-center justify-center shrink-0">
            <Shield className="w-4 h-4 text-green-300" />
          </div>
          <div className="min-w-0">
            <h2 className="font-display text-sm font-bold text-white truncate">WireGuard VPN Tunnel</h2>
            <p className="text-[11px] text-zinc-400 truncate">
              {vpn?.connected ? `Protected · ${formatUptime(vpn.connected_seconds)}` : 'Tunnel inactive'}
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => onRefreshVpn(true)}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-white/[0.05] hover:bg-white/[0.1] text-[11px] font-mono text-zinc-200 border border-white/10 transition"
        >
          <RefreshCw className="w-3 h-3" />
          <span>Check</span>
        </button>
      </div>

      <div className="grid grid-cols-2 gap-2.5 text-xs">
        <div className="p-3 rounded-xl bg-white/[0.03] border border-white/[0.07]">
          <p className="text-[10px] font-mono uppercase text-zinc-500">Provider</p>
          <p className="font-mono font-semibold text-white truncate mt-0.5">{vpn?.vpn_name || '--'}</p>
        </div>
        <div className="p-3 rounded-xl bg-white/[0.03] border border-white/[0.07]">
          <p className="text-[10px] font-mono uppercase text-zinc-500">Region</p>
          <p className="font-mono font-semibold text-white truncate mt-0.5">
            {[vpn?.city, vpn?.country].filter(Boolean).join(', ') || '--'}
          </p>
        </div>
        <div className="p-3 rounded-xl bg-white/[0.03] border border-white/[0.07]">
          <p className="text-[10px] font-mono uppercase text-zinc-500">Egress IP</p>
          <p className="font-mono text-zinc-200 truncate mt-0.5">{vpn?.ip || '--'}</p>
        </div>
        <div className="p-3 rounded-xl bg-white/[0.03] border border-white/[0.07]">
          <p className="text-[10px] font-mono uppercase text-zinc-500">Download Engine</p>
          <p className={`font-mono font-semibold mt-0.5 ${vpn?.engines?.torrent_engine ? 'text-green-300' : 'text-zinc-400'}`}>
            {vpn?.engines?.torrent_engine ? 'Online' : 'Offline'}
          </p>
        </div>
      </div>

      <div className="space-y-2">
        <div className="flex items-center justify-between gap-2 text-[10px] font-mono uppercase text-zinc-500">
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
        <div className="grid grid-cols-3 gap-2 text-xs">
          <div className="p-2.5 rounded-xl bg-white/[0.03] border border-white/[0.07]">
            <p className="text-[10px] font-mono uppercase text-zinc-500">Total</p>
            <p className="font-mono font-bold text-white truncate mt-0.5">
              {formatBytes(vpn?.traffic?.total_bytes)}
            </p>
          </div>
          <div className="p-2.5 rounded-xl bg-green-300/10 border border-green-300/25">
            <p className="text-[10px] font-mono uppercase text-green-300/80">In (↓)</p>
            <p className="font-mono font-bold text-green-200 truncate mt-0.5">
              {formatBytes(vpn?.traffic?.rx_bytes)}
            </p>
            {Number(vpn?.traffic?.rx_rate_bps || 0) > 0 && (
              <p className="text-[10px] font-mono text-green-300/80 truncate">
                {formatBps(vpn?.traffic?.rx_rate_bps)}
              </p>
            )}
          </div>
          <div className="p-2.5 rounded-xl bg-white/[0.04] border border-white/10">
            <p className="text-[10px] font-mono uppercase text-zinc-400">Out (↑)</p>
            <p className="font-mono font-bold text-zinc-100 truncate mt-0.5">
              {formatBytes(vpn?.traffic?.tx_bytes)}
            </p>
            {Number(vpn?.traffic?.tx_rate_bps || 0) > 0 && (
              <p className="text-[10px] font-mono text-zinc-400 truncate">
                {formatBps(vpn?.traffic?.tx_rate_bps)}
              </p>
            )}
          </div>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 p-3.5 rounded-xl bg-white/[0.03] border border-white/[0.08]">
        <div className="min-w-0 flex-1">
          <p className="text-xs font-semibold text-white">WireGuard Profile (wg0.conf)</p>
          <p className="text-[11px] font-mono text-zinc-400 truncate mt-0.5">
            {wireguard?.configured
              ? `Active (${wireguard.original_endpoint || wireguard.endpoint || wireguard.vpn_name || 'ready'})`
              : wireguard?.message || 'No profile uploaded yet'}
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
              onNotify(res.message || 'WireGuard profile updated', 'success');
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
          className="btn-accent inline-flex items-center gap-1.5 px-4 py-2 rounded-full text-xs font-bold transition disabled:opacity-60"
        >
          <Upload className="w-3.5 h-3.5" />
          <span>{uploadingWg ? 'Uploading...' : 'Upload .conf'}</span>
        </button>
      </div>
    </section>
  );
};
