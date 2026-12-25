import React from 'react';
import { Cpu, Database, HardDrive, MemoryStick } from 'lucide-react';
import { HealthInfo } from '../../types';
import { formatBytes, formatUptime } from '../../utils/format';

interface AdminKpiCardsProps {
  health: HealthInfo | null;
  healthLoaded: boolean;
}

export const AdminKpiCards: React.FC<AdminKpiCardsProps> = ({ health, healthLoaded }) => {
  const cpuPct = Number(health?.system?.cpu_percent || 0);
  const ramPct = Number(health?.system?.ram_percent || 0);
  const diskTotal = Number(health?.storage?.total_bytes || 0);
  const diskFree = Number(health?.storage?.free_bytes || 0);
  const diskUsedPct = diskTotal > 0 ? ((diskTotal - diskFree) / diskTotal) * 100 : 0;

  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3.5">
      <section className="dc-bento-card rounded-2xl p-4 space-y-3">
        <div className="flex items-center justify-between text-[10.5px] font-mono uppercase tracking-wider text-zinc-400">
          <span className="inline-flex items-center gap-1.5">
            <Database className="w-3.5 h-3.5 text-green-300" />
            Service &amp; DB
          </span>
          <span className="px-2 py-0.5 rounded-full bg-white/[0.05] border border-white/10 text-zinc-200">
            {(health?.db_backend || 'mongo').toUpperCase()}
          </span>
        </div>
        <div className="flex items-center gap-2.5">
          <span
            className={`w-2.5 h-2.5 rounded-full shrink-0 ${
              !healthLoaded
                ? 'bg-zinc-500 animate-pulse'
                : health
                ? 'bg-green-400 shadow-[0_0_10px_rgba(74,222,128,0.75)]'
                : 'bg-rose-400'
            }`}
          />
          <span className="font-display text-2xl font-bold text-white">
            {!healthLoaded ? 'Checking...' : health ? 'Online' : 'Offline'}
          </span>
        </div>
        <div className="flex items-center justify-between text-[11px] font-mono text-zinc-400 pt-2 border-t border-white/[0.07]">
          <span>Up {healthLoaded ? formatUptime(health?.uptime_seconds) : '—'}</span>
          <span className="text-green-300">{healthLoaded ? `${Number(health?.media_count || 0)} items` : '—'}</span>
        </div>
      </section>

      <section className="dc-bento-card rounded-2xl p-4 space-y-3">
        <div className="flex items-center justify-between text-[10.5px] font-mono uppercase tracking-wider text-zinc-400">
          <span>CPU Usage</span>
          <Cpu className="w-3.5 h-3.5 text-green-300" />
        </div>
        <p className="font-display text-2xl font-bold font-mono text-white">
          {healthLoaded ? `${cpuPct.toFixed(1)}%` : '—'}
        </p>
        <div className="h-1.5 rounded-full bg-white/10 overflow-hidden">
          <div className="h-full bg-accent-fill transition-all duration-300" style={{ width: `${Math.min(100, cpuPct)}%` }} />
        </div>
        <p className="text-[11px] font-mono text-zinc-400 truncate">
          Threads: {health?.system?.budget?.cpu_threads ?? health?.system?.budget?.processing_cpu_threads ?? '--'}
        </p>
      </section>

      <section className="dc-bento-card rounded-2xl p-4 space-y-3">
        <div className="flex items-center justify-between text-[10.5px] font-mono uppercase tracking-wider text-zinc-400">
          <span>Memory</span>
          <MemoryStick className="w-3.5 h-3.5 text-green-300" />
        </div>
        <p className="font-display text-2xl font-bold font-mono text-white">
          {healthLoaded ? `${health?.system?.ram_used_gb || 0} / ${health?.system?.ram_total_gb || 0} GB` : '—'}
        </p>
        <div className="h-1.5 rounded-full bg-white/10 overflow-hidden">
          <div className="h-full bg-accent-fill transition-all duration-300" style={{ width: `${Math.min(100, ramPct)}%` }} />
        </div>
        <p className="text-[11px] font-mono text-zinc-400 truncate">
          Budget: {health?.system?.budget?.ram_limit_gb ?? health?.system?.budget?.processing_ram_limit_gb ?? '--'} GB
        </p>
      </section>

      <section className="dc-bento-card rounded-2xl p-4 space-y-3">
        <div className="flex items-center justify-between text-[10.5px] font-mono uppercase tracking-wider text-zinc-400">
          <span>Storage Free</span>
          <HardDrive className="w-3.5 h-3.5 text-green-300" />
        </div>
        <p className="font-display text-2xl font-bold font-mono text-white">
          {healthLoaded ? `${formatBytes(diskFree)}` : '—'}
        </p>
        <div className="h-1.5 rounded-full bg-white/10 overflow-hidden">
          <div
            className="h-full bg-accent-fill transition-all duration-300"
            style={{ width: `${Math.min(100, Math.max(0, diskUsedPct))}%` }}
          />
        </div>
        <p className="text-[11px] font-mono text-zinc-400 truncate">{health?.storage_path || '--'}</p>
      </section>
    </div>
  );
};
