import React from 'react';
import { StyleSheet, Text, View } from 'react-native';

interface PlatformBadgeProps {
  network?: string | null;
  compact?: boolean;
}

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

interface ThemeStyle {
  bg: string;
  border: string;
  markBg: string;
  markText: string;
  markColor: string;
  textColor: string;
  shortLabel: string;
}

function themeFor(name: string): ThemeStyle {
  const low = name.toLowerCase();
  if (low === 'netflix') {
    return {
      bg: 'rgba(20,7,9,0.92)',
      border: 'rgba(229,9,20,0.6)',
      markBg: '#E50914',
      markText: 'N',
      markColor: '#FFFFFF',
      textColor: '#FFFFFF',
      shortLabel: 'Netflix',
    };
  }
  if (low === 'prime video') {
    return {
      bg: 'rgba(7,21,34,0.92)',
      border: 'rgba(0,168,225,0.6)',
      markBg: '#00A8E1',
      markText: 'P',
      markColor: '#04131E',
      textColor: '#67D5FF',
      shortLabel: 'Prime',
    };
  }
  if (low === 'apple tv+') {
    return {
      bg: 'rgba(12,12,15,0.92)',
      border: 'rgba(255,255,255,0.35)',
      markBg: '#FFFFFF',
      markText: 'tv',
      markColor: '#09090B',
      textColor: '#FFFFFF',
      shortLabel: 'TV+',
    };
  }
  if (low === 'disney+') {
    return {
      bg: 'rgba(8,19,54,0.92)',
      border: 'rgba(59,130,246,0.6)',
      markBg: '#1D4ED8',
      markText: 'D+',
      markColor: '#FFFFFF',
      textColor: '#93C5FD',
      shortLabel: 'Disney+',
    };
  }
  if (low === 'max') {
    return {
      bg: 'rgba(9,15,51,0.92)',
      border: 'rgba(99,102,241,0.6)',
      markBg: '#2563EB',
      markText: 'M',
      markColor: '#FFFFFF',
      textColor: '#A5B4FC',
      shortLabel: 'Max',
    };
  }
  if (low === 'hulu') {
    return {
      bg: 'rgba(6,28,18,0.92)',
      border: 'rgba(28,231,131,0.55)',
      markBg: '#1CE783',
      markText: 'h',
      markColor: '#04150D',
      textColor: '#1CE783',
      shortLabel: 'Hulu',
    };
  }
  if (low === 'paramount+') {
    return {
      bg: 'rgba(6,21,51,0.92)',
      border: 'rgba(0,100,255,0.6)',
      markBg: '#0064FF',
      markText: 'P+',
      markColor: '#FFFFFF',
      textColor: '#7CC4FF',
      shortLabel: 'P+',
    };
  }
  if (low === 'crunchyroll') {
    return {
      bg: 'rgba(33,16,5,0.92)',
      border: 'rgba(244,117,33,0.6)',
      markBg: '#F47521',
      markText: 'C',
      markColor: '#180B02',
      textColor: '#FF8C3B',
      shortLabel: 'CR',
    };
  }
  if (low === 'peacock') {
    return {
      bg: 'rgba(15,15,20,0.92)',
      border: 'rgba(251,191,36,0.5)',
      markBg: '#F59E0B',
      markText: 'P',
      markColor: '#09090B',
      textColor: '#FDE68A',
      shortLabel: 'Peacock',
    };
  }
  return {
    bg: 'rgba(9,9,11,0.88)',
    border: 'rgba(255,255,255,0.28)',
    markBg: '#27272A',
    markText: name.slice(0, 1).toUpperCase(),
    markColor: '#FAFAFA',
    textColor: '#F4F4F5',
    shortLabel: name,
  };
}

export const PlatformBadge: React.FC<PlatformBadgeProps> = ({ network, compact = true }) => {
  const canon = normalizePlatformName(network);
  if (!canon) return null;
  const theme = themeFor(canon);

  return (
    <View
      style={[
        styles.pill,
        {
          backgroundColor: theme.bg,
          borderColor: theme.border,
        },
      ]}
    >
      <View style={[styles.mark, { backgroundColor: theme.markBg }]}>
        <Text style={[styles.markText, { color: theme.markColor }]}>{theme.markText}</Text>
      </View>
      <Text style={[styles.label, { color: theme.textColor }]} numberOfLines={1}>
        {compact ? theme.shortLabel : canon}
      </Text>
    </View>
  );
};

const styles = StyleSheet.create({
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 6,
    paddingVertical: 3,
    borderRadius: 999,
    borderWidth: 1,
    alignSelf: 'flex-start',
  },
  mark: {
    minWidth: 13,
    height: 13,
    paddingHorizontal: 2,
    borderRadius: 4,
    alignItems: 'center',
    justifyContent: 'center',
  },
  markText: {
    fontSize: 8,
    fontWeight: '900',
    lineHeight: 10,
  },
  label: {
    fontSize: 9,
    fontWeight: '800',
    letterSpacing: 0.2,
  },
});
