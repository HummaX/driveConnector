import React from 'react';

interface PlatformBadgeProps {
  network?: string | null;
  size?: 'sm' | 'md';
  className?: string;
}

type ProviderKey =
  | 'netflix'
  | 'prime'
  | 'apple'
  | 'disney'
  | 'max'
  | 'hbo'
  | 'hulu'
  | 'paramount'
  | 'peacock'
  | 'crunchyroll'
  | 'mgm'
  | 'amc'
  | 'showtime'
  | 'starz'
  | 'fx'
  | 'bbc'
  | 'mubi'
  | 'generic';

export function normalizePlatformName(raw?: string | null): string | null {
  const clean = (raw || '').trim();
  if (!clean) return null;
  const low = clean.toLowerCase();
  if (low === 'nf' || low === 'nfx' || low.startsWith('netflix')) return 'Netflix';
  if (
    low === 'amzn' ||
    low === 'amp' ||
    low === 'prv' ||
    low === 'amazon' ||
    low.includes('prime video') ||
    low.includes('amazon prime')
  ) {
    return 'Prime Video';
  }
  if (low === 'atvp' || low === 'atp' || low.startsWith('apple')) return 'Apple TV+';
  if (low === 'dsnp' || low === 'dnp' || low.startsWith('disney')) return 'Disney+';
  if (low === 'hmax' || low === 'max' || low === 'hbo max') return 'Max';
  if (low === 'hbo') return 'HBO';
  if (low === 'hlu' || low.startsWith('hulu')) return 'Hulu';
  if (low === 'pmtp' || low === 'pmp' || low.startsWith('paramount')) return 'Paramount+';
  if (low === 'pcok' || low === 'pct' || low.startsWith('peacock')) return 'Peacock';
  if (low === 'cr' || low === 'cru' || low.startsWith('crunchyroll')) return 'Crunchyroll';
  if (low === 'epix' || low.startsWith('mgm')) return 'MGM+';
  if (low.startsWith('amc')) return 'AMC';
  if (low === 'sho' || low === 'showtime') return 'Showtime';
  if (low === 'stz' || low === 'starz') return 'Starz';
  if (low === 'fx' || low === 'fxx') return 'FX';
  if (low.startsWith('bbc')) return 'BBC';
  if (low === 'mubi') return 'MUBI';
  return clean;
}

