/**
 * Shared type definitions for the Consent Mode Audit tool.
 */

export type ScenarioName =
  | 'fresh-visit'
  | 'accept-all'
  | 'deny-all'
  | 'statistics-only'
  | 'marketing-only';

/**
 * Per-site configuration. Users copy examples/example-site.config.json
 * and tweak it for their site. `bannerSelectors` is optional — the
 * auditor auto-detects common CMPs (see src/utils/cmp-detector.ts) and
 * falls back to multi-language button-text matching.
 */
export interface SiteConfig {
  /** Human-readable name used in reports and filenames. */
  name: string;
  /** Target URL to audit. */
  url: string;
  /** Scenarios to run. Order is preserved in the report. */
  scenarios: ScenarioName[];
  /** CSS / text selectors for the site's consent banner. */
  bannerSelectors: BannerSelectors;
  /** How long to wait for the banner before we give up (ms). */
  bannerTimeoutMs?: number;
  /** How long to wait after an interaction for tags to fire (ms). */
  postInteractionWaitMs?: number;
  /** Optional user-agent override. */
  userAgent?: string;
  /** Optional viewport. */
  viewport?: { width: number; height: number };
  /** Optional country/locale emulation. */
  locale?: string;
  timezoneId?: string;
  /** Run headless (default true). Set false to watch the browser. */
  headless?: boolean;
  /** Optional extra navigation wait (networkidle can be flaky on ad-heavy sites). */
  navigationWaitUntil?: 'load' | 'domcontentloaded' | 'networkidle';
}

export interface BannerSelectors {
  /** Element that signals the banner is visible. */
  container?: string;
  /** Accept-all button selector. */
  acceptAll?: string;
  /** Reject-all / Deny-all button selector. */
  denyAll?: string;
  /** Optional statistics-only toggle / button (for later scenarios). */
  statisticsOnly?: string;
  /** Optional marketing-only toggle / button (for later scenarios). */
  marketingOnly?: string;
  /**
   * Optional fallback text labels. If CSS selectors fail we fall back to
   * locating buttons by their accessible text.
   */
  acceptAllText?: string[];
  denyAllText?: string[];
}

export interface CookieRecord {
  name: string;
  value: string;
  domain: string;
  path: string;
  expires: number;
  httpOnly: boolean;
  secure: boolean;
  sameSite?: string;
  /** Best-effort classification for the report. */
  category: CookieCategory;
}

export type CookieCategory =
  | 'google-analytics'
  | 'google-ads'
  | 'google-other'
  | 'third-party'
  | 'first-party'
  | 'unknown';

export interface NetworkRequestRecord {
  url: string;
  method: string;
  resourceType: string;
  /** High-level classification used by checks. */
  vendor: NetworkVendor;
  /** Parsed URL params we care about (gcd, gcs, etc.) */
  params: Record<string, string>;
  /** Timestamp relative to scenario start (ms). */
  tMs: number;
  /** Whether we observed this before the consent interaction. */
  beforeInteraction: boolean;
}

export type NetworkVendor =
  | 'ga4'
  | 'universal-analytics'
  | 'gtm'
  | 'google-ads'
  | 'doubleclick'
  | 'google-syndication'
  | 'google-tag'
  | 'other-google'
  | 'other';

export interface ConsoleLogRecord {
  type: string;
  text: string;
  tMs: number;
  beforeInteraction: boolean;
}

export interface StorageSnapshot {
  localStorage: Record<string, string>;
  sessionStorage: Record<string, string>;
  dataLayer: unknown[];
  /**
   * Best-effort read of the latest gtag('consent', ...) state inferred
   * from the dataLayer. We do NOT claim to read Google's internal state.
   */
  inferredConsentFromDataLayer?: Record<string, string>;
}

/**
 * Outcome of auto-detecting which CMP is in use on the page. We report
 * the name in the output so the analyst can trust that the tool actually
 * identified the banner rather than blindly clicking something.
 */
export interface CmpDetection {
  /** Internal id, e.g. "usercentrics" — null when unknown. */
  cmpId: string | null;
  /** Display name, e.g. "Usercentrics". "Unknown" when null. */
  cmpName: string;
  /** Which detector selector matched (if any). */
  matchedDetector: string | null;
  /** Whether the matched element was visible at detection time. */
  bannerVisible: boolean;
}

/** How we ultimately located the banner. */
export type BannerMatchVia =
  | 'user-selector'
  | 'cmp-detector'
  | 'text'
  | 'none';

export interface ScenarioResult {
  scenario: ScenarioName;
  startedAt: string;
  durationMs: number;
  bannerDetected: boolean;
  /** Which matching strategy found the banner. */
  bannerMatchedVia: BannerMatchVia;
  /** The concrete selector / text token that matched, if any. */
  bannerMatchedSelector: string | null;
  /** Auto-detected CMP identity (or "Unknown"). */
  cmp: CmpDetection;
  interactionPerformed: boolean;
  interactionError?: string;
  /** Description of how the accept/deny button was located, for debugging. */
  interactionMatchedBy?: string;
  cookiesBefore: CookieRecord[];
  cookiesAfter: CookieRecord[];
  networkRequests: NetworkRequestRecord[];
  consoleLogs: ConsoleLogRecord[];
  storageBefore: StorageSnapshot;
  storageAfter: StorageSnapshot;
  screenshotPath?: string;
  checks: CheckResult[];
}

export interface CheckResult {
  id: string;
  title: string;
  status: 'pass' | 'fail' | 'warn' | 'skipped';
  detail: string;
}

export interface AuditReport {
  site: SiteConfig;
  startedAt: string;
  finishedAt: string;
  runId: string;
  outputDir: string;
  scenarios: ScenarioResult[];
  summary: {
    passed: number;
    failed: number;
    warnings: number;
    skipped: number;
  };
}
