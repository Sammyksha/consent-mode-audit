import type { SiteConfig } from '../types.js';

/**
 * Sensible defaults merged into every SiteConfig before a run.
 * Anything the user sets in their config file overrides these.
 */
export const DEFAULT_CONFIG: Partial<SiteConfig> = {
  scenarios: ['fresh-visit', 'accept-all', 'deny-all'],
  bannerTimeoutMs: 8_000,
  postInteractionWaitMs: 4_000,
  headless: true,
  viewport: { width: 1366, height: 820 },
  locale: 'en-US',
  navigationWaitUntil: 'load',
  bannerSelectors: {
    // These are intentionally generic. Users should override per-site.
    // We also provide a text-fallback list so audits on unconfigured sites
    // still have a reasonable chance of finding the buttons.
    acceptAllText: [
      'Accept all',
      'Accept All',
      'I accept',
      'Allow all',
      'Agree',
      'Got it',
      'OK',
    ],
    denyAllText: [
      'Reject all',
      'Reject All',
      'Deny all',
      'Decline',
      'Decline all',
      'Only necessary',
      'Reject',
    ],
  },
};

/**
 * Merges user config on top of defaults without losing nested keys.
 */
export function resolveConfig(user: SiteConfig): SiteConfig {
  return {
    ...DEFAULT_CONFIG,
    ...user,
    bannerSelectors: {
      ...DEFAULT_CONFIG.bannerSelectors,
      ...(user.bannerSelectors ?? {}),
    },
    viewport: user.viewport ?? DEFAULT_CONFIG.viewport,
  } as SiteConfig;
}
