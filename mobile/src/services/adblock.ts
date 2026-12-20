/**
 * Pure Ad/Tracker/Popup/Miner blocker + Video Stream Sniffer.
 * Barrel facade preserving all public exports from domain modules.
 */

export {
  MOBILE_CHROME_UA,
  DESKTOP_CHROME_UA,
  AD_TRACKER_DOMAINS,
  AD_URL_PATTERNS,
  isDomainBlocked,
  isBlockedRequest,
} from './adblock/blocklist';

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
