/**
 * driveConnector Cinema UI Controller
 * Manages Hero Spotlight, Custom Cinema HUD, Mini-Player, Up Next queue,
 * Folders, Playlists, Bulk Select, Drag-and-Drop Upload, Storage & Ctrl+K Palette.
 */

const state = {
  items: [],
  allItems: [],
  page: 1,
  limit: 24,
  totalPages: 1,
  total: 0,
  statusFilter: 'all',
  search: '',
  sort: 'newest',
  viewMode: localStorage.getItem('dc_view_mode') || 'grid',
  currentFolder: '',
  playlists: [],
  activePlaylistId: null,
  pendingPlaylistVideoIds: [],
  bulkMode: false,
  selectedIds: new Set(),
  activeVideo: null,
  activeAudioTrack: -1,
  userMuted: false,
  isMiniMode: false,
  hlsInstance: null,
  hlsSessionId: null,
  streamOffsetSec: 0,
  fullDurationSec: 0,
  spriteMediaKey: null,
  spriteStatus: null,
  spritePollTimer: null,
  hoverWindowStart: null,
  hoverAnimTimer: null,
  hoverFrameOffset: 0,
  preloadedSheets: new Set(),
  vttCues: [],
  customSubtitles: [],
  localTransfers: [],
  transfersMinimized: false,
  syncAuthMode: 'api_key',
  transfersTimer: null,
  progressTimer: null,
  hudTimer: null,
  upNextTimer: null,
  upNextTarget: null,
  upNextCancelled: false,
  statsTimer: null,
  exploreType: 'movie',
  exploreSearch: '',
  exploreItems: [],
  exploreActiveTitle: null,
  spotlightSlides: [],
  spotlightIndex: 0,
  spotlightTimer: null,
  spotlightPaused: false,
  clientSession: null,
  continueWatching: [],
  vpn: {
    connected: false,
    tunnelVerified: false,
    engines: { qbittorrent: false, stremio: false },
    status: 'checking',
    ip: null,
    vpnName: null,
    country: null,
    countryCode: null,
    countryFlag: null,
    city: null,
    region: null,
    organization: null,
    baseConnectedSeconds: 0,
    syncedAtMs: 0,
    error: null,
  },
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

function formatDisplayTitle(rawTitle) {
  const raw = String(rawTitle || '').trim();
  if (!raw) return 'Untitled Media';
  const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(raw);
  const isLongToken = raw.length >= 36 && !/\s/.test(raw);
  if (isUuid) return `Media · ${raw.slice(0, 8).toUpperCase()}`;
  if (isLongToken) return `Media · ${raw.slice(0, 10)}…${raw.slice(-6)}`;
  return raw;
}

function formatBytes(bytes) {
  const b = Number(bytes || 0);
  if (b <= 0) return '0 MB';
  if (b < 1024 * 1024) return (b / 1024).toFixed(1) + ' KB';
  if (b < 1024 * 1024 * 1024) return (b / (1024 * 1024)).toFixed(1) + ' MB';
  return (b / (1024 * 1024 * 1024)).toFixed(2) + ' GB';
}

function formatDuration(sec) {
  const s = Math.max(0, Math.floor(Number(sec || 0)));
  if (!s) return '';
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  const pad = (n) => String(n).padStart(2, '0');
  return h > 0 ? `${h}:${pad(m)}:${pad(r)}` : `${m}:${pad(r)}`;
}

function formatEta(sec) {
  const s = Math.max(0, Math.floor(Number(sec || 0)));
  if (s <= 0) return '';
  if (s < 60) return `ETA ${s}s`;
  return `ETA ${Math.floor(s / 60)}m ${s % 60}s`;
}

function refreshIcons() {
  if (window.lucide) window.lucide.createIcons();
}

function showToast(message, type = 'info') {
  const box = document.getElementById('toast-container');
  const colors = {
    info: 'border-white/20 bg-[#111114]/95 text-neutral-100',
    success: 'border-white/30 bg-[#18181b]/95 text-white',
    error: 'border-white/40 bg-[#18181b]/95 text-white',
  };
  const el = document.createElement('div');
  el.className = `pointer-events-auto px-4 py-2.5 rounded-xl border text-xs font-medium shadow-xl backdrop-blur-md transition ${colors[type] || colors.info}`;
  el.textContent = message;
  box.appendChild(el);
  setTimeout(() => el.remove(), 4000);
}

// ==================== Custom Monochrome Dialogs & Click Ripple ====================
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

function showConfirmDialog({
  title = 'Confirm Action',
  message = 'Are you sure you want to continue?',
  confirmLabel = 'Confirm',
  cancelLabel = 'Cancel',
} = {}) {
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

function openDetailDialog(slide) {
  if (!slide) return;
  const modal = document.getElementById('detail-dialog-modal');
  if (!modal) return;
  const posterEl = document.getElementById('detail-dialog-poster');
  const titleEl = document.getElementById('detail-dialog-title');
  const typeEl = document.getElementById('detail-dialog-type');
  const metaEl = document.getElementById('detail-dialog-meta');
  const genresEl = document.getElementById('detail-dialog-genres');
  const overviewEl = document.getElementById('detail-dialog-overview');
  const playBtn = document.getElementById('detail-dialog-play-btn');

  titleEl.textContent = slide.title || 'Title Details';
  typeEl.textContent = String(slide.badgeType || 'MEDIA').toUpperCase();
  metaEl.textContent = slide.metaText || '';
  overviewEl.textContent = slide.overview || 'No description available.';
  genresEl.innerHTML = (slide.genres || [])
    .map((g) => `<span class="px-2 py-0.5 rounded bg-white/10 border border-white/15 text-neutral-200">${escapeHtml(g)}</span>`)
    .join('');

  if (slide.posterUrl) {
    posterEl.src = slide.posterUrl;
    posterEl.alt = slide.title || '';
    posterEl.classList.remove('hidden');
  } else {
    posterEl.removeAttribute('src');
    posterEl.classList.add('hidden');
  }

  playBtn.onclick = () => {
    modal.classList.add('hidden');
    if (slide.kind === 'library' && slide.videoId) {
      openPlayer(slide.videoId);
    } else if (slide.stremioId) {
      openExploreTitle(slide.stremioId, slide.stremioType || 'movie', slide.title || '');
    }
  };

  modal.classList.remove('hidden');
  refreshIcons();
}

function attachButtonRipple() {
  if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  document.addEventListener('pointerdown', (e) => {
    const btn = e.target?.closest?.('button');
    if (!btn || btn.disabled) return;
    const rect = btn.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const size = Math.max(rect.width, rect.height);
    const ripple = document.createElement('span');
    ripple.className = 'dc-ripple';
    ripple.style.width = `${size}px`;
    ripple.style.height = `${size}px`;
    ripple.style.left = `${e.clientX - rect.left - size / 2}px`;
    ripple.style.top = `${e.clientY - rect.top - size / 2}px`;
    btn.appendChild(ripple);
    setTimeout(() => ripple.remove(), 500);
  });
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

// ==================== Monochrome Dark / Light Mode (Animated 1s Transform) ====================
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
          {
            duration: 950,
            easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
            pseudoElement: '::view-transition-new(root)',
          },
        );
      }).catch(() => {});
      return;
    } catch (_) {}
  }

  // Fallback ~1s smooth radial curtain + surface transition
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

// ==================== Health & Storage Analytics ====================
async function refreshHealth() {
  try {
    const h = await window.dcApi.getHealth();
    document.getElementById('health-status-text').textContent = 'Online';
    document.getElementById('health-dot').className = 'w-2 h-2 rounded-full bg-white';
    document.getElementById('health-db-badge').textContent = `DB: ${(h.db_backend || 'ready').toUpperCase()}`;
    if (h.storage && h.storage.total_bytes > 0) {
      document.getElementById('health-storage-text').textContent =
        `Free: ${formatBytes(h.storage.free_bytes)} / ${formatBytes(h.storage.total_bytes)}`;
    }
    if (h.system) {
      document.getElementById('health-cpu-text').textContent = `CPU: ${h.system.cpu_percent || 0}%`;
      document.getElementById('health-ram-text').textContent =
        `RAM: ${h.system.ram_used_gb || 0}/${h.system.ram_total_gb || 0} GB`;
    }
    document.getElementById('health-uptime-text').textContent = `Uptime: ${Math.floor(h.uptime_seconds || 0)}s`;
    if (h.build) {
      const ghLink = document.getElementById('footer-github-link');
      const verBadge = document.getElementById('footer-version-badge');
      const updText = document.getElementById('footer-updated-text');
      if (ghLink && h.build.repo_url) ghLink.href = h.build.repo_url;
      if (verBadge) {
        const commit = h.build.git_commit ? ` · ${h.build.git_commit}` : '';
        verBadge.textContent = `v${h.build.version || h.version || '2.0.0'}${commit}`;
      }
      if (updText) {
        updText.textContent = `Last updated: ${formatShortTimestamp(h.build.last_updated)}`;
      }
    }
  } catch (_) {
    document.getElementById('health-status-text').textContent = 'Offline';
    document.getElementById('health-dot').className = 'w-2 h-2 rounded-full border border-neutral-400';
  }
}

// ==================== Browser Session, IP History & Per-Browser Continue Watching ====================
async function initClientSession() {
  try {
    const meta = {
      language: navigator.language || '',
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || '',
      platform: navigator.platform || '',
      screen: `${window.screen?.width || 0}x${window.screen?.height || 0}`,
    };
    const res = await window.dcApi.registerClientSession(meta);
    state.clientSession = res;
    state.continueWatching = Array.isArray(res.continue_watching) ? res.continue_watching : [];
    const sessTextEl = document.getElementById('footer-session-text');
    if (sessTextEl) {
      sessTextEl.textContent = `${res.browser_name || 'Browser'} (${res.os_name || ''}) · ${res.current_ip || '--'}`;
    }
    const cwBadge = document.getElementById('continue-browser-badge');
    if (cwBadge) {
      cwBadge.textContent = `${res.browser_name || 'Browser'} · This Browser`;
    }
    if (res.ip_updated) {
      showToast(`IP change logged for ${res.browser_name}: ${res.current_ip}`, 'info');
    }
    renderContinueWatching();
  } catch (_) {}
}

async function openSessionsModal() {
  const modal = document.getElementById('sessions-modal');
  const listEl = document.getElementById('sessions-list');
  if (!modal || !listEl) return;
  modal.classList.remove('hidden');
  refreshIcons();
  listEl.innerHTML = '<p class="text-neutral-300 font-mono">Loading browser profiles &amp; IP log...</p>';
  try {
    const data = await window.dcApi.getClientSessions();
    const sessions = data.sessions || [];
    if (sessions.length === 0) {
      listEl.innerHTML = '<p class="text-neutral-300">No browser sessions recorded yet.</p>';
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
          <div class="grid grid-cols-1 sm:grid-cols-2 gap-1.5 font-mono text-[11px] text-neutral-300">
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
    listEl.innerHTML = `<p class="text-neutral-200">${escapeHtml(err.message || 'Failed to load sessions')}</p>`;
  }
}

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
  if (!state.vpn.connected || !state.vpn.syncedAtMs) return 0;
  const elapsed = Math.max(0, Math.floor((Date.now() - state.vpn.syncedAtMs) / 1000));
  return Math.max(0, Number(state.vpn.baseConnectedSeconds || 0) + elapsed);
}

function buildFlagHtml(countryCode, countryFlag, countryName) {
  const cc = String(countryCode || '').trim().toLowerCase();
  const emoji = String(countryFlag || '').trim();
  const label = escapeHtml(countryName || cc.toUpperCase() || 'VPN');
  if (/^[a-z]{2}$/.test(cc)) {
    const fallback = escapeHtml(emoji || cc.toUpperCase());
    return `<img src="https://flagcdn.com/w40/${cc}.png" srcset="https://flagcdn.com/w80/${cc}.png 2x" alt="${label} flag" class="w-4 h-3 rounded-[2px] object-cover border border-white/20 shrink-0" onerror="this.style.display='none';if(this.nextElementSibling)this.nextElementSibling.classList.remove('hidden');" /><span class="hidden text-xs leading-none">${fallback}</span>`;
  }
  if (emoji) {
    return `<span class="text-xs leading-none" aria-label="${label} flag">${escapeHtml(emoji)}</span>`;
  }
  return '';
}

function renderVpnUi() {
  const dotEl = document.getElementById('vpn-status-dot');
  const flagWrap = document.getElementById('vpn-flag-wrap');
  const labelEl = document.getElementById('vpn-status-label');
  const locSep = document.getElementById('vpn-location-sep');
  const locEl = document.getElementById('vpn-location-text');
  const ipEl = document.getElementById('vpn-ip-text');
  const timeEl = document.getElementById('vpn-time-text');
  const modalDot = document.getElementById('stremio-vpn-dot');
  const modalFlag = document.getElementById('stremio-vpn-flag');
  const modalState = document.getElementById('stremio-vpn-state');
  const modalProvider = document.getElementById('stremio-vpn-provider');
  const modalCountry = document.getElementById('stremio-vpn-country');
  const modalCity = document.getElementById('stremio-vpn-city');
  const modalIp = document.getElementById('stremio-vpn-ip');
  const modalTime = document.getElementById('stremio-vpn-time');
  const modalDiag = document.getElementById('stremio-vpn-diag');
  if (!dotEl || !labelEl) return;

  if (state.vpn.status === 'checking') {
    dotEl.className = 'w-2 h-2 rounded-full border border-neutral-400 animate-pulse shrink-0';
    if (flagWrap) { flagWrap.classList.add('hidden'); flagWrap.innerHTML = ''; }
    labelEl.textContent = 'VPN: Checking...';
    if (locSep) locSep.classList.add('hidden');
    if (locEl) { locEl.classList.add('hidden'); locEl.textContent = ''; }
    if (ipEl) ipEl.textContent = '--';
    if (timeEl) timeEl.textContent = '--';
    if (modalDot) modalDot.className = 'w-2.5 h-2.5 rounded-full border border-neutral-400 animate-pulse shrink-0';
    if (modalFlag) { modalFlag.classList.add('hidden'); modalFlag.innerHTML = ''; }
    if (modalState) modalState.textContent = 'VPN: Checking...';
    if (modalProvider) modalProvider.textContent = '--';
    if (modalCountry) modalCountry.textContent = '--';
    if (modalCity) modalCity.textContent = '--';
    if (modalIp) modalIp.textContent = '--';
    if (modalTime) modalTime.textContent = 'Time: --';
    if (modalDiag) modalDiag.textContent = 'Tunnel: Checking...';
    return;
  }

  if (state.vpn.connected) {
    const dur = formatVpnDuration(getLiveVpnSeconds());
    const ipText = state.vpn.ip || 'IP Hidden';
    const provider = state.vpn.vpnName || 'WireGuard';
    const countryName = state.vpn.country || '';
    const cityName = state.vpn.city || '';
    const locationParts = [cityName, countryName].filter(Boolean);
    const locationText = locationParts.join(', ');
    const flagHtml = buildFlagHtml(state.vpn.countryCode, state.vpn.countryFlag, countryName);
    const countryDisplay = countryName
      ? (state.vpn.countryCode ? `${countryName} (${state.vpn.countryCode})` : countryName)
      : '--';
    const engines = state.vpn.engines || {};
    const qbitTxt = engines.qbittorrent ? 'qBittorrent Ready' : 'qBittorrent Starting...';
    const diagText = state.vpn.tunnelVerified
      ? `Tunnel Verified · ${qbitTxt}`
      : 'Handshake Pending (no public IP yet) — run: docker compose restart gluetun && docker compose up -d --force-recreate qbittorrent';

    dotEl.className = 'w-2 h-2 rounded-full bg-white shrink-0';
    if (flagWrap) {
      if (flagHtml) {
        if (flagWrap.dataset.flagKey !== `${state.vpn.countryCode || ''}:${state.vpn.countryFlag || ''}`) {
          flagWrap.innerHTML = flagHtml;
          flagWrap.dataset.flagKey = `${state.vpn.countryCode || ''}:${state.vpn.countryFlag || ''}`;
        }
        flagWrap.classList.remove('hidden');
      } else {
        flagWrap.classList.add('hidden');
        flagWrap.innerHTML = '';
        flagWrap.dataset.flagKey = '';
      }
    }
    labelEl.textContent = provider;
    if (locSep) locSep.classList.toggle('hidden', !locationText);
    if (locEl) {
      locEl.textContent = locationText;
      locEl.classList.toggle('hidden', !locationText);
    }
    if (ipEl) ipEl.textContent = ipText;
    if (timeEl) timeEl.textContent = dur;

    if (modalDot) modalDot.className = 'w-2.5 h-2.5 rounded-full bg-white shrink-0';
    if (modalFlag) {
      if (flagHtml) {
        if (modalFlag.dataset.flagKey !== `${state.vpn.countryCode || ''}:${state.vpn.countryFlag || ''}`) {
          modalFlag.innerHTML = flagHtml;
          modalFlag.dataset.flagKey = `${state.vpn.countryCode || ''}:${state.vpn.countryFlag || ''}`;
        }
        modalFlag.classList.remove('hidden');
      } else {
        modalFlag.classList.add('hidden');
        modalFlag.innerHTML = '';
        modalFlag.dataset.flagKey = '';
      }
    }
    if (modalState) modalState.textContent = `Connected · ${provider}`;
    if (modalProvider) modalProvider.textContent = provider;
    if (modalCountry) modalCountry.textContent = countryDisplay;
    if (modalCity) modalCity.textContent = cityName || '--';
    if (modalIp) modalIp.textContent = ipText;
    if (modalTime) modalTime.textContent = `Connected: ${dur}`;
    if (modalDiag) {
      modalDiag.textContent = diagText;
      modalDiag.className = `pt-2 border-t border-white/10 text-[11px] font-mono ${state.vpn.tunnelVerified ? 'text-white' : 'text-neutral-300'}`;
    }
    return;
  }

  dotEl.className = 'w-2 h-2 rounded-full border border-neutral-500 shrink-0';
  if (flagWrap) { flagWrap.classList.add('hidden'); flagWrap.innerHTML = ''; flagWrap.dataset.flagKey = ''; }
  labelEl.textContent = 'VPN: Disconnected';
  if (locSep) locSep.classList.add('hidden');
  if (locEl) { locEl.classList.add('hidden'); locEl.textContent = ''; }
  if (ipEl) ipEl.textContent = 'No IP';
  if (timeEl) timeEl.textContent = '--';
  if (modalDot) modalDot.className = 'w-2.5 h-2.5 rounded-full border border-neutral-500 shrink-0';
  if (modalFlag) { modalFlag.classList.add('hidden'); modalFlag.innerHTML = ''; modalFlag.dataset.flagKey = ''; }
  if (modalState) modalState.textContent = 'VPN: Disconnected';
  if (modalProvider) modalProvider.textContent = state.vpn.vpnName || 'Not connected';
  if (modalCountry) modalCountry.textContent = '--';
  if (modalCity) modalCity.textContent = '--';
  if (modalIp) modalIp.textContent = state.vpn.error ? `Offline (${state.vpn.error})` : 'Not connected';
  if (modalTime) modalTime.textContent = 'Not connected';
  if (modalDiag) {
    modalDiag.textContent = state.vpn.error || 'Tunnel offline — upload WireGuard .conf or start Gluetun';
    modalDiag.className = 'pt-2 border-t border-white/10 text-[11px] font-mono text-neutral-400';
  }
}

