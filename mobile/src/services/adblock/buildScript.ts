import { AD_TRACKER_DOMAINS } from './blocklist';
import { getInjectedCoreJs } from './injectedCoreJs';
import { getInjectedAdblockJs } from './injectedAdblockJs';
import { getInjectedMediaHookJs } from './injectedMediaHookJs';
import { getInjectedExtractorsJs } from './injectedExtractorsJs';
import { getInjectedInlineScrollJs } from './injectedInlineScrollJs';

export interface AdblockScriptOptions {
  adblockEnabled: boolean;
  autoMute?: boolean;
  autoSkipGates?: boolean;
  strictPopupLock?: boolean;
  useAppPlayer?: boolean;
  appPlayerExcludedHosts?: string[];
  customBlockedDomains?: string[];
  customCosmeticRules?: Record<string, string[]>;
}

/**
 * Generates pre-content JavaScript injected into the WebView:
 * - Ad Blocker: blocks popup `window.open`, cosmetic ad containers, and known ad/tracker fetches
 * - Comfort & Privacy: auto-mutes media on load, auto-skips 18+/cookie gates, and locks cross-domain redirects
 * - Video Sniffer: hooks `<video>`, `fetch`, `XHR`, and DOM mutations to capture direct `.mp4`/`.m3u8` URLs
 */
export function buildAdblockAndSnifferScript(input: boolean | AdblockScriptOptions): string {
  const opts: AdblockScriptOptions =
    typeof input === 'boolean' ? { adblockEnabled: input } : input;
  const adblockEnabled = Boolean(opts.adblockEnabled);
  const autoMute = opts.autoMute ?? false;
  const autoSkipGates = opts.autoSkipGates ?? false;
  const strictPopupLock = opts.strictPopupLock ?? false;
  const useAppPlayer = opts.useAppPlayer ?? false;
  const mergedDomains = new Set<string>(AD_TRACKER_DOMAINS);
  for (const d of opts.customBlockedDomains || []) {
    const clean = String(d || '').trim().toLowerCase().replace(/^www\./, '');
    if (clean && clean.includes('.')) mergedDomains.add(clean);
  }
  const adDomainsJson = JSON.stringify(Array.from(mergedDomains));
  const customCosmeticJson = JSON.stringify(opts.customCosmeticRules || {});
  const excludedHostsJson = JSON.stringify(
    (opts.appPlayerExcludedHosts || []).map((h) => String(h || '').trim().toLowerCase().replace(/^www\./, '')).filter(Boolean)
  );

  return (
    `(function() {\n` +
    `  if (window.__ccInjected) return;\n` +
    `  window.__ccInjected = true;\n` +
    `  var ADBLOCK_ENABLED = ${adblockEnabled ? 'true' : 'false'};\n` +
    `  var AUTO_MUTE = ${autoMute ? 'true' : 'false'};\n` +
    `  var AUTO_SKIP_GATES = ${autoSkipGates ? 'true' : 'false'};\n` +
    `  var STRICT_POPUP_LOCK = ${strictPopupLock ? 'true' : 'false'};\n` +
    `  var USE_APP_PLAYER = ${useAppPlayer ? 'true' : 'false'};\n` +
    `  var APP_PLAYER_EXCLUDED = new Set(${excludedHostsJson});\n` +
    `  var AD_HOSTS = new Set(${adDomainsJson});\n` +
    `  var CUSTOM_COSMETIC = ${customCosmeticJson};\n` +
    `  window.__ccAddBlockedHost = function(h) { try { if (h) AD_HOSTS.add(String(h).toLowerCase().replace(/^www\\./, '')); } catch (e) {} };\n` +
    getInjectedCoreJs() +
    getInjectedAdblockJs() +
    getInjectedMediaHookJs() +
    getInjectedExtractorsJs() +
    getInjectedInlineScrollJs() +
    `})();true;`
  );
}
