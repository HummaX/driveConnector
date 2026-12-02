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
  focusedTransferId: null,
  rcloneSessionId: null,
  currentUser: null,
  authMode: 'login',
  authRequired: false,
  booted: false,
  transfersTimer: null,
  transfersStream: null,
  transfersStreamFailed: false,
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
    engines: { torrent_engine: false, stream_engine: false },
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
  if (!box) return;
  const styles = {
    info: { cls: 'border-white/20 bg-[#111114]/95 text-neutral-100', icon: 'info' },
    success: { cls: 'border-white/30 bg-[#18181b]/95 text-white', icon: 'check-circle-2' },
    error: { cls: 'border-white/40 bg-[#18181b]/95 text-white', icon: 'alert-circle' },
  };
  const cfg = styles[type] || styles.info;
  const el = document.createElement('div');
  el.className = `pointer-events-auto dc-toast-enter flex items-center gap-2 px-4 py-2.5 rounded-xl border text-xs font-medium shadow-2xl backdrop-blur-xl ${cfg.cls}`;
  const ico = document.createElement('i');
  ico.setAttribute('data-lucide', cfg.icon);
  ico.className = 'w-3.5 h-3.5 shrink-0';
  const span = document.createElement('span');
  span.textContent = message;
  el.appendChild(ico);
  el.appendChild(span);
  box.appendChild(el);
  refreshIcons();
  setTimeout(() => {
    el.classList.remove('dc-toast-enter');
    el.classList.add('dc-toast-exit');
    setTimeout(() => el.remove(), 260);
  }, 3750);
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
    } else if (slide.discoverId) {
      openExploreTitle(slide.discoverId, slide.discoverType || 'movie', slide.title || '');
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

// ==================== Build Metadata & Browser Session ====================
async function refreshFooterBuildMeta() {
  try {
    const h = await window.dcApi.getHealth();
    if (h.build) {
      const ghLink = document.getElementById('footer-github-link');
      const verBadge = document.getElementById('footer-version-badge');
      const updText = document.getElementById('footer-updated-text');
      if (ghLink && h.build.repo_url) ghLink.href = h.build.repo_url;
      if (verBadge) {
        const commit = h.build.git_commit ? ` · ${h.build.git_commit}` : '';
        verBadge.textContent = `v${h.build.version || h.version || '2.1.0'}${commit}`;
      }
      if (updText) {
        updText.textContent = `Last updated: ${formatShortTimestamp(h.build.last_updated)}`;
      }
    }
  } catch (_) {}
}

// ==================== Per-Browser Continue Watching Session ====================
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

async function refreshVpnStatus(force = false) {
  try {
    const v = await window.dcApi.getVpnStatus(force);
    state.vpn = {
      connected: Boolean(v.connected),
      tunnelVerified: Boolean(v.tunnel_verified ?? v.ip),
      engines: v.engines || { torrent_engine: false, stream_engine: Boolean(v.connected) },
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
      engines: { torrent_engine: false, stream_engine: false },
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
function renderLibrarySkeleton() {
  const grid = document.getElementById('media-grid');
  const empty = document.getElementById('empty-state');
  const foldersGrid = document.getElementById('folders-grid');
  if (!grid) return;
  empty?.classList.add('hidden');
  foldersGrid?.classList.add('hidden');
  grid.classList.remove('hidden');
  grid.className = 'grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-5';
  grid.innerHTML = Array.from({ length: 8 }, () => `
    <div class="rounded-2xl bg-white/[0.03] border border-white/10 overflow-hidden flex flex-col">
      <div class="aspect-video dc-skeleton"></div>
      <div class="p-3.5 space-y-2.5">
        <div class="h-3.5 w-3/4 rounded-md dc-skeleton"></div>
        <div class="h-2.5 w-1/2 rounded-md dc-skeleton"></div>
        <div class="pt-1 flex gap-1.5">
          <div class="h-7 flex-1 rounded-lg dc-skeleton"></div>
          <div class="h-7 w-7 rounded-lg dc-skeleton"></div>
          <div class="h-7 w-7 rounded-lg dc-skeleton"></div>
        </div>
      </div>
    </div>
  `).join('');
}

function resetFiltersForAllMedia() {
  state.statusFilter = 'all';
  state.search = '';
  state.activePlaylistId = null;
  state.currentFolder = '';
  state.page = 1;
  if (state.viewMode === 'folders') {
    state.viewMode = 'grid';
    localStorage.setItem('dc_view_mode', 'grid');
  }
  document.querySelectorAll('.filter-pill').forEach((b) => {
    b.className = b.dataset.filter === 'all'
      ? 'filter-pill px-2.5 py-1 rounded-lg text-xs font-semibold bg-white/10 text-white transition'
      : 'filter-pill px-2.5 py-1 rounded-lg text-xs font-medium text-slate-400 hover:text-white transition';
  });
  updateViewButtons();
  renderPlaylistsBar();
}

async function loadLibrary() {
  if (state.allItems.length === 0) {
    renderLibrarySkeleton();
  }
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
    renderLibrary();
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
        kind: 'discover',
        discoverId: m.id,
        discoverType: 'movie',
        badgeType: 'MOVIE',
        title: m.name,
        posterUrl: m.poster || null,
        genres: m.genres || [],
        metaText: [m.release_info, m.imdb_rating ? `★ ${m.imdb_rating}` : ''].filter(Boolean).join(' • ') || 'Popular Movie',
        overview: m.description || 'Explore this movie and stream directly to your private library.',
      });
    }
    if (series[i]) {
      const s = series[i];
      slides.push({
        kind: 'discover',
        discoverId: s.id,
        discoverType: 'series',
        badgeType: 'SERIES',
        title: s.name,
        posterUrl: s.poster || null,
        genres: s.genres || [],
        metaText: [s.release_info, s.imdb_rating ? `★ ${s.imdb_rating}` : ''].filter(Boolean).join(' • ') || 'Popular Series',
        overview: s.description || 'Browse seasons and episodes ready to stream to your private library.',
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
      metaText: `${statusBadge(v.status).text} • ${formatBytes(v.file_size_bytes)}${resTag ? ` • ${resTag}` : ''}`,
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
      window.dcApi.getDiscoverCatalog({ type: 'movie', limit: 6 }).catch(() => ({ items: [] })),
      window.dcApi.getDiscoverCatalog({ type: 'series', limit: 6 }).catch(() => ({ items: [] })),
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
    playLabel.textContent = slide.discoverType === 'series' ? 'Browse Episodes & Play' : 'Find Streams & Play';
    playBtn.onclick = () => openExploreTitle(slide.discoverId, slide.discoverType || 'movie', slide.title || '');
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
  if (item.source_type === 'discover' && item.imdb_id) {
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
    const cloudBadge = isCloudVideo(libMatch || item)
      ? '<span title="Cloud video" class="absolute top-2 left-2 inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-black/80 text-[10px] font-mono text-white border border-white/20"><i data-lucide="cloud" class="w-3 h-3"></i></span>'
      : '';
    return `
      <div onclick="resumeContinueItem(${idx})" class="relative group shrink-0 w-60 rounded-xl bg-white/5 border border-white/10 hover:border-white/40 overflow-hidden cursor-pointer transition">
        <div class="relative aspect-video bg-neutral-900 flex items-center justify-center">
          ${poster ? `<img src="${escapeHtml(poster)}" alt="${escapeHtml(item.title)}" onerror="this.style.display='none'" class="w-full h-full object-cover" />` : `<i data-lucide="film" class="w-7 h-7 text-neutral-500"></i>`}
          <div class="absolute inset-0 bg-gradient-to-t from-black/85 via-transparent to-transparent"></div>
          ${cloudBadge}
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

function isCloudVideo(v) {
  return Boolean(v && (v.source === 'GDRIVE' || v.status === 'REMOTE_ONLY' || v.drive_file_id));
}

function statusBadge(status, video = null) {
  const map = {
    LOCAL_READY: { text: 'LOCAL', cls: 'bg-black/80 text-white border-white/25' },
    READY: { text: 'LOCAL', cls: 'bg-black/80 text-white border-white/25' },
    REMOTE_ONLY: { text: 'CLOUD', cls: 'bg-black/80 text-white border-white/30' },
    DOWNLOADING: { text: 'DOWNLOADING', cls: 'bg-black/75 text-neutral-200 border-white/25' },
    PROCESSING: { text: 'PROCESSING', cls: 'bg-black/75 text-neutral-200 border-white/25' },
    FAILED: { text: 'FAILED', cls: 'bg-black/85 text-neutral-300 border-white/25' },
  };
  const base = map[status] || { text: status || 'MEDIA', cls: 'bg-black/75 text-neutral-200 border-white/20' };
  const fromCloud = isCloudVideo(video);
  const isRemote = status === 'REMOTE_ONLY' || (fromCloud && status !== 'LOCAL_READY' && status !== 'READY');
  return {
    ...base,
    fromCloud,
    isRemote,
    html: isRemote
      ? `<i data-lucide="cloud" class="w-3 h-3 shrink-0"></i><span>${escapeHtml(base.text)}</span>`
      : `<span>${escapeHtml(base.text)}</span>`,
  };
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
    grid.innerHTML = items.map((v, idx) => {
      const badge = statusBadge(v.status, v);
      const dur = formatDuration(v.duration_seconds);
      const pos = Number(v.last_position_seconds || 0);
      const pct = Number(v.duration_seconds || 0) > 0 ? Math.min(100, Math.round((pos / v.duration_seconds) * 100)) : 0;
      const checked = state.selectedIds.has(v.video_id);
      const displayTitle = formatDisplayTitle(v.title);
      const syncedCloudPill = badge.fromCloud && !badge.isRemote
        ? `<span title="Synced from Google Drive" class="inline-flex items-center gap-1 px-1.5 py-0.5 rounded border text-[10px] bg-white/10 text-neutral-100 border-white/20"><i data-lucide="cloud" class="w-3 h-3"></i><span>Cloud</span></span>`
        : '';
      return `
        <div data-video-card="${escapeHtml(v.video_id)}" style="animation-delay:${Math.min(idx, 10) * 20}ms" class="dc-card-enter flex items-center justify-between gap-4 p-3 rounded-xl bg-white/[0.03] hover:bg-white/[0.06] border ${checked ? 'border-white' : 'border-white/10'} transition">
          ${state.bulkMode ? `<input type="checkbox" ${checked ? 'checked' : ''} onchange="toggleSelectId('${escapeHtml(v.video_id)}')" class="w-4 h-4 accent-white" />` : ''}
          <div onclick="openPlayer('${escapeHtml(v.video_id)}')" class="flex items-center gap-3 min-w-0 flex-1 cursor-pointer">
            <div class="relative w-24 aspect-video rounded-lg bg-neutral-900 overflow-hidden shrink-0 flex items-center justify-center border border-white/10">
              ${v.poster_url ? `<img src="${escapeHtml(v.poster_url)}" alt="" onerror="this.style.display='none'" class="w-full h-full object-cover" />` : `<i data-lucide="film" class="w-5 h-5 text-neutral-600"></i>`}
              ${pct > 0 ? `<div class="absolute bottom-0 inset-x-0 h-1 bg-white/15"><div class="h-full bg-accent-fill" style="width:${pct}%"></div></div>` : ''}
            </div>
            <div class="min-w-0">
              <h3 title="${escapeHtml(v.title)}" class="text-sm font-semibold text-white truncate">${escapeHtml(displayTitle)}</h3>
              <div class="flex flex-wrap items-center gap-2 text-[11px] text-neutral-400 font-mono mt-0.5">
                <span class="inline-flex items-center gap-1 px-1.5 py-0.5 rounded border text-[10px] ${badge.cls}">${badge.html}</span>
                ${syncedCloudPill}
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
            ${v.status === 'LOCAL_READY' && !v.drive_file_id ? `<button type="button" onclick="queueUploadToDrive('${escapeHtml(v.video_id)}', '${escapeHtml(displayTitle)}')" title="Upload to Google Drive" class="p-2 rounded-lg bg-white/5 hover:bg-white/10 text-neutral-300 border border-white/10"><i data-lucide="cloud-upload" class="w-3.5 h-3.5"></i></button>` : ''}
            <button type="button" onclick="deleteVideo('${escapeHtml(v.video_id)}', '${escapeHtml(v.title)}')" title="Delete" class="p-2 rounded-lg bg-white/5 hover:bg-white/15 text-neutral-300 hover:text-white border border-white/10"><i data-lucide="trash-2" class="w-3.5 h-3.5"></i></button>
          </div>
        </div>
      `;
    }).join('');
  } else {
    grid.className = 'grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-5';
    grid.innerHTML = items.map((v, idx) => {
      const badge = statusBadge(v.status, v);
      const dur = formatDuration(v.duration_seconds);
      const pos = Number(v.last_position_seconds || 0);
      const pct = Number(v.duration_seconds || 0) > 0 ? Math.min(100, Math.round((pos / v.duration_seconds) * 100)) : 0;
      const checked = state.selectedIds.has(v.video_id);
      const displayTitle = formatDisplayTitle(v.title);
      const syncedCloudIcon = badge.fromCloud && !badge.isRemote
        ? `<span title="Synced with Google Drive" class="inline-flex items-center justify-center px-1.5 py-0.5 rounded-md border text-[10px] backdrop-blur-md bg-black/80 text-white border-white/25"><i data-lucide="cloud" class="w-3 h-3"></i></span>`
        : '';
      return `
        <article data-video-card="${escapeHtml(v.video_id)}" style="animation-delay:${Math.min(idx, 10) * 24}ms" class="cinema-card dc-card-enter group rounded-2xl bg-white/[0.03] border ${checked ? 'border-white' : 'border-white/10'} hover:border-white/30 overflow-hidden flex flex-col transition shadow-lg">
          <div onclick="${state.bulkMode ? `toggleSelectId('${escapeHtml(v.video_id)}')` : `openPlayer('${escapeHtml(v.video_id)}')`}" class="relative aspect-video bg-neutral-900 overflow-hidden cursor-pointer flex items-center justify-center">
            ${v.poster_url ? `<img src="${escapeHtml(v.poster_url)}" alt="${escapeHtml(v.title)}" onerror="this.style.display='none'" class="card-poster w-full h-full object-cover transition duration-300" />` : `<i data-lucide="film" class="w-9 h-9 text-neutral-700"></i>`}
            <div class="card-overlay opacity-0 transition duration-200 absolute inset-0 bg-black/40 flex items-center justify-center">
              <div class="card-play-btn btn-accent w-12 h-12 rounded-full flex items-center justify-center shadow-xl">
                <i data-lucide="play" class="w-5 h-5 ml-0.5"></i>
              </div>
            </div>
            ${state.bulkMode ? `<input type="checkbox" ${checked ? 'checked' : ''} onclick="event.stopPropagation();toggleSelectId('${escapeHtml(v.video_id)}')" class="absolute top-2.5 right-2.5 z-10 w-4 h-4 accent-white" />` : ''}
            <div class="absolute top-2.5 left-2.5 flex items-center gap-1">
              <span class="inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-[10px] font-bold tracking-wide backdrop-blur-md ${badge.cls}">${badge.html}</span>
              ${syncedCloudIcon}
            </div>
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
              ${v.status === 'LOCAL_READY' && !v.drive_file_id ? `<button type="button" onclick="queueUploadToDrive('${escapeHtml(v.video_id)}', '${escapeHtml(displayTitle)}')" title="Upload to Google Drive" class="p-1.5 rounded-lg bg-white/5 hover:bg-white/10 text-neutral-300 border border-white/10 transition"><i data-lucide="cloud-upload" class="w-3.5 h-3.5"></i></button>` : ''}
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

  const isDiscover = Boolean(state.hlsSessionId || state.activeVideo.source === 'DISCOVER_VPN');
  try {
    if (!isDiscover) {
      await window.dcApi.saveProgress(state.activeVideo.video_id, {
        positionSeconds: pos,
        durationSeconds: dur > 0 ? dur : null,
      });
    }
    const cwRes = await window.dcApi.saveContinueWatching({
      item_id: state.activeVideo.video_id,
      title: state.activeVideo.title || 'Media',
      source_type: isDiscover ? 'discover' : 'library',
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
      showToast('Turn on your WireGuard VPN in Admin before playing torrents.', 'error');
      window.location.href = '/admin#vpn';
      return;
    }
  }
  if (state.isMiniMode) expandMiniPlayer();
  await resetActiveStreamState(true);

  const label = title || (infohash ? `Stream · ${infohash.slice(0, 10)}` : 'HLS Stream');
  state.activeVideo = {
    video_id: videoId || `${infohash || 'hls'}_${fileIdx}`,
    title: label,
    source: infohash ? 'DISCOVER_VPN' : 'LOCAL_HLS',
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
  document.getElementById('discover-modal').classList.add('hidden');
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

async function queueUploadToDrive(videoId, title = '') {
  const ok = await showConfirmDialog({
    title: 'Upload to Google Drive',
    message: `Upload "${title || videoId}" to your connected Google Drive folder?`,
    confirmLabel: 'Upload to Drive',
  });
  if (!ok) return;
  try {
    await window.dcApi.uploadToDrive(videoId);
    showToast('Google Drive upload started', 'success');
    openTransfersDrawer();
  } catch (err) {
    showToast(err.message || 'Drive upload failed', 'error');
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
    startTransfersLive();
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
    await window.dcApi.downloadDiscoverStream({
      infohash: entry.infohash,
      file_idx: Number(entry.file_idx || 0),
      title: entry.title || 'Discover',
      filename: entry.filename || undefined,
      poster_url: entry.poster_url || undefined,
      sources: Array.isArray(entry.sources) ? entry.sources : [],
    });
    startTransfersLive();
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

function renderFocusedTorrentModal() {
  if (!state.focusedTransferId) return;
  const viewEl = document.getElementById('torrent-download-view');
  if (!viewEl || viewEl.classList.contains('hidden')) return;

  const list = [...state.localTransfers, ...lastServerTransfers];
  const t = list.find((item) => item.video_id === state.focusedTransferId);
  if (!t) return;

  document.getElementById('torrent-dl-title').textContent = t.title || t.video_id;
  const eng = t.engine === 'torrent_client' ? 'Cloud Engine · VPN' : (t.engine || 'Torrent · VPN');
  document.getElementById('torrent-dl-engine-badge').textContent = `${eng} · ${t.status || 'DOWNLOADING'}`;

  const pct = Math.min(100, Math.max(0, Number(t.percentage || 0)));
  const etaText = t.status === 'DOWNLOADING'
    ? (formatReadyInEta(t.eta_seconds) || formatEta(t.eta_seconds) || 'Calculating...')
    : (t.status || '--');
  const stageText = t.stage || (t.status === 'PROCESSING' ? 'FFmpeg processing...' : t.status);

  document.getElementById('torrent-dl-stage').textContent = stageText;
  document.getElementById('torrent-dl-percent').textContent = `${pct.toFixed(1)}%`;

  const barEl = document.getElementById('torrent-dl-bar');
  barEl.style.width = `${pct}%`;
  barEl.classList.toggle('dc-progress-active', t.status === 'DOWNLOADING' || t.status === 'PROCESSING');

  document.getElementById('torrent-dl-speed').textContent = Number(t.speed_mbs || 0) > 0
    ? `${Number(t.speed_mbs).toFixed(2)} MB/s`
    : '0.00 MB/s';
  document.getElementById('torrent-dl-peers').textContent = String(Number(t.peers || 0));
  document.getElementById('torrent-dl-eta').textContent = etaText;
  document.getElementById('torrent-dl-bytes').textContent =
    `${formatBytes(t.downloaded_bytes)} / ${formatBytes(t.total_bytes)}`;

  const errEl = document.getElementById('torrent-dl-error');
  if (t.error) {
    errEl.textContent = t.error;
    errEl.classList.remove('hidden');
  } else {
    errEl.classList.add('hidden');
  }

  const actionsEl = document.getElementById('torrent-dl-actions');
  const btns = [];
  const safeId = escapeHtml(t.video_id);
  const canPlay = t.status === 'LOCAL_READY' && t.video_id && !String(t.video_id).startsWith('discover:');
  if (canPlay) {
    btns.push(`<button type="button" onclick="closeTorrentLaunchModal();openPlayer('${safeId}')" class="btn-accent flex-1 py-2 rounded-xl text-xs font-bold">Play Now</button>`);
  }
  if (t.engine === 'torrent_client' && t.status === 'DOWNLOADING') {
    btns.push(`<button type="button" onclick="pauseTransferById('${safeId}')" class="flex-1 py-2 rounded-xl text-xs font-mono bg-white/10 hover:bg-white/15 text-neutral-200 border border-white/15">Pause</button>`);
  } else if (t.engine === 'torrent_client' && t.status === 'PAUSED') {
    btns.push(`<button type="button" onclick="resumeTransferById('${safeId}')" class="flex-1 py-2 rounded-xl text-xs font-mono bg-white/15 hover:bg-white/25 text-white border border-white/25">Resume</button>`);
  }
  if (t.status === 'FAILED' && t.infohash) {
    btns.push(`<button type="button" onclick="retryTransferById('${safeId}')" class="flex-1 py-2 rounded-xl text-xs font-mono bg-white/15 hover:bg-white/25 text-white border border-white/25">Retry</button>`);
  }
  if (['DOWNLOADING', 'PAUSED', 'FAILED', 'STOPPED'].includes(t.status)) {
    const cancelLbl = ['DOWNLOADING', 'PAUSED'].includes(t.status) ? 'Cancel Download' : 'Dismiss';
    btns.push(`<button type="button" onclick="cancelTransferById('${safeId}');closeTorrentLaunchModal()" class="flex-1 py-2 rounded-xl text-xs font-mono bg-white/5 hover:bg-white/15 text-neutral-300 border border-white/15">${cancelLbl}</button>`);
  }
  btns.push(`<button type="button" onclick="minimizeTorrentLaunchModal()" class="px-3.5 py-2 rounded-xl text-xs font-medium bg-white/5 hover:bg-white/10 text-neutral-300 border border-white/10">Background</button>`);
  actionsEl.innerHTML = btns.join('');
}

function renderTransfersCombined() {
  const list = [...state.localTransfers, ...lastServerTransfers];
  const activeCount = list.filter((t) => t.status === 'DOWNLOADING' || t.status === 'PROCESSING' || t.status === 'PAUSED').length;
  const badge = document.getElementById('transfers-badge');
  if (badge) {
    if (activeCount > 0) {
      badge.textContent = String(activeCount);
      badge.classList.remove('hidden');
    } else {
      badge.classList.add('hidden');
    }
  }

  const container = document.getElementById('transfers-list');
  if (!container) return;
  if (list.length === 0) {
    container.innerHTML = '<p class="text-[11px] text-slate-500 text-center py-4">No active transfers.</p>';
    renderFocusedTorrentModal();
    return;
  }
  container.innerHTML = list.map((t) => {
    const speedText = Number(t.speed_mbs || 0) > 0 ? `${Number(t.speed_mbs).toFixed(2)} MB/s` : '';
    const readyEta = t.status === 'DOWNLOADING' ? formatReadyInEta(t.eta_seconds) : '';
    const etaText = readyEta || formatEta(t.eta_seconds);
    const stageText = readyEta || t.stage || (t.status === 'PROCESSING' ? 'FFmpeg processing...' : t.status);
    const pillCls = t.status === 'LOCAL_READY' ? 'bg-white/20 text-white' : (t.status === 'FAILED' ? 'bg-white/5 text-neutral-300 border border-white/20' : 'bg-white/10 text-neutral-200');
    const canPlayNow = t.status === 'LOCAL_READY' && t.video_id && !String(t.video_id).startsWith('discover:');
    const engineBadge = t.engine ? `<span class="text-[9px] font-mono px-1 py-0.5 rounded bg-white/5 text-neutral-400 border border-white/10 shrink-0">${escapeHtml(t.engine === 'torrent_client' ? 'Engine' : t.engine)}</span>` : '';
    const isServerTorrent = t.source === 'DISCOVER_VPN' && t.video_id && !String(t.video_id).startsWith('upload-');

    const ctrlBtns = [];
    if (isServerTorrent && t.engine === 'torrent_client' && t.status === 'DOWNLOADING') {
      ctrlBtns.push(`<button type="button" onclick="pauseTransferById('${escapeHtml(t.video_id)}')" class="flex-1 py-1 rounded-lg text-[10px] font-mono bg-white/10 hover:bg-white/15 text-neutral-200 border border-white/15 transition">Pause</button>`);
    } else if (isServerTorrent && t.engine === 'torrent_client' && t.status === 'PAUSED') {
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
  renderFocusedTorrentModal();
}

function applyServerTransfers(serverList) {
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
}

async function pollTransfers() {
  try {
    const data = await window.dcApi.getActiveTransfers();
    applyServerTransfers(data.transfers || []);
  } catch (_) {}
}

// Live transfer updates over Server-Sent Events (falls back to polling if unavailable)
function startTransfersLive() {
  if (state.transfersStream) return;
  if (typeof EventSource !== 'function' || state.transfersStreamFailed) {
    if (!state.transfersTimer) state.transfersTimer = setInterval(pollTransfers, 1500);
    return;
  }
  const tokenQs = window.dcApi.token ? '?token=' + encodeURIComponent(window.dcApi.token) : '';
  const es = new EventSource('/api/media/transfers/stream' + tokenQs);
  state.transfersStream = es;
  const handle = (ev) => {
    try {
      applyServerTransfers(JSON.parse(ev.data).transfers || []);
    } catch (_) {}
  };
  es.addEventListener('snapshot', handle);
  es.addEventListener('transfers', handle);
  es.onerror = () => {
    es.close();
    state.transfersStream = null;
    state.transfersStreamFailed = true;
    if (!state.transfersTimer) state.transfersTimer = setInterval(pollTransfers, 1500);
  };
}

function stopTransfersLive() {
  if (state.transfersStream) {
    state.transfersStream.close();
    state.transfersStream = null;
  }
  if (state.transfersTimer) {
    clearInterval(state.transfersTimer);
    state.transfersTimer = null;
  }
  state.transfersStreamFailed = false;
}

function openTransfersDrawer() {
  state.transfersMinimized = false;
  document.getElementById('transfers-list').classList.remove('hidden');
  document.getElementById('transfers-min-icon').setAttribute('data-lucide', 'minus');
  document.getElementById('transfers-drawer').classList.remove('hidden');
  refreshIcons();
  pollTransfers();
  startTransfersLive();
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

function parseMagnetOrTorrentUrl(rawInput) {
  const raw = String(rawInput || '').trim();
  if (!raw) return { isTorrent: false };

  const base32ToHex = (b32) => {
    const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
    let bits = 0;
    let value = 0;
    let out = '';
    const clean = String(b32 || '').toUpperCase().replace(/=+$/, '');
    for (let i = 0; i < clean.length; i++) {
      const idx = alphabet.indexOf(clean[i]);
      if (idx === -1) return null;
      value = (value << 5) | idx;
      bits += 5;
      if (bits >= 8) {
        bits -= 8;
        out += ((value >>> bits) & 0xff).toString(16).padStart(2, '0');
      }
    }
    return /^[0-9a-f]{40}$/.test(out) ? out : null;
  };

  if (/^magnet:\?/i.test(raw)) {
    const qs = raw.slice(raw.indexOf('?') + 1);
    const params = new URLSearchParams(qs);
    let xtMatch = null;
    for (const [k, v] of params.entries()) {
      if (k.toLowerCase() === 'xt' && /urn:btih:/i.test(v)) {
        xtMatch = v.split(/urn:btih:/i)[1].split('&')[0].trim();
        break;
      }
    }
    if (!xtMatch) {
      const m = raw.match(/urn:btih:([0-9a-fA-F]{40}|[A-Za-z2-7]{32})/i);
      if (m) xtMatch = m[1];
    }
    let infohash = '';
    if (xtMatch && /^[0-9a-fA-F]{40}$/.test(xtMatch)) {
      infohash = xtMatch.toLowerCase();
    } else if (xtMatch && /^[A-Za-z2-7]{32}$/.test(xtMatch)) {
      infohash = base32ToHex(xtMatch) || '';
    }
    if (!infohash) return { isTorrent: false };

    const dn = params.get('dn');
    const title = dn ? dn.replace(/\+/g, ' ').trim() : `Torrent · ${infohash.slice(0, 10)}`;
    const sources = [];
    params.getAll('tr').forEach((tr) => {
      const cleanTr = String(tr || '').trim();
      if (cleanTr && !sources.includes(cleanTr)) sources.push(cleanTr);
    });
    return { isTorrent: true, infohash, title, sources };
  }

  if (/^[0-9a-fA-F]{40}$/.test(raw)) {
    const infohash = raw.toLowerCase();
    return { isTorrent: true, infohash, title: `Torrent · ${infohash.slice(0, 10)}`, sources: [] };
  }

  return { isTorrent: false };
}

function closeTorrentLaunchModal() {
  state.focusedTransferId = null;
  document.getElementById('torrent-launch-modal')?.classList.add('hidden');
}

function minimizeTorrentLaunchModal() {
  closeTorrentLaunchModal();
  openTransfersDrawer();
}

async function launchTorrentDownloadWithAnimation({
  infohash,
  fileIdx = 0,
  title = '',
  filename = '',
  posterUrl = null,
  imdbId = null,
  mediaType = null,
  sources = [],
}) {
  document.getElementById('discover-modal')?.classList.add('hidden');
  document.getElementById('url-modal')?.classList.add('hidden');

  const modal = document.getElementById('torrent-launch-modal');
  const stageEl = document.getElementById('torrent-launch-stage');
  const dlView = document.getElementById('torrent-download-view');
  const ringEl = document.getElementById('torrent-launch-ring');
  const arcEl = document.getElementById('torrent-launch-arc');
  const iconEl = document.getElementById('torrent-launch-icon');
  const titleEl = document.getElementById('torrent-launch-title');
  const statusEl = document.getElementById('torrent-launch-status');
  const errBox = document.getElementById('torrent-launch-error-actions');
  const adminBtn = document.getElementById('torrent-launch-admin-btn');

  if (!modal || !stageEl || !dlView) return;

  stageEl.classList.remove('hidden');
  dlView.classList.add('hidden');
  errBox?.classList.add('hidden');
  adminBtn?.classList.add('hidden');
  ringEl?.classList.add('dc-ring-spinning');
  arcEl?.classList.add('dc-ring-arc-loading');
  if (iconEl) {
    iconEl.classList.remove('dc-torrent-drop-in');
    void iconEl.offsetWidth;
    iconEl.classList.add('dc-torrent-drop-in');
  }
  if (titleEl) titleEl.textContent = title || `Torrent · ${String(infohash || '').slice(0, 10)}`;
  if (statusEl) statusEl.textContent = 'Validating VPN & adding torrent...';

  modal.classList.remove('hidden');
  refreshIcons();

  const reducedMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const minDelayMs = reducedMotion ? 100 : 880;
  const midTimer = setTimeout(() => {
    if (!stageEl.classList.contains('hidden') && statusEl) {
      statusEl.textContent = 'Connecting to download peers...';
    }
  }, Math.floor(minDelayMs * 0.5));

  const requestPromise = window.dcApi.downloadDiscoverStream({
    infohash,
    file_idx: Number(fileIdx || 0),
    title: title || undefined,
    filename: filename || undefined,
    poster_url: posterUrl || state.exploreActiveTitle?.poster || undefined,
    imdb_id: imdbId || state.exploreActiveTitle?.id || undefined,
    media_type: mediaType || state.exploreActiveTitle?.type || undefined,
    sources: Array.isArray(sources) && sources.length ? sources : undefined,
  });

  try {
    const [res] = await Promise.all([
      requestPromise,
      new Promise((resolve) => setTimeout(resolve, minDelayMs)),
    ]);
    clearTimeout(midTimer);

    if (res.already_ready && res.video?.video_id) {
      if (statusEl) statusEl.textContent = 'Already in library — opening player...';
      ringEl?.classList.remove('dc-ring-spinning');
      arcEl?.classList.remove('dc-ring-arc-loading');
      setTimeout(() => {
        closeTorrentLaunchModal();
        openPlayer(res.video.video_id);
      }, reducedMotion ? 50 : 280);
      return;
    }

    if (statusEl) statusEl.textContent = 'Torrent queued — opening monitor...';
    ringEl?.classList.remove('dc-ring-spinning');
    arcEl?.classList.remove('dc-ring-arc-loading');

    const tr = res.transfer || null;
    const derivedId = (tr && tr.video_id) || (res.video && res.video.video_id) || `discover-${String(infohash).toLowerCase().slice(0, 16)}-${Number(fileIdx || 0)}`;
    if (tr) {
      const idx = lastServerTransfers.findIndex((x) => x.video_id === tr.video_id);
      if (idx >= 0) lastServerTransfers[idx] = tr;
      else lastServerTransfers.unshift(tr);
    }

    setTimeout(() => {
      state.focusedTransferId = derivedId;
      stageEl.classList.add('hidden');
      dlView.classList.remove('hidden');
      renderTransfersCombined();
      refreshIcons();
      pollTransfers();
      startTransfersLive();
      loadLibrary();
    }, reducedMotion ? 50 : 220);
  } catch (err) {
    clearTimeout(midTimer);
    ringEl?.classList.remove('dc-ring-spinning');
    arcEl?.classList.remove('dc-ring-arc-loading');
    const msg = err?.message || 'Failed to queue torrent download';
    if (statusEl) statusEl.textContent = msg;
    errBox?.classList.remove('hidden');
    if (String(msg).toLowerCase().includes('vpn') && adminBtn) {
      adminBtn.classList.remove('hidden');
    }
    showToast(msg, 'error');
  }
}

async function queueDiscoverDownload({ infohash, fileIdx = 0, title = '', filename = '', sources = [] }) {
  return launchTorrentDownloadWithAnimation({
    infohash,
    fileIdx,
    title,
    filename,
    sources,
  });
}

function openDiscoverModal(titleLabel = '') {
  const titleEl = document.getElementById('discover-modal-title');
  if (titleEl) {
    titleEl.textContent = titleLabel
      ? `Sources · ${titleLabel}`
      : 'VPN Cinema Sources';
  }
  document.getElementById('discover-modal').classList.remove('hidden');
  refreshIcons();
}

function renderExploreGrid(items, errorMsg = null) {
  const grid = document.getElementById('explore-grid');
  const statusEl = document.getElementById('explore-status');
  if (!grid || !statusEl) return;

  if (errorMsg && (!items || items.length === 0)) {
    statusEl.textContent = `Could not reach catalog (${errorMsg}). Please try again shortly.`;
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
    : `Showing top ${items.length} ${state.exploreType === 'series' ? 'series' : 'movies'} — click any title to view available sources`;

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

function renderExploreSkeleton() {
  const grid = document.getElementById('explore-grid');
  if (!grid) return;
  grid.innerHTML = Array.from({ length: 6 }, () => `
    <div class="rounded-2xl bg-white/[0.03] border border-white/10 overflow-hidden flex flex-col">
      <div class="aspect-[2/3] w-full dc-skeleton"></div>
      <div class="p-2.5 space-y-1.5">
        <div class="h-3 w-4/5 rounded dc-skeleton"></div>
        <div class="h-2.5 w-1/2 rounded dc-skeleton"></div>
      </div>
    </div>
  `).join('');
}

async function loadExploreCatalog() {
  const statusEl = document.getElementById('explore-status');
  if (statusEl) statusEl.textContent = 'Loading catalog...';
  if (state.exploreItems.length === 0) {
    renderExploreSkeleton();
  }
  try {
    const res = await window.dcApi.getDiscoverCatalog({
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
  const epSel = document.getElementById('discover-episode-select');
  if (!active || !epSel) return [];
  const filtered = (active.episodes || []).filter((e) => Number(e.season) === Number(seasonNum));
  epSel.innerHTML = filtered.map((ep) => {
    const label = `E${String(ep.episode).padStart(2, '0')} · ${ep.title || `Episode ${ep.episode}`}`;
    return `<option value="${escapeHtml(ep.id)}" class="bg-slate-900">${escapeHtml(label)}</option>`;
  }).join('');
  return filtered;
}

async function fetchAndRenderDiscoverStreams(mediaType, streamId) {
  const resultsEl = document.getElementById('discover-results');
  if (resultsEl) {
    resultsEl.innerHTML = '<p class="text-slate-400">Fetching available sources (seeds, size, quality)...</p>';
  }
  try {
    const data = await window.dcApi.getDiscoverStreams({ type: mediaType, id: streamId });
    renderDiscoverStreams(data);
  } catch (err) {
    if (String(err?.message || '').toLowerCase().includes('vpn')) {
      document.getElementById('discover-vpn-gate').classList.remove('hidden');
      document.getElementById('discover-stream-content').classList.add('hidden');
      refreshIcons();
      return;
    }
    if (resultsEl) {
      resultsEl.innerHTML = `<p class="text-neutral-300">${escapeHtml(err.message || 'Failed to load stream sources')}</p>`;
    }
  }
}

async function openExploreTitle(id, type, name) {
  const mediaType = type === 'series' ? 'series' : 'movie';
  const matchedExplore = (state.exploreItems || []).find((x) => x.id === id);
  const matchedSlide = (state.spotlightSlides || []).find((x) => x.discoverId === id);
  const knownPoster = (matchedExplore && matchedExplore.poster) || (matchedSlide && matchedSlide.posterUrl) || null;
  state.exploreActiveTitle = { id, type: mediaType, name: name || id, poster: knownPoster, episodes: [] };
  openDiscoverModal(name || id);

  const gateEl = document.getElementById('discover-vpn-gate');
  const contentEl = document.getElementById('discover-stream-content');
  const seriesBox = document.getElementById('discover-series-controls');
  const resultsEl = document.getElementById('discover-results');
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
    await fetchAndRenderDiscoverStreams('movie', id);
    return;
  }

  seriesBox.classList.remove('hidden');
  const seasonSel = document.getElementById('discover-season-select');
  const epSel = document.getElementById('discover-episode-select');
  seasonSel.innerHTML = '<option class="bg-slate-900">Loading seasons...</option>';
  epSel.innerHTML = '<option class="bg-slate-900">Loading episodes...</option>';

  let defaultEpisodeId = `${id}:1:1`;
  try {
    const meta = await window.dcApi.getDiscoverMeta('series', id);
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

  await fetchAndRenderDiscoverStreams('series', defaultEpisodeId);
}

function queueDiscoverDownloadByIndex(idx) {
  const s = (state.discoverStreams || [])[Number(idx)];
  if (!s || !s.infohash) return;
  const baseLabel = state.exploreActiveTitle?.name || s.clean_name || 'Media';
  const metaTag = [s.quality, s.audio].filter(Boolean).join(' · ') || s.name || 'HD Stream';
  const playLabel = `${baseLabel} (${metaTag})`;
  const rawFile = (s.behavior_hints && s.behavior_hints.filename) || s.release_title || '';
  queueDiscoverDownload({
    infohash: s.infohash,
    fileIdx: Number(s.file_idx || 0),
    title: playLabel,
    filename: rawFile,
    sources: Array.isArray(s.sources) ? s.sources : [],
  });
}

function renderDiscoverStreams(data) {
  const box = document.getElementById('discover-results');
  const streams = data.streams || [];
  state.discoverStreams = streams.slice(0, 30);
  if (streams.length === 0) {
    box.innerHTML = '<p class="text-slate-400">No streams found for this selection.</p>';
    return;
  }
  box.innerHTML = state.discoverStreams.map((s, idx) => {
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
    const deterministicId = `discover-${String(s.infohash || '').toLowerCase().slice(0, 16)}-${fIdx}`;
    const readyItem = (state.allItems || []).find((v) => v.video_id === deterministicId && v.status === 'LOCAL_READY');
    const activeTr = (lastServerTransfers || []).find((t) => t.video_id === deterministicId && (t.status === 'DOWNLOADING' || t.status === 'PROCESSING'));

    let actionBtnHtml = '';
    if (readyItem) {
      actionBtnHtml = `<button type="button" onclick="document.getElementById('discover-modal').classList.add('hidden');openPlayer('${escapeHtml(deterministicId)}')" class="btn-accent px-3.5 py-1.5 rounded-lg text-[11px] font-semibold shrink-0">Play Now</button>`;
    } else if (activeTr) {
      const waitText = activeTr.eta_seconds > 0 ? formatReadyInEta(activeTr.eta_seconds) : 'Added to Downloads';
      actionBtnHtml = `<button type="button" onclick="openTransfersDrawer()" class="px-3 py-1.5 rounded-lg text-[11px] font-mono bg-white/15 text-white border border-white/25 shrink-0">${escapeHtml(waitText)}</button>`;
    } else {
      actionBtnHtml = `<button type="button" onclick="queueDiscoverDownloadByIndex(${idx})" class="btn-accent px-3.5 py-1.5 rounded-lg text-[11px] font-semibold shrink-0">Download</button>`;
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

// ==================== Auth Gate & Account Shell ====================
function setAuthGateMode(mode) {
  state.authMode = mode === 'register' ? 'register' : 'login';
  const loginBtn = document.getElementById('auth-mode-login');
  const regBtn = document.getElementById('auth-mode-register');
  const nameWrap = document.getElementById('auth-displayname-wrap');
  const submitBtn = document.getElementById('auth-submit-btn');
  const passInput = document.getElementById('auth-password-input');
  const errEl = document.getElementById('auth-error-msg');
  const activeCls = 'py-2 rounded-lg text-xs font-semibold bg-white/10 text-white transition';
  const idleCls = 'py-2 rounded-lg text-xs font-semibold text-neutral-400 hover:text-white transition';
  if (loginBtn) loginBtn.className = state.authMode === 'login' ? activeCls : idleCls;
  if (regBtn) regBtn.className = state.authMode === 'register' ? activeCls : idleCls;
  if (nameWrap) nameWrap.classList.toggle('hidden', state.authMode !== 'register');
  if (submitBtn) submitBtn.textContent = state.authMode === 'register' ? 'Create Account' : 'Sign In';
  if (passInput) passInput.setAttribute('autocomplete', state.authMode === 'register' ? 'new-password' : 'current-password');
  if (errEl) errEl.classList.add('hidden');
}

function showAuthGate(msg = '') {
  const gate = document.getElementById('auth-gate-view');
  if (gate) gate.classList.remove('hidden');
  document.querySelector('header')?.classList.add('hidden');
  document.querySelector('main')?.classList.add('hidden');
  document.getElementById('app-footer')?.classList.add('hidden');
  document.getElementById('mobile-bottom-nav')?.classList.add('hidden');
  const errEl = document.getElementById('auth-error-msg');
  if (errEl) {
    if (msg) {
      errEl.textContent = msg;
      errEl.classList.remove('hidden');
    } else {
      errEl.classList.add('hidden');
    }
  }
}

function applyAuthenticatedShell(user) {
  state.currentUser = user || null;
  document.getElementById('auth-gate-view')?.classList.add('hidden');
  document.querySelector('header')?.classList.remove('hidden');
  document.querySelector('main')?.classList.remove('hidden');
  document.getElementById('app-footer')?.classList.remove('hidden');
  document.getElementById('mobile-bottom-nav')?.classList.remove('hidden');

  const isAdmin = Boolean(user && user.role === 'admin');
  document.getElementById('admin-nav-link')?.classList.toggle('hidden', !isAdmin);
  document.getElementById('admin-nav-link')?.classList.toggle('inline-flex', isAdmin);
  document.getElementById('footer-admin-link')?.classList.toggle('hidden', !isAdmin);
  document.getElementById('footer-admin-link')?.classList.toggle('inline-flex', isAdmin);
  document.getElementById('footer-version-badge')?.classList.toggle('hidden', !isAdmin);
  document.getElementById('scan-local-btn')?.classList.toggle('hidden', !isAdmin);
  document.getElementById('scan-local-btn')?.classList.toggle('sm:inline-flex', isAdmin);
  document.getElementById('mob-scan-btn')?.classList.toggle('hidden', !isAdmin);
  document.getElementById('mob-scan-btn')?.classList.toggle('flex', isAdmin);
  document.getElementById('empty-scan-btn')?.classList.toggle('hidden', !isAdmin);

  const accountBar = document.getElementById('user-account-bar');
  if (accountBar) {
    if (state.authRequired && user && user.username) {
      const label = user.display_name || user.username;
      document.getElementById('user-display-label').textContent = label;
      document.getElementById('user-avatar-initial').textContent = String(label).trim().charAt(0).toUpperCase() || 'U';
      accountBar.classList.remove('hidden');
    } else {
      accountBar.classList.add('hidden');
    }
  }
}

function startAuthenticatedAppBoot() {
  if (!state.booted) {
    state.booted = true;
    setInterval(() => refreshVpnStatus(false), 15000);
  }
  refreshFooterBuildMeta();
  initClientSession();
  refreshVpnStatus();
  loadPlaylists();
  loadLibrary();
  loadExploreCatalog();
  loadSpotlightCatalog();
  pollTransfers();
  startTransfersLive();
}

// ==================== Google Drive Modal ====================
function renderDriveAccountDetails(acct, folderId = '') {
  const nameEl = document.getElementById('drive-account-name');
  const emailEl = document.getElementById('drive-account-email');
  const avatarEl = document.getElementById('drive-account-avatar');
  const initEl = document.getElementById('drive-account-initial');
  const storageWrap = document.getElementById('drive-storage-wrap');
  const usedEl = document.getElementById('drive-storage-used-text');
  const freeEl = document.getElementById('drive-storage-free-text');
  const barEl = document.getElementById('drive-storage-bar');
  const badgeEl = document.getElementById('sync-current-badge');

  const displayName = (acct && acct.display_name) || 'Google Drive';
  const email = (acct && acct.email) || 'Personal Google Account';
  if (nameEl) nameEl.textContent = displayName;
  if (emailEl) emailEl.textContent = email;
  if (initEl) initEl.textContent = String(displayName || email || 'G').trim().charAt(0).toUpperCase() || 'G';

  if (avatarEl) {
    if (acct && acct.photo_url) {
      avatarEl.src = acct.photo_url;
      avatarEl.classList.remove('hidden');
      initEl?.classList.add('hidden');
    } else {
      avatarEl.removeAttribute('src');
      avatarEl.classList.add('hidden');
      initEl?.classList.remove('hidden');
    }
  }

  if (acct && acct.storage_limit_bytes > 0) {
    const used = Number(acct.storage_used_bytes || 0);
    const limit = Number(acct.storage_limit_bytes || 0);
    const free = acct.storage_free_bytes != null ? Number(acct.storage_free_bytes) : Math.max(0, limit - used);
    const pct = Math.min(100, Math.max(0, (used / limit) * 100));
    if (usedEl) usedEl.textContent = `${formatBytes(used)} used of ${formatBytes(limit)}`;
    if (freeEl) freeEl.textContent = `${formatBytes(free)} free`;
    if (barEl) barEl.style.width = `${pct.toFixed(1)}%`;
    storageWrap?.classList.remove('hidden');
  } else {
    storageWrap?.classList.add('hidden');
  }

  const folderLabel = (acct && acct.folder_name) || (folderId ? 'Selected Folder' : 'Entire My Drive');
  if (badgeEl) badgeEl.textContent = `Syncing: ${folderLabel}`;
}

function renderSyncModalState(cfg) {
  const connected = Boolean(cfg && cfg.configured);
  document.getElementById('sync-connected-view').classList.toggle('hidden', !connected);
  document.getElementById('sync-disconnected-view').classList.toggle('hidden', connected);
  const folderId = (cfg && cfg.folder_id) ? String(cfg.folder_id).trim() : '';
  renderDriveAccountDetails((cfg && cfg.drive_account) || null, folderId);
  document.getElementById('sync-folder-id').value = folderId;
  document.getElementById('sync-schedule-select').value = String((cfg && cfg.auto_sync_interval_minutes) || 0);
}

function showSyncFeedback(msg, ok = true) {
  const el = document.getElementById('sync-feedback');
  el.className = `p-3 rounded-xl text-xs border ${ok ? 'bg-white/10 border-white/30 text-white' : 'bg-white/5 border-white/40 text-neutral-200'}`;
  el.textContent = msg;
  el.classList.remove('hidden');
}

async function openSyncModal() {
  document.getElementById('sync-modal').classList.remove('hidden');
  document.getElementById('sync-feedback').classList.add('hidden');
  try {
    const cfg = await window.dcApi.getSyncConfig();
    renderSyncModalState(cfg);

    if (cfg.configured) {
      window.dcApi.getDriveInfo().then((info) => {
        if (info && info.connected && info.drive_account) {
          renderDriveAccountDetails(info.drive_account, (info.config && info.config.folder_id) || '');
        }
      }).catch(() => {});
    }

    try {
      const rStatus = await window.dcApi.getRcloneAuthStatus();
      const step2Box = document.getElementById('rclone-step2-box');
      if (rStatus && rStatus.active && rStatus.auth_url) {
        state.rcloneSessionId = rStatus.session_id || null;
        document.getElementById('rclone-auth-link').href = rStatus.auth_url;
        if (!cfg.configured) {
          document.getElementById('sync-connected-view').classList.add('hidden');
          document.getElementById('sync-disconnected-view').classList.remove('hidden');
        }
        step2Box.classList.remove('hidden');
      } else {
        state.rcloneSessionId = null;
        step2Box.classList.add('hidden');
      }
    } catch (_) {}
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
    { label: 'Google Drive Settings', hint: 'Cloud', fn: () => openSyncModal() },
    { label: 'Discover Movies & Shows', hint: 'Catalog', fn: () => document.getElementById('explore-section')?.scrollIntoView({ behavior: 'smooth' }) },
    { label: 'Upload Video Files', hint: 'Upload', fn: () => document.getElementById('upload-file-input').click() },
    { label: 'Add Video Link', hint: 'Link', fn: () => document.getElementById('url-modal').classList.remove('hidden') },
    { label: 'Open Transfers', hint: 'Activity', fn: () => openTransfersDrawer() },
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
document.addEventListener('DOMContentLoaded', async () => {
  applyTheme(localStorage.getItem('dc_theme') || 'dark', { animate: false });
  attachButtonRipple();
  updateViewButtons();
  refreshIcons();

  const stickyHeader = document.querySelector('header');
  if (stickyHeader) {
    const syncHeaderShadow = () => {
      stickyHeader.classList.toggle('dc-header-scrolled', window.scrollY > 12);
    };
    syncHeaderShadow();
    window.addEventListener('scroll', syncHeaderShadow, { passive: true });
  }

  document.getElementById('auth-mode-login')?.addEventListener('click', () => setAuthGateMode('login'));
  document.getElementById('auth-mode-register')?.addEventListener('click', () => setAuthGateMode('register'));
  document.getElementById('auth-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = document.getElementById('auth-submit-btn');
    const errEl = document.getElementById('auth-error-msg');
    const username = document.getElementById('auth-username-input').value.trim();
    const password = document.getElementById('auth-password-input').value;
    const displayName = document.getElementById('auth-displayname-input').value.trim();
    errEl?.classList.add('hidden');
    if (btn) {
      btn.disabled = true;
      btn.textContent = state.authMode === 'register' ? 'Creating Account...' : 'Signing In...';
    }
    try {
      if (state.authMode === 'register') {
        await window.dcApi.register({ username, password, displayName });
      } else {
        await window.dcApi.login(username, password);
      }
      const me = await window.dcApi.getMe();
      document.getElementById('auth-form').reset();
      applyAuthenticatedShell(me);
      startAuthenticatedAppBoot();
      refreshIcons();
    } catch (err) {
      if (errEl) {
        errEl.textContent = err?.message || 'Authentication failed';
        errEl.classList.remove('hidden');
      }
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.textContent = state.authMode === 'register' ? 'Create Account' : 'Sign In';
      }
    }
  });

  document.getElementById('logout-btn')?.addEventListener('click', async () => {
    stopTransfersLive();
    await window.dcApi.logout();
    state.currentUser = null;
    state.items = [];
    state.allItems = [];
    state.playlists = [];
    state.rcloneSessionId = null;
    showAuthGate();
  });

  window.addEventListener('dc-unauthorized', () => {
    if (!state.authRequired) return;
    state.currentUser = null;
    showAuthGate('Your session expired. Please sign in again.');
  });

  try {
    const authStatus = await window.dcApi.getAuthStatus();
    state.authRequired = Boolean(authStatus && authStatus.auth_required);
  } catch (_) {
    state.authRequired = false;
  }

  try {
    const me = await window.dcApi.getMe();
    applyAuthenticatedShell(me);
    startAuthenticatedAppBoot();
  } catch (_) {
    if (state.authRequired) {
      showAuthGate();
    } else {
      applyAuthenticatedShell({ username: 'admin', role: 'admin', display_name: 'Admin' });
      startAuthenticatedAppBoot();
    }
  }

  document.getElementById('confirm-dialog-cancel-btn').addEventListener('click', () => resolveConfirmDialog(false));
  document.getElementById('confirm-dialog-ok-btn').addEventListener('click', () => resolveConfirmDialog(true));
  document.getElementById('confirm-dialog-modal').addEventListener('click', (e) => {
    if (e.target.id === 'confirm-dialog-modal') resolveConfirmDialog(false);
  });
  document.getElementById('detail-dialog-close-btn').addEventListener('click', () => document.getElementById('detail-dialog-modal').classList.add('hidden'));
  document.getElementById('detail-dialog-modal').addEventListener('click', (e) => {
    if (e.target.id === 'detail-dialog-modal') document.getElementById('detail-dialog-modal').classList.add('hidden');
  });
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
  document.getElementById('discover-close-btn').addEventListener('click', () => document.getElementById('discover-modal').classList.add('hidden'));
  document.getElementById('discover-open-vpn-btn').addEventListener('click', () => {
    window.location.href = '/admin#vpn';
  });
  document.getElementById('discover-recheck-vpn-btn').addEventListener('click', () => {
    if (state.exploreActiveTitle) {
      openExploreTitle(
        state.exploreActiveTitle.id,
        state.exploreActiveTitle.type,
        state.exploreActiveTitle.name
      );
    }
  });
  document.getElementById('discover-season-select').addEventListener('change', (e) => {
    const eps = populateSeriesEpisodes(Number(e.target.value || 1));
    if (eps.length > 0) {
      fetchAndRenderDiscoverStreams('series', eps[0].id);
    }
  });
  document.getElementById('discover-episode-select').addEventListener('change', (e) => {
    if (e.target.value) {
      fetchAndRenderDiscoverStreams('series', e.target.value);
    }
  });
  document.getElementById('empty-sync-btn').addEventListener('click', openSyncModal);
  document.getElementById('empty-reset-btn').addEventListener('click', () => {
    state.search = '';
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
  document.getElementById('mob-upload-btn').addEventListener('click', () => document.getElementById('upload-file-input').click());
  document.getElementById('mob-url-btn').addEventListener('click', () => document.getElementById('url-modal').classList.remove('hidden'));
  document.getElementById('mob-scan-btn').addEventListener('click', runLocalScan);
  document.getElementById('mob-sync-btn').addEventListener('click', openSyncModal);
  document.getElementById('mob-transfers-btn').addEventListener('click', openTransfersDrawer);

  // Command Palette
  document.getElementById('cmd-palette-input').addEventListener('input', (e) => renderCommandResults(e.target.value));
  document.getElementById('cmd-palette-input').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') runCmdIndex(0);
  });

  // Torrent Launch / Progress Modal Controls
  document.getElementById('torrent-dl-minimize-btn').addEventListener('click', minimizeTorrentLaunchModal);
  document.getElementById('torrent-dl-close-btn').addEventListener('click', closeTorrentLaunchModal);
  document.getElementById('torrent-launch-error-close-btn').addEventListener('click', closeTorrentLaunchModal);

  // Google Drive Modal
  document.getElementById('sync-close-btn').addEventListener('click', () => {
    document.getElementById('sync-modal').classList.add('hidden');
  });
  document.getElementById('rclone-start-btn').addEventListener('click', async () => {
    const btn = document.getElementById('rclone-start-btn');
    btn.disabled = true;
    btn.textContent = 'Starting Google Sign-In...';
    try {
      const res = await window.dcApi.startRcloneAuth();
      state.rcloneSessionId = res.session_id || null;
      document.getElementById('rclone-auth-link').href = res.auth_url;
      document.getElementById('rclone-callback-input').value = '';
      document.getElementById('rclone-step2-box').classList.remove('hidden');
      showSyncFeedback('Click "Open Google Sign-In", allow access, then paste the redirected link below.', true);
    } catch (err) {
      showSyncFeedback(err.message, false);
    } finally {
      btn.disabled = false;
      btn.textContent = 'Sign in with Google';
    }
  });
  document.getElementById('rclone-finish-btn').addEventListener('click', async () => {
    const btn = document.getElementById('rclone-finish-btn');
    const callbackUrl = document.getElementById('rclone-callback-input').value.trim();
    const folderId = document.getElementById('sync-folder-id').value.trim() || null;
    if (!callbackUrl) {
      showSyncFeedback('Paste the redirected http://127.0.0.1:53682/... URL first.', false);
      return;
    }
    btn.disabled = true;
    btn.textContent = 'Connecting...';
    try {
      const finishRes = await window.dcApi.finishRcloneAuth({
        callbackUrl,
        sessionId: state.rcloneSessionId,
        folderId,
      });
      state.rcloneSessionId = null;
      document.getElementById('rclone-step2-box').classList.add('hidden');
      document.getElementById('rclone-callback-input').value = '';
      renderSyncModalState(finishRes.config || { configured: true, folder_id: folderId || '' });
      const res = await window.dcApi.triggerSync(folderId);
      const count = Number(res.total_cataloged || 0);
      showSyncFeedback(`Connected! Synced ${count} ${count === 1 ? 'video' : 'videos'} from Google Drive.`, true);
      resetFiltersForAllMedia();
      await loadLibrary();
      if (count > 0) showToast(`Synced ${count} ${count === 1 ? 'video' : 'videos'} from Google Drive`, 'success');
      window.dcApi.getDriveInfo().then((info) => {
        if (info && info.connected && info.drive_account) {
          renderDriveAccountDetails(info.drive_account, (info.config && info.config.folder_id) || '');
        }
      }).catch(() => {});
    } catch (err) {
      const msg = String(err?.message || '');
      if (msg.includes('No active Google Sign-In session') || msg.includes('expired') || msg.includes('exited')) {
        state.rcloneSessionId = null;
        document.getElementById('rclone-step2-box').classList.add('hidden');
      }
      showSyncFeedback(msg, false);
    } finally {
      btn.disabled = false;
      btn.textContent = 'Connect & Sync Drive';
    }
  });
  document.getElementById('sync-trigger-btn').addEventListener('click', async () => {
    const btn = document.getElementById('sync-trigger-btn');
    btn.disabled = true;
    btn.textContent = 'Syncing...';
    try {
      const folderId = document.getElementById('sync-folder-id').value.trim() || null;
      const res = await window.dcApi.triggerSync(folderId);
      const count = Number(res.total_cataloged || 0);
      showSyncFeedback(`Synced ${count} ${count === 1 ? 'video' : 'videos'} from Google Drive.`, true);
      resetFiltersForAllMedia();
      await loadLibrary();
      if (count > 0) showToast(`Synced ${count} ${count === 1 ? 'video' : 'videos'} from Google Drive`, 'success');
      window.dcApi.getDriveInfo().then((info) => {
        if (info && info.connected && info.drive_account) {
          renderDriveAccountDetails(info.drive_account, (info.config && info.config.folder_id) || '');
        }
      }).catch(() => {});
    } catch (err) {
      showSyncFeedback(err.message, false);
    } finally {
      btn.disabled = false;
      btn.textContent = 'Sync Videos Now';
    }
  });
  document.getElementById('sync-save-btn').addEventListener('click', async () => {
    try {
      const folderId = document.getElementById('sync-folder-id').value.trim();
      const updated = await window.dcApi.updateSyncConfig({ folder_id: folderId });
      renderSyncModalState(updated);
      showSyncFeedback('Folder setting saved.', true);
    } catch (err) {
      showSyncFeedback(err.message, false);
    }
  });
  document.getElementById('sync-schedule-select').addEventListener('change', async (e) => {
    try {
      await window.dcApi.setSyncSchedule(Number(e.target.value));
      showSyncFeedback('Auto-sync schedule updated.', true);
    } catch (err) {
      showSyncFeedback(err.message, false);
    }
  });
  document.getElementById('sync-reconnect-btn').addEventListener('click', () => {
    document.getElementById('sync-connected-view').classList.add('hidden');
    document.getElementById('sync-disconnected-view').classList.remove('hidden');
    document.getElementById('sync-feedback').classList.add('hidden');
    refreshIcons();
  });
  document.getElementById('sync-disconnect-btn').addEventListener('click', async () => {
    const ok = await showConfirmDialog({
      title: 'Disconnect Google Drive',
      message: 'Disconnect your Google Drive account from Cloud Cinema?',
      confirmLabel: 'Disconnect',
    });
    if (!ok) return;
    try {
      await window.dcApi.updateSyncConfig({ clear_credentials: true });
      state.rcloneSessionId = null;
      document.getElementById('rclone-step2-box').classList.add('hidden');
      renderSyncModalState({ configured: false, folder_id: '' });
      showSyncFeedback('Google Drive disconnected.', true);
    } catch (err) {
      showSyncFeedback(err.message, false);
    }
  });

  // URL / Magnet Modal
  document.getElementById('url-close-btn').addEventListener('click', () => document.getElementById('url-modal').classList.add('hidden'));
  document.getElementById('url-cancel-btn').addEventListener('click', () => document.getElementById('url-modal').classList.add('hidden'));
  const urlInputEl = document.getElementById('url-input');
  const urlBadgeEl = document.getElementById('url-type-badge');
  const updateUrlTypeBadge = () => {
    if (!urlInputEl || !urlBadgeEl) return;
    const parsed = parseMagnetOrTorrentUrl(urlInputEl.value);
    urlBadgeEl.textContent = parsed.isTorrent ? 'Cloud Link' : 'Direct URL';
  };
  urlInputEl.addEventListener('input', updateUrlTypeBadge);
  document.getElementById('url-ingest-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const url = urlInputEl.value.trim();
    const title = document.getElementById('url-title-input').value.trim();
    const parsed = parseMagnetOrTorrentUrl(url);
    if (parsed.isTorrent) {
      document.getElementById('url-ingest-form').reset();
      updateUrlTypeBadge();
      await launchTorrentDownloadWithAnimation({
        infohash: parsed.infohash,
        title: title || parsed.title,
        sources: parsed.sources,
      });
      return;
    }
    try {
      await window.dcApi.ingestUrl(url, title || null);
      document.getElementById('url-modal').classList.add('hidden');
      document.getElementById('url-ingest-form').reset();
      updateUrlTypeBadge();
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
      document.getElementById('cmd-palette-modal').classList.add('hidden');
      document.getElementById('sync-modal').classList.add('hidden');
      document.getElementById('discover-modal').classList.add('hidden');
      document.getElementById('url-modal').classList.add('hidden');
      closeTorrentLaunchModal();
      document.getElementById('playlist-modal').classList.add('hidden');
      document.getElementById('transfers-drawer').classList.add('hidden');
      if (state.activeVideo && !state.isMiniMode) closePlayer();
    } else if (e.key === '/' && !isInput) {
      e.preventDefault();
      openCommandPalette();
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