async function refreshVpnStatus(force = false) {
  try {
    const v = await window.dcApi.getVpnStatus(force);
    state.vpn = {
      connected: Boolean(v.connected),
      tunnelVerified: Boolean(v.tunnel_verified ?? v.ip),
      engines: v.engines || { qbittorrent: false, stremio: Boolean(v.connected) },
      status: v.connected ? 'connected' : (v.status || 'disconnected'),
      ip: v.ip || null,
      vpnName: v.vpn_name || null,
      country: v.country || null,
      countryCode: v.country_code || null,
      countryFlag: v.country_flag || null,
      city: v.city || null,
      region: v.region || null,
      organization: v.organization || null,
      baseConnectedSeconds: Number(v.connected_seconds || 0),
      syncedAtMs: Date.now(),
      error: v.error || null,
    };
  } catch (err) {
    state.vpn = {
      connected: false,
      tunnelVerified: false,
      engines: { qbittorrent: false, stremio: false },
      status: 'disconnected',
      ip: null,
      vpnName: null,
      country: null,
      countryCode: null,
      countryFlag: null,
      city: null,
      region: null,
      organization: null,
      baseConnectedSeconds: 0,
      syncedAtMs: 0,
      error: err?.message || 'Status error',
    };
  }
  renderVpnUi();
}

async function refreshWireguardInfo() {
  const statusEl = document.getElementById('vpn-wg-config-status');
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
    statusEl.className = 'text-[11px] font-mono text-slate-400 truncate';
  }
}

async function openStorageModal() {
  document.getElementById('storage-modal').classList.remove('hidden');
  const listEl = document.getElementById('storage-breakdown-list');
  listEl.textContent = 'Measuring storage...';
  try {
    const s = await window.dcApi.getStorageBreakdown();
    const total = Math.max(1, s.total_bytes || 1);
    document.getElementById('storage-bar-videos').style.width = `${Math.min(100, (s.videos_bytes / total) * 100)}%`;
    document.getElementById('storage-bar-meta').style.width = `${Math.min(100, (s.metadata_bytes / total) * 100)}%`;
    document.getElementById('storage-bar-db').style.width = `${Math.min(100, (s.db_bytes / total) * 100)}%`;
    const backend = String(s.db_backend || '').toLowerCase();
    const dbLabel = backend === 'mongodb' ? 'Catalog DB (MongoDB)' : 'SQLite Catalog DB';
    const dbValue = (backend === 'mongodb' && Number(s.db_bytes || 0) === 0) ? 'Atlas / External' : formatBytes(s.db_bytes);
    listEl.innerHTML = `
      <div class="flex justify-between"><span><span class="inline-block w-2 h-2 rounded-full bg-white mr-1.5"></span>Videos Folder:</span><span>${formatBytes(s.videos_bytes)}</span></div>
      <div class="flex justify-between"><span><span class="inline-block w-2 h-2 rounded-full bg-neutral-400 mr-1.5"></span>Posters &amp; Sprites:</span><span>${formatBytes(s.metadata_bytes)}</span></div>
      <div class="flex justify-between"><span><span class="inline-block w-2 h-2 rounded-full bg-neutral-600 mr-1.5"></span>${escapeHtml(dbLabel)}:</span><span>${escapeHtml(dbValue)}</span></div>
      <div class="flex justify-between text-neutral-300"><span>Cached Drive Videos (${s.cloud_cached_count}):</span><span>${formatBytes(s.cloud_cached_bytes)}</span></div>
      <div class="flex justify-between pt-1 border-t border-white/10 text-white"><span>Free Disk Space:</span><span>${formatBytes(s.free_bytes)} / ${formatBytes(s.total_bytes)}</span></div>
    `;
  } catch (err) {
    listEl.textContent = err.message;
  }
}

// ==================== Playlists ====================
async function loadPlaylists() {
  try {
    const data = await window.dcApi.getPlaylists();
    state.playlists = data.playlists || [];
    renderPlaylistsBar();
  } catch (_) {}
}

function renderPlaylistsBar() {
  const bar = document.getElementById('playlists-bar');
  if (!bar) return;
  if (state.playlists.length === 0) {
    bar.innerHTML = '<span class="text-xs text-slate-500">None yet</span>';
    return;
  }
  bar.innerHTML = state.playlists.map((pl) => {
    const active = state.activePlaylistId === pl.playlist_id;
    return `
      <span class="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs border ${active ? 'bg-white/15 border-white/30 text-white font-semibold' : 'bg-white/5 border-white/10 text-slate-300'}">
        <button type="button" onclick="togglePlaylistFilter('${escapeHtml(pl.playlist_id)}')" class="hover:text-white">${escapeHtml(pl.name)} (${(pl.video_ids || []).length})</button>
        <button type="button" onclick="removePlaylist('${escapeHtml(pl.playlist_id)}')" title="Delete playlist" class="text-neutral-400 hover:text-white ml-1">&times;</button>
      </span>
    `;
  }).join('');
}

function togglePlaylistFilter(plId) {
  state.activePlaylistId = state.activePlaylistId === plId ? null : plId;
  renderPlaylistsBar();
  applyClientFiltersAndRender();
}

async function removePlaylist(plId) {
  try {
    await window.dcApi.deletePlaylist(plId);
    if (state.activePlaylistId === plId) state.activePlaylistId = null;
    await loadPlaylists();
    applyClientFiltersAndRender();
  } catch (err) {
    showToast(err.message, 'error');
  }
}

// ==================== Library Loading, Hero & Filtering ====================
async function loadLibrary() {
  try {
    const serverStatus = ['REMOTE_ONLY', 'LOCAL_READY', 'DOWNLOADING'].includes(state.statusFilter)
      ? state.statusFilter
      : undefined;
    const data = await window.dcApi.listMedia({
      page: state.page,
      limit: state.limit,
      status: serverStatus,
      search: state.search || undefined,
    });
    state.allItems = data.items || [];
    state.total = data.total || 0;
    state.totalPages = data.total_pages || 1;
    applyClientFiltersAndRender();
  } catch (err) {
    showToast(err.message || 'Failed to load library', 'error');
  }
}

function applyClientFiltersAndRender() {
  let list = [...state.allItems];

  if (state.statusFilter === 'favorites') list = list.filter((v) => v.is_favorite);
  else if (state.statusFilter === 'watch_later') list = list.filter((v) => v.watch_later);
  else if (state.statusFilter === 'unwatched') list = list.filter((v) => !v.watched);

  if (state.activePlaylistId) {
    const pl = state.playlists.find((p) => p.playlist_id === state.activePlaylistId);
    const idSet = new Set(pl?.video_ids || []);
    list = list.filter((v) => idSet.has(v.video_id));
  }

  if (state.currentFolder) {
    list = list.filter((v) => {
      const fp = (v.folder_path || '').trim();
      return fp === state.currentFolder || fp.startsWith(state.currentFolder + '/');
    });
  }

  if (state.sort === 'title') list.sort((a, b) => (a.title || '').localeCompare(b.title || ''));
  else if (state.sort === 'largest') list.sort((a, b) => Number(b.file_size_bytes || 0) - Number(a.file_size_bytes || 0));

  state.items = list;
  renderHeroSpotlight();
  renderContinueWatching();
  renderBreadcrumbs();
  renderLibrary();
}

function inferResolutionTag(v) {
  if (v && v.resolution_tag) return String(v.resolution_tag);
  const w = Number((v && v.width) || 0);
  const h = Number((v && v.height) || 0);
  if (w > 0 || h > 0) {
    if (w >= 7600 || h >= 4200) return '8K';
    if (w >= 3800 || h >= 2000) return '4K';
    if (w >= 2500 || h >= 1400) return '1440p';
    if (w >= 1880 || h >= 1000) return '1080p';
    if (w >= 1240 || h >= 700) return '720p';
    if (w >= 800 || h >= 460) return '480p';
    return 'SD';
  }
  const name = String((v && v.title) || '');
  const m = name.match(/(?:^|[\s._\-\[\(])(8k|4k|2160p|1440p|1080p|720p|480p)(?:$|[\s._\-\]\)])/i);
  if (!m) return '';
  const tok = m[1].toUpperCase();
  return tok === '2160P' ? '4K' : tok.replace('P', 'p');
}

function resolutionBadgeHtml(tag, extraCls = '') {
  if (!tag) return '';
  let tone = 'bg-black/75 text-neutral-100 border-white/20';
  if (tag === '8K' || tag === '4K') tone = 'bg-white text-black border-white';
  else if (tag === '1440p' || tag === '1080p') tone = 'bg-neutral-200 text-black border-white/70';
  else if (tag === '720p') tone = 'bg-neutral-700 text-white border-white/30';
  return `<span class="px-1.5 py-0.5 rounded border text-[10px] font-mono font-bold tracking-wide backdrop-blur-md ${tone} ${extraCls}">${escapeHtml(tag)}</span>`;
}

function buildSpotlightSlides(catalogMovies = [], catalogSeries = []) {
  const slides = [];
  const movies = Array.isArray(catalogMovies) ? catalogMovies.slice(0, 6) : [];
  const series = Array.isArray(catalogSeries) ? catalogSeries.slice(0, 6) : [];
  const maxLen = Math.max(movies.length, series.length);

  for (let i = 0; i < maxLen; i++) {
    if (movies[i]) {
      const m = movies[i];
      slides.push({
        kind: 'stremio',
        stremioId: m.id,
        stremioType: 'movie',
        badgeType: 'MOVIE',
        title: m.name,
        posterUrl: m.poster || null,
        genres: m.genres || [],
        metaText: [m.release_info, m.imdb_rating ? `★ ${m.imdb_rating}` : ''].filter(Boolean).join(' • ') || 'Popular Movie',
        overview: m.description || 'Explore this movie with live Torrentio sources streamed securely over WireGuard VPN.',
      });
    }
    if (series[i]) {
      const s = series[i];
      slides.push({
        kind: 'stremio',
        stremioId: s.id,
        stremioType: 'series',
        badgeType: 'SERIES',
        title: s.name,
        posterUrl: s.poster || null,
        genres: s.genres || [],
        metaText: [s.release_info, s.imdb_rating ? `★ ${s.imdb_rating}` : ''].filter(Boolean).join(' • ') || 'Popular Series',
        overview: s.description || 'Browse seasons and episodes with live Torrentio sources over WireGuard VPN.',
      });
    }
  }

  const libPool = (state.allItems || []).filter((v) => v.poster_url).slice(0, 3);
  const fallbackLib = libPool.length ? libPool : (state.allItems || []).slice(0, 2);
  fallbackLib.forEach((v) => {
    const resTag = inferResolutionTag(v);
    slides.push({
      kind: 'library',
      videoId: v.video_id,
      badgeType: 'LIBRARY',
      isFavorite: Boolean(v.is_favorite),
      lastPosition: Number(v.last_position_seconds || 0),
      watched: Boolean(v.watched),
      title: formatDisplayTitle(v.title),
      posterUrl: v.poster_url || null,
      genres: resTag ? [resTag] : [],
      metaText: `${v.status || 'READY'} • ${formatBytes(v.file_size_bytes)}${resTag ? ` • ${resTag}` : ''}`,
      overview: v.folder_path ? `Folder: ${v.folder_path}` : 'Instant progressive range streaming from your media library.',
    });
  });

  state.spotlightSlides = slides;
  if (state.spotlightIndex >= slides.length) state.spotlightIndex = 0;
  renderHeroSpotlight();
  startSpotlightAutoAdvance();
}

async function loadSpotlightCatalog() {
  try {
    const [mvRes, srRes] = await Promise.all([
      window.dcApi.getStremioCatalog({ type: 'movie', limit: 6 }).catch(() => ({ items: [] })),
      window.dcApi.getStremioCatalog({ type: 'series', limit: 6 }).catch(() => ({ items: [] })),
    ]);
    buildSpotlightSlides(mvRes.items || [], srRes.items || []);
  } catch (_) {
    buildSpotlightSlides([], []);
  }
}

function goToSpotlightSlide(idx) {
  const total = state.spotlightSlides.length;
  if (!total) return;
  state.spotlightIndex = ((idx % total) + total) % total;
  renderHeroSpotlight(true);
}

function startSpotlightAutoAdvance() {
  clearInterval(state.spotlightTimer);
  if (state.spotlightSlides.length <= 1) return;
  state.spotlightTimer = setInterval(() => {
    if (state.spotlightPaused) return;
    const anyModalOpen = Array.from(document.querySelectorAll('[id$="-modal"]')).some(
      (el) => !el.classList.contains('hidden')
    );
    if (!anyModalOpen) goToSpotlightSlide(state.spotlightIndex + 1);
  }, 7000);
}

function renderHeroSpotlight(animate = false) {
  const hero = document.getElementById('hero-spotlight');
  if (!hero) return;
  if (state.search || state.currentFolder) {
    hero.classList.add('hidden');
    return;
  }
  if (!state.spotlightSlides.length && state.allItems.length) {
    buildSpotlightSlides([], []);
    return;
  }
  const slide = state.spotlightSlides[state.spotlightIndex];
  if (!slide) {
    hero.classList.add('hidden');
    return;
  }
  hero.classList.remove('hidden');

  const slideBody = document.getElementById('hero-slide-body');
  if (animate && slideBody) {
    slideBody.classList.remove('dc-slide-enter');
    void slideBody.offsetWidth;
    slideBody.classList.add('dc-slide-enter');
  }

  document.getElementById('hero-backdrop').style.backgroundImage = slide.posterUrl ? `url('${slide.posterUrl}')` : 'none';
  document.getElementById('hero-type-badge').textContent = slide.badgeType || 'FEATURED';
  const heroTitleEl = document.getElementById('hero-title');
  heroTitleEl.textContent = slide.title || 'Featured Title';
  heroTitleEl.title = slide.title || '';
  document.getElementById('hero-badge').textContent = slide.metaText || 'MEDIA';
  document.getElementById('hero-overview').textContent = slide.overview || '';
  document.getElementById('hero-genres').innerHTML = (slide.genres || [])
    .slice(0, 3)
    .map((g) => `<span class="px-2 py-0.5 rounded bg-white/10 border border-white/15 text-neutral-200">${escapeHtml(g)}</span>`)
    .join('');

  const posterWrap = document.getElementById('hero-poster-wrap');
  const posterImg = document.getElementById('hero-poster-img');
  if (posterWrap && posterImg) {
    if (slide.posterUrl) {
      posterImg.src = slide.posterUrl;
      posterImg.alt = slide.title || '';
      posterWrap.classList.remove('hidden');
    } else {
      posterWrap.classList.add('hidden');
    }
  }

  const playLabel = document.getElementById('hero-play-label');
  const playBtn = document.getElementById('hero-play-btn');
  const detailsBtn = document.getElementById('hero-details-btn');
  const favBtn = document.getElementById('hero-fav-btn');

  if (slide.kind === 'library' && slide.videoId) {
    const resume = Number(slide.lastPosition || 0) > 5 && !slide.watched;
    playLabel.textContent = resume ? `Resume (${formatDuration(slide.lastPosition)})` : 'Play Now';
    playBtn.onclick = () => openPlayer(slide.videoId);
    favBtn.classList.remove('hidden');
    favBtn.onclick = () => toggleFlag(slide.videoId, 'is_favorite', !slide.isFavorite);
  } else {
    playLabel.textContent = slide.stremioType === 'series' ? 'Browse Episodes & Play' : 'Find Streams & Play';
    playBtn.onclick = () => openExploreTitle(slide.stremioId, slide.stremioType || 'movie', slide.title || '');
    favBtn.classList.add('hidden');
  }
  if (detailsBtn) {
    detailsBtn.onclick = () => openDetailDialog(slide);
  }

  const total = state.spotlightSlides.length;
  const counterEl = document.getElementById('hero-slide-counter');
  if (counterEl) counterEl.textContent = `${state.spotlightIndex + 1} / ${total}`;
  const dotsEl = document.getElementById('hero-dots');
  if (dotsEl) {
    dotsEl.innerHTML = state.spotlightSlides.map((_, idx) => {
      const active = idx === state.spotlightIndex;
      return `<button type="button" onclick="goToSpotlightSlide(${idx})" aria-label="Slide ${idx + 1}" class="h-1.5 rounded-full transition-all ${active ? 'is-active w-6 bg-white' : 'w-2 bg-white/30 hover:bg-white/60'}"></button>`;
    }).join('');
  }
}

async function removeContinueWatchingItem(itemId, evt) {
  if (evt) evt.stopPropagation();
  try {
    const res = await window.dcApi.removeContinueWatching(itemId);
    state.continueWatching = res.items || [];
    renderContinueWatching();
  } catch (_) {}
}

function resumeContinueItem(idx) {
  const item = state.continueWatching[idx];
  if (!item) return;
  if (item.source_type === 'stremio' && item.imdb_id) {
    openExploreTitle(item.imdb_id, item.media_type || 'movie', item.title || '');
    return;
  }
  openPlayer(item.item_id);
}

function renderContinueWatching() {
  const section = document.getElementById('continue-section');
  const rail = document.getElementById('continue-rail');
  const list = Array.isArray(state.continueWatching) ? state.continueWatching : [];
  if (list.length === 0) {
    section.classList.add('hidden');
    rail.innerHTML = '';
    return;
  }
  section.classList.remove('hidden');
  rail.innerHTML = list.slice(0, 12).map((item, idx) => {
    const dur = Number(item.duration_seconds || 0);
    const pos = Number(item.position_seconds || 0);
    const pct = dur > 0 ? Math.min(100, Math.round((pos / dur) * 100)) : 25;
    const libMatch = (state.allItems || []).find((v) => v.video_id === item.item_id);
    const poster = item.poster_url || (libMatch && libMatch.poster_url) || '';
    const displayTitle = formatDisplayTitle(item.title);
    return `
      <div onclick="resumeContinueItem(${idx})" class="relative group shrink-0 w-60 rounded-xl bg-white/5 border border-white/10 hover:border-white/40 overflow-hidden cursor-pointer transition">
        <div class="relative aspect-video bg-neutral-900 flex items-center justify-center">
          ${poster ? `<img src="${escapeHtml(poster)}" alt="${escapeHtml(item.title)}" onerror="this.style.display='none'" class="w-full h-full object-cover" />` : `<i data-lucide="film" class="w-7 h-7 text-neutral-500"></i>`}
          <div class="absolute inset-0 bg-gradient-to-t from-black/85 via-transparent to-transparent"></div>
          <button type="button" onclick="removeContinueWatchingItem('${escapeHtml(item.item_id)}', event)" aria-label="Remove from Continue Watching" title="Remove" class="opacity-0 group-hover:opacity-100 absolute top-1.5 right-1.5 w-6 h-6 rounded-full bg-black/80 text-white border border-white/25 text-xs flex items-center justify-center transition">&times;</button>
          <span class="absolute bottom-2 left-2 px-1.5 py-0.5 rounded bg-black/80 text-[10px] font-mono text-white">Resume ${formatDuration(pos)}</span>
          <div class="absolute bottom-0 inset-x-0 h-1 bg-white/15"><div class="h-full bg-accent-fill" style="width:${pct}%"></div></div>
        </div>
        <div class="p-2.5"><p title="${escapeHtml(item.title)}" class="text-xs font-medium text-white truncate">${escapeHtml(displayTitle)}</p></div>
      </div>
    `;
  }).join('');
  refreshIcons();
}