export function inferNetworkFromTitle(text?: string | null): string | null {
  const s = (text || '').trim();
  if (!s) return null;
  const multiMatch = s.match(
    /(?:^|[.\s_\-[(])(NETFLIX|AMZN|AMAZON|ATVP|DSNP|HMAX|HULU|PMTP|PCOK|CRUNCHYROLL|HBO|STARZ|MUBI|BBC|MGM\+?)(?=$|[.\s_\-\])])/i
  );
  if (multiMatch) return normalizePlatformName(multiMatch[1]);
  const shortMatch = s.match(
    /(?:^|[.\s_\-[(])(NF|CR)(?=[.\s_\-]+(?:2160p|1080p|720p|480p|WEB[\s._-]?DL|WEBDL|WEBRip|HDR|DV)\b)/
  );
  if (shortMatch) return normalizePlatformName(shortMatch[1]);
  return null;
}

function resolveKey(name: string): ProviderKey {
  const low = name.toLowerCase();
  if (low === 'netflix') return 'netflix';
  if (low === 'prime video') return 'prime';
  if (low === 'apple tv+') return 'apple';
  if (low === 'disney+') return 'disney';
  if (low === 'max') return 'max';
  if (low === 'hbo') return 'hbo';
  if (low === 'hulu') return 'hulu';
  if (low === 'paramount+') return 'paramount';
  if (low === 'peacock') return 'peacock';
  if (low === 'crunchyroll') return 'crunchyroll';
  if (low === 'mgm+') return 'mgm';
  if (low === 'amc') return 'amc';
  if (low === 'showtime') return 'showtime';
  if (low === 'starz') return 'starz';
  if (low === 'fx') return 'fx';
  if (low === 'bbc') return 'bbc';
  if (low === 'mubi') return 'mubi';
  return 'generic';
}

const STYLES: Record<ProviderKey, string> = {
  netflix: 'bg-[#140709]/90 text-white border-[#E50914]/55',
  prime: 'bg-[#071522]/90 text-[#67D5FF] border-[#00A8E1]/55',
  apple: 'bg-black/85 text-white border-white/30',
  disney: 'bg-[#081336]/90 text-[#8CB8FF] border-[#2563EB]/55',
  max: 'bg-[#090F33]/90 text-[#A5B4FC] border-[#4F46E5]/55',
  hbo: 'bg-zinc-900/90 text-zinc-100 border-white/30',
  hulu: 'bg-[#061C12]/90 text-[#1CE783] border-[#1CE783]/50',
  paramount: 'bg-[#061533]/90 text-[#7CC4FF] border-[#0064FF]/55',
  peacock: 'bg-black/85 text-amber-200 border-amber-300/40',
  crunchyroll: 'bg-[#211005]/90 text-[#FF8C3B] border-[#F47521]/55',
  mgm: 'bg-[#1F1707]/90 text-amber-300 border-amber-400/45',
  amc: 'bg-black/85 text-emerald-300 border-emerald-400/40',
  showtime: 'bg-[#21070A]/90 text-rose-300 border-rose-400/45',
  starz: 'bg-zinc-900/90 text-white border-white/30',
  fx: 'bg-zinc-900/90 text-white border-white/30',
  bbc: 'bg-zinc-900/90 text-white border-white/30',
  mubi: 'bg-[#071330]/90 text-sky-300 border-sky-400/45',
  generic: 'bg-black/80 text-neutral-100 border-white/25',
};

const ProviderGlyph: React.FC<{ providerKey: ProviderKey; small: boolean }> = ({ providerKey, small }) => {
  const iconCls = small ? 'w-3 h-3 shrink-0' : 'w-3.5 h-3.5 shrink-0';
  switch (providerKey) {
    case 'netflix':
      return (
        <svg viewBox="0 0 24 24" className={iconCls} aria-hidden="true">
          <path fill="#B20710" d="M5 2h4l6 20h-4z" />
          <path fill="#E50914" d="M5 2h4v20H5zM15 2h4v20h-4z" />
          <path fill="#E50914" d="M5 2h4l6 20h-4z" opacity="0.95" />
        </svg>
      );
    case 'prime':
      return (
        <svg viewBox="0 0 24 24" className={iconCls} fill="none" aria-hidden="true">
          <path
            d="M3.5 14.5c4.8 3.6 11.4 3.6 16.5.2"
            stroke="#00A8E1"
            strokeWidth="2.4"
            strokeLinecap="round"
          />
          <path
            d="M17.2 12.8l3.3 1.4-.9 3.4"
            stroke="#00A8E1"
            strokeWidth="2.1"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      );
    case 'apple':
      return (
        <svg viewBox="0 0 24 24" className={iconCls} fill="currentColor" aria-hidden="true">
          <path d="M16.4 12.6c0-2.1 1.7-3.1 1.8-3.2-1-1.4-2.5-1.6-3-1.7-1.3-.1-2.5.8-3.1.8s-1.6-.8-2.7-.7c-1.4 0-2.6.8-3.3 2-.1 0-1.6 2.8.4 6 .9 1.4 2 3 3.4 2.9 1.3 0 1.9-.9 3.5-.9s2 .9 3.4.9c1.5 0 2.4-1.3 3.3-2.7 1.1-1.6 1.5-3.1 1.5-3.2-.1 0-2.2-.9-2.2-3.2zM14.3 6.2c.6-.7 1-1.7.9-2.7-.9 0-2 .6-2.6 1.3-.6.7-1 1.7-.9 2.7 1 .1 2-.5 2.6-1.3z" />
        </svg>
      );
    case 'disney':
      return (
        <svg viewBox="0 0 24 24" className={iconCls} fill="none" aria-hidden="true">
          <path d="M3 15c5-7 13-8 18-3" stroke="#60A5FA" strokeWidth="2.1" strokeLinecap="round" />
          <path d="M18 7v6M15 10h6" stroke="#93C5FD" strokeWidth="2.1" strokeLinecap="round" />
        </svg>
      );
    case 'max':
      return (
        <svg viewBox="0 0 24 24" className={iconCls} aria-hidden="true">
          <circle cx="12" cy="12" r="9" fill="#002BE7" />
          <circle cx="12" cy="12" r="3.4" fill="#FFFFFF" />
        </svg>
      );
    case 'paramount':
      return (
        <svg viewBox="0 0 24 24" className={iconCls} fill="currentColor" aria-hidden="true">
          <path d="M12 5l6 12H6l6-12z" opacity="0.9" />
          <circle cx="12" cy="11.5" r="9" fill="none" stroke="currentColor" strokeWidth="1.7" />
        </svg>
      );
    case 'peacock':
      return (
        <svg viewBox="0 0 24 24" className={iconCls} aria-hidden="true">
          <circle cx="7" cy="7" r="2.2" fill="#FBBF24" />
          <circle cx="12" cy="5.5" r="2.2" fill="#F97316" />
          <circle cx="17" cy="7" r="2.2" fill="#EF4444" />
          <circle cx="7" cy="14" r="2.2" fill="#22C55E" />
          <circle cx="12" cy="15.5" r="2.2" fill="#3B82F6" />
          <circle cx="17" cy="14" r="2.2" fill="#A855F7" />
        </svg>
      );
    case 'crunchyroll':
      return (
        <svg viewBox="0 0 24 24" className={iconCls} fill="none" aria-hidden="true">
          <circle cx="12" cy="12" r="8.5" stroke="#F47521" strokeWidth="3" />
          <circle cx="13.5" cy="12" r="3" fill="#F47521" />
        </svg>
      );
    case 'hulu':
      return (
        <svg viewBox="0 0 24 24" className={iconCls} aria-hidden="true">
          <rect x="4" y="4" width="16" height="16" rx="4" fill="#1CE783" />
          <path fill="#04150D" d="M8.5 7.5h2.2v3.6c.5-.4 1.1-.6 1.8-.6 1.7 0 2.7 1 2.7 2.8v3.2H13v-2.8c0-.8-.4-1.3-1.1-1.3s-1.2.5-1.2 1.3v2.8H8.5V7.5z" />
        </svg>
      );
    default:
      return null;
  }
};

function shortLabel(name: string, key: ProviderKey, small: boolean): string {
  if (!small) return name;
  switch (key) {
    case 'netflix':
      return 'Netflix';
    case 'prime':
      return 'Prime';
    case 'apple':
      return 'TV+';
    case 'disney':
      return 'Disney+';
    case 'paramount':
      return 'P+';
    case 'crunchyroll':
      return 'CR';
    default:
      return name;
  }
}

export const PlatformBadge: React.FC<PlatformBadgeProps> = ({
  network,
  size = 'sm',
  className = '',
}) => {
  const canon = normalizePlatformName(network);
  if (!canon) return null;
  const key = resolveKey(canon);
  const small = size === 'sm';
  const glyph = <ProviderGlyph providerKey={key} small={small} />;
  const label = shortLabel(canon, key, small);

  return (
    <span
      title={canon}
      className={`dc-poster-overlay-pill inline-flex items-center gap-1 rounded-full border backdrop-blur-md font-bold tracking-tight shrink-0 ${
        small ? 'px-1.5 py-0.5 text-[10px]' : 'px-2 py-0.5 text-[11px]'
      } ${STYLES[key]} ${className}`}
    >
      {glyph}
      <span>{label}</span>
    </span>
  );
};
