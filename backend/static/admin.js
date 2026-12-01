/**
 * driveConnector Admin Dashboard Controller
 * Displays server CPU/RAM/disk telemetry, storage breakdown, VPN & WireGuard controls,
 * qBittorrent / active transfer queue, and browser IP session history.
 */

const adminState = {
  vpn: {
    connected: false,
    tunnelVerified: false,
    engines: { qbittorrent: false },
    status: 'checking',
    ip: null,
    vpnName: null,
    country: null,
    countryCode: null,
    countryFlag: null,
    city: null,
    baseConnectedSeconds: 0,
    syncedAtMs: 0,
    error: null,
  },
  transfers: [],
  media: [],
};

function escapeHtml(str) {
  if (str === null || str === undefined) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatBytes(bytes) {
  const b = Number(bytes || 0);
  if (b <= 0) return '0 MB';
  if (b < 1024 * 1024) return (b / 1024).toFixed(1) + ' KB';
  if (b < 1024 * 1024 * 1024) return (b / (1024 * 1024)).toFixed(1) + ' MB';
  return (b / (1024 * 1024 * 1024)).toFixed(2) + ' GB';
}

function formatUptime(totalSeconds) {
  const sec = Math.max(0, Math.floor(Number(totalSeconds || 0)));
  const d = Math.floor(sec / 86400);
  const h = Math.floor((sec % 86400) / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  if (d > 0) return `${d}d ${h}h ${m}m`;
  if (h > 0) return `${h}h ${m}m ${s}s`;
  return `${m}m ${s}s`;
}

function formatShortTimestamp(iso) {
  if (!iso) return '--';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso).slice(0, 16);
  return d.toLocaleString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function refreshIcons() {
  if (window.lucide) window.lucide.createIcons();
}

function showToast(message, type = 'info') {
  const box = document.getElementById('toast-container');
  if (!box) return;
  const tones = {
    info: 'border-white/20 bg-[#111114]/95 text-neutral-100',
    success: 'border-white/30 bg-[#18181b]/95 text-white',
    error: 'border-white/40 bg-[#18181b]/95 text-white',
  };
  const el = document.createElement('div');
  el.className = `pointer-events-auto px-4 py-2.5 rounded-xl border text-xs font-medium shadow-xl backdrop-blur-md transition ${tones[type] || tones.info}`;
  el.textContent = message;
  box.appendChild(el);
  setTimeout(() => el.remove(), 4000);
}

let _pendingConfirmResolve = null;

function resolveConfirmDialog(accepted) {
  const modal = document.getElementById('confirm-dialog-modal');
  if (modal) modal.classList.add('hidden');
  if (_pendingConfirmResolve) {
    const fn = _pendingConfirmResolve;
    _pendingConfirmResolve = null;
    fn(Boolean(accepted));
  }
}

function showConfirmDialog({ title = 'Confirm Action', message = '', confirmLabel = 'Confirm', cancelLabel = 'Cancel' } = {}) {
  const modal = document.getElementById('confirm-dialog-modal');
  if (!modal) return Promise.resolve(false);
  if (_pendingConfirmResolve) resolveConfirmDialog(false);
  document.getElementById('confirm-dialog-title').textContent = title;
  document.getElementById('confirm-dialog-message').textContent = message;
  document.getElementById('confirm-dialog-ok-btn').textContent = confirmLabel;
  document.getElementById('confirm-dialog-cancel-btn').textContent = cancelLabel;
  modal.classList.remove('hidden');
  refreshIcons();
  return new Promise((resolve) => {
    _pendingConfirmResolve = resolve;
    setTimeout(() => document.getElementById('confirm-dialog-cancel-btn')?.focus(), 20);
  });
}

// ==================== Monochrome Dark / Light Mode (1s Radial Transform) ====================
let _themeTransitionTimer = null;

function _commitThemeDom(val, spinIcon = false) {
  document.documentElement.setAttribute('data-theme', val);
  document.documentElement.classList.toggle('dark', val === 'dark');
  localStorage.setItem('dc_theme', val);
  const metaTheme = document.getElementById('meta-theme-color');
  if (metaTheme) metaTheme.setAttribute('content', val === 'light' ? '#f5f5f7' : '#09090b');
  const lbl = document.getElementById('theme-toggle-label');
  const icon = document.getElementById('theme-toggle-icon');
  if (lbl) lbl.textContent = val === 'dark' ? 'Light' : 'Dark';
  if (icon) {
    icon.setAttribute('data-lucide', val === 'dark' ? 'sun' : 'moon');
    refreshIcons();
    const freshIcon = document.getElementById('theme-toggle-icon');
    if (spinIcon && freshIcon) {
      freshIcon.classList.remove('dc-icon-spin');
      void freshIcon.offsetWidth;
      freshIcon.classList.add('dc-icon-spin');
    }
  }
}

function applyTheme(theme, options = {}) {
  const val = theme === 'light' ? 'light' : 'dark';
  const shouldAnimate = Boolean(options && options.animate);
  const reducedMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (!shouldAnimate || reducedMotion) {
    _commitThemeDom(val, false);
    return;
  }

  const originEl = options.originEl || document.getElementById('theme-toggle-btn');
  let originX = window.innerWidth * 0.85;
  let originY = 24;
  if (originEl && typeof originEl.getBoundingClientRect === 'function') {
    const rect = originEl.getBoundingClientRect();
    originX = rect.left + rect.width / 2;
    originY = rect.top + rect.height / 2;
  }
  const endRadius = Math.hypot(
    Math.max(originX, window.innerWidth - originX),
    Math.max(originY, window.innerHeight - originY),
  );

  if (typeof document.startViewTransition === 'function') {
    try {
      const vt = document.startViewTransition(() => _commitThemeDom(val, true));
      vt.ready.then(() => {
        document.documentElement.animate(
          {
            clipPath: [
              `circle(0px at ${originX}px ${originY}px)`,
              `circle(${endRadius}px at ${originX}px ${originY}px)`,
            ],
          },
          { duration: 950, easing: 'cubic-bezier(0.22, 1, 0.36, 1)', pseudoElement: '::view-transition-new(root)' },
        );
      }).catch(() => {});
      return;
    } catch (_) {}
  }

  if (_themeTransitionTimer) clearTimeout(_themeTransitionTimer);
  document.documentElement.classList.add('dc-theme-transitioning');
  const overlay = document.getElementById('theme-wipe-overlay');
  if (overlay && typeof overlay.animate === 'function') {
    overlay.style.backgroundColor = val === 'light' ? 'rgba(245, 245, 247, 0.35)' : 'rgba(9, 9, 11, 0.35)';
    overlay.classList.remove('hidden');
    overlay.animate(
      [
        { clipPath: `circle(0px at ${originX}px ${originY}px)`, opacity: 0.9 },
        { clipPath: `circle(${endRadius}px at ${originX}px ${originY}px)`, opacity: 0 },
      ],
      { duration: 950, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' },
    );
  }
  _commitThemeDom(val, true);
  _themeTransitionTimer = setTimeout(() => {
    document.documentElement.classList.remove('dc-theme-transitioning');
    if (overlay) overlay.classList.add('hidden');
    _themeTransitionTimer = null;
  }, 1000);
}

// ==================== Health & Storage ====================
async function refreshAdminHealth() {
  try {
    const h = await window.dcApi.getHealth();
    document.getElementById('admin-health-status').textContent = 'Online';
    document.getElementById('admin-health-dot').className = 'w-2.5 h-2.5 rounded-full bg-white shrink-0';
    document.getElementById('admin-db-badge').textContent = `DB: ${(h.db_backend || 'ready').toUpperCase()}`;
    document.getElementById('admin-uptime-text').textContent = `Uptime: ${formatUptime(h.uptime_seconds || 0)}`;
    document.getElementById('admin-media-count').textContent = `${Number(h.media_count || 0)} media items`;

    if (h.build) {
      const commit = h.build.git_commit ? ` · ${h.build.git_commit}` : '';
      document.getElementById('admin-version-text').textContent = `v${h.build.version || h.version || '2.1.0'}${commit} · Updated ${formatShortTimestamp(h.build.last_updated)}`;
    }

    if (h.system) {
      const cpu = Number(h.system.cpu_percent || 0);
      const ramPct = Number(h.system.ram_percent || 0);
      document.getElementById('admin-cpu-value').textContent = `${cpu.toFixed(1)}%`;
      document.getElementById('admin-cpu-bar').style.width = `${Math.min(100, Math.max(0, cpu))}%`;
      document.getElementById('admin-ram-value').textContent = `${h.system.ram_used_gb || 0} / ${h.system.ram_total_gb || 0} GB`;
      document.getElementById('admin-ram-bar').style.width = `${Math.min(100, Math.max(0, ramPct))}%`;
      const b = h.system.budget || {};
      const cpuThreads = b.cpu_threads ?? b.processing_cpu_threads ?? '--';
      const procPct = Math.round((b.processing_ratio ?? 0.9) * 100);
      document.getElementById('admin-cpu-budget').textContent = `Worker threads: ${cpuThreads} (${procPct}% processing)`;
      const ramCap = b.ram_limit_gb ?? b.processing_ram_limit_gb;
      const ramReserve = (ramCap !== undefined && h.system.ram_total_gb)
        ? Math.max(0, Number(h.system.ram_total_gb) - Number(ramCap)).toFixed(1)
        : (b.ui_ram_limit_gb ?? '--');
      document.getElementById('admin-ram-budget').textContent = `Cap: ${ramCap ?? '--'} GB processing · ${ramReserve} GB reserve`;
    }

    if (h.storage && h.storage.total_bytes > 0) {
      const usedPct = ((h.storage.total_bytes - h.storage.free_bytes) / h.storage.total_bytes) * 100;
      document.getElementById('admin-disk-value').textContent = `${formatBytes(h.storage.free_bytes)} free`;
      document.getElementById('admin-disk-bar').style.width = `${Math.min(100, Math.max(0, usedPct))}%`;
    }
    document.getElementById('admin-storage-path').textContent = h.storage_path || '--';
  } catch (_) {
    document.getElementById('admin-health-status').textContent = 'Offline';
    document.getElementById('admin-health-dot').className = 'w-2.5 h-2.5 rounded-full border border-neutral-400 shrink-0';
  }
}

async function refreshAdminStorage() {
  const listEl = document.getElementById('admin-storage-breakdown');
  if (!listEl) return;
  try {
    const s = await window.dcApi.getStorageBreakdown();
    const total = Math.max(1, s.total_bytes || 1);
    document.getElementById('admin-storage-bar-videos').style.width = `${Math.min(100, (s.videos_bytes / total) * 100)}%`;
    document.getElementById('admin-storage-bar-meta').style.width = `${Math.min(100, (s.metadata_bytes / total) * 100)}%`;
    document.getElementById('admin-storage-bar-db').style.width = `${Math.min(100, (s.db_bytes / total) * 100)}%`;
    const backend = String(s.db_backend || '').toLowerCase();
    const dbLabel = backend === 'mongodb' ? 'Catalog DB (MongoDB)' : 'SQLite Catalog DB';
    const dbValue = (backend === 'mongodb' && Number(s.db_bytes || 0) === 0) ? 'Atlas / External' : formatBytes(s.db_bytes);
    listEl.innerHTML = `
      <div class="flex justify-between"><span><span class="inline-block w-2 h-2 rounded-full bg-accent-fill mr-1.5"></span>Videos Folder:</span><span>${formatBytes(s.videos_bytes)}</span></div>
      <div class="flex justify-between"><span><span class="inline-block w-2 h-2 rounded-full bg-neutral-400 mr-1.5"></span>Posters &amp; Sprites:</span><span>${formatBytes(s.metadata_bytes)}</span></div>
      <div class="flex justify-between"><span><span class="inline-block w-2 h-2 rounded-full bg-neutral-600 mr-1.5"></span>${escapeHtml(dbLabel)}:</span><span>${escapeHtml(dbValue)}</span></div>
      <div class="flex justify-between text-neutral-300"><span>Cached Drive Videos (${Number(s.cloud_cached_count || 0)}):</span><span>${formatBytes(s.cloud_cached_bytes)}</span></div>
      <div class="flex justify-between pt-2 border-t border-white/10 text-white"><span>Free Disk Space:</span><span>${formatBytes(s.free_bytes)} / ${formatBytes(s.total_bytes)}</span></div>
    `;
  } catch (err) {
    listEl.textContent = err.message || 'Failed to load storage breakdown';
  }
}

// ==================== VPN & WireGuard ====================
function formatVpnDuration(totalSeconds) {
  const sec = Math.max(0, Math.floor(Number(totalSeconds || 0)));
  const days = Math.floor(sec / 86400);
  const hrs = Math.floor((sec % 86400) / 3600);
  const mins = Math.floor((sec % 3600) / 60);
  const rem = sec % 60;
  const hhmmss = `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
  return days > 0 ? `${days}d ${hhmmss}` : hhmmss;
}

function getLiveVpnSeconds() {
  if (!adminState.vpn.connected || !adminState.vpn.syncedAtMs) return 0;
  const elapsed = Math.max(0, Math.floor((Date.now() - adminState.vpn.syncedAtMs) / 1000));
  return Math.max(0, Number(adminState.vpn.baseConnectedSeconds || 0) + elapsed);
}

function buildFlagHtml(countryCode, countryFlag, countryName) {
  const cc = String(countryCode || '').trim().toLowerCase();
  const emoji = String(countryFlag || '').trim();
  const label = escapeHtml(countryName || cc.toUpperCase() || 'VPN');
  if (/^[a-z]{2}$/.test(cc)) {
    const fallback = escapeHtml(emoji || cc.toUpperCase());
    return `<img src="https://flagcdn.com/w40/${cc}.png" srcset="https://flagcdn.com/w80/${cc}.png 2x" alt="${label} flag" class="w-4 h-3 rounded-[2px] object-cover border border-white/20 shrink-0" onerror="this.style.display='none';if(this.nextElementSibling)this.nextElementSibling.classList.remove('hidden');" /><span class="hidden text-xs leading-none">${fallback}</span>`;
  }
  return emoji ? `<span class="text-xs leading-none" aria-label="${label} flag">${escapeHtml(emoji)}</span>` : '';
}

function renderAdminVpn() {
  const dot = document.getElementById('admin-vpn-dot');
  const flag = document.getElementById('admin-vpn-flag');
  const stateEl = document.getElementById('admin-vpn-state');
  const providerEl = document.getElementById('admin-vpn-provider');
  const countryEl = document.getElementById('admin-vpn-country');
  const cityEl = document.getElementById('admin-vpn-city');
  const ipEl = document.getElementById('admin-vpn-ip');
  const timeEl = document.getElementById('admin-vpn-time');
  const diagEl = document.getElementById('admin-vpn-diag');

  if (adminState.vpn.status === 'checking') {
    dot.className = 'w-2.5 h-2.5 rounded-full border border-neutral-400 animate-pulse shrink-0';
    flag.classList.add('hidden');
    stateEl.textContent = 'VPN: Checking...';
    providerEl.textContent = '--';
    countryEl.textContent = '--';
    cityEl.textContent = '--';
    ipEl.textContent = '--';
    timeEl.textContent = '--';
    diagEl.textContent = 'Tunnel: Checking...';
    return;
  }

  if (adminState.vpn.connected) {
    const dur = formatVpnDuration(getLiveVpnSeconds());
    const provider = adminState.vpn.vpnName || 'WireGuard';
    const countryName = adminState.vpn.country || '';
    const countryDisplay = countryName
      ? (adminState.vpn.countryCode ? `${countryName} (${adminState.vpn.countryCode})` : countryName)
      : '--';
    const flagHtml = buildFlagHtml(adminState.vpn.countryCode, adminState.vpn.countryFlag, countryName);
    const engines = adminState.vpn.engines || {};
    const qbitTxt = engines.qbittorrent ? 'qBittorrent Ready' : 'qBittorrent Starting...';

    dot.className = 'w-2.5 h-2.5 rounded-full bg-white shrink-0';
    if (flagHtml) {
      if (flag.dataset.flagKey !== `${adminState.vpn.countryCode || ''}:${adminState.vpn.countryFlag || ''}`) {
        flag.innerHTML = flagHtml;
        flag.dataset.flagKey = `${adminState.vpn.countryCode || ''}:${adminState.vpn.countryFlag || ''}`;
      }
      flag.classList.remove('hidden');
    } else {
      flag.classList.add('hidden');
      flag.innerHTML = '';
    }
    stateEl.textContent = `Connected · ${provider}`;
    providerEl.textContent = provider;
    countryEl.textContent = countryDisplay;
    cityEl.textContent = adminState.vpn.city || '--';
    ipEl.textContent = adminState.vpn.ip || 'IP Hidden';
    timeEl.textContent = `Connected: ${dur}`;
    diagEl.textContent = adminState.vpn.tunnelVerified
      ? `Tunnel Verified · ${qbitTxt}`
      : 'Handshake Pending (no public IP yet) — run: docker compose restart gluetun && docker compose up -d --force-recreate qbittorrent';
    diagEl.className = `pt-2 border-t border-white/10 text-[11px] font-mono ${adminState.vpn.tunnelVerified ? 'text-white' : 'text-neutral-300'}`;
    return;
  }

  dot.className = 'w-2.5 h-2.5 rounded-full border border-neutral-500 shrink-0';
  flag.classList.add('hidden');
  flag.innerHTML = '';
  stateEl.textContent = 'VPN: Disconnected';
  providerEl.textContent = adminState.vpn.vpnName || 'Not connected';
  countryEl.textContent = '--';
  cityEl.textContent = '--';
  ipEl.textContent = adminState.vpn.error ? `Offline (${adminState.vpn.error})` : 'Not connected';
  timeEl.textContent = 'Not connected';
  diagEl.textContent = adminState.vpn.error || 'Tunnel offline — upload WireGuard .conf or start Gluetun';
  diagEl.className = 'pt-2 border-t border-white/10 text-[11px] font-mono text-neutral-400';
}

async function refreshAdminVpn(force = false) {
  try {
    const v = await window.dcApi.getVpnStatus(force);
    adminState.vpn = {
      connected: Boolean(v.connected),
      tunnelVerified: Boolean(v.tunnel_verified ?? v.ip),
      engines: v.engines || { qbittorrent: false },
      status: v.connected ? 'connected' : (v.status || 'disconnected'),
      ip: v.ip || null,
      vpnName: v.vpn_name || null,
      country: v.country || null,
      countryCode: v.country_code || null,
      countryFlag: v.country_flag || null,
      city: v.city || null,
      baseConnectedSeconds: Number(v.connected_seconds || 0),
      syncedAtMs: Date.now(),
      error: v.error || null,
    };
  } catch (err) {
    adminState.vpn = {
      connected: false,
      tunnelVerified: false,
      engines: { qbittorrent: false },
      status: 'disconnected',
      ip: null,
      vpnName: null,
      country: null,
      countryCode: null,
      countryFlag: null,
      city: null,
      baseConnectedSeconds: 0,
      syncedAtMs: 0,
      error: err?.message || 'Status error',
    };
  }
  renderAdminVpn();
}

async function refreshAdminWireguard() {
  const statusEl = document.getElementById('admin-wg-config-status');
  if (!statusEl) return;
  try {
    const info = await window.dcApi.getWireguardConfig();
    if (info && info.configured) {
      const label = info.vpn_name
        ? `${info.vpn_name}${info.source_filename ? ` (${info.source_filename})` : ''}`
        : (info.source_filename || 'wg0.conf');
      statusEl.textContent = `Loaded: ${label} · ${info.endpoint || 'configured'}`;
      statusEl.className = 'text-[11px] font-mono text-white truncate';
    } else {
      statusEl.textContent = 'WireGuard: Not uploaded yet';
      statusEl.className = 'text-[11px] font-mono text-neutral-400 truncate';
    }
  } catch (_) {
    statusEl.textContent = 'WireGuard: Unavailable';
    statusEl.className = 'text-[11px] font-mono text-neutral-400 truncate';
  }
}

// ==================== Active Transfers ====================
function formatEta(sec) {
  const s = Math.max(0, Math.floor(Number(sec || 0)));
  if (s <= 0) return '';
  if (s < 60) return `ETA ${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `ETA ${m}m ${s % 60}s`;
  return `ETA ${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m`;
}

async function adminPauseTransfer(videoId) {
  try { await window.dcApi.pauseTransfer(videoId); await refreshAdminTransfers(); }
  catch (err) { showToast(err.message || 'Pause failed', 'error'); }
}

async function adminResumeTransfer(videoId) {
  try { await window.dcApi.resumeTransfer(videoId); await refreshAdminTransfers(); }
  catch (err) { showToast(err.message || 'Resume failed', 'error'); }
}

async function adminCancelTransfer(videoId) {
  try { await window.dcApi.cancelTransfer(videoId); await refreshAdminTransfers(); }
  catch (err) { showToast(err.message || 'Cancel failed', 'error'); }
}

async function adminRetryTransfer(videoId) {
  const entry = (adminState.transfers || []).find((t) => t.video_id === videoId);
  if (!entry || !entry.infohash) return;
  try {
    await window.dcApi.downloadStremioStream({
      infohash: entry.infohash,
      file_idx: Number(entry.file_idx || 0),
      title: entry.title || 'Torrent',
      filename: entry.filename || undefined,
      poster_url: entry.poster_url || undefined,
      sources: Array.isArray(entry.sources) ? entry.sources : [],
    });
    await refreshAdminTransfers();
  } catch (err) {
    showToast(err.message || 'Retry failed', 'error');
  }
}

function renderAdminTransfers() {
  const list = adminState.transfers || [];
  const activeCount = list.filter((t) => ['DOWNLOADING', 'PROCESSING', 'PAUSED'].includes(t.status)).length;
  document.getElementById('admin-transfers-count').textContent = String(activeCount);
  const box = document.getElementById('admin-transfers-list');
  if (!list.length) {
    box.innerHTML = '<p class="text-neutral-400 font-mono col-span-full">No active or recent server transfers.</p>';
    return;
  }
  box.innerHTML = list.map((t) => {
    const speedText = Number(t.speed_mbs || 0) > 0 ? `${Number(t.speed_mbs).toFixed(2)} MB/s` : '';
    const etaText = t.status === 'DOWNLOADING' ? formatEta(t.eta_seconds) : '';
    const isQbitTorrent = t.source === 'STREMIO_VPN' && t.engine === 'qbittorrent';
    const btns = [];
    if (isQbitTorrent && t.status === 'DOWNLOADING') {
      btns.push(`<button type="button" onclick="adminPauseTransfer('${escapeHtml(t.video_id)}')" class="px-2.5 py-1 rounded-lg text-[10px] font-mono bg-white/10 hover:bg-white/15 text-neutral-200 border border-white/15">Pause</button>`);
    } else if (isQbitTorrent && t.status === 'PAUSED') {
      btns.push(`<button type="button" onclick="adminResumeTransfer('${escapeHtml(t.video_id)}')" class="px-2.5 py-1 rounded-lg text-[10px] font-mono bg-white/15 hover:bg-white/25 text-white border border-white/25">Resume</button>`);
    }
    if (t.source === 'STREMIO_VPN' && t.status === 'FAILED' && t.infohash) {
      btns.push(`<button type="button" onclick="adminRetryTransfer('${escapeHtml(t.video_id)}')" class="px-2.5 py-1 rounded-lg text-[10px] font-mono bg-white/15 hover:bg-white/25 text-white border border-white/25">Retry</button>`);
    }
    if (t.source === 'STREMIO_VPN' && ['DOWNLOADING', 'PAUSED', 'FAILED', 'STOPPED'].includes(t.status)) {
      const lbl = ['DOWNLOADING', 'PAUSED'].includes(t.status) ? 'Cancel' : 'Dismiss';
      btns.push(`<button type="button" onclick="adminCancelTransfer('${escapeHtml(t.video_id)}')" class="px-2.5 py-1 rounded-lg text-[10px] font-mono bg-white/5 hover:bg-white/15 text-neutral-300 border border-white/15">${lbl}</button>`);
    }
    return `
      <div class="p-3.5 rounded-xl bg-white/[0.04] border border-white/10 space-y-2">
        <div class="flex items-center justify-between gap-2">
          <span class="font-semibold text-white truncate">${escapeHtml(t.title || t.video_id)}</span>
          <div class="flex items-center gap-1.5 shrink-0">
            ${(t.owner_username || t.username) ? `<span class="text-[10px] font-mono px-1.5 py-0.5 rounded bg-white/5 border border-white/15 text-neutral-200">@${escapeHtml(t.owner_username || t.username)}</span>` : ''}
            ${t.engine ? `<span class="text-[9px] font-mono px-1.5 py-0.5 rounded bg-white/5 border border-white/10 text-neutral-300">${escapeHtml(t.engine)}</span>` : ''}
            <span class="text-[10px] font-mono px-1.5 py-0.5 rounded bg-white/10 border border-white/15 text-white">${escapeHtml(t.status)}</span>
          </div>
        </div>
        <p class="text-[11px] text-neutral-300 truncate">${escapeHtml(t.stage || t.status)}</p>
        <div class="h-1.5 rounded-full bg-white/10 overflow-hidden">
          <div class="h-full bg-accent-fill transition-all ${t.status === 'DOWNLOADING' ? 'dc-progress-active' : ''}" style="width: ${Math.min(100, Number(t.percentage || 0))}%"></div>
        </div>
        <div class="flex items-center justify-between gap-2 text-[10px] font-mono text-neutral-400">
          <span>${formatBytes(t.downloaded_bytes)} / ${formatBytes(t.total_bytes)}${Number(t.peers || 0) > 0 ? ` · ${Number(t.peers)} peers` : ''}</span>
          <span class="text-white">${speedText || `${Number(t.percentage || 0).toFixed(1)}%`}${etaText ? ` · ${escapeHtml(etaText)}` : ''}</span>
        </div>
        ${btns.length ? `<div class="flex items-center gap-1.5 pt-1">${btns.join('')}</div>` : ''}
        ${t.error ? `<p class="text-[10px] font-mono text-neutral-300 truncate">${escapeHtml(t.error)}</p>` : ''}
      </div>
    `;
  }).join('');
}

async function refreshAdminTransfers() {
  try {
    const data = await window.dcApi.getActiveTransfers();
    adminState.transfers = data.transfers || [];
    renderAdminTransfers();
  } catch (_) {}
}

// ==================== All User Media Library ====================
function renderAdminMedia() {
  const box = document.getElementById('admin-media-list');
  const countEl = document.getElementById('admin-media-list-count');
  const searchEl = document.getElementById('admin-media-search');
  const ownerFilterEl = document.getElementById('admin-media-owner-filter');
  if (!box) return;

  const query = (searchEl?.value || '').trim().toLowerCase();
  const ownerFilter = (ownerFilterEl?.value || '').trim().toLowerCase();

  const filtered = (adminState.media || []).filter((item) => {
    const owner = (item.owner_username || 'system').trim();
    if (ownerFilter && owner.toLowerCase() !== ownerFilter) return false;
    if (!query) return true;
    return (
      String(item.title || '').toLowerCase().includes(query) ||
      owner.toLowerCase().includes(query) ||
      String(item.source || '').toLowerCase().includes(query)
    );
  });

  if (countEl) countEl.textContent = String(filtered.length);
  if (!filtered.length) {
    box.innerHTML = '<p class="text-neutral-400 font-mono col-span-full">No matching user media found.</p>';
    return;
  }

  box.innerHTML = filtered.map((m) => {
    const owner = (m.owner_username || 'system').trim();
    const statusLabel = m.status === 'REMOTE_ONLY' ? 'CLOUD' : (m.status === 'LOCAL_READY' || m.status === 'READY' ? 'LOCAL' : (m.status || 'MEDIA'));
    const sourceLabel = (m.source || 'LOCAL').toUpperCase();
    const dlUrl = window.dcApi.getDeviceDownloadUrl(m.video_id);
    return `
      <div class="p-3.5 rounded-xl bg-white/[0.04] border border-white/10 flex flex-col justify-between gap-2.5">
        <div class="flex items-start justify-between gap-2 min-w-0">
          <div class="min-w-0 flex-1">
            <p class="font-semibold text-white truncate" title="${escapeHtml(m.title || m.video_id)}">${escapeHtml(m.title || m.video_id)}</p>
            <div class="flex flex-wrap items-center gap-1.5 mt-1 text-[10px] font-mono text-neutral-300">
              <span class="px-1.5 py-0.5 rounded bg-white/10 border border-white/20 text-white">@${escapeHtml(owner)}</span>
              <span class="px-1.5 py-0.5 rounded bg-white/5 border border-white/15">${escapeHtml(statusLabel)}</span>
              <span class="px-1.5 py-0.5 rounded bg-white/5 border border-white/10">${escapeHtml(sourceLabel)}</span>
              <span>${formatBytes(m.file_size_bytes)}</span>
            </div>
          </div>
          <div class="flex items-center gap-1.5 shrink-0">
            <a href="${escapeHtml(dlUrl)}" download title="Download to device" class="px-2.5 py-1 rounded-lg text-[10px] font-mono bg-white/10 hover:bg-white/20 text-white border border-white/15 transition">Download</a>
            <button type="button" onclick="adminDeleteMedia('${escapeHtml(m.video_id)}', '${escapeHtml(m.title || m.video_id)}')" class="px-2.5 py-1 rounded-lg text-[10px] font-mono bg-white/5 hover:bg-white/15 text-neutral-300 hover:text-white border border-white/15 transition">Delete</button>
          </div>
        </div>
      </div>
    `;
  }).join('');
}

async function adminDeleteMedia(videoId, title) {
  const ok = await showConfirmDialog({
    title: 'Delete Media',
    message: `Remove "${title}" from the server library?`,
    confirmLabel: 'Delete',
  });
  if (!ok) return;
  try {
    await window.dcApi.deleteMedia(videoId);
    showToast('Media deleted', 'success');
    await refreshAdminMedia();
    refreshAdminHealth();
    refreshAdminStorage();
  } catch (err) {
    showToast(err.message || 'Failed to delete media', 'error');
  }
}

async function refreshAdminMedia() {
  try {
    const res = await window.dcApi.listMedia({ page: 1, limit: 100 });
    adminState.media = res.items || [];
    const ownerFilterEl = document.getElementById('admin-media-owner-filter');
    if (ownerFilterEl) {
      const prevVal = ownerFilterEl.value;
      const owners = Array.from(
        new Set(adminState.media.map((m) => (m.owner_username || 'system').trim()).filter(Boolean))
      ).sort((a, b) => a.localeCompare(b));
      ownerFilterEl.innerHTML = `<option value="">All Users (${adminState.media.length})</option>` +
        owners.map((o) => `<option value="${escapeHtml(o)}">@${escapeHtml(o)}</option>`).join('');
      if (owners.includes(prevVal)) ownerFilterEl.value = prevVal;
    }
    renderAdminMedia();
  } catch (_) {}
}

// ==================== Browser Sessions ====================
async function refreshAdminSessions() {
  const listEl = document.getElementById('admin-sessions-list');
  if (!listEl) return;
  try {
    const data = await window.dcApi.getClientSessions();
    const sessions = data.sessions || [];
    if (!sessions.length) {
      listEl.innerHTML = '<p class="text-neutral-400 font-mono">No browser sessions recorded yet.</p>';
      return;
    }
    const myId = window.dcApi.clientId;
    listEl.innerHTML = sessions.map((s) => {
      const isCurrent = s.client_id === myId;
      const ips = [...(s.ip_history || [])].reverse();
      const changes = [...(s.ip_change_log || [])].reverse().slice(0, 6);
      return `
        <div class="p-3.5 rounded-xl bg-white/[0.04] border ${isCurrent ? 'border-white/40' : 'border-white/10'} space-y-2.5">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <div class="flex items-center gap-2">
              <span class="font-bold text-white">${escapeHtml(s.browser_name)} · ${escapeHtml(s.os_name)}</span>
              ${isCurrent ? '<span class="px-1.5 py-0.5 rounded bg-white text-black text-[10px] font-bold">This Browser</span>' : ''}
            </div>
            <span class="font-mono text-[11px] text-neutral-300">Visits: ${Number(s.visit_count || 1)} · CW: ${Number(s.continue_watching_count || 0)}</span>
          </div>
          <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2 font-mono text-[11px] text-neutral-300">
            <div>Current IP: <span class="text-white">${escapeHtml(s.current_ip || '--')}</span></div>
            <div>Last Seen: <span class="text-white">${escapeHtml(formatShortTimestamp(s.last_seen))}</span></div>
            <div>Language / TZ: <span class="text-neutral-200">${escapeHtml(s.language || '--')} · ${escapeHtml(s.timezone || '--')}</span></div>
            <div>Screen: <span class="text-neutral-200">${escapeHtml(s.screen || '--')}</span></div>
          </div>
          <div class="pt-2 border-t border-white/10 space-y-1">
            <p class="text-[10px] uppercase tracking-wider text-neutral-400 font-semibold">Logged IPs (${ips.length})</p>
            <div class="flex flex-wrap gap-1.5">
              ${ips.map((e) => `<span class="px-2 py-0.5 rounded bg-white/5 border border-white/10 font-mono text-[10px] text-neutral-200">${escapeHtml(e.ip)} (${Number(e.seen_count || 1)}x · ${escapeHtml(formatShortTimestamp(e.last_seen))})</span>`).join('')}
            </div>
          </div>
          ${changes.length > 0 ? `
            <div class="pt-1.5 space-y-1">
              <p class="text-[10px] uppercase tracking-wider text-neutral-400 font-semibold">Recent IP Events</p>
              <div class="space-y-0.5 font-mono text-[10px] text-neutral-300">
                ${changes.map((c) => `<div>${escapeHtml(formatShortTimestamp(c.changed_at))} — ${c.event === 'ip_changed' ? `${escapeHtml(c.previous_ip || '?')} -> ${escapeHtml(c.ip)}` : `Initial ${escapeHtml(c.ip)}`}</div>`).join('')}
              </div>
            </div>
          ` : ''}
        </div>
      `;
    }).join('');
  } catch (err) {
    listEl.innerHTML = `<p class="text-neutral-300">${escapeHtml(err.message || 'Failed to load sessions')}</p>`;
  }
}

document.addEventListener('DOMContentLoaded', async () => {
  applyTheme(localStorage.getItem('dc_theme') || 'dark', { animate: false });
  refreshIcons();

  try {
    const me = await window.dcApi.getMe();
    if (!me || me.role !== 'admin') {
      window.location.href = '/';
      return;
    }
  } catch (_) {
    window.location.href = '/';
    return;
  }

  refreshAdminHealth();
  refreshAdminStorage();
  refreshAdminVpn(false);
  refreshAdminWireguard();
  refreshAdminTransfers();
  refreshAdminMedia();
  refreshAdminSessions();

  setInterval(refreshAdminHealth, 5000);
  setInterval(() => refreshAdminVpn(false), 10000);
  setInterval(renderAdminVpn, 1000);
  setInterval(refreshAdminTransfers, 2000);

  document.getElementById('theme-toggle-btn').addEventListener('click', (e) => {
    const cur = document.documentElement.getAttribute('data-theme') === 'light' ? 'light' : 'dark';
    applyTheme(cur === 'dark' ? 'light' : 'dark', { animate: true, originEl: e.currentTarget });
  });

  document.getElementById('admin-refresh-all-btn').addEventListener('click', () => {
    refreshAdminHealth();
    refreshAdminStorage();
    refreshAdminVpn(true);
    refreshAdminWireguard();
    refreshAdminTransfers();
    refreshAdminMedia();
    refreshAdminSessions();
    showToast('Server telemetry refreshed', 'info');
  });

  document.getElementById('admin-vpn-refresh-btn').addEventListener('click', () => refreshAdminVpn(true));
  document.getElementById('admin-storage-refresh-btn').addEventListener('click', refreshAdminStorage);
  document.getElementById('admin-media-refresh-btn')?.addEventListener('click', refreshAdminMedia);
  document.getElementById('admin-media-search')?.addEventListener('input', renderAdminMedia);
  document.getElementById('admin-media-owner-filter')?.addEventListener('change', renderAdminMedia);
  document.getElementById('admin-sessions-refresh-btn').addEventListener('click', refreshAdminSessions);
  document.getElementById('admin-transfers-clear-btn').addEventListener('click', async () => {
    try {
      await window.dcApi.clearFinishedTransfers();
      await refreshAdminTransfers();
    } catch (err) {
      showToast(err.message || 'Failed to clear transfers', 'error');
    }
  });

  document.getElementById('admin-scan-local-btn').addEventListener('click', async () => {
    try {
      const res = await window.dcApi.scanLocal();
      showToast(`Scanned ${res.scanned} files, added ${res.added} new.`, 'success');
      refreshAdminHealth();
      refreshAdminStorage();
    } catch (err) {
      showToast(err.message || 'Local scan failed', 'error');
    }
  });

  document.getElementById('admin-clear-cache-btn').addEventListener('click', async () => {
    const ok = await showConfirmDialog({
      title: 'Clear Cloud Cache',
      message: 'Clear locally cached Google Drive video files? Catalog records and watch progress are preserved.',
      confirmLabel: 'Clear Cache',
    });
    if (!ok) return;
    try {
      const res = await window.dcApi.clearCloudCache();
      showToast(`Cleared ${res.cleared_count} cached videos (${formatBytes(res.freed_bytes)} freed)`, 'success');
      refreshAdminStorage();
      refreshAdminHealth();
    } catch (err) {
      showToast(err.message || 'Failed to clear cloud cache', 'error');
    }
  });

  document.getElementById('admin-wg-upload-btn').addEventListener('click', () => {
    document.getElementById('admin-wg-file-input').click();
  });
  document.getElementById('admin-wg-file-input').addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const btn = document.getElementById('admin-wg-upload-btn');
    btn.disabled = true;
    try {
      const res = await window.dcApi.uploadWireguardConfig(file);
      showToast(res.message || 'WireGuard config uploaded', 'success');
      await refreshAdminWireguard();
      await refreshAdminVpn(true);
    } catch (err) {
      showToast(err.message || 'WireGuard upload failed', 'error');
    } finally {
      btn.disabled = false;
      e.target.value = '';
    }
  });

  document.getElementById('confirm-dialog-cancel-btn').addEventListener('click', () => resolveConfirmDialog(false));
  document.getElementById('confirm-dialog-ok-btn').addEventListener('click', () => resolveConfirmDialog(true));
  document.getElementById('confirm-dialog-modal').addEventListener('click', (e) => {
    if (e.target.id === 'confirm-dialog-modal') resolveConfirmDialog(false);
  });

  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') resolveConfirmDialog(false);
  });
});