function renderBreadcrumbs() {
  const el = document.getElementById('folder-breadcrumbs');
  if (!state.currentFolder) {
    el.classList.add('hidden');
    el.innerHTML = '';
    return;
  }
  el.classList.remove('hidden');
  const parts = state.currentFolder.split('/').filter(Boolean);
  let acc = '';
  const crumbs = [`<button type="button" onclick="selectFolder('')" class="hover:text-white underline">All</button>`];
  parts.forEach((p) => {
    acc = acc ? `${acc}/${p}` : p;
    const target = acc;
    crumbs.push(`<span>/</span><button type="button" onclick="selectFolder('${escapeHtml(target)}')" class="hover:text-white">${escapeHtml(p)}</button>`);
  });
  el.innerHTML = crumbs.join(' ');
}

function selectFolder(folderPath) {
  state.currentFolder = folderPath;
  if (state.viewMode === 'folders') {
    state.viewMode = 'grid';
    updateViewButtons();
  }
  applyClientFiltersAndRender();
}

function statusBadge(status) {
  const map = {
    LOCAL_READY: { text: 'LOCAL', cls: 'bg-white/15 text-white border-white/30' },
    READY: { text: 'LOCAL', cls: 'bg-white/15 text-white border-white/30' },
    REMOTE_ONLY: { text: 'CLOUD', cls: 'bg-white/5 text-neutral-200 border-white/20' },
    DOWNLOADING: { text: 'DOWNLOADING', cls: 'bg-white/10 text-neutral-200 border-white/25' },
    PROCESSING: { text: 'PROCESSING', cls: 'bg-white/10 text-neutral-200 border-white/25' },
    FAILED: { text: 'FAILED', cls: 'bg-white/5 text-neutral-400 border-white/25' },
  };
  return map[status] || { text: status || 'MEDIA', cls: 'bg-white/10 text-neutral-300 border-white/15' };
}

function renderLibrary() {
  const grid = document.getElementById('media-grid');
  const foldersGrid = document.getElementById('folders-grid');
  const empty = document.getElementById('empty-state');
  const countBadge = document.getElementById('library-count-badge');
  const pagBar = document.getElementById('pagination-bar');

  const items = state.items;
  countBadge.textContent = `${items.length} ${items.length === 1 ? 'item' : 'items'}`;

  if (state.viewMode === 'folders' && !state.currentFolder) {
    grid.classList.add('hidden');
    foldersGrid.classList.remove('hidden');
    const folderGroups = {};
    state.allItems.forEach((v) => {
      const fp = (v.folder_path || '').trim() || 'Root Library';
      if (!folderGroups[fp]) folderGroups[fp] = { path: v.folder_path || '', name: fp, count: 0, poster: v.poster_url };
      folderGroups[fp].count++;
      if (!folderGroups[fp].poster && v.poster_url) folderGroups[fp].poster = v.poster_url;
    });
    const list = Object.values(folderGroups).sort((a, b) => a.name.localeCompare(b.name));
    if (list.length === 0) {
      foldersGrid.innerHTML = '';
      empty.classList.remove('hidden');
    } else {
      empty.classList.add('hidden');
      foldersGrid.innerHTML = list.map((f) => `
        <button type="button" onclick="selectFolder('${escapeHtml(f.path)}')" class="text-left rounded-2xl bg-white/[0.03] hover:bg-white/[0.07] border border-white/10 hover:border-white/25 overflow-hidden transition group">
          <div class="aspect-video bg-slate-900 relative flex items-center justify-center">
            ${f.poster ? `<img src="${escapeHtml(f.poster)}" alt="" class="w-full h-full object-cover opacity-70 group-hover:opacity-90 transition" />` : `<i data-lucide="folder" class="w-10 h-10 text-accent"></i>`}
            <span class="absolute bottom-2 right-2 px-2 py-0.5 rounded bg-black/75 text-[11px] font-mono text-white">${f.count} ${f.count === 1 ? 'item' : 'items'}</span>
          </div>
          <div class="p-3 flex items-center gap-2">
            <i data-lucide="folder" class="w-4 h-4 text-accent shrink-0"></i>
            <span class="text-sm font-semibold text-white truncate">${escapeHtml(f.name)}</span>
          </div>
        </button>
      `).join('');
    }
    pagBar.classList.add('hidden');
    refreshIcons();
    return;
  }

  foldersGrid.classList.add('hidden');
  grid.classList.remove('hidden');

  if (items.length === 0) {
    grid.innerHTML = '';
    const isFiltered = Boolean(state.search || state.statusFilter !== 'all' || state.activePlaylistId || state.currentFolder);
    const emptyTitleEl = document.getElementById('empty-state-title');
    const emptyDescEl = document.getElementById('empty-state-desc');
    const emptyResetBtn = document.getElementById('empty-reset-btn');
    if (isFiltered) {
      emptyTitleEl.textContent = state.search
        ? `No results for "${state.search}"`
        : 'No media matches the active filter';
      emptyDescEl.textContent = 'Clear your search query or reset filters to view the full library.';
      emptyResetBtn.classList.remove('hidden');
    } else {
      emptyTitleEl.textContent = 'No matching media found';
      emptyDescEl.textContent = 'Connect Google Drive folders, drop video files anywhere to upload, ingest a direct URL, or scan local storage.';
      emptyResetBtn.classList.add('hidden');
    }
    empty.classList.remove('hidden');
    pagBar.classList.add('hidden');
    refreshIcons();
    return;
  }
  empty.classList.add('hidden');

  if (state.totalPages > 1) {
    pagBar.classList.remove('hidden');
    document.getElementById('pagination-info').textContent = `Page ${state.page} of ${state.totalPages}`;
    document.getElementById('prev-page-btn').disabled = state.page <= 1;
    document.getElementById('next-page-btn').disabled = state.page >= state.totalPages;
  } else {
    pagBar.classList.add('hidden');
  }

  if (state.viewMode === 'list') {
    grid.className = 'flex flex-col gap-2.5';
    grid.innerHTML = items.map((v) => {
      const badge = statusBadge(v.status);
      const dur = formatDuration(v.duration_seconds);
      const pos = Number(v.last_position_seconds || 0);
      const pct = Number(v.duration_seconds || 0) > 0 ? Math.min(100, Math.round((pos / v.duration_seconds) * 100)) : 0;
      const checked = state.selectedIds.has(v.video_id);
      const displayTitle = formatDisplayTitle(v.title);
      return `
        <div data-video-card="${escapeHtml(v.video_id)}" class="flex items-center justify-between gap-4 p-3 rounded-xl bg-white/[0.03] hover:bg-white/[0.06] border ${checked ? 'border-white' : 'border-white/10'} transition">
          ${state.bulkMode ? `<input type="checkbox" ${checked ? 'checked' : ''} onchange="toggleSelectId('${escapeHtml(v.video_id)}')" class="w-4 h-4 accent-white" />` : ''}
          <div onclick="openPlayer('${escapeHtml(v.video_id)}')" class="flex items-center gap-3 min-w-0 flex-1 cursor-pointer">
            <div class="relative w-24 aspect-video rounded-lg bg-neutral-900 overflow-hidden shrink-0 flex items-center justify-center border border-white/10">
              ${v.poster_url ? `<img src="${escapeHtml(v.poster_url)}" alt="" onerror="this.style.display='none'" class="w-full h-full object-cover" />` : `<i data-lucide="film" class="w-5 h-5 text-neutral-600"></i>`}
              ${pct > 0 ? `<div class="absolute bottom-0 inset-x-0 h-1 bg-white/15"><div class="h-full bg-accent-fill" style="width:${pct}%"></div></div>` : ''}
            </div>
            <div class="min-w-0">
              <h3 title="${escapeHtml(v.title)}" class="text-sm font-semibold text-white truncate">${escapeHtml(displayTitle)}</h3>
              <div class="flex flex-wrap items-center gap-2 text-[11px] text-neutral-400 font-mono mt-0.5">
                <span class="px-1.5 py-0.5 rounded border text-[10px] ${badge.cls}">${badge.text}</span>
                ${resolutionBadgeHtml(inferResolutionTag(v))}
                <span>${formatBytes(v.file_size_bytes)}</span>
                ${dur ? `<span>• ${dur}</span>` : ''}
              </div>
            </div>
          </div>
          <div class="flex items-center gap-1.5 shrink-0">
            <button type="button" onclick="toggleFlag('${escapeHtml(v.video_id)}','is_favorite',${!v.is_favorite})" class="p-2 rounded-lg bg-white/5 hover:bg-white/10 ${v.is_favorite ? 'text-white border-white/40' : 'text-neutral-400 border-white/10'} border"><i data-lucide="heart" class="w-3.5 h-3.5"></i></button>
            <button type="button" onclick="openPlayer('${escapeHtml(v.video_id)}')" class="btn-accent px-3 py-1.5 rounded-lg text-xs font-semibold transition">Play</button>
            ${v.status === 'REMOTE_ONLY' ? `<button type="button" onclick="queueDownload('${escapeHtml(v.video_id)}')" title="Download locally" class="p-2 rounded-lg bg-white/5 hover:bg-white/10 text-neutral-300 border border-white/10"><i data-lucide="download" class="w-3.5 h-3.5"></i></button>` : ''}
            <button type="button" onclick="deleteVideo('${escapeHtml(v.video_id)}', '${escapeHtml(v.title)}')" title="Delete" class="p-2 rounded-lg bg-white/5 hover:bg-white/15 text-neutral-300 hover:text-white border border-white/10"><i data-lucide="trash-2" class="w-3.5 h-3.5"></i></button>
          </div>
        </div>
      `;
    }).join('');
  } else {
    grid.className = 'grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-5';
    grid.innerHTML = items.map((v, idx) => {
      const badge = statusBadge(v.status);
      const dur = formatDuration(v.duration_seconds);
      const pos = Number(v.last_position_seconds || 0);
      const pct = Number(v.duration_seconds || 0) > 0 ? Math.min(100, Math.round((pos / v.duration_seconds) * 100)) : 0;
      const checked = state.selectedIds.has(v.video_id);
      const displayTitle = formatDisplayTitle(v.title);
      return `
        <article data-video-card="${escapeHtml(v.video_id)}" style="animation-delay:${Math.min(idx, 10) * 24}ms" class="cinema-card dc-card-enter group rounded-2xl bg-white/[0.03] border ${checked ? 'border-white' : 'border-white/10'} hover:border-white/30 overflow-hidden flex flex-col transition shadow-lg">
          <div onclick="${state.bulkMode ? `toggleSelectId('${escapeHtml(v.video_id)}')` : `openPlayer('${escapeHtml(v.video_id)}')`}" class="relative aspect-video bg-neutral-900 overflow-hidden cursor-pointer flex items-center justify-center">
            ${v.poster_url ? `<img src="${escapeHtml(v.poster_url)}" alt="${escapeHtml(v.title)}" onerror="this.style.display='none'" class="card-poster w-full h-full object-cover transition duration-300" />` : `<i data-lucide="film" class="w-9 h-9 text-neutral-700"></i>`}
            <div class="card-overlay opacity-0 transition duration-200 absolute inset-0 bg-black/40 flex items-center justify-center">
              <div class="btn-accent w-12 h-12 rounded-full flex items-center justify-center shadow-xl">
                <i data-lucide="play" class="w-5 h-5 ml-0.5"></i>
              </div>
            </div>
            ${state.bulkMode ? `<input type="checkbox" ${checked ? 'checked' : ''} onclick="event.stopPropagation();toggleSelectId('${escapeHtml(v.video_id)}')" class="absolute top-2.5 right-2.5 z-10 w-4 h-4 accent-white" />` : ''}
            <span class="absolute top-2.5 left-2.5 px-2 py-0.5 rounded-md border text-[10px] font-bold tracking-wide backdrop-blur-md ${badge.cls}">${badge.text}</span>
            ${resolutionBadgeHtml(inferResolutionTag(v), `absolute top-2.5 ${state.bulkMode ? 'right-9' : 'right-2.5'}`)}
            ${dur ? `<span class="absolute bottom-2 right-2 px-1.5 py-0.5 rounded bg-black/75 text-[10px] font-mono text-neutral-100">${dur}</span>` : ''}
            ${pct > 0 ? `<div class="absolute bottom-0 inset-x-0 h-1 bg-white/15"><div class="h-full bg-accent-fill" style="width:${pct}%"></div></div>` : ''}
          </div>
          <div class="p-3.5 flex-1 flex flex-col justify-between gap-3">
            <div class="min-w-0">
              <h3 title="${escapeHtml(v.title)}" onclick="openPlayer('${escapeHtml(v.video_id)}')" class="text-sm font-semibold text-white truncate cursor-pointer hover:text-accent transition">${escapeHtml(displayTitle)}</h3>
              <p class="text-[11px] text-neutral-400 font-mono mt-1 truncate">
                ${formatBytes(v.file_size_bytes)}${v.folder_path ? ` • ${escapeHtml(v.folder_path)}` : ''}
              </p>
            </div>
            <div class="flex items-center justify-between gap-1.5 pt-1 border-t border-white/5">
              <button type="button" onclick="openPlayer('${escapeHtml(v.video_id)}')" class="flex-1 inline-flex items-center justify-center gap-1.5 py-1.5 rounded-lg text-xs font-semibold bg-white/5 hover:bg-white/15 text-neutral-200 transition">
                <i data-lucide="play" class="w-3.5 h-3.5"></i>
                <span>Stream</span>
              </button>
              <button type="button" onclick="toggleFlag('${escapeHtml(v.video_id)}','is_favorite',${!v.is_favorite})" title="Favorite" class="p-1.5 rounded-lg bg-white/5 hover:bg-white/10 ${v.is_favorite ? 'text-white border-white/40' : 'text-neutral-400 border-white/10'} border transition"><i data-lucide="heart" class="w-3.5 h-3.5"></i></button>
              <button type="button" onclick="toggleFlag('${escapeHtml(v.video_id)}','watch_later',${!v.watch_later})" title="Watch Later" class="p-1.5 rounded-lg bg-white/5 hover:bg-white/10 ${v.watch_later ? 'text-white border-white/40' : 'text-neutral-400 border-white/10'} border transition"><i data-lucide="clock" class="w-3.5 h-3.5"></i></button>
              ${v.status === 'REMOTE_ONLY' ? `<button type="button" onclick="queueDownload('${escapeHtml(v.video_id)}')" title="Download locally" class="p-1.5 rounded-lg bg-white/5 hover:bg-white/10 text-neutral-300 border border-white/10 transition"><i data-lucide="download" class="w-3.5 h-3.5"></i></button>` : ''}
              <button type="button" onclick="deleteVideo('${escapeHtml(v.video_id)}', '${escapeHtml(v.title)}')" title="Delete" class="p-1.5 rounded-lg bg-white/5 hover:bg-white/15 text-neutral-400 hover:text-white border border-white/10 transition"><i data-lucide="trash-2" class="w-3.5 h-3.5"></i></button>
            </div>
          </div>
        </article>
      `;
    }).join('');
  }
  refreshIcons();
}

function updateViewButtons() {
  const g = document.getElementById('view-grid-btn');
  const l = document.getElementById('view-list-btn');
  const f = document.getElementById('view-folders-btn');
  [
    [g, state.viewMode === 'grid'],
    [l, state.viewMode === 'list'],
    [f, state.viewMode === 'folders'],
  ].forEach(([btn, active]) => {
    btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    btn.className = active
      ? 'p-1.5 rounded-lg bg-white/10 text-white transition'
      : 'p-1.5 rounded-lg text-slate-400 hover:text-white transition';
  });
}

// ==================== Flags & Bulk Selection ====================
async function toggleFlag(videoId, field, value) {
  try {
    const updated = await window.dcApi.setMediaFlags(videoId, { [field]: value });
    const idx = state.allItems.findIndex((v) => v.video_id === videoId);
    if (idx !== -1) state.allItems[idx] = updated;
    applyClientFiltersAndRender();
  } catch (err) {
    showToast(err.message, 'error');
  }
}

function updateBulkToggleStyle() {
  const btn = document.getElementById('bulk-toggle-btn');
  if (!btn) return;
  btn.setAttribute('aria-pressed', state.bulkMode ? 'true' : 'false');
  btn.className = state.bulkMode
    ? 'px-2.5 py-1.5 rounded-xl text-xs font-semibold btn-accent border border-transparent transition'
    : 'px-2.5 py-1.5 rounded-xl text-xs font-medium bg-white/5 hover:bg-white/10 text-slate-300 border border-white/10 transition';
}

function toggleSelectId(videoId) {
  const selected = !state.selectedIds.has(videoId);
  if (selected) state.selectedIds.add(videoId);
  else state.selectedIds.delete(videoId);
  const card = document.querySelector(`[data-video-card="${CSS.escape(videoId)}"]`);
  if (card) {
    card.classList.toggle('border-white', selected);
    card.classList.toggle('border-white/10', !selected);
    const cb = card.querySelector('input[type="checkbox"]');
    if (cb) cb.checked = selected;
  } else {
    renderLibrary();
  }
  updateBulkBar();
}

function updateBulkBar() {
  const bar = document.getElementById('bulk-action-bar');
  const count = state.selectedIds.size;
  document.getElementById('bulk-count-label').textContent = `${count} selected`;
  bar.classList.toggle('hidden', !(state.bulkMode && count > 0));
}

// ==================== Cinema Player, Custom HUD, Mini-Player & Up Next ====================
function bookmarkKey(videoId) { return `dc_bookmarks_${videoId}`; }

function readBookmarks(videoId) {
  try {
    const raw = JSON.parse(localStorage.getItem(bookmarkKey(videoId)) || '[]');
    return Array.isArray(raw) ? raw.map(Number).filter((n) => !Number.isNaN(n)).sort((a, b) => a - b) : [];
  } catch (_) { return []; }
}

function renderBookmarks(videoId) {
  const wrap = document.getElementById('player-bookmarks');
  const list = readBookmarks(videoId);
  if (list.length === 0) {
    wrap.innerHTML = '<span class="text-[11px] text-slate-500">No bookmarks yet — press B or click Bookmark while watching.</span>';
    return;
  }
  wrap.innerHTML = list.map((sec) => `
    <span class="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-white/5 border border-white/10 text-[11px] font-mono text-accent">
      <button type="button" onclick="seekPlayer(${sec})" class="hover:underline">${formatDuration(sec) || '0:00'}</button>
      <button type="button" onclick="removeBookmark(${sec})" aria-label="Remove bookmark" class="text-neutral-400 hover:text-white ml-0.5">&times;</button>
    </span>
  `).join('');
}

function getEffectiveCurrentTime(vid) {
  const t = Number((vid && vid.currentTime) || 0);
  return state.hlsSessionId ? state.streamOffsetSec + t : t;
}

function getEffectiveDuration(vid) {
  if (state.hlsSessionId && state.fullDurationSec > 0) return state.fullDurationSec;
  const d = Number((vid && vid.duration) || 0);
  return Number.isFinite(d) && d > 0 ? d : 0;
}

