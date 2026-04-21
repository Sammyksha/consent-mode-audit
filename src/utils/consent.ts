import type { Locator, Page } from 'playwright';
import type { BannerMatchVia, BannerSelectors, CmpDetection } from '../types.js';
import {
  ACCEPT_TEXTS_MULTILANG,
  CMP_PROFILES,
  DENY_TEXTS_MULTILANG,
  detectCmp,
  getProfile,
} from './cmp-detector.js';

/**
 * Result of attempting to locate the consent banner. This is richer
 * than a boolean because the report tells the analyst *how* we found
 * the banner — user selector, CMP auto-detect, or multi-language text.
 */
export interface BannerDetectionResult {
  detected: boolean;
  cmp: CmpDetection;
  matchedVia: BannerMatchVia;
  matchedSelector: string | null;
}

/**
 * Detects the banner using a three-tier strategy:
 *   1. User-supplied `container` selector, if provided.
 *   2. Auto-detection against a list of known CMP profiles
 *      (OneTrust, Cookiebot, Usercentrics, Didomi, Quantcast).
 *   3. Multi-language button-text match (EN / DE / FR / ES / IT / NL).
 *
 * Each tier polls for delayed rendering. We always also run CMP
 * detection so the report can show which CMP was identified even when
 * tier 1 already succeeded.
 */
export async function detectBanner(
  page: Page,
  selectors: BannerSelectors,
  timeoutMs: number,
): Promise<BannerDetectionResult> {
  const overallDeadline = Date.now() + Math.max(500, timeoutMs);

  // Tier 1 — user-supplied container selector
  if (selectors.container) {
    const ok = await pollForVisible(page, selectors.container, Math.min(timeoutMs, 4_000));
    if (ok) {
      // Still run CMP detection (brief) so we can label the vendor.
      const cmp = await detectCmp(page, 750);
      return {
        detected: true,
        cmp,
        matchedVia: 'user-selector',
        matchedSelector: selectors.container,
      };
    }
  }

  // Tier 2 — known CMP auto-detection (polls internally)
  const remainingForCmp = Math.max(1_000, overallDeadline - Date.now());
  const cmp = await detectCmp(page, remainingForCmp);
  if (cmp.bannerVisible && cmp.matchedDetector) {
    return {
      detected: true,
      cmp,
      matchedVia: 'cmp-detector',
      matchedSelector: cmp.matchedDetector,
    };
  }

  // Tier 3 — multi-language text fallback
  const remaining = Math.max(500, overallDeadline - Date.now());
  const labels = [
    ...(selectors.acceptAllText ?? []),
    ...(selectors.denyAllText ?? []),
    ...ACCEPT_TEXTS_MULTILANG,
    ...DENY_TEXTS_MULTILANG,
  ];
  const match = await pollForButtonByTexts(page, labels, remaining);
  if (match) {
    return {
      detected: true,
      cmp, // keep the (possibly null) CMP info we found so far
      matchedVia: 'text',
      matchedSelector: `button:has-text("${match}")`,
    };
  }

  return {
    detected: false,
    cmp,
    matchedVia: 'none',
    matchedSelector: null,
  };
}

export type InteractionKind = 'accept' | 'deny';

export interface ClickResult {
  clicked: boolean;
  /**
   * Human-readable label describing how the click was performed,
   * for example:
   *   "user-selector:#onetrust-accept-btn-handler"
   *   "cmp:usercentrics:[data-testid=\"uc-accept-all-button\"]"
   *   "text:\"Alles akzeptieren\""
   */
  matchedBy: string;
  error?: string;
}

/**
 * Clicks the correct accept/deny button using the same three-tier
 * strategy, scoped to the interaction kind.
 *
 *   1. User-supplied selector (`bannerSelectors.acceptAll` / `.denyAll`)
 *   2. All selectors from the detected CMP profile (if any)
 *   3. Multi-language text fallback
 *
 * If the CMP is unknown we still try every profile's selectors as a
 * long-tail fallback — often a profile selector matches even when the
 * detector didn't (e.g. a heavily customized Usercentrics deployment).
 */
