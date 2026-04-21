import type { Page, Request } from 'playwright';
import type { NetworkRequestRecord, NetworkVendor } from '../types.js';

/**
 * Domain patterns we classify. The matches are intentionally broad because
 * Google runs their tags on multiple hostnames and regions.
 */
const VENDOR_MATCHERS: Array<{ vendor: NetworkVendor; match: (url: URL) => boolean }> = [
  // GA4: /g/collect, /mp/collect, region-prefixed /r/collect
  {
    vendor: 'ga4',
    match: (u) =>
      /google-analytics\.com|analytics\.google\.com/.test(u.hostname) &&
      /\/(g|mp|r)\/collect/.test(u.pathname),
  },
  // Universal Analytics (deprecated but still shows up on older tags)
  {
    vendor: 'universal-analytics',
    match: (u) =>
      /google-analytics\.com/.test(u.hostname) && /\/collect/.test(u.pathname),
  },
  // Google Tag Manager container
  {
    vendor: 'gtm',
    match: (u) =>
      /googletagmanager\.com/.test(u.hostname) && /\/gtm\.js|\/gtag\/js/.test(u.pathname),
  },
  // gtag.js loader
  {
    vendor: 'google-tag',
    match: (u) =>
      /googletagmanager\.com/.test(u.hostname) && /\/gtag\//.test(u.pathname),
  },
  // Google Ads conversion + remarketing
  {
    vendor: 'google-ads',
    match: (u) =>
      /googleadservices\.com|google\.com$/.test(u.hostname) &&
      /\/pagead\/|\/conversion\/|\/ccm\//.test(u.pathname),
  },
  // DoubleClick (ad serving + remarketing)
  {
    vendor: 'doubleclick',
    match: (u) => /doubleclick\.net$/.test(u.hostname),
  },
  // AdSense / publisher tags
  {
    vendor: 'google-syndication',
    match: (u) => /googlesyndication\.com$/.test(u.hostname),
  },
];

function classifyVendor(url: string): NetworkVendor {
  try {
    const u = new URL(url);
    for (const m of VENDOR_MATCHERS) if (m.match(u)) return m.vendor;
    if (/\.google\.com$/.test(u.hostname) || /\.googleapis\.com$/.test(u.hostname)) {
      return 'other-google';
    }
    return 'other';
  } catch {
    return 'other';
  }
}

function extractInterestingParams(url: string): Record<string, string> {
  const keep = new Set([
    // GA4 / gtag
    'tid', 'cid', 'en', 'dl',
    // Consent signals
    'gcs', 'gcd', 'npa', 'dma', 'dma_cps',
    // Ads
    'conversion_id', 'label', 'value', 'currency_code',
  ]);
  const out: Record<string, string> = {};
  try {
    const u = new URL(url);
    for (const [k, v] of u.searchParams.entries()) {
      if (keep.has(k)) out[k] = v;
    }
  } catch {
    /* ignore */
  }
  return out;
}

/**
 * Attaches listeners to the page that record every request we care about.
 * Returns a getter so callers can read the log at any point.
 */
export function createNetworkRecorder(page: Page, startedAtMs: number) {
  const records: NetworkRequestRecord[] = [];
  let beforeInteraction = true;

  const onRequest = (req: Request) => {
    const url = req.url();
    const vendor = classifyVendor(url);
    // Skip uninteresting traffic — we'd drown in static assets otherwise.
    if (vendor === 'other') return;
    records.push({
      url,
      method: req.method(),
      resourceType: req.resourceType(),
      vendor,
      params: extractInterestingParams(url),
      tMs: Date.now() - startedAtMs,
      beforeInteraction,
    });
  };

  page.on('request', onRequest);

  return {
    get all(): NetworkRequestRecord[] {
      return records.slice();
    },
    markInteractionComplete(): void {
      beforeInteraction = false;
    },
    stop(): void {
      page.off('request', onRequest);
    },
  };
}

/**
 * Interprets the GA4 `gcd` parameter. gcd encodes Consent Mode defaults
 * and updates as a short string; e.g. "13t3t3t3t5" style codes. We don't
 * decode every signal (Google has not published a complete spec) but we
 * can surface whether an "effectively granted" ad_storage signal was sent.
 *
 * The letters at key positions are commonly:
 *   p / l / q -> denied
 *   r / t / v -> granted
 * with per-category positions. We treat the presence of any granted
 * letter as "ads-related tracking is sending granted signals". This is
 * heuristic — we report it as a signal, not a legal determination.
 */
export function gcdLooksGranted(gcd: string | undefined): boolean {
  if (!gcd) return false;
  // Granted-ish letters observed in the wild for gcd v1/v2.
  return /[rtvhu]/.test(gcd);
}