function computeSpriteFrameCoords(frameSec) {
  const sec = Math.max(0, Math.floor(Number(frameSec || 0)));
  const sheetIndex = Math.floor(sec / 100) + 1;
  const idxInSheet = sec % 100;
  const col = idxInSheet % 10;
  const row = Math.floor(idxInSheet / 10);
  const sheetName = `sheet_${String(sheetIndex).padStart(3, '0')}.webp`;
  return {
    sec,
    sheetIndex,
    sheetName,
    col,
    row,
    bgX: -col * 160,
    bgY: -row * 90,
  };
}

function computeHoverWindow(hoverSec) {
  return Math.floor(Math.max(0, Number(hoverSec || 0)) / 5) * 5;
}

function clampTooltipLeft(rawLeftPx, tooltipWidthPx, containerWidthPx, padPx = 8) {
  const maxLeft = Math.max(padPx, Number(containerWidthPx || 0) - Number(tooltipWidthPx || 160) - padPx);
  return Math.min(maxLeft, Math.max(padPx, Number(rawLeftPx || 0)));
}

function stopHoverPreviewAnimation() {
  if (state.hoverAnimTimer) {
    clearInterval(state.hoverAnimTimer);
    state.hoverAnimTimer = null;
  }
  state.hoverWindowStart = null;
  state.hoverFrameOffset = 0;
  const box = document.getElementById('vtt-hover-preview');
  if (box) box.classList.add('hidden');
}

function preloadSpriteSheet(mediaKey, sheetIndex, maxSheets = 0) {
  if (!mediaKey || sheetIndex < 1) return;
  if (maxSheets > 0 && sheetIndex > maxSheets) return;
  const cacheKey = `${mediaKey}:${sheetIndex}`;
  if (state.preloadedSheets.has(cacheKey)) return;
  state.preloadedSheets.add(cacheKey);
  const img = new Image();
  img.src = window.dcApi.getSpriteSheetUrl(mediaKey, sheetIndex);
}

function startSpritePolling(mediaKey) {
  if (state.spritePollTimer) {
    clearInterval(state.spritePollTimer);
    state.spritePollTimer = null;
  }
  state.spriteMediaKey = mediaKey;
  if (!mediaKey) return;

  const pollOnce = async () => {
    try {
      const status = await window.dcApi.getSpriteStatus(mediaKey);
      if (state.spriteMediaKey !== mediaKey) return;
      state.spriteStatus = status;
      if (status.sheet_count > 0) preloadSpriteSheet(mediaKey, 1, status.sheet_count);
      if (status.status === 'ready' || status.status === 'failed') {
        clearInterval(state.spritePollTimer);
        state.spritePollTimer = null;
      }
    } catch (_) {}
  };
  pollOnce();
  state.spritePollTimer = setInterval(pollOnce, 4000);
}

function attachHlsSource(vid, playlistUrl) {
  if (state.hlsInstance) {
    try { state.hlsInstance.destroy(); } catch (_) {}
    state.hlsInstance = null;
  }
  if (window.Hls && window.Hls.isSupported()) {
    const hls = new window.Hls({ enableWorker: true, lowLatencyMode: false });
    hls.on(window.Hls.Events.MANIFEST_PARSED, () => {
      updateBufferUI();
      vid.play().catch(() => {});
    });
    hls.on(window.Hls.Events.ERROR, (_ev, data) => {
      if (!data || !data.fatal) return;
      if (data.type === window.Hls.ErrorTypes.MEDIA_ERROR) {
        hls.recoverMediaError();
      } else if (data.type === window.Hls.ErrorTypes.NETWORK_ERROR) {
        hls.startLoad();
      } else {
        setBufferingOverlay(false);
        showToast('HLS stream interrupted', 'error');
      }
    });
    hls.loadSource(playlistUrl);
    hls.attachMedia(vid);
    state.hlsInstance = hls;
  } else if (vid.canPlayType && vid.canPlayType('application/vnd.apple.mpegurl')) {
    vid.src = playlistUrl;
    vid.load();
  } else {
    showToast('HLS playback is not supported in this browser', 'error');
  }
}

function updateTimelineReadout(curSec, durSec) {
  if (!(durSec > 0)) return;
  document.getElementById('scrub-progress-fill').style.width = `${Math.min(100, (Math.max(0, curSec) / durSec) * 100)}%`;
  document.getElementById('hud-time-text').textContent =
    `${formatDuration(curSec) || '0:00'} / ${formatDuration(durSec) || '0:00'}`;
}

async function seekHlsPlayer(targetSec) {
  if (!state.hlsSessionId) return;
  const vid = document.getElementById('cinema-video');
  const clamped = Math.max(0, Math.min(state.fullDurationSec || 1e9, Number(targetSec || 0)));
  state.streamOffsetSec = clamped;
  updateTimelineReadout(clamped, state.fullDurationSec);
  setBufferingOverlay(true);
  try {
    const res = await window.dcApi.seekHlsSession(state.hlsSessionId, clamped);
    if (res.duration_seconds > 0) state.fullDurationSec = res.duration_seconds;
    state.streamOffsetSec = Number(res.stream_offset_sec ?? clamped);
    updateTimelineReadout(state.streamOffsetSec, state.fullDurationSec);
    const sep = res.playlist_url.includes('?') ? '&' : '?';
    attachHlsSource(vid, `${res.playlist_url}${sep}t=${Date.now()}`);
  } catch (err) {
    setBufferingOverlay(false);
    showToast(err.message || 'HLS seek failed', 'error');
  }
}

function addBookmark() {
  if (!state.activeVideo) return;
  const vid = document.getElementById('cinema-video');
  const sec = Math.floor(getEffectiveCurrentTime(vid));
  const list = readBookmarks(state.activeVideo.video_id);
  if (!list.includes(sec)) {
    list.push(sec);
    list.sort((a, b) => a - b);
    localStorage.setItem(bookmarkKey(state.activeVideo.video_id), JSON.stringify(list));
  }
  renderBookmarks(state.activeVideo.video_id);
  showToast(`Bookmarked at ${formatDuration(sec) || '0:00'}`, 'success');
}

function removeBookmark(sec) {
  if (!state.activeVideo) return;
  const list = readBookmarks(state.activeVideo.video_id).filter((t) => t !== sec);
  localStorage.setItem(bookmarkKey(state.activeVideo.video_id), JSON.stringify(list));
  renderBookmarks(state.activeVideo.video_id);
}

function seekPlayer(sec) {
  if (state.hlsSessionId) {
    seekHlsPlayer(sec);
    return;
  }
  const vid = document.getElementById('cinema-video');
  vid.currentTime = Math.max(0, sec);
  syncCompanionAudio();
  updateBufferUI();
}

function flashSkipIndicator(text) {
  const el = document.getElementById('player-skip-indicator');
  el.textContent = text;
  el.classList.remove('hidden');
  setTimeout(() => el.classList.add('hidden'), 650);
}

function parseVttTime(ts) {
  const parts = ts.trim().split(':');
  if (parts.length === 3) return Number(parts[0]) * 3600 + Number(parts[1]) * 60 + Number(parts[2]);
  if (parts.length === 2) return Number(parts[0]) * 60 + Number(parts[1]);
  return 0;
}

async function loadVttCues(videoId) {
  state.vttCues = [];
  try {
    const vttUrl = window.dcApi.getThumbnailsVttUrl(videoId);
    const res = await fetch(vttUrl);
    if (!res.ok) return;
    const lines = (await res.text()).split(/\r?\n/);
    const cues = [];
    for (let i = 0; i < lines.length; i++) {
      if (lines[i].includes('-->')) {
        const [s, e] = lines[i].split('-->');
        const assetLine = (lines[i + 1] || '').trim();
        if (assetLine) {
          const [urlPart, hashPart] = assetLine.split('#xywh=');
          const resolvedUrl = new URL(urlPart, new URL(vttUrl, document.baseURI)).href;
          const xywh = hashPart ? hashPart.split(',').map(Number) : [0, 0, 160, 90];
          cues.push({ start: parseVttTime(s), end: parseVttTime(e), url: resolvedUrl, xywh });
        }
      }
    }
    state.vttCues = cues;
  } catch (_) {}
}

function applyVolumeAndMute() {
  const vid = document.getElementById('cinema-video');
  const aud = document.getElementById('player-companion-audio');
  if (!vid || !aud) return;
  vid.muted = state.activeAudioTrack >= 0 ? true : state.userMuted;
  aud.muted = state.userMuted;
  aud.volume = vid.volume;
}

function syncCompanionAudio(driftThreshold = 0.35) {
  const vid = document.getElementById('cinema-video');
  const aud = document.getElementById('player-companion-audio');
  if (!aud.getAttribute('src') || aud.readyState < 1) return;
  if (Math.abs(aud.currentTime - vid.currentTime) > driftThreshold) {
    aud.currentTime = vid.currentTime;
  }
  aud.playbackRate = vid.playbackRate;
  applyVolumeAndMute();
  if (vid.paused || vid.ended || vid.readyState < 3) {
    if (!aud.paused) aud.pause();
  } else if (aud.paused && aud.readyState >= 2) {
    aud.play().catch(() => {});
  }
}

function activateCompanionAudio(trackIndex) {
  const vid = document.getElementById('cinema-video');
  const aud = document.getElementById('player-companion-audio');
  state.activeAudioTrack = trackIndex;
  aud.onloadedmetadata = null;
  aud.oncanplay = null;
  aud.onerror = null;

  if (trackIndex < 0 || !state.activeVideo) {
    aud.pause();
    aud.removeAttribute('src');
    aud.load();
    applyVolumeAndMute();
    if (vid.readyState >= 3) setBufferingOverlay(false);
    return;
  }

  applyVolumeAndMute();
  aud.preload = 'auto';
  setBufferingOverlay(true);
  aud.src = window.dcApi.getAudioUrl(state.activeVideo.video_id, trackIndex);
  aud.onloadedmetadata = () => {
    if (state.activeAudioTrack !== trackIndex) return;
    aud.currentTime = vid.currentTime || 0;
    aud.playbackRate = vid.playbackRate || 1;
    applyVolumeAndMute();
  };
  aud.oncanplay = () => {
    if (state.activeAudioTrack !== trackIndex) return;
    if (vid.readyState >= 3) setBufferingOverlay(false);
    if (Math.abs(aud.currentTime - vid.currentTime) > 0.35) {
      aud.currentTime = vid.currentTime;
    }
    if (!vid.paused && !vid.ended) aud.play().catch(() => {});
  };
  aud.onerror = () => {
    if (state.activeAudioTrack !== trackIndex) return;
    setBufferingOverlay(false);
    showToast('Failed to load audio track', 'error');
  };
  aud.load();
}

async function persistWatchProgress() {
  if (!state.activeVideo) return;
  const vid = document.getElementById('cinema-video');
  const pos = getEffectiveCurrentTime(vid);
  const dur = getEffectiveDuration(vid);
  if (pos < 5) return;

  const isStremio = Boolean(state.hlsSessionId || state.activeVideo.source === 'STREMIO_VPN');
  try {
    if (!isStremio) {
      await window.dcApi.saveProgress(state.activeVideo.video_id, {
        positionSeconds: pos,
        durationSeconds: dur > 0 ? dur : null,
      });
    }
    const cwRes = await window.dcApi.saveContinueWatching({
      item_id: state.activeVideo.video_id,
      title: state.activeVideo.title || 'Media',
      source_type: isStremio ? 'stremio' : 'library',
      position_seconds: pos,
      duration_seconds: dur > 0 ? dur : 0,
      poster_url: state.activeVideo.poster_url || null,
      media_type: state.activeVideo.media_type || null,
      imdb_id: state.activeVideo.imdb_id || null,
    });
    state.continueWatching = cwRes.items || state.continueWatching;
    renderContinueWatching();
  } catch (_) {}
}

function populateTrackSelectors(video) {
  const audioSelect = document.getElementById('player-audio-select');
  const aTracks = video.audio_tracks || [];
  const extractedAudio = aTracks.filter((t) => t.extracted === true);
  let audioHtml = `<option value="-1" class="bg-slate-900">Audio: Default${aTracks[0] ? ` (${escapeHtml(aTracks[0].language || aTracks[0].codec || 'auto')})` : ''}</option>`;
  extractedAudio.forEach((t, i) => {
    const idx = t.track_index !== undefined ? t.track_index : i;
    const rawLabel = String(t.title || t.language || 'Track').replace(/\([^)]*\)/g, '').trim() || `Track ${idx + 1}`;
    const shortLabel = rawLabel.length > 18 ? `${rawLabel.slice(0, 17)}…` : rawLabel;
    const codec = String(t.codec || 'aac').toUpperCase();
    audioHtml += `<option value="${idx}" class="bg-slate-900">Audio ${idx + 1} · ${escapeHtml(shortLabel)} (${escapeHtml(codec)})</option>`;
  });
  audioSelect.innerHTML = audioHtml;

  const nonBrowserCodecs = ['eac3', 'ac3', 'dts', 'dca', 'truehd', 'mlp'];
  const firstCodec = String((aTracks[0] && aTracks[0].codec) || '').toLowerCase();
  let autoTrackIdx = -1;
  if (aTracks[0] && aTracks[0].extracted === true && nonBrowserCodecs.includes(firstCodec)) {
    const idx = aTracks[0].track_index !== undefined ? aTracks[0].track_index : 0;
    audioSelect.value = String(idx);
    autoTrackIdx = idx;
  } else {
    audioSelect.value = '-1';
  }

  const subSelect = document.getElementById('player-subtitle-select');
  const sTracks = (video.subtitle_tracks || []).filter((t) => t.extracted && t.url);
  let subHtml = `<option value="off" class="bg-slate-900">Subtitles: Off</option>`;
  sTracks.forEach((t, i) => {
    const idx = t.track_index !== undefined ? t.track_index : i;
    subHtml += `<option value="srv:${idx}" class="bg-slate-900">Sub: ${escapeHtml(t.title || t.language || `Track ${idx + 1}`)}</option>`;
  });
  state.customSubtitles.forEach((c, i) => {
    subHtml += `<option value="local:${i}" class="bg-slate-900">Sub: ${escapeHtml(c.label)}</option>`;
  });
  if (video.subtitles_url && sTracks.length === 0) {
    subHtml += `<option value="url:${escapeHtml(video.subtitles_url)}" class="bg-slate-900">Sub: Embedded VTT</option>`;
  }
  subSelect.innerHTML = subHtml;
  return autoTrackIdx;
}

function applySubtitleSelection(val) {
  const vid = document.getElementById('cinema-video');
  vid.querySelectorAll('track').forEach((el) => el.remove());
  for (let i = 0; i < vid.textTracks.length; i++) vid.textTracks[i].mode = 'disabled';
  if (!val || val === 'off' || !state.activeVideo) return;

  let src = '';
  let label = 'Subtitles';
  if (val.startsWith('srv:')) {
    const idx = Number(val.slice(4));
    src = window.dcApi.getSubtitleUrl(state.activeVideo.video_id, idx);
    label = `Track ${idx + 1}`;
  } else if (val.startsWith('local:')) {
    const item = state.customSubtitles[Number(val.slice(6))];
    if (item) { src = item.url; label = item.label; }
  } else if (val.startsWith('url:')) {
    src = val.slice(4);
  }
  if (!src) return;

  const trackEl = document.createElement('track');
  trackEl.kind = 'subtitles';
  trackEl.label = label;
  trackEl.srclang = 'en';
  trackEl.src = src;
  trackEl.default = true;
  vid.appendChild(trackEl);
  if (vid.textTracks[0]) vid.textTracks[0].mode = 'showing';
}

function srtToVtt(srtText) {
  return `WEBVTT\n\n${srtText.replace(/\r\n/g, '\n').replace(/(\d{2}:\d{2}:\d{2}),(\d{3})/g, '$1.$2')}`;
}

function computeNextVideo(current) {
  const folder = current.folder_path || '';
  const sameFolder = state.allItems.filter((v) => (v.folder_path || '') === folder);
  const pool = sameFolder.length > 1 ? sameFolder : state.allItems;
  const sorted = [...pool].sort((a, b) => (a.title || '').localeCompare(b.title || ''));
  const idx = sorted.findIndex((v) => v.video_id === current.video_id);
  if (idx >= 0 && idx + 1 < sorted.length) return sorted[idx + 1];
  return null;
}

function computeBufferedMetrics(vid) {
  const empty = { bufferedAhead: 0, bufferedEnd: 0, bufferedPercent: 0, rangeCount: 0 };
  if (!vid || !vid.buffered || vid.buffered.length === 0) return empty;
  const cur = Number(vid.currentTime || 0);
  const dur = Number(vid.duration || 0);
  const rangeCount = vid.buffered.length;
  const EPS = 0.75;

  const ranges = [];
  for (let i = 0; i < rangeCount; i++) {
    const s = vid.buffered.start(i);
    const e = vid.buffered.end(i);
    if (!Number.isFinite(s) || !Number.isFinite(e) || e <= s) continue;
    if (ranges.length > 0 && s <= ranges[ranges.length - 1].end + EPS) {
      ranges[ranges.length - 1].end = Math.max(ranges[ranges.length - 1].end, e);
    } else {
      ranges.push({ start: s, end: e });
    }
  }
  if (ranges.length === 0) return empty;

  let activeRange = ranges.find((r) => cur + EPS >= r.start && cur <= r.end + EPS) || null;
  if (!activeRange) {
    activeRange = ranges.find((r) => r.start >= cur && r.start - cur <= 2.0) || null;
  }
  if (!activeRange) {
    return { bufferedAhead: 0, bufferedEnd: 0, bufferedPercent: 0, rangeCount };
  }

  const bufferedEnd = activeRange.end;
  const bufferedAhead = Math.max(0, bufferedEnd - cur);
  const bufferedPercent = dur > 0 ? Math.min(100, Math.max(0, (bufferedEnd / dur) * 100)) : 0;
  return { bufferedAhead, bufferedEnd, bufferedPercent, rangeCount };
}

function setBufferingOverlay(visible) {
  const el = document.getElementById('player-buffering-spinner');
  if (!el) return;
  if (visible && state.activeVideo) el.classList.remove('hidden');
  else el.classList.add('hidden');
}

function updateBufferUI() {
  const vid = document.getElementById('cinema-video');
  const bufFill = document.getElementById('hud-buffered-fill');
  const bufBadge = document.getElementById('hud-buffer-badge');
  const m = computeBufferedMetrics(vid);
  if (bufFill) bufFill.style.width = `${m.bufferedPercent.toFixed(2)}%`;
  if (bufBadge) {
    const isBuffering = Boolean(vid.getAttribute('src')) && vid.readyState < 3 && !vid.ended;
    if (m.bufferedAhead > 0.1) {
      bufBadge.textContent = `+${m.bufferedAhead.toFixed(1)}s buf`;
    } else if (isBuffering) {
      bufBadge.textContent = 'Buffering...';
    } else {
      bufBadge.textContent = '';
    }
  }
  updateStatsNerds();
}