export async function clickConsent(
  page: Page,
  selectors: BannerSelectors,
  kind: InteractionKind,
  cmp: CmpDetection,
): Promise<ClickResult> {
  const userSelector = kind === 'accept' ? selectors.acceptAll : selectors.denyAll;
  const userTexts = kind === 'accept' ? selectors.acceptAllText : selectors.denyAllText;

  // Tier 1 — explicit selector from config
  if (userSelector) {
    const ok = await tryClickSelector(page, userSelector);
    if (ok) return { clicked: true, matchedBy: `user-selector:${userSelector}` };
  }

  // Tier 2 — detected CMP profile selectors first, then all profiles as backup.
  const profilesToTry = orderedProfilesForCmp(cmp.cmpId);
  for (const profile of profilesToTry) {
    const candidates = kind === 'accept' ? profile.acceptAll : profile.denyAll;
    for (const s of candidates) {
      const ok = await tryClickSelector(page, s);
      if (ok) return { clicked: true, matchedBy: `cmp:${profile.id}:${s}` };
    }
  }

  // Tier 3 — multi-language text fallback (user-provided first).
  const texts = [
    ...(userTexts ?? []),
    ...(kind === 'accept' ? ACCEPT_TEXTS_MULTILANG : DENY_TEXTS_MULTILANG),
  ];
  for (const label of texts) {
    const ok = await tryClickByText(page, label);
    if (ok) return { clicked: true, matchedBy: `text:"${label}"` };
  }

  return { clicked: false, matchedBy: 'none', error: 'No matching control found' };
}

/**
 * Backward-compatible shim. Existing callers that only wanted a boolean
 * continue to work; new code should prefer detectBanner().
 */
export async function waitForBanner(
  page: Page,
  selectors: BannerSelectors,
  timeoutMs: number,
): Promise<boolean> {
  const r = await detectBanner(page, selectors, timeoutMs);
  return r.detected;
}

// ---------- helpers ----------

function orderedProfilesForCmp(cmpId: string | null) {
  if (!cmpId) return CMP_PROFILES;
  const detected = getProfile(cmpId);
  if (!detected) return CMP_PROFILES;
  const rest = CMP_PROFILES.filter((p) => p.id !== detected.id);
  return [detected, ...rest];
}

async function pollForVisible(page: Page, selector: string, timeoutMs: number): Promise<boolean> {
  // Use $$ so comma-separated selector lists (e.g. "#a, #b, #c") are
  // resolved across ALL elements, not just the first. This matters
  // when a list includes both a visible banner and an invisible
  // shadow-DOM root host: we must not be fooled by the host appearing
  // first in document order.
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const els = await page.$$(selector);
      for (const el of els) {
        if (await el.isVisible().catch(() => false)) return true;
      }
    } catch {
      /* keep polling */
    }
    await page.waitForTimeout(200);
  }
  return false;
}

async function pollForButtonByTexts(
  page: Page,
  labels: string[],
  timeoutMs: number,
): Promise<string | null> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    for (const label of labels) {
      if (await isVisibleButtonByText(page, label)) return label;
    }
    await page.waitForTimeout(250);
  }
  return null;
}

async function isVisibleButtonByText(page: Page, label: string): Promise<boolean> {
  const rx = new RegExp(escapeRegex(label), 'i');
  const candidates: Locator[] = [
    // Most common: real <button>.
    page.getByRole('button', { name: rx }),
    // CMPs sometimes use links or custom role="button" wrappers.
    page.locator('[role="button"]', { hasText: rx }),
    page.locator(`button:has-text("${label}")`),
  ];
  for (const loc of candidates) {
    try {
      if (await loc.first().isVisible({ timeout: 150 })) return true;
    } catch {
      /* try next */
    }
  }
  return false;
}

async function tryClickSelector(page: Page, selector: string): Promise<boolean> {
  try {
    const loc = page.locator(selector).first();
    await loc.waitFor({ state: 'visible', timeout: 2_500 });
    await loc.click({ timeout: 2_500 });
    return true;
  } catch {
    return false;
  }
}

async function tryClickByText(page: Page, label: string): Promise<boolean> {
  const rx = new RegExp(escapeRegex(label), 'i');
  // Tight match first (exact label), then loose (label inside text).
  const tightRx = new RegExp(`^\\s*${escapeRegex(label)}\\s*$`, 'i');

  for (const rxToTry of [tightRx, rx]) {
    for (const loc of [
      page.getByRole('button', { name: rxToTry }),
      page.locator('[role="button"]', { hasText: rxToTry }),
      page.locator(`button:has-text("${label}")`),
    ]) {
      try {
        const first = loc.first();
        if (await first.isVisible({ timeout: 200 })) {
          await first.click({ timeout: 2_500 });
          return true;
        }
      } catch {
        /* try next */
      }
    }
  }
  return false;
}

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
