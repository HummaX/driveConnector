/**
 * Pure Ad/Tracker/Popup/Miner blocker + Video Stream Sniffer.
 * Barrel facade preserving all public exports from domain modules.
 */

export {
  MOBILE_CHROME_UA,
  DESKTOP_CHROME_UA,
  AD_TRACKER_DOMAINS,
  AD_URL_PATTERNS,
  CUSTOM_BLOCKED_DOMAINS,
  REMOTE_BLOCKED_DOMAINS,
  setCustomBlockedDomains,
  setRemoteBlockedDomains,
  isDomainBlocked,
  isBlockedRequest,
} from './adblock/blocklist';

export {
  EMPTY_CUSTOM_AD_RULES,
  normalizeAdHost,
  sanitizeCssSelector,
  sanitizeCustomAdRules,
  addCustomCosmeticRule,
  removeCustomCosmeticRule,
  addCustomBlockedDomain,
  removeCustomBlockedDomain,
  countCustomAdRules,
  mergeCustomAdRules,
  parseCustomAdRulesJson,
  buildLiveHideRuleJs,
} from './adblock/customRules';
export type { CustomAdRules } from './adblock/customRules';

export {
  isEmbedPageUrl,
  isNoiseMediaUrl,
  parseQualityFromUrl,
  parseHlsMasterVariants,
  rankAndDedupeSniffedMedia,
  classifySniffedMediaKind,
} from './adblock/mediaSniffer';
export type { HlsVariantEntry } from './adblock/mediaSniffer';

export { buildAdblockAndSnifferScript } from './adblock/buildScript';
export type { AdblockScriptOptions } from './adblock/buildScript';