function updateStatsNerds() {
  const panel = document.getElementById('stats-nerds-panel');
  if (panel.classList.contains('hidden') || !state.activeVideo) return;
  const vid = document.getElementById('cinema-video');
  const m = computeBufferedMetrics(vid);
  const effDur = getEffectiveDuration(vid);
  const effCur = getEffectiveCurrentTime(vid);
  panel.innerHTML = `
    <div class="font-bold text-accent mb-1">Stats for Nerds</div>
    <div>Resolution: ${vid.videoWidth || '--'}x${vid.videoHeight || '--'}</div>
    <div>Position / Duration: ${formatDuration(effCur) || '0:00'} / ${formatDuration(effDur) || '--'}</div>
    <div>Buffered Ahead: ${m.bufferedAhead.toFixed(1)}s (${m.bufferedPercent.toFixed(0)}%)</div>
    <div>Network / Ready: ${vid.networkState} / ${vid.readyState}</div>
    ${state.hlsSessionId ? `<div>HLS RAM Session: ${escapeHtml(state.hlsSessionId)} (+${Math.round(state.streamOffsetSec)}s)</div>` : ''}
    <div>Speed: ${vid.playbackRate}x</div>
    <div>Source: ${escapeHtml(state.activeVideo.source || 'MEDIA')} (${escapeHtml(state.activeVideo.status || '')})</div>
    <div>Size: ${formatBytes(state.activeVideo.file_size_bytes)}</div>
  `;
}

function enterMiniPlayer() {
  if (!state.activeVideo) return;
  const vid = document.getElementById('cinema-video');
  document.getElementById('mini-video-slot').appendChild(vid);
  document.getElementById('mini-player-title').textContent = state.activeVideo.title || 'Playing';
  document.getElementById('player-modal').classList.add('hidden');
  document.getElementById('mini-player-dock').classList.remove('hidden');
  state.isMiniMode = true;
  refreshIcons();
}

function expandMiniPlayer() {
  const vid = document.getElementById('cinema-video');
  document.getElementById('cinema-video-slot').appendChild(vid);
  document.getElementById('mini-player-dock').classList.add('hidden');
  document.getElementById('player-modal').classList.remove('hidden');
  state.isMiniMode = false;
  refreshIcons();
}

async function resetActiveStreamState(stopRemote = true) {
  stopHoverPreviewAnimation();
  if (state.spritePollTimer) {
    clearInterval(state.spritePollTimer);
    state.spritePollTimer = null;
  }
  if (state.hlsInstance) {
    try { state.hlsInstance.destroy(); } catch (_) {}
    state.hlsInstance = null;
  }
  const prevSid = state.hlsSessionId;
  state.hlsSessionId = null;
  state.streamOffsetSec = 0;
  state.fullDurationSec = 0;
  state.spriteMediaKey = null;
  state.spriteStatus = null;
  state.preloadedSheets = new Set();
  if (stopRemote && prevSid) {
    try { await window.dcApi.stopHlsSession(prevSid); } catch (_) {}
    pollTransfers();
  }
}

async function openHlsPlayer({ infohash, fileIdx = 0, videoId = null, title = null, startSec = 0 }) {
  if (infohash) {
    if (!state.vpn.connected) await refreshVpnStatus(true);
    if (!state.vpn.connected) {
      showToast('Turn on your WireGuard VPN before playing Stremio torrents.', 'error');
      openVpnModal();
      return;
    }
  }
  if (state.isMiniMode) expandMiniPlayer();
  await resetActiveStreamState(true);

  const label = title || (infohash ? `Stremio · ${infohash.slice(0, 10)}` : 'HLS Stream');
  state.activeVideo = {
    video_id: videoId || `${infohash || 'hls'}_${fileIdx}`,
    title: label,
    source: infohash ? 'STREMIO_VPN' : 'LOCAL_HLS',
    status: 'HLS_RAM',
    file_size_bytes: 0,
    audio_tracks: [],
    subtitle_tracks: [],
  };
  state.upNextCancelled = false;
  clearInterval(state.upNextTimer);
  document.getElementById('up-next-overlay').classList.add('hidden');
  document.getElementById('player-download-btn').classList.add('hidden');
  document.getElementById('player-probe-btn').classList.add('hidden');
  document.getElementById('player-title').textContent = formatDisplayTitle(label);
  document.getElementById('player-title').title = label;
  document.getElementById('player-meta').textContent = 'VPN RAM HLS (5s fMP4 • -c:v copy)';

  const vid = document.getElementById('cinema-video');
  activateCompanionAudio(-1);
  document.getElementById('hud-buffered-fill').style.width = '0%';
  document.getElementById('scrub-progress-fill').style.width = '0%';
  document.getElementById('hud-buffer-badge').textContent = 'Starting HLS...';
  setBufferingOverlay(true);
  applyVolumeAndMute();
  populateTrackSelectors(state.activeVideo);
  document.getElementById('player-modal').classList.remove('hidden');
  document.getElementById('stremio-modal').classList.add('hidden');
  if (infohash) openTransfersDrawer();
  refreshIcons();

  try {
    const res = await window.dcApi.startHlsSession({
      infohash: infohash || null,
      file_idx: Number(fileIdx || 0),
      video_id: videoId || null,
      start_sec: Number(startSec || 0),
      title: label,
    });
    pollTransfers();
    state.hlsSessionId = res.session_id;
    state.streamOffsetSec = Number(res.stream_offset_sec || 0);
    state.fullDurationSec = Number(res.duration_seconds || 0);
    updateTimelineReadout(state.streamOffsetSec, state.fullDurationSec);
    vid.playbackRate = Number(document.getElementById('player-speed-select').value || 1);
    vid.onloadedmetadata = () => {
      if (!state.fullDurationSec && Number.isFinite(vid.duration) && vid.duration > 0) {
        state.fullDurationSec = vid.duration;
      }
      updateBufferUI();
      vid.play().catch(() => {});
    };
    attachHlsSource(vid, res.playlist_url);
    startSpritePolling(res.media_key);
    clearInterval(state.statsTimer);
    state.statsTimer = setInterval(updateStatsNerds, 1000);
  } catch (err) {
    setBufferingOverlay(false);
    pollTransfers();
    showToast(err.message || 'Failed to start HLS playback', 'error');
  }
}

async function openPlayer(videoId) {
  let video = state.allItems.find((v) => v.video_id === videoId);
  try { video = await window.dcApi.getMedia(videoId); } catch (_) {}
  if (!video) return;

  if (state.isMiniMode) expandMiniPlayer();
  await resetActiveStreamState(true);
  state.activeVideo = video;
  state.upNextCancelled = false;
  clearInterval(state.upNextTimer);
  document.getElementById('up-next-overlay').classList.add('hidden');

  const baseMeta = `${formatBytes(video.file_size_bytes)} • ${video.status || 'READY'} • ${video.source || 'MEDIA'}`;
  const initTag = inferResolutionTag(video);
  const playerTitleEl = document.getElementById('player-title');
  playerTitleEl.textContent = formatDisplayTitle(video.title);
  playerTitleEl.title = video.title || '';
  document.getElementById('player-meta').textContent = `${baseMeta}${initTag ? ` • ${initTag}` : ''}`;

  const dlBtn = document.getElementById('player-download-btn');
  const probeBtn = document.getElementById('player-probe-btn');
  if (video.status === 'REMOTE_ONLY' && video.drive_file_id) {
    dlBtn.classList.remove('hidden');
    dlBtn.onclick = () => queueDownload(video.video_id);
    probeBtn.classList.add('hidden');
  } else {
    dlBtn.classList.add('hidden');
    probeBtn.classList.remove('hidden');
  }

  const vid = document.getElementById('cinema-video');
  activateCompanionAudio(-1);
  document.getElementById('hud-buffered-fill').style.width = '0%';
  document.getElementById('scrub-progress-fill').style.width = '0%';
  document.getElementById('hud-buffer-badge').textContent = 'Buffering...';
  setBufferingOverlay(true);
  applyVolumeAndMute();
  vid.preload = 'auto';
  vid.src = window.dcApi.getStreamUrl(video.video_id);
  vid.playbackRate = Number(document.getElementById('player-speed-select').value || 1);
  vid.load();

  const autoTrack = populateTrackSelectors(video);
  if (autoTrack >= 0) {
    activateCompanionAudio(autoTrack);
    showToast('Switched to browser-compatible AAC audio', 'info');
  }
  state.upNextTarget = computeNextVideo(video);

  const resumeEntry = (state.continueWatching || []).find((c) => c.item_id === video.video_id);
  const resumePos = Number((resumeEntry && resumeEntry.position_seconds) || 0);
  vid.onloadedmetadata = () => {
    const liveTag = inferResolutionTag({ ...video, width: vid.videoWidth, height: vid.videoHeight });
    if (liveTag) document.getElementById('player-meta').textContent = `${baseMeta} • ${liveTag}`;
    if (resumePos > 5 && (!vid.duration || resumePos < vid.duration - 5)) {
      vid.currentTime = resumePos;
      showToast(`Resumed at ${formatDuration(resumePos)}`, 'info');
    }
    syncCompanionAudio();
    updateBufferUI();
    vid.play().catch(() => {});
  };

  renderBookmarks(video.video_id);
  loadVttCues(video.video_id);
  if (video.status === 'LOCAL_READY' && video.local_path) {
    window.dcApi.enqueueSprites({ video_id: video.video_id }).catch(() => {});
    startSpritePolling(video.video_id);
  }

  clearInterval(state.progressTimer);
  state.progressTimer = setInterval(persistWatchProgress, 5000);
  clearInterval(state.statsTimer);
  state.statsTimer = setInterval(updateStatsNerds, 1000);

  document.getElementById('player-modal').classList.remove('hidden');
  refreshIcons();
}

async function closePlayer() {
  clearInterval(state.progressTimer);
  clearInterval(state.statsTimer);
  clearInterval(state.upNextTimer);
  if (!state.hlsSessionId) {
    await persistWatchProgress();
  }
  await resetActiveStreamState(true);
  const vid = document.getElementById('cinema-video');
  document.getElementById('cinema-video-slot').appendChild(vid);
  vid.pause();
  vid.removeAttribute('src');
  vid.querySelectorAll('track').forEach((el) => el.remove());
  vid.load();
  activateCompanionAudio(-1);
  document.getElementById('hud-buffered-fill').style.width = '0%';
  document.getElementById('scrub-progress-fill').style.width = '0%';
  document.getElementById('hud-buffer-badge').textContent = '';
  setBufferingOverlay(false);
  state.customSubtitles.forEach((c) => { try { URL.revokeObjectURL(c.url); } catch (_) {} });
  state.customSubtitles = [];
  state.isMiniMode = false;
  document.getElementById('mini-player-dock').classList.add('hidden');
  document.getElementById('player-modal').classList.add('hidden');
  document.getElementById('vtt-hover-preview').classList.add('hidden');
  document.getElementById('up-next-overlay').classList.add('hidden');
  state.activeVideo = null;
  loadLibrary();
}

// ==================== Actions, Upload & Transfers ====================
async function deleteVideo(videoId, title) {
  const ok = await showConfirmDialog({
    title: 'Delete Video',
    message: `Delete "${title}" from your media library?`,
    confirmLabel: 'Delete',
  });
  if (!ok) return;
  try {
    await window.dcApi.deleteMedia(videoId);
    showToast(`Deleted "${title}"`, 'success');
    loadLibrary();
  } catch (err) {
    showToast(err.message, 'error');
  }
}

async function queueDownload(videoId) {
  try {
    await window.dcApi.downloadToLocal(videoId);
    showToast('Download queued', 'success');
    openTransfersDrawer();
    loadLibrary();
  } catch (err) {
    showToast(err.message, 'error');
  }
}

async function runLocalScan() {
  try {
    const res = await window.dcApi.scanLocal();
    showToast(`Scanned ${res.scanned} files, added ${res.added} new.`, 'success');
    if (res.added > 0) openTransfersDrawer();
    loadLibrary();
  } catch (err) {
    showToast(err.message, 'error');
  }
}

