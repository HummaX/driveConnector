import React, { useMemo } from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { Bookmark, Clock, Compass } from 'lucide-react-native';
import { SpeedDialItem } from '../../utils/browserConfig';
import { BookmarkItem, HistoryEntry, getHostLabel } from './browserTypes';
import { FaviconBadge } from './FaviconBadge';

interface SuggestionEntry {
  key: string;
  url: string;
  title: string;
  kind: 'bookmark' | 'history' | 'dial';
}

interface BrowserOmniboxSuggestionsProps {
  query: string;
  bookmarks: BookmarkItem[];
  history: HistoryEntry[];
  speedDials: SpeedDialItem[];
  onSelectUrl: (url: string) => void;
}

export const BrowserOmniboxSuggestions: React.FC<BrowserOmniboxSuggestionsProps> = ({
  query,
  bookmarks,
  history,
  speedDials,
  onSelectUrl,
}) => {
  const suggestions = useMemo<SuggestionEntry[]>(() => {
    const q = query.trim().toLowerCase();
    const seen = new Set<string>();
    const out: SuggestionEntry[] = [];
    const pushIfMatch = (url: string, title: string, kind: SuggestionEntry['kind']) => {
      if (!url || seen.has(url)) return;
      if (q && !url.toLowerCase().includes(q) && !title.toLowerCase().includes(q)) return;
      seen.add(url);
      out.push({ key: `${kind}-${url}`, url, title: title || getHostLabel(url), kind });
    };

    for (const b of bookmarks) pushIfMatch(b.url, b.title, 'bookmark');
    for (const h of history) pushIfMatch(h.url, h.title, 'history');
    if (q) {
      for (const d of speedDials) pushIfMatch(d.url, d.label, 'dial');
    }
    return out.slice(0, q ? 5 : 4);
  }, [query, bookmarks, history, speedDials]);

  if (suggestions.length === 0) return null;

  return (
    <View style={styles.wrap}>
      {suggestions.map((item) => (
        <TouchableOpacity
          key={item.key}
          style={styles.row}
          activeOpacity={0.75}
          onPress={() => onSelectUrl(item.url)}
        >
          <FaviconBadge url={item.url} size={26} radius={8} />
          <View style={styles.textCol}>
            <Text style={styles.title} numberOfLines={1}>{item.title}</Text>
            <Text style={styles.host} numberOfLines={1}>{getHostLabel(item.url) || item.url}</Text>
          </View>
          {item.kind === 'bookmark' ? (
            <Bookmark size={13} color="#a78bfa" />
          ) : item.kind === 'history' ? (
            <Clock size={13} color="#71717a" />
          ) : (
            <Compass size={13} color="#86efac" />
          )}
        </TouchableOpacity>
      ))}
    </View>
  );
};

const styles = StyleSheet.create({
  wrap: {
    backgroundColor: '#121416',
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(134,239,172,0.14)',
    paddingHorizontal: 10,
    paddingVertical: 6,
    gap: 2,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 7,
    paddingHorizontal: 6,
    borderRadius: 10,
  },
  textCol: {
    flex: 1,
    minWidth: 0,
  },
  title: {
    color: '#f4f4f5',
    fontSize: 12.5,
    fontWeight: '600',
  },
  host: {
    color: '#71717a',
    fontSize: 11,
  },
});
