/**
 * User-defined adblock rules (long-tap element hiding CSS selectors + custom blocked domains).
 * Synced to MongoDB via `user_browser_data_<username>` and importable/exportable as JSON.
 */

export interface CustomAdRules {
  domains: string[];
  cosmetic: Record<string, string[]>;
}

export const EMPTY_CUSTOM_AD_RULES: CustomAdRules = {
  domains: [],
  cosmetic: {},
};

export function normalizeAdHost(raw: string): string {
  let s = String(raw || '').trim().toLowerCase();
  if (!s) return '';
  if (s.includes('://')) {
    try {
      s = new URL(s).hostname.toLowerCase();
    } catch {
      s = s.split('://')[1] || '';
    }
  }
  s = s.split('/')[0].split('?')[0].split('#')[0].split(':')[0];
  s = s.replace(/^www\./, '');
  if (!s || !s.includes('.') || s.length > 120) return '';
  return s;
}

export function sanitizeCssSelector(raw: string): string {
  const s = String(raw || '').trim().slice(0, 240);
  if (!s) return '';
  if (/[{}<>\n\r]/.test(s)) return '';
  return s;
}

export function sanitizeCustomAdRules(raw: unknown): CustomAdRules {
  if (!raw || typeof raw !== 'object') return EMPTY_CUSTOM_AD_RULES;
  const obj = raw as { domains?: unknown; cosmetic?: unknown };

  const domains: string[] = [];
  const seenDomains = new Set<string>();
  if (Array.isArray(obj.domains)) {
    for (const d of obj.domains.slice(0, 500)) {
      const clean = normalizeAdHost(String(d || ''));
      if (clean && !seenDomains.has(clean)) {
        seenDomains.add(clean);
        domains.push(clean);
      }
    }
  }

  const cosmetic: Record<string, string[]> = {};
  if (obj.cosmetic && typeof obj.cosmetic === 'object') {
    for (const [hostKey, list] of Object.entries(obj.cosmetic as Record<string, unknown>).slice(0, 200)) {
      const host = normalizeAdHost(hostKey);
      if (!host || !Array.isArray(list)) continue;
      const sels: string[] = [];
      const seenSels = new Set<string>();
      for (const item of list.slice(0, 60)) {
        const cleanSel = sanitizeCssSelector(String(item || ''));
        if (cleanSel && !seenSels.has(cleanSel)) {
          seenSels.add(cleanSel);
          sels.push(cleanSel);
        }
      }
      if (sels.length > 0) cosmetic[host] = sels;
    }
  }

  return { domains, cosmetic };
}

export function addCustomCosmeticRule(rules: CustomAdRules, hostRaw: string, selectorRaw: string): CustomAdRules {
  const host = normalizeAdHost(hostRaw);
  const selector = sanitizeCssSelector(selectorRaw);
  if (!host || !selector) return rules;
  const existing = rules.cosmetic[host] || [];
  if (existing.includes(selector)) return rules;
  return {
    domains: rules.domains,
    cosmetic: {
      ...rules.cosmetic,
      [host]: [selector, ...existing].slice(0, 60),
    },
  };
}

export function removeCustomCosmeticRule(rules: CustomAdRules, hostRaw: string, selectorRaw: string): CustomAdRules {
  const host = normalizeAdHost(hostRaw);
  const existing = rules.cosmetic[host];
  if (!existing) return rules;
  const nextList = existing.filter((s) => s !== selectorRaw);
  const nextCosmetic = { ...rules.cosmetic };
  if (nextList.length > 0) nextCosmetic[host] = nextList;
  else delete nextCosmetic[host];
  return { domains: rules.domains, cosmetic: nextCosmetic };
}

export function addCustomBlockedDomain(rules: CustomAdRules, domainRaw: string): CustomAdRules {
  const host = normalizeAdHost(domainRaw);
  if (!host || rules.domains.includes(host)) return rules;
  return {
    domains: [host, ...rules.domains].slice(0, 500),
    cosmetic: rules.cosmetic,
  };
}

export function removeCustomBlockedDomain(rules: CustomAdRules, domainRaw: string): CustomAdRules {
  const host = normalizeAdHost(domainRaw);
  if (!host) return rules;
  return {
    domains: rules.domains.filter((d) => d !== host),
    cosmetic: rules.cosmetic,
  };
}

export function countCustomAdRules(rules: CustomAdRules): number {
  const cosmeticCount = Object.values(rules.cosmetic || {}).reduce((acc, arr) => acc + arr.length, 0);
  return (rules.domains?.length || 0) + cosmeticCount;
}

export function mergeCustomAdRules(base: CustomAdRules, incoming: CustomAdRules): CustomAdRules {
  const domains = Array.from(new Set([...(incoming.domains || []), ...(base.domains || [])])).slice(0, 500);
  const cosmetic: Record<string, string[]> = { ...(base.cosmetic || {}) };
  for (const [host, sels] of Object.entries(incoming.cosmetic || {})) {
    const merged = Array.from(new Set([...sels, ...(cosmetic[host] || [])])).slice(0, 60);
    if (merged.length > 0) cosmetic[host] = merged;
  }
  return sanitizeCustomAdRules({ domains, cosmetic });
}

export function parseCustomAdRulesJson(raw: string): CustomAdRules | null {
  try {
    const parsed = JSON.parse(String(raw || '').trim());
    if (!parsed || typeof parsed !== 'object') return null;
    const rules = sanitizeCustomAdRules(parsed);
    if (countCustomAdRules(rules) === 0 && !Array.isArray(parsed.domains) && typeof parsed.cosmetic !== 'object') {
      return null;
    }
    return rules;
  } catch {
    return null;
  }
}

/** Builds a tiny JS snippet that hides a selector immediately on the active page without reloading. */
export function buildLiveHideRuleJs(selector?: string, adDomain?: string): string {
  const cleanSel = selector ? sanitizeCssSelector(selector) : '';
  const cleanDom = adDomain ? normalizeAdHost(adDomain) : '';
  const parts: string[] = ['try {'];
  if (cleanSel) {
    const selJson = JSON.stringify(cleanSel);
    parts.push(
      `var st = document.getElementById('__cc_custom_adblock');` +
      `if (!st) { st = document.createElement('style'); st.id = '__cc_custom_adblock'; (document.head || document.documentElement).appendChild(st); }` +
      `st.textContent += '\\n' + ${selJson} + ' { display: none !important; visibility: hidden !important; width: 0 !important; height: 0 !important; pointer-events: none !important; }';`
    );
  }
  if (cleanDom) {
    const domJson = JSON.stringify(cleanDom);
    parts.push(
      `if (typeof window.__ccAddBlockedHost === 'function') window.__ccAddBlockedHost(${domJson});`
    );
  }
  parts.push('} catch (e) {}; true;');
  return parts.join('');
}