async function handleUploadFiles(fileList) {
  const files = Array.from(fileList || []);
  if (!files.length) return;
  openTransfersDrawer();
  for (const file of files) {
    const tid = `up-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const entry = {
      video_id: tid,
      title: file.name,
      status: 'DOWNLOADING',
      stage: 'Uploading to server',
      downloaded_bytes: 0,
      total_bytes: file.size,
      speed_mbs: 0,
      eta_seconds: 0,
      percentage: 0,
    };
    state.localTransfers.unshift(entry);
    pollTransfers();
    try {
      await window.dcApi.uploadFile(file, state.currentFolder, ({ loaded, total, speedBps }) => {
        entry.downloaded_bytes = loaded;
        entry.total_bytes = total;
        entry.percentage = total > 0 ? Math.round((loaded / total) * 1000) / 10 : 0;
        entry.speed_mbs = speedBps > 0 ? Number((speedBps / (1024 * 1024)).toFixed(2)) : entry.speed_mbs;
        entry.eta_seconds = speedBps > 0 ? Math.floor((total - loaded) / speedBps) : 0;
        renderTransfersCombined();
      });
      entry.status = 'LOCAL_READY';
      entry.stage = 'Uploaded! Processing tracks...';
      entry.percentage = 100;
      showToast(`Uploaded ${file.name}`, 'success');
      loadLibrary();
    } catch (err) {
      entry.status = 'FAILED';
      entry.error = err.message;
      showToast(`Upload failed: ${err.message}`, 'error');
    }
    state.localTransfers = state.localTransfers.filter((x) => x.video_id !== tid || x.status === 'FAILED');
    pollTransfers();
  }
}

let lastServerTransfers = [];
const _activeTransferIds = new Set();

function formatReadyInEta(sec) {
  const s = Math.max(0, Math.floor(Number(sec || 0)));
  if (s <= 0) return '';
  if (s < 60) return `Will be ready in ${s}s`;
  const m = Math.floor(s / 60);
  const rem = s % 60;
  if (m < 60) return `Will be ready in ${m}m ${rem}s`;
  const h = Math.floor(m / 60);
  return `Will be ready in ${h}h ${String(m % 60).padStart(2, '0')}m`;
}

async function pauseTransferById(videoId) {
  try {
    await window.dcApi.pauseTransfer(videoId);
    await pollTransfers();
  } catch (err) {
    showToast(err.message || 'Failed to pause transfer', 'error');
  }
}

async function resumeTransferById(videoId) {
  try {
    await window.dcApi.resumeTransfer(videoId);
    if (!state.transfersTimer) state.transfersTimer = setInterval(pollTransfers, 1500);
    await pollTransfers();
  } catch (err) {
    showToast(err.message || 'Failed to resume transfer', 'error');
  }
}

async function cancelTransferById(videoId) {
  try {
    await window.dcApi.cancelTransfer(videoId);
    _activeTransferIds.delete(videoId);
    await pollTransfers();
    loadLibrary();
  } catch (err) {
    showToast(err.message || 'Failed to cancel transfer', 'error');
  }
}

async function retryTransferById(videoId) {
  const entry = (lastServerTransfers || []).find((t) => t.video_id === videoId);
  if (!entry || !entry.infohash) return;
  try {
    await window.dcApi.downloadStremioStream({
      infohash: entry.infohash,
      file_idx: Number(entry.file_idx || 0),
      title: entry.title || 'Stremio',
      filename: entry.filename || undefined,
      poster_url: entry.poster_url || undefined,
      sources: Array.isArray(entry.sources) ? entry.sources : [],
    });
    if (!state.transfersTimer) state.transfersTimer = setInterval(pollTransfers, 1500);
    await pollTransfers();
    loadLibrary();
  } catch (err) {
    showToast(err.message || 'Retry failed', 'error');
  }
}

async function clearFinishedTransfersList() {
  try {
    state.localTransfers = state.localTransfers.filter((t) => t.status === 'DOWNLOADING' || t.status === 'PROCESSING');
    await window.dcApi.clearFinishedTransfers();
    await pollTransfers();
  } catch (err) {
    showToast(err.message || 'Failed to clear transfers', 'error');
  }
}

function renderTransfersCombined() {
  const list = [...state.localTransfers, ...lastServerTransfers];
  const activeCount = list.filter((t) => t.status === 'DOWNLOADING' || t.status === 'PROCESSING' || t.status === 'PAUSED').length;
  const badge = document.getElementById('transfers-badge');
  if (activeCount > 0) {
    badge.textContent = String(activeCount);
    badge.classList.remove('hidden');
  } else {
    badge.classList.add('hidden');
  }

  const container = document.getElementById('transfers-list');
  if (list.length === 0) {
    container.innerHTML = '<p class="text-[11px] text-slate-500 text-center py-4">No active transfers.</p>';
    return;
  }
  container.innerHTML = list.map((t) => {
    const speedText = Number(t.speed_mbs || 0) > 0 ? `${Number(t.speed_mbs).toFixed(2)} MB/s` : '';
    const readyEta = t.status === 'DOWNLOADING' ? formatReadyInEta(t.eta_seconds) : '';
    const etaText = readyEta || formatEta(t.eta_seconds);
    const stageText = readyEta || t.stage || (t.status === 'PROCESSING' ? 'FFmpeg processing...' : t.status);
    const pillCls = t.status === 'LOCAL_READY' ? 'bg-white/20 text-white' : (t.status === 'FAILED' ? 'bg-white/5 text-neutral-300 border border-white/20' : 'bg-white/10 text-neutral-200');
    const canPlayNow = t.status === 'LOCAL_READY' && t.video_id && !String(t.video_id).startsWith('stremio:');
    const engineBadge = t.engine ? `<span class="text-[9px] font-mono px-1 py-0.5 rounded bg-white/5 text-neutral-400 border border-white/10 shrink-0">${escapeHtml(t.engine === 'qbittorrent' ? 'qBit' : t.engine)}</span>` : '';
    const isServerTorrent = t.source === 'STREMIO_VPN' && t.video_id && !String(t.video_id).startsWith('upload-');

    const ctrlBtns = [];
    if (isServerTorrent && t.engine === 'qbittorrent' && t.status === 'DOWNLOADING') {
      ctrlBtns.push(`<button type="button" onclick="pauseTransferById('${escapeHtml(t.video_id)}')" class="flex-1 py-1 rounded-lg text-[10px] font-mono bg-white/10 hover:bg-white/15 text-neutral-200 border border-white/15 transition">Pause</button>`);
    } else if (isServerTorrent && t.engine === 'qbittorrent' && t.status === 'PAUSED') {
      ctrlBtns.push(`<button type="button" onclick="resumeTransferById('${escapeHtml(t.video_id)}')" class="flex-1 py-1 rounded-lg text-[10px] font-mono bg-white/15 hover:bg-white/25 text-white border border-white/25 transition">Resume</button>`);
    }
    if (isServerTorrent && t.status === 'FAILED' && t.infohash) {
      ctrlBtns.push(`<button type="button" onclick="retryTransferById('${escapeHtml(t.video_id)}')" class="flex-1 py-1 rounded-lg text-[10px] font-mono bg-white/15 hover:bg-white/25 text-white border border-white/25 transition">Retry</button>`);
    }
    if (isServerTorrent && ['DOWNLOADING', 'PAUSED', 'FAILED', 'STOPPED'].includes(t.status)) {
      const cancelLabel = (t.status === 'DOWNLOADING' || t.status === 'PAUSED') ? 'Cancel' : 'Dismiss';
      ctrlBtns.push(`<button type="button" onclick="cancelTransferById('${escapeHtml(t.video_id)}')" class="flex-1 py-1 rounded-lg text-[10px] font-mono bg-white/5 hover:bg-white/15 text-neutral-300 border border-white/15 transition">${cancelLabel}</button>`);
    }

    return `
      <div class="p-2.5 rounded-xl bg-white/5 border border-white/10 space-y-1.5">
        <div class="flex items-center justify-between gap-2">
          <span class="text-[11px] font-medium text-white truncate">${escapeHtml(t.title || t.video_id)}</span>
          <div class="flex items-center gap-1 shrink-0">
            ${engineBadge}
            <span class="text-[9px] font-mono px-1.5 py-0.5 rounded shrink-0 ${pillCls}">${escapeHtml(t.status)}</span>
          </div>
        </div>
        <p class="text-[10px] text-neutral-300 truncate">${escapeHtml(stageText)}</p>
        <div class="h-1 rounded-full bg-white/10 overflow-hidden"><div class="h-full bg-accent-fill transition-all ${t.status === 'DOWNLOADING' ? 'dc-progress-active' : ''}" style="width:${Math.min(100, Number(t.percentage || 0))}%"></div></div>
        <div class="flex items-center justify-between gap-2 text-[10px] font-mono text-neutral-400">
          <span class="truncate">${formatBytes(t.downloaded_bytes)} / ${formatBytes(t.total_bytes)}</span>
          <span class="shrink-0 text-accent">${speedText || `${Number(t.percentage || 0).toFixed(0)}%`}</span>
        </div>
        ${(speedText || etaText) ? `<div class="flex items-center justify-between text-[9px] font-mono text-neutral-400"><span>${Number(t.percentage || 0).toFixed(1)}%${Number(t.peers || 0) > 0 ? ` · ${Number(t.peers)}p` : ''}</span><span>${escapeHtml(etaText)}</span></div>` : ''}
        ${canPlayNow ? `<button type="button" onclick="openPlayer('${escapeHtml(t.video_id)}')" class="btn-accent w-full py-1.5 rounded-lg text-[11px] font-semibold">Play Now</button>` : ''}
        ${ctrlBtns.length > 0 ? `<div class="flex items-center gap-1.5 pt-0.5">${ctrlBtns.join('')}</div>` : ''}
        ${t.error ? `<p class="text-[10px] text-neutral-300 truncate" title="${escapeHtml(t.error)}">${escapeHtml(t.error)}</p>` : ''}
      </div>
    `;
  }).join('');
}

async function pollTransfers() {
  try {
    const data = await window.dcApi.getActiveTransfers();
    const serverList = data.transfers || [];
    let newlyReadyTitle = null;
    serverList.forEach((t) => {
      if (t.status === 'DOWNLOADING' || t.status === 'PROCESSING' || t.status === 'PAUSED') {
        _activeTransferIds.add(t.video_id);
      } else if (t.status === 'LOCAL_READY' && _activeTransferIds.has(t.video_id)) {
        _activeTransferIds.delete(t.video_id);
        newlyReadyTitle = t.title || 'Media';
      }
    });
    lastServerTransfers = serverList;
    renderTransfersCombined();
    if (newlyReadyTitle) {
      showToast(`Ready to play: "${newlyReadyTitle}"`, 'success');
      loadLibrary();
    }
    const activeCount = [...state.localTransfers, ...lastServerTransfers].filter(
      (t) => t.status === 'DOWNLOADING' || t.status === 'PROCESSING' || t.status === 'PAUSED'
    ).length;
    if (activeCount === 0 && state.transfersTimer) {
      clearInterval(state.transfersTimer);
      state.transfersTimer = null;
      loadLibrary();
    }
  } catch (_) {}
}

function openTransfersDrawer() {
  state.transfersMinimized = false;
  document.getElementById('transfers-list').classList.remove('hidden');
  document.getElementById('transfers-min-icon').setAttribute('data-lucide', 'minus');
  document.getElementById('transfers-drawer').classList.remove('hidden');
  refreshIcons();
  pollTransfers();
  if (!state.transfersTimer) state.transfersTimer = setInterval(pollTransfers, 1500);
}

function openPlaylistModal(videoIds = []) {
  state.pendingPlaylistVideoIds = Array.isArray(videoIds) ? videoIds : [];
  const titleEl = document.getElementById('playlist-modal-title');
  titleEl.textContent = state.pendingPlaylistVideoIds.length > 0
    ? `Add ${state.pendingPlaylistVideoIds.length} Item(s) to Playlist`
    : 'New Playlist';
  const inputEl = document.getElementById('playlist-name-input');
  inputEl.value = '';
  document.getElementById('playlist-modal').classList.remove('hidden');
  refreshIcons();
  setTimeout(() => inputEl.focus(), 40);
}

function openVpnModal() {
  document.getElementById('vpn-modal').classList.remove('hidden');
  refreshIcons();
  refreshVpnStatus(true);
  refreshWireguardInfo();
}

function openStremioModal(titleLabel = '') {
  const titleEl = document.getElementById('stremio-modal-title');
  if (titleEl) {
    titleEl.textContent = titleLabel
      ? `Sources · ${titleLabel}`
      : 'VPN Cinema Sources';
  }
  document.getElementById('stremio-modal').classList.remove('hidden');
  refreshIcons();
}

function renderExploreGrid(items, errorMsg = null) {
  const grid = document.getElementById('explore-grid');
  const statusEl = document.getElementById('explore-status');
  if (!grid || !statusEl) return;

  if (errorMsg && (!items || items.length === 0)) {
    statusEl.textContent = `Could not reach Stremio catalog (${errorMsg}). Please try again shortly.`;
    grid.innerHTML = '';
    return;
  }
  if (!items || items.length === 0) {
    statusEl.textContent = state.exploreSearch
      ? `No ${state.exploreType} titles matched "${state.exploreSearch}".`
      : 'No catalog items returned.';
    grid.innerHTML = '';
    return;
  }

  statusEl.textContent = state.exploreSearch
    ? `Showing ${items.length} ${state.exploreType} results for "${state.exploreSearch}"`
    : `Showing top ${items.length} ${state.exploreType === 'series' ? 'series' : 'movies'} — click any title to find VPN downloads`;

  grid.innerHTML = items.map((item, idx) => {
    const safeId = escapeHtml(item.id);
    const safeType = escapeHtml(item.type || state.exploreType);
    const safeName = escapeHtml(item.name);
    const posterHtml = item.poster
      ? `<img src="${escapeHtml(item.poster)}" alt="${safeName}" loading="lazy" class="w-full h-full object-cover group-hover:scale-105 transition duration-300" onerror="this.style.display='none'" />`
      : `<div class="w-full h-full flex items-center justify-center text-slate-600"><i data-lucide="film" class="w-8 h-8"></i></div>`;
    const metaParts = [item.release_info, item.imdb_rating ? `★ ${item.imdb_rating}` : ''].filter(Boolean).map(escapeHtml).join(' · ');
    return `
      <button type="button" data-explore-id="${safeId}" data-explore-type="${safeType}" data-explore-name="${safeName}"
        style="animation-delay:${Math.min(idx, 10) * 22}ms"
        class="explore-card dc-card-enter group text-left rounded-2xl bg-white/[0.03] hover:bg-white/[0.07] border border-white/10 hover:border-white/40 overflow-hidden transition flex flex-col">
        <div class="relative aspect-[2/3] w-full bg-slate-900 overflow-hidden">
          ${posterHtml}
          <span class="absolute top-2 left-2 px-1.5 py-0.5 rounded bg-black/75 text-[10px] font-mono uppercase text-slate-200 border border-white/10">${safeType}</span>
        </div>
        <div class="p-2.5 space-y-1 flex-1 flex flex-col justify-between">
          <p class="text-xs font-semibold text-white line-clamp-2 leading-snug">${safeName}</p>
          <p class="text-[10px] font-mono text-slate-400 truncate">${metaParts || safeId}</p>
        </div>
      </button>
    `;
  }).join('');
  refreshIcons();

  grid.querySelectorAll('.explore-card').forEach((card) => {
    card.addEventListener('click', () => {
      openExploreTitle(
        card.dataset.exploreId || '',
        card.dataset.exploreType || state.exploreType,
        card.dataset.exploreName || ''
      );
    });
  });
}

async function loadExploreCatalog() {
  const statusEl = document.getElementById('explore-status');
  if (statusEl) statusEl.textContent = 'Loading Stremio catalog...';
  try {
    const res = await window.dcApi.getStremioCatalog({
      type: state.exploreType,
      search: state.exploreSearch,
      limit: 24,
    });
    state.exploreItems = res.items || [];
    renderExploreGrid(state.exploreItems, res.error || null);
  } catch (err) {
    renderExploreGrid([], err?.message || 'Catalog failed');
  }
}

function populateSeriesEpisodes(seasonNum) {
  const active = state.exploreActiveTitle;
  const epSel = document.getElementById('stremio-episode-select');
  if (!active || !epSel) return [];
  const filtered = (active.episodes || []).filter((e) => Number(e.season) === Number(seasonNum));
  epSel.innerHTML = filtered.map((ep) => {
    const label = `E${String(ep.episode).padStart(2, '0')} · ${ep.title || `Episode ${ep.episode}`}`;
    return `<option value="${escapeHtml(ep.id)}" class="bg-slate-900">${escapeHtml(label)}</option>`;
  }).join('');
  return filtered;
}

async function fetchAndRenderTorrentioStreams(mediaType, streamId) {
  const resultsEl = document.getElementById('stremio-results');
  if (resultsEl) {
    resultsEl.innerHTML = '<p class="text-slate-400">Fetching Torrentio sources (seeds, size, quality)...</p>';
  }
  try {
    const data = await window.dcApi.getStremioStreams({ type: mediaType, id: streamId });
    renderStremioStreams(data);
  } catch (err) {
    if (String(err?.message || '').toLowerCase().includes('vpn')) {
      document.getElementById('stremio-vpn-gate').classList.remove('hidden');
      document.getElementById('stremio-stream-content').classList.add('hidden');
      refreshIcons();
      return;
    }
    if (resultsEl) {
      resultsEl.innerHTML = `<p class="text-neutral-300">${escapeHtml(err.message || 'Failed to load Torrentio streams')}</p>`;
    }
  }
}

async function openExploreTitle(id, type, name) {
  const mediaType = type === 'series' ? 'series' : 'movie';
  const matchedExplore = (state.exploreItems || []).find((x) => x.id === id);
  const matchedSlide = (state.spotlightSlides || []).find((x) => x.stremioId === id);
  const knownPoster = (matchedExplore && matchedExplore.poster) || (matchedSlide && matchedSlide.posterUrl) || null;
  state.exploreActiveTitle = { id, type: mediaType, name: name || id, poster: knownPoster, episodes: [] };
  openStremioModal(name || id);

  const gateEl = document.getElementById('stremio-vpn-gate');
  const contentEl = document.getElementById('stremio-stream-content');
  const seriesBox = document.getElementById('stremio-series-controls');
  const resultsEl = document.getElementById('stremio-results');
  gateEl.classList.add('hidden');
  contentEl.classList.remove('hidden');
  seriesBox.classList.add('hidden');
  resultsEl.innerHTML = '<p class="text-slate-400">Checking VPN status...</p>';

  await refreshVpnStatus(true);
  if (!state.vpn.connected) {
    gateEl.classList.remove('hidden');
    contentEl.classList.add('hidden');
    refreshIcons();
    return;
  }

  if (mediaType === 'movie') {
    await fetchAndRenderTorrentioStreams('movie', id);
    return;
  }

  seriesBox.classList.remove('hidden');
  const seasonSel = document.getElementById('stremio-season-select');
  const epSel = document.getElementById('stremio-episode-select');
  seasonSel.innerHTML = '<option class="bg-slate-900">Loading seasons...</option>';
  epSel.innerHTML = '<option class="bg-slate-900">Loading episodes...</option>';

  let defaultEpisodeId = `${id}:1:1`;
  try {
    const meta = await window.dcApi.getStremioMeta('series', id);
    const episodes = (meta.episodes || []).filter((e) => Number(e.season) > 0);
    const useEpisodes = episodes.length ? episodes : (meta.episodes || []);
    if (useEpisodes.length > 0 && state.exploreActiveTitle && state.exploreActiveTitle.id === id) {
      if (meta.poster && !state.exploreActiveTitle.poster) state.exploreActiveTitle.poster = meta.poster;
      state.exploreActiveTitle.episodes = useEpisodes;
      const seasons = [...new Set(useEpisodes.map((e) => Number(e.season)))].sort((a, b) => a - b);
      seasonSel.innerHTML = seasons.map((s) => `<option value="${s}" class="bg-slate-900">Season ${s}</option>`).join('');
      const firstSeasonEps = populateSeriesEpisodes(seasons[0]);
      if (firstSeasonEps.length > 0) {
        defaultEpisodeId = firstSeasonEps[0].id;
      }
    } else {
      seasonSel.innerHTML = '<option value="1" class="bg-slate-900">Season 1</option>';
      epSel.innerHTML = `<option value="${escapeHtml(defaultEpisodeId)}" class="bg-slate-900">Episode 1</option>`;
    }
  } catch (_) {
    seasonSel.innerHTML = '<option value="1" class="bg-slate-900">Season 1</option>';
    epSel.innerHTML = `<option value="${escapeHtml(defaultEpisodeId)}" class="bg-slate-900">Episode 1</option>`;
  }

  await fetchAndRenderTorrentioStreams('series', defaultEpisodeId);
}

async function queueStremioDownload({ infohash, fileIdx = 0, title = '', filename = '', sources = [] }) {
  try {
    const res = await window.dcApi.downloadStremioStream({
      infohash,
      file_idx: Number(fileIdx || 0),
      title: title || undefined,
      filename: filename || undefined,
      poster_url: state.exploreActiveTitle?.poster || undefined,
      imdb_id: state.exploreActiveTitle?.id || undefined,
      media_type: state.exploreActiveTitle?.type || undefined,
      sources: Array.isArray(sources) && sources.length ? sources : undefined,
    });
    if (res.already_ready && res.video?.video_id) {
      document.getElementById('stremio-modal').classList.add('hidden');
      showToast('Already downloaded — opening player', 'success');
      openPlayer(res.video.video_id);
      return;
    }
    const tr = res.transfer;
    const etaMsg = tr && Number(tr.eta_seconds || 0) > 0
      ? formatReadyInEta(tr.eta_seconds)
      : (res.message || 'Added to downloads — will be ready once finished.');
    showToast(etaMsg, 'success');
    document.getElementById('stremio-modal').classList.add('hidden');
    openTransfersDrawer();
    loadLibrary();
  } catch (err) {
    if (String(err?.message || '').toLowerCase().includes('vpn')) {
      showToast('Turn on your WireGuard VPN before downloading Stremio sources.', 'error');
      openVpnModal();
      return;
    }
    showToast(err.message || 'Failed to queue Stremio download', 'error');
  }
}

function queueStremioDownloadByIndex(idx) {
  const s = (state.stremioStreams || [])[Number(idx)];
  if (!s || !s.infohash) return;
  const baseLabel = state.exploreActiveTitle?.name || s.clean_name || 'Stremio';
  const metaTag = [s.quality, s.audio].filter(Boolean).join(' · ') || s.name || 'Torrentio';
  const playLabel = `${baseLabel} (${metaTag})`;
  const rawFile = (s.behavior_hints && s.behavior_hints.filename) || s.release_title || '';
  queueStremioDownload({
    infohash: s.infohash,
    fileIdx: Number(s.file_idx || 0),
    title: playLabel,
    filename: rawFile,
    sources: Array.isArray(s.sources) ? s.sources : [],
  });
}

function renderStremioStreams(data) {
  const box = document.getElementById('stremio-results');
  const streams = data.streams || [];
  state.stremioStreams = streams.slice(0, 30);
  if (streams.length === 0) {
    box.innerHTML = '<p class="text-slate-400">No Torrentio streams found for this selection.</p>';
    return;
  }
  box.innerHTML = state.stremioStreams.map((s, idx) => {
    const qualityBadge = s.quality
      ? `<span class="px-1.5 py-0.5 rounded bg-white/15 text-white border border-white/30 font-semibold">${escapeHtml(s.quality)}</span>`
      : '';
    const codecText = [s.video_codec, s.hdr].filter(Boolean).join(' · ');
    const codecBadge = codecText
      ? `<span class="px-1.5 py-0.5 rounded bg-white/10 text-neutral-200 border border-white/15">${escapeHtml(codecText)}</span>`
      : '';
    const audioBadge = s.audio
      ? `<span class="px-1.5 py-0.5 rounded bg-white/10 text-neutral-200 border border-white/15">${escapeHtml(s.audio)}</span>`
      : '';
    const seedsColor = Number(s.seeds || 0) >= 20
      ? 'bg-white/10 text-white border-white/30'
      : 'bg-white/5 text-neutral-300 border-white/15';
    const seedsBadge = `<span class="px-1.5 py-0.5 rounded border ${seedsColor}">Seeds: ${Number(s.seeds || 0)}</span>`;
    const sizeBadge = s.size
      ? `<span class="px-1.5 py-0.5 rounded bg-white/10 text-slate-200 border border-white/10">${escapeHtml(s.size)}</span>`
      : '';
    const providerBadge = s.provider
      ? `<span class="text-slate-400 truncate">${escapeHtml(s.provider)}</span>`
      : '';
    const streamTitle = escapeHtml(s.clean_name || s.release_title || s.title || s.name);
    const fIdx = Number(s.file_idx || 0);
    const deterministicId = `stremio-${String(s.infohash || '').toLowerCase().slice(0, 16)}-${fIdx}`;
    const readyItem = (state.allItems || []).find((v) => v.video_id === deterministicId && v.status === 'LOCAL_READY');
    const activeTr = (lastServerTransfers || []).find((t) => t.video_id === deterministicId && (t.status === 'DOWNLOADING' || t.status === 'PROCESSING'));

    let actionBtnHtml = '';
    if (readyItem) {
      actionBtnHtml = `<button type="button" onclick="document.getElementById('stremio-modal').classList.add('hidden');openPlayer('${escapeHtml(deterministicId)}')" class="btn-accent px-3.5 py-1.5 rounded-lg text-[11px] font-semibold shrink-0">Play Now</button>`;
    } else if (activeTr) {
      const waitText = activeTr.eta_seconds > 0 ? formatReadyInEta(activeTr.eta_seconds) : 'Added to Downloads';
      actionBtnHtml = `<button type="button" onclick="openTransfersDrawer()" class="px-3 py-1.5 rounded-lg text-[11px] font-mono bg-white/15 text-white border border-white/25 shrink-0">${escapeHtml(waitText)}</button>`;
    } else {
      actionBtnHtml = `<button type="button" onclick="queueStremioDownloadByIndex(${idx})" class="btn-accent px-3.5 py-1.5 rounded-lg text-[11px] font-semibold shrink-0">Download</button>`;
    }

    return `
      <div class="flex items-center justify-between gap-3 p-3 rounded-xl bg-white/[0.04] hover:bg-white/[0.07] border border-white/10 transition">
        <div class="min-w-0 space-y-1.5">
          <p class="font-semibold text-white truncate" title="${escapeHtml(s.title)}">${streamTitle}</p>
          <div class="flex flex-wrap items-center gap-1.5 text-[10px] font-mono">
            ${qualityBadge}
            ${codecBadge}
            ${audioBadge}
            ${seedsBadge}
            ${sizeBadge}
            ${providerBadge}
          </div>
        </div>
        ${actionBtnHtml}
      </div>
    `;
  }).join('');
}

// ==================== Multi-Folder Drive Sync Modal ====================
function setSyncAuthMode(mode) {
  state.syncAuthMode = mode;
  const apiBtn = document.getElementById('auth-tab-apikey');
  const saBtn = document.getElementById('auth-tab-sa');
  const apiGrp = document.getElementById('sync-apikey-group');
  const saGrp = document.getElementById('sync-sa-group');
  if (mode === 'service_account') {
    saBtn.className = 'py-1.5 rounded-lg text-xs font-semibold bg-white/10 text-accent transition';
    apiBtn.className = 'py-1.5 rounded-lg text-xs font-semibold text-slate-400 hover:text-white transition';
    saGrp.classList.remove('hidden');
    apiGrp.classList.add('hidden');
  } else {
    apiBtn.className = 'py-1.5 rounded-lg text-xs font-semibold bg-white/10 text-accent transition';
    saBtn.className = 'py-1.5 rounded-lg text-xs font-semibold text-slate-400 hover:text-white transition';
    apiGrp.classList.remove('hidden');
    saGrp.classList.add('hidden');
  }
}

function showSyncFeedback(msg, ok = true) {
  const el = document.getElementById('sync-feedback');
  el.className = `p-3 rounded-xl text-xs border ${ok ? 'bg-white/10 border-white/30 text-white' : 'bg-white/5 border-white/40 text-neutral-200'}`;
  el.textContent = msg;
  el.classList.remove('hidden');
}

function collectSyncPayload() {
  const payload = {
    auth_type: state.syncAuthMode,
    folder_id: document.getElementById('sync-folder-id').value.trim() || undefined,
  };
  if (state.syncAuthMode === 'api_key') {
    const key = document.getElementById('sync-api-key').value.trim();
    if (key) payload.api_key = key;
  } else {
    const sa = document.getElementById('sync-sa-json').value.trim();
    if (sa) payload.service_account_json = sa;
  }
  return payload;
}

function renderSyncFolders(folders) {
  const el = document.getElementById('sync-folders-list');
  if (!folders || folders.length === 0) {
    el.innerHTML = '<p class="text-[11px] text-slate-500">No extra folders added yet.</p>';
    return;
  }
  el.innerHTML = folders.map((f) => `
    <div class="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-white/5 border border-white/10 text-xs">
      <div class="min-w-0">
        <span class="font-semibold text-white">${escapeHtml(f.name)}</span>
        <span class="text-slate-400 font-mono text-[10px] ml-1.5">${escapeHtml(f.folder_id)}</span>
      </div>
      <button type="button" onclick="deleteDriveFolder('${escapeHtml(f.id)}')" class="text-neutral-400 hover:text-white">&times;</button>
    </div>
  `).join('');
}

async function deleteDriveFolder(entryId) {
  try {
    const res = await window.dcApi.removeSyncFolder(entryId);
    renderSyncFolders(res.folders || []);
  } catch (err) {
    showSyncFeedback(err.message, false);
  }
}

async function openSyncModal() {
  document.getElementById('sync-modal').classList.remove('hidden');
  document.getElementById('sync-feedback').classList.add('hidden');
  try {
    const cfg = await window.dcApi.getSyncConfig();
    const badge = document.getElementById('sync-current-badge');
    if (cfg.configured) {
      const detail = cfg.api_key_masked ? `Key: ${cfg.api_key_masked}` : (cfg.service_account_email || 'Credentials configured');
      badge.textContent = `Active: ${cfg.auth_type} (${detail}) • Folder: ${cfg.folder_id || 'root'}`;
    } else {
      badge.textContent = 'Not configured yet. Add an API Key or Service Account JSON below.';
    }
    if (cfg.folder_id) document.getElementById('sync-folder-id').value = cfg.folder_id;
    document.getElementById('sync-schedule-select').value = String(cfg.auto_sync_interval_minutes || 0);
    renderSyncFolders(cfg.drive_folders || []);
    setSyncAuthMode(cfg.auth_type === 'service_account' ? 'service_account' : 'api_key');
  } catch (_) {}
  refreshIcons();
}

// ==================== Command Palette (Ctrl+K) ====================
function openCommandPalette() {
  document.getElementById('cmd-palette-modal').classList.remove('hidden');
  const inp = document.getElementById('cmd-palette-input');
  inp.value = '';
  renderCommandResults('');
  inp.focus();
}

function renderCommandResults(q) {
  const term = q.trim().toLowerCase();
  const actions = [
    { label: 'Sync Google Drive Library', hint: 'Action', fn: () => openSyncModal() },
    { label: 'Explore Stremio Catalog', hint: 'Streaming', fn: () => document.getElementById('explore-section')?.scrollIntoView({ behavior: 'smooth' }) },
    { label: 'Upload Video Files', hint: 'Action', fn: () => document.getElementById('upload-file-input').click() },
    { label: 'Scan Local Storage', hint: 'Action', fn: () => runLocalScan() },
    { label: 'Storage Analytics & Cache', hint: 'System', fn: () => openStorageModal() },
    { label: 'Open Active Transfers', hint: 'View', fn: () => openTransfersDrawer() },
  ].filter((a) => !term || a.label.toLowerCase().includes(term));

  const videos = state.allItems
    .filter((v) => !term || (v.title || '').toLowerCase().includes(term))
    .slice(0, 6)
    .map((v) => ({ label: v.title, hint: v.status || 'Play', fn: () => openPlayer(v.video_id) }));

  const combined = [...videos, ...actions];
  const box = document.getElementById('cmd-palette-results');
  window.__cmdActions = combined;
  box.innerHTML = combined.map((c, idx) => `
    <button type="button" onclick="runCmdIndex(${idx})" class="w-full px-3 py-2 rounded-xl hover:bg-white/10 text-left flex items-center justify-between gap-2 text-slate-200 transition">
      <span class="truncate font-medium">${escapeHtml(c.label)}</span>
      <span class="text-[10px] font-mono text-slate-400 shrink-0">${escapeHtml(c.hint)}</span>
    </button>
  `).join('');
}

function runCmdIndex(idx) {
  document.getElementById('cmd-palette-modal').classList.add('hidden');
  window.__cmdActions?.[idx]?.fn?.();
}

// ==================== Boot & Event Listeners ====================
document.addEventListener('DOMContentLoaded', () => {
  applyTheme(localStorage.getItem('dc_theme') || 'dark', { animate: false });
  attachButtonRipple();
  updateViewButtons();
  refreshIcons();
  refreshHealth();
  initClientSession();
  refreshVpnStatus();
  loadPlaylists();
  loadLibrary();
  loadExploreCatalog();
  loadSpotlightCatalog();
  pollTransfers();
  setInterval(refreshHealth, 8000);
  setInterval(() => refreshVpnStatus(false), 10000);
  setInterval(renderVpnUi, 1000);

  document.getElementById('confirm-dialog-cancel-btn').addEventListener('click', () => resolveConfirmDialog(false));
  document.getElementById('confirm-dialog-ok-btn').addEventListener('click', () => resolveConfirmDialog(true));
  document.getElementById('confirm-dialog-modal').addEventListener('click', (e) => {
    if (e.target.id === 'confirm-dialog-modal') resolveConfirmDialog(false);
  });
  document.getElementById('detail-dialog-close-btn').addEventListener('click', () => document.getElementById('detail-dialog-modal').classList.add('hidden'));
  document.getElementById('detail-dialog-modal').addEventListener('click', (e) => {
    if (e.target.id === 'detail-dialog-modal') document.getElementById('detail-dialog-modal').classList.add('hidden');
  });
  document.getElementById('open-sessions-btn').addEventListener('click', openSessionsModal);
  document.getElementById('sessions-close-btn').addEventListener('click', () => document.getElementById('sessions-modal').classList.add('hidden'));
  document.getElementById('sessions-refresh-btn').addEventListener('click', openSessionsModal);
  document.getElementById('hero-prev-btn').addEventListener('click', () => goToSpotlightSlide(state.spotlightIndex - 1));
  document.getElementById('hero-next-btn').addEventListener('click', () => goToSpotlightSlide(state.spotlightIndex + 1));
  const heroBox = document.getElementById('hero-spotlight');
  heroBox.addEventListener('mouseenter', () => { state.spotlightPaused = true; });
  heroBox.addEventListener('mouseleave', () => { state.spotlightPaused = false; });

  document.getElementById('theme-toggle-btn').addEventListener('click', (e) => {
    const cur = document.documentElement.getAttribute('data-theme') === 'light' ? 'light' : 'dark';
    applyTheme(cur === 'dark' ? 'light' : 'dark', { animate: true, originEl: e.currentTarget });
  });

  // Drag & Drop Upload
  let dragDepth = 0;
  const dz = document.getElementById('dropzone-overlay');
  window.addEventListener('dragenter', (e) => { e.preventDefault(); dragDepth++; dz.classList.remove('hidden'); });
  window.addEventListener('dragleave', (e) => { e.preventDefault(); dragDepth = Math.max(0, dragDepth - 1); if (dragDepth === 0) dz.classList.add('hidden'); });
  window.addEventListener('dragover', (e) => e.preventDefault());
  window.addEventListener('drop', (e) => {
    e.preventDefault();
    dragDepth = 0;
    dz.classList.add('hidden');
    if (e.dataTransfer?.files?.length) handleUploadFiles(e.dataTransfer.files);
  });

  document.getElementById('open-upload-btn').addEventListener('click', () => document.getElementById('upload-file-input').click());
  document.getElementById('upload-file-input').addEventListener('change', (e) => {
    if (e.target.files?.length) handleUploadFiles(e.target.files);
    e.target.value = '';
  });

  // Search
  let searchTimer = null;
  const searchInput = document.getElementById('search-input');
  const clearBtn = document.getElementById('search-clear-btn');
  searchInput.addEventListener('input', () => {
    state.search = searchInput.value.trim();
    clearBtn.classList.toggle('hidden', !state.search);
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => { state.page = 1; loadLibrary(); }, 250);
  });
  clearBtn.addEventListener('click', () => {
    searchInput.value = '';
    state.search = '';
    clearBtn.classList.add('hidden');
    state.page = 1;
    loadLibrary();
  });

  // Filter Pills & Sort & Views
  document.querySelectorAll('.filter-pill').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.filter-pill').forEach((b) => {
        b.className = 'filter-pill px-2.5 py-1 rounded-lg text-xs font-medium text-slate-400 hover:text-white transition';
      });
      btn.className = 'filter-pill px-2.5 py-1 rounded-lg text-xs font-semibold bg-white/10 text-white transition';
      state.statusFilter = btn.dataset.filter || 'all';
      state.page = 1;
      loadLibrary();
    });
  });

  document.getElementById('sort-select').addEventListener('change', (e) => { state.sort = e.target.value; applyClientFiltersAndRender(); });
  document.getElementById('view-grid-btn').addEventListener('click', () => { state.viewMode = 'grid'; localStorage.setItem('dc_view_mode', 'grid'); updateViewButtons(); renderLibrary(); });
  document.getElementById('view-list-btn').addEventListener('click', () => { state.viewMode = 'list'; localStorage.setItem('dc_view_mode', 'list'); updateViewButtons(); renderLibrary(); });
  document.getElementById('view-folders-btn').addEventListener('click', () => { state.viewMode = 'folders'; state.currentFolder = ''; localStorage.setItem('dc_view_mode', 'folders'); updateViewButtons(); applyClientFiltersAndRender(); });

  // Bulk Mode
  document.getElementById('bulk-toggle-btn').addEventListener('click', () => {
    state.bulkMode = !state.bulkMode;
    updateBulkToggleStyle();
    if (!state.bulkMode) state.selectedIds.clear();
    updateBulkBar();
    renderLibrary();
  });
  document.getElementById('bulk-clear-btn').addEventListener('click', () => {
    state.bulkMode = false;
    state.selectedIds.clear();
    updateBulkToggleStyle();
    updateBulkBar();
    renderLibrary();
  });
  async function runBulk(action) {
    const ids = Array.from(state.selectedIds);
    if (!ids.length) return;
    if (action === 'delete') {
      const ok = await showConfirmDialog({
        title: 'Delete Selected Videos',
        message: `Delete ${ids.length} selected videos from library?`,
        confirmLabel: 'Delete All',
      });
      if (!ok) return;
    }
    try {
      await window.dcApi.bulkAction(action, ids);
      showToast(`Applied ${action} to ${ids.length} items`, 'success');
      state.selectedIds.clear();
      updateBulkBar();
      if (action === 'download') openTransfersDrawer();
      loadLibrary();
    } catch (err) { showToast(err.message, 'error'); }
  }
  document.getElementById('bulk-fav-btn').addEventListener('click', () => runBulk('favorite'));
  document.getElementById('bulk-wl-btn').addEventListener('click', () => runBulk('watch_later'));
  document.getElementById('bulk-dl-btn').addEventListener('click', () => runBulk('download'));
  document.getElementById('bulk-del-btn').addEventListener('click', () => runBulk('delete'));
  document.getElementById('bulk-pl-btn').addEventListener('click', () => {
    const ids = Array.from(state.selectedIds);
    if (!ids.length) return;
    openPlaylistModal(ids);
  });
  document.getElementById('new-playlist-btn').addEventListener('click', () => openPlaylistModal([]));
  document.getElementById('playlist-close-btn').addEventListener('click', () => document.getElementById('playlist-modal').classList.add('hidden'));
  document.getElementById('playlist-cancel-btn').addEventListener('click', () => document.getElementById('playlist-modal').classList.add('hidden'));
  document.getElementById('playlist-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const name = document.getElementById('playlist-name-input').value.trim();
    if (!name) return;
    const ids = state.pendingPlaylistVideoIds || [];
    const existing = state.playlists.find((p) => p.name.toLowerCase() === name.toLowerCase());
    try {
      if (existing && ids.length > 0) {
        await window.dcApi.updatePlaylistItems(existing.playlist_id, ids, 'add');
        showToast(`Added ${ids.length} items to "${existing.name}"`, 'success');
      } else {
        await window.dcApi.createPlaylist(name, ids);
        showToast(ids.length > 0 ? `Created "${name}" with ${ids.length} items` : `Created playlist "${name}"`, 'success');
      }
      document.getElementById('playlist-modal').classList.add('hidden');
      loadPlaylists();
    } catch (err) { showToast(err.message, 'error'); }
  });

  // Modals & Nav Buttons
  document.getElementById('prev-page-btn').addEventListener('click', () => { if (state.page > 1) { state.page--; loadLibrary(); } });
  document.getElementById('next-page-btn').addEventListener('click', () => { if (state.page < state.totalPages) { state.page++; loadLibrary(); } });
  document.getElementById('open-sync-btn').addEventListener('click', openSyncModal);
  document.getElementById('vpn-status-pill').addEventListener('click', openVpnModal);
  document.getElementById('vpn-modal-close-btn').addEventListener('click', () => document.getElementById('vpn-modal').classList.add('hidden'));
  document.getElementById('vpn-refresh-btn').addEventListener('click', () => refreshVpnStatus(true));
  document.querySelectorAll('.explore-type-pill').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.exploreType = btn.dataset.exploreType === 'series' ? 'series' : 'movie';
      document.querySelectorAll('.explore-type-pill').forEach((b) => {
        const active = b.dataset.exploreType === state.exploreType;
        b.className = active
          ? 'explore-type-pill px-2.5 py-1 rounded-lg text-xs font-semibold bg-white/10 text-white transition'
          : 'explore-type-pill px-2.5 py-1 rounded-lg text-xs font-medium text-slate-400 hover:text-white transition';
      });
      loadExploreCatalog();
    });
  });
  document.getElementById('explore-search-btn').addEventListener('click', () => {
    state.exploreSearch = document.getElementById('explore-search-input').value.trim();
    loadExploreCatalog();
  });
  document.getElementById('explore-search-input').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      state.exploreSearch = e.target.value.trim();
      loadExploreCatalog();
    }
  });
  document.getElementById('vpn-wg-upload-btn').addEventListener('click', () => document.getElementById('vpn-wg-file-input').click());
  document.getElementById('vpn-wg-file-input').addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const btn = document.getElementById('vpn-wg-upload-btn');
    btn.disabled = true;
    try {
      const res = await window.dcApi.uploadWireguardConfig(file);
      showToast(res.message || 'WireGuard config uploaded', 'success');
      await refreshWireguardInfo();
      await refreshVpnStatus(true);
    } catch (err) {
      showToast(err.message || 'WireGuard upload failed', 'error');
    } finally {
      btn.disabled = false;
      e.target.value = '';
    }
  });
  document.getElementById('stremio-close-btn').addEventListener('click', () => document.getElementById('stremio-modal').classList.add('hidden'));
  document.getElementById('stremio-open-vpn-btn').addEventListener('click', () => {
    document.getElementById('stremio-modal').classList.add('hidden');
    openVpnModal();
  });
  document.getElementById('stremio-recheck-vpn-btn').addEventListener('click', () => {
    if (state.exploreActiveTitle) {
      openExploreTitle(
        state.exploreActiveTitle.id,
        state.exploreActiveTitle.type,
        state.exploreActiveTitle.name
      );
    }
  });
  document.getElementById('stremio-season-select').addEventListener('change', (e) => {
    const eps = populateSeriesEpisodes(Number(e.target.value || 1));
    if (eps.length > 0) {
      fetchAndRenderTorrentioStreams('series', eps[0].id);
    }
  });
  document.getElementById('stremio-episode-select').addEventListener('change', (e) => {
    if (e.target.value) {
      fetchAndRenderTorrentioStreams('series', e.target.value);
    }
  });
  document.getElementById('empty-sync-btn').addEventListener('click', openSyncModal);
  document.getElementById('empty-reset-btn').addEventListener('click', () => {
    state.search = '';
    searchInput.value = '';
    clearBtn.classList.add('hidden');
    state.statusFilter = 'all';
    state.activePlaylistId = null;
    state.currentFolder = '';
    document.querySelectorAll('.filter-pill').forEach((b) => {
      b.className = b.dataset.filter === 'all'
        ? 'filter-pill px-2.5 py-1 rounded-lg text-xs font-semibold bg-white/10 text-white transition'
        : 'filter-pill px-2.5 py-1 rounded-lg text-xs font-medium text-slate-400 hover:text-white transition';
    });
    renderPlaylistsBar();
    state.page = 1;
    loadLibrary();
  });
  document.getElementById('scan-local-btn').addEventListener('click', runLocalScan);
  document.getElementById('empty-scan-btn').addEventListener('click', runLocalScan);
  document.getElementById('open-url-btn').addEventListener('click', () => document.getElementById('url-modal').classList.remove('hidden'));
  document.getElementById('open-transfers-btn').addEventListener('click', openTransfersDrawer);
  document.getElementById('transfers-clear-btn').addEventListener('click', clearFinishedTransfersList);
  document.getElementById('transfers-minimize-btn').addEventListener('click', () => {
    state.transfersMinimized = !state.transfersMinimized;
    document.getElementById('transfers-list').classList.toggle('hidden', state.transfersMinimized);
    document.getElementById('transfers-min-icon').setAttribute('data-lucide', state.transfersMinimized ? 'plus' : 'minus');
    refreshIcons();
  });
  document.getElementById('transfers-close-btn').addEventListener('click', () => document.getElementById('transfers-drawer').classList.add('hidden'));

  // Mobile Bottom Bar
  document.getElementById('mob-library-btn').addEventListener('click', () => window.scrollTo({ top: 0, behavior: 'smooth' }));
  document.getElementById('mob-search-btn').addEventListener('click', openCommandPalette);
  document.getElementById('mob-upload-btn').addEventListener('click', () => document.getElementById('upload-file-input').click());
  document.getElementById('mob-url-btn').addEventListener('click', () => document.getElementById('url-modal').classList.remove('hidden'));
  document.getElementById('mob-sync-btn').addEventListener('click', openSyncModal);
  document.getElementById('mob-transfers-btn').addEventListener('click', openTransfersDrawer);

  // Command Palette
  document.getElementById('cmd-palette-trigger').addEventListener('click', openCommandPalette);
  document.getElementById('cmd-palette-input').addEventListener('input', (e) => renderCommandResults(e.target.value));
  document.getElementById('cmd-palette-input').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') runCmdIndex(0);
  });

  // Storage Modal
  document.getElementById('health-storage-btn').addEventListener('click', openStorageModal);
  document.getElementById('storage-close-btn').addEventListener('click', () => document.getElementById('storage-modal').classList.add('hidden'));
  document.getElementById('clear-cache-btn').addEventListener('click', async () => {
    const ok = await showConfirmDialog({
      title: 'Clear Cloud Cache',
      message: 'Clear locally cached Google Drive video files? Catalog records and watch progress are preserved.',
      confirmLabel: 'Clear Cache',
    });
    if (!ok) return;
    try {
      const res = await window.dcApi.clearCloudCache();
      showToast(`Cleared ${res.cleared_count} cached videos (${formatBytes(res.freed_bytes)} freed)`, 'success');
      openStorageModal();
      refreshHealth();
      loadLibrary();
    } catch (err) { showToast(err.message, 'error'); }
  });

  // Drive Sync Modal
  document.getElementById('sync-close-btn').addEventListener('click', () => document.getElementById('sync-modal').classList.add('hidden'));
  document.getElementById('auth-tab-apikey').addEventListener('click', () => setSyncAuthMode('api_key'));
  document.getElementById('auth-tab-sa').addEventListener('click', () => setSyncAuthMode('service_account'));
  document.getElementById('sync-sa-file').addEventListener('change', async (e) => {
    const f = e.target.files?.[0];
    if (f) document.getElementById('sync-sa-json').value = await f.text();
  });
  document.getElementById('sync-add-folder-btn').addEventListener('click', async () => {
    const name = document.getElementById('sync-add-folder-name').value.trim();
    const fid = document.getElementById('sync-add-folder-id').value.trim();
    if (!fid) return;
    try {
      const res = await window.dcApi.addSyncFolder(name || fid, fid);
      document.getElementById('sync-add-folder-name').value = '';
      document.getElementById('sync-add-folder-id').value = '';
      renderSyncFolders(res.folders || []);
    } catch (err) { showSyncFeedback(err.message, false); }
  });
  document.getElementById('sync-schedule-select').addEventListener('change', async (e) => {
    try {
      await window.dcApi.setSyncSchedule(Number(e.target.value));
      showSyncFeedback('Auto-sync schedule updated.', true);
    } catch (err) { showSyncFeedback(err.message, false); }
  });
  document.getElementById('sync-test-btn').addEventListener('click', async () => {
    try {
      const res = await window.dcApi.testSyncConnection(collectSyncPayload());
      showSyncFeedback(res.message || (res.success ? 'Connected' : 'Failed'), !!res.success);
    } catch (err) { showSyncFeedback(err.message, false); }
  });
  document.getElementById('sync-save-btn').addEventListener('click', async () => {
    try {
      await window.dcApi.updateSyncConfig(collectSyncPayload());
      showSyncFeedback('Drive configuration saved.', true);
    } catch (err) { showSyncFeedback(err.message, false); }
  });
  document.getElementById('sync-trigger-btn').addEventListener('click', async () => {
    const btn = document.getElementById('sync-trigger-btn');
    btn.disabled = true;
    btn.textContent = 'Syncing...';
    try {
      const payload = collectSyncPayload();
      await window.dcApi.updateSyncConfig(payload);
      const res = await window.dcApi.triggerSync(payload.folder_id || null);
      showSyncFeedback(`Synced ${res.total_cataloged || 0} videos from Google Drive!`, true);
      loadLibrary();
    } catch (err) { showSyncFeedback(err.message, false); }
    finally { btn.disabled = false; btn.textContent = 'Save & Sync Library'; }
  });

  // URL Modal
  document.getElementById('url-close-btn').addEventListener('click', () => document.getElementById('url-modal').classList.add('hidden'));
  document.getElementById('url-cancel-btn').addEventListener('click', () => document.getElementById('url-modal').classList.add('hidden'));
  document.getElementById('url-ingest-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const url = document.getElementById('url-input').value.trim();
    const title = document.getElementById('url-title-input').value.trim();
    try {
      await window.dcApi.ingestUrl(url, title || null);
      document.getElementById('url-modal').classList.add('hidden');
      document.getElementById('url-ingest-form').reset();
      showToast('URL download started', 'success');
      openTransfersDrawer();
      loadLibrary();
    } catch (err) { showToast(err.message, 'error'); }
  });

  // Cinema Player & Custom HUD Wiring
  const vid = document.getElementById('cinema-video');
  const aud = document.getElementById('player-companion-audio');
  const vp = document.getElementById('cinema-viewport');

  function showHudBriefly() {
    vp.classList.remove('hud-hidden');
    clearTimeout(state.hudTimer);
    state.hudTimer = setTimeout(() => { if (!vid.paused) vp.classList.add('hud-hidden'); }, 2800);
  }
  vp.addEventListener('mousemove', showHudBriefly);
  vp.addEventListener('click', (e) => {
    if (e.target === vid) vid.paused ? vid.play() : vid.pause();
  });
  vp.addEventListener('dblclick', (e) => {
    if (e.target !== vid) return;
    const rect = vp.getBoundingClientRect();
    if (e.clientX - rect.left < rect.width / 2) {
      seekPlayer(Math.max(0, vid.currentTime - 10));
      flashSkipIndicator('-10s');
    } else {
      seekPlayer(Math.min(vid.duration || 1e9, vid.currentTime + 10));
      flashSkipIndicator('+10s');
    }
  });
  vp.addEventListener('wheel', (e) => {
    if (!state.activeVideo) return;
    e.preventDefault();
    vid.volume = Math.max(0, Math.min(1, vid.volume + (e.deltaY < 0 ? 0.05 : -0.05)));
    document.getElementById('hud-volume-slider').value = String(vid.volume);
    applyVolumeAndMute();
  }, { passive: false });

  document.getElementById('hud-play-btn').addEventListener('click', () => (vid.paused ? vid.play() : vid.pause()));
  document.getElementById('hud-mute-btn').addEventListener('click', () => {
    state.userMuted = !state.userMuted;
    applyVolumeAndMute();
  });
  document.getElementById('hud-volume-slider').addEventListener('input', (e) => {
    state.userMuted = false;
    vid.volume = Number(e.target.value);
    applyVolumeAndMute();
  });
  document.getElementById('hud-stats-btn').addEventListener('click', () => {
    document.getElementById('stats-nerds-panel').classList.toggle('hidden');
    updateStatsNerds();
  });
  document.getElementById('hud-fullscreen-btn').addEventListener('click', () => {
    document.fullscreenElement ? document.exitFullscreen() : vp.requestFullscreen?.();
  });

  document.getElementById('player-close-btn').addEventListener('click', closePlayer);
  document.getElementById('mini-close-btn').addEventListener('click', closePlayer);
  document.getElementById('player-mini-btn').addEventListener('click', enterMiniPlayer);
  document.getElementById('mini-expand-btn').addEventListener('click', expandMiniPlayer);
  document.getElementById('player-rw-btn').addEventListener('click', () => seekPlayer(Math.max(0, getEffectiveCurrentTime(vid) - 10)));
  document.getElementById('player-ff-btn').addEventListener('click', () => seekPlayer(Math.min(getEffectiveDuration(vid) || 1e9, getEffectiveCurrentTime(vid) + 10)));
  document.getElementById('player-add-bookmark-btn').addEventListener('click', addBookmark);
  document.getElementById('player-speed-select').addEventListener('change', (e) => {
    vid.playbackRate = Number(e.target.value || 1);
    syncCompanionAudio();
  });
  document.getElementById('player-audio-select').addEventListener('change', (e) => {
    activateCompanionAudio(Number(e.target.value));
  });
  document.getElementById('player-subtitle-select').addEventListener('change', (e) => applySubtitleSelection(e.target.value));
  document.getElementById('player-sub-upload-input').addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file || !state.activeVideo) return;
    let text = await file.text();
    if (file.name.toLowerCase().endsWith('.srt')) text = srtToVtt(text);
    const blobUrl = URL.createObjectURL(new Blob([text], { type: 'text/vtt' }));
    const idx = state.customSubtitles.push({ label: file.name, url: blobUrl }) - 1;
    populateTrackSelectors(state.activeVideo);
    const subSel = document.getElementById('player-subtitle-select');
    subSel.value = `local:${idx}`;
    applySubtitleSelection(subSel.value);
    showToast(`Loaded subtitle: ${file.name}`, 'success');
  });
  document.getElementById('player-probe-btn').addEventListener('click', async () => {
    if (!state.activeVideo) return;
    const btn = document.getElementById('player-probe-btn');
    btn.disabled = true;
    try {
      const updated = await window.dcApi.probeMedia(state.activeVideo.video_id);
      state.activeVideo = updated;
      populateTrackSelectors(updated);
      loadVttCues(updated.video_id);
      showToast(`Tracks scanned: ${(updated.audio_tracks || []).length} audio, ${(updated.subtitle_tracks || []).length} subtitles`, 'success');
    } catch (err) { showToast(err.message, 'error'); }
    finally { btn.disabled = false; }
  });

  document.getElementById('up-next-play-btn').addEventListener('click', () => {
    if (state.upNextTarget) openPlayer(state.upNextTarget.video_id);
  });
  document.getElementById('up-next-cancel-btn').addEventListener('click', () => {
    state.upNextCancelled = true;
    clearInterval(state.upNextTimer);
    document.getElementById('up-next-overlay').classList.add('hidden');
  });

  vid.addEventListener('play', () => {
    document.getElementById('hud-play-icon').setAttribute('data-lucide', 'pause');
    refreshIcons();
    syncCompanionAudio();
    showHudBriefly();
  });
  vid.addEventListener('playing', () => {
    setBufferingOverlay(false);
    updateBufferUI();
    syncCompanionAudio(0.35);
  });
  vid.addEventListener('pause', () => {
    document.getElementById('hud-play-icon').setAttribute('data-lucide', 'play');
    refreshIcons();
    vp.classList.remove('hud-hidden');
    setBufferingOverlay(false);
    syncCompanionAudio();
    updateBufferUI();
    persistWatchProgress();
  });
  vid.addEventListener('loadstart', () => { setBufferingOverlay(true); updateBufferUI(); });
  vid.addEventListener('waiting', () => {
    setBufferingOverlay(true);
    updateBufferUI();
    if (!aud.paused) aud.pause();
  });
  vid.addEventListener('stalled', () => {
    setBufferingOverlay(true);
    updateBufferUI();
    if (!aud.paused) aud.pause();
  });
  vid.addEventListener('seeking', () => { setBufferingOverlay(true); updateBufferUI(); });
  vid.addEventListener('progress', updateBufferUI);
  vid.addEventListener('loadedmetadata', updateBufferUI);
  vid.addEventListener('loadeddata', updateBufferUI);
  vid.addEventListener('canplay', () => { setBufferingOverlay(false); updateBufferUI(); });
  vid.addEventListener('canplaythrough', () => { setBufferingOverlay(false); updateBufferUI(); });
  vid.addEventListener('seeked', () => { setBufferingOverlay(false); syncCompanionAudio(); updateBufferUI(); });
  vid.addEventListener('error', () => { setBufferingOverlay(false); updateBufferUI(); });
  vid.addEventListener('timeupdate', () => {
    updateBufferUI();
    syncCompanionAudio(0.45);
    const effDur = getEffectiveDuration(vid);
    const effCur = getEffectiveCurrentTime(vid);
    if (effDur > 0) {
      document.getElementById('scrub-progress-fill').style.width = `${Math.min(100, (effCur / effDur) * 100)}%`;
      document.getElementById('hud-time-text').textContent =
        `${formatDuration(effCur) || '0:00'} / ${formatDuration(effDur) || '0:00'}`;
      if (state.upNextTarget && !state.upNextCancelled && (effDur - effCur) <= 12 && (effDur - effCur) > 0) {
        const upOverlay = document.getElementById('up-next-overlay');
        if (upOverlay.classList.contains('hidden')) {
          upOverlay.classList.remove('hidden');
          document.getElementById('up-next-title').textContent = state.upNextTarget.title;
        }
        document.getElementById('up-next-countdown').textContent = `Up Next in ${Math.ceil(effDur - effCur)}s`;
      }
    }
  });
  vid.addEventListener('ended', () => {
    setBufferingOverlay(false);
    updateBufferUI();
    if (state.upNextTarget && !state.upNextCancelled) openPlayer(state.upNextTarget.video_id);
  });

  const scrubWrap = document.getElementById('scrub-bar-wrap');
  const previewBox = document.getElementById('vtt-hover-preview');
  const spriteBox = document.getElementById('vtt-sprite-box');
  const spriteStatusEl = document.getElementById('vtt-sprite-status');
  const timeLabel = document.getElementById('vtt-time-label');

  function paintAnimatedSpriteFrame(frameSec) {
    if (!state.spriteMediaKey) return;
    const coords = computeSpriteFrameCoords(frameSec);
    const maxSheets = Number((state.spriteStatus && state.spriteStatus.sheet_count) || 0);
    preloadSpriteSheet(state.spriteMediaKey, coords.sheetIndex, maxSheets);
    preloadSpriteSheet(state.spriteMediaKey, coords.sheetIndex + 1, maxSheets);
    const url = window.dcApi.getSpriteSheetUrl(state.spriteMediaKey, coords.sheetIndex);
    spriteBox.classList.remove('hidden');
    spriteStatusEl.classList.add('hidden');
    spriteBox.style.width = '160px';
    spriteBox.style.height = '90px';
    spriteBox.style.backgroundSize = '1600px 900px';
    spriteBox.style.backgroundImage = `url('${url}')`;
    spriteBox.style.backgroundPosition = `${coords.bgX}px ${coords.bgY}px`;
  }

  scrubWrap.addEventListener('mousemove', (e) => {
    const effDur = getEffectiveDuration(vid);
    if (!effDur) return;
    const rect = scrubWrap.getBoundingClientRect();
    const vpRect = vp.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const hoverSec = ratio * effDur;
    const clampedLeft = clampTooltipLeft(e.clientX - vpRect.left - 80, 160, vpRect.width, 8);
    previewBox.style.left = `${clampedLeft}px`;
    timeLabel.textContent = formatDuration(hoverSec) || '0:00';
    previewBox.classList.remove('hidden');

    const hasWebpSprites = Boolean(
      state.spriteMediaKey && state.spriteStatus && Number(state.spriteStatus.sheet_count || 0) > 0
    );
    if (hasWebpSprites) {
      const winStart = computeHoverWindow(hoverSec);
      if (state.hoverWindowStart !== winStart) {
        if (state.hoverAnimTimer) clearInterval(state.hoverAnimTimer);
        state.hoverWindowStart = winStart;
        state.hoverFrameOffset = 0;
        const maxFrame = Math.max(0, Math.floor(effDur - 1));
        paintAnimatedSpriteFrame(Math.min(maxFrame, winStart));
        state.hoverAnimTimer = setInterval(() => {
          state.hoverFrameOffset = (state.hoverFrameOffset + 1) % 5;
          paintAnimatedSpriteFrame(Math.min(maxFrame, winStart + state.hoverFrameOffset));
        }, 260);
      }
      return;
    }

    if (state.vttCues.length > 0) {
      const cue = state.vttCues.find((c) => hoverSec >= c.start && hoverSec <= c.end) || state.vttCues[state.vttCues.length - 1];
      if (cue) {
        const [x, y, w, h] = cue.xywh;
        spriteBox.classList.remove('hidden');
        spriteStatusEl.classList.add('hidden');
        spriteBox.style.width = `${w}px`;
        spriteBox.style.height = `${h}px`;
        spriteBox.style.backgroundSize = 'auto';
        spriteBox.style.backgroundImage = `url('${cue.url}')`;
        spriteBox.style.backgroundPosition = `-${x}px -${y}px`;
        return;
      }
    }

    // Graceful fallback while animated WebP sprites are still generating
    spriteBox.classList.add('hidden');
    spriteStatusEl.classList.remove('hidden');
  });
  scrubWrap.addEventListener('mouseleave', stopHoverPreviewAnimation);
  scrubWrap.addEventListener('click', (e) => {
    const effDur = getEffectiveDuration(vid);
    if (!effDur) return;
    const rect = scrubWrap.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    seekPlayer(ratio * effDur);
  });

  window.addEventListener('beforeunload', () => {
    if (state.hlsSessionId && navigator.sendBeacon) {
      navigator.sendBeacon(`/api/hls/${encodeURIComponent(state.hlsSessionId)}/stop`, '');
    }
  });

  // Global Keyboard Shortcuts
  window.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      openCommandPalette();
      return;
    }
    const tag = document.activeElement?.tagName;
    const isInput = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
    if (e.key === 'Escape') {
      resolveConfirmDialog(false);
      document.getElementById('detail-dialog-modal').classList.add('hidden');
      document.getElementById('sessions-modal').classList.add('hidden');
      document.getElementById('cmd-palette-modal').classList.add('hidden');
      document.getElementById('sync-modal').classList.add('hidden');
      document.getElementById('vpn-modal').classList.add('hidden');
      document.getElementById('stremio-modal').classList.add('hidden');
      document.getElementById('url-modal').classList.add('hidden');
      document.getElementById('playlist-modal').classList.add('hidden');
      document.getElementById('storage-modal').classList.add('hidden');
      document.getElementById('transfers-drawer').classList.add('hidden');
      if (state.activeVideo && !state.isMiniMode) closePlayer();
    } else if (e.key === '/' && !isInput) {
      e.preventDefault();
      searchInput.focus();
    } else if (state.activeVideo && !isInput) {
      const k = e.key.toLowerCase();
      if (k === ' ' || k === 'k') { e.preventDefault(); vid.paused ? vid.play() : vid.pause(); }
      else if (k === 'j') { e.preventDefault(); seekPlayer(Math.max(0, getEffectiveCurrentTime(vid) - 10)); }
      else if (k === 'l') { e.preventDefault(); seekPlayer(Math.min(getEffectiveDuration(vid) || 1e9, getEffectiveCurrentTime(vid) + 10)); }
      else if (e.key === 'ArrowLeft') { e.preventDefault(); seekPlayer(Math.max(0, getEffectiveCurrentTime(vid) - 5)); }
      else if (e.key === 'ArrowRight') { e.preventDefault(); seekPlayer(Math.min(getEffectiveDuration(vid) || 1e9, getEffectiveCurrentTime(vid) + 5)); }
      else if (k === 'm') { e.preventDefault(); state.userMuted = !state.userMuted; applyVolumeAndMute(); }
      else if (k === 'b') { e.preventDefault(); addBookmark(); }
      else if (k === 'f') { e.preventDefault(); document.fullscreenElement ? document.exitFullscreen() : vp.requestFullscreen?.(); }
    }
  });
});
