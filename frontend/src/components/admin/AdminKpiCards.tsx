import React from 'react';
import { Cpu, HardDrive, MemoryStick } from 'lucide-react';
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
  );
};
