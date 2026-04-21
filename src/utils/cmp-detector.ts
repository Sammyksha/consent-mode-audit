import type { Page } from 'playwright';
import type { CmpDetection } from '../types.js';

/**
 * A CMP profile describes how to detect a vendor's cookie banner and
 * how to click its "accept all" / "deny all" buttons.
 *
 * Adding a new CMP is intentionally a single-file change: define a new
 * profile object here and it is picked up automatically by detectBanner
 * and clickConsent.
 */
export interface CmpProfile {
  id: string;
  name: string;
  /**
   * Selectors that indicate this CMP is present on the page. Ordered
   * visible-banner-first so that real rendered containers are tried
   * before root / shadow-DOM host elements (which may exist but not
   * be visible until the banner hydrates).
   */
  detectors: string[];
  /** Container selectors (for reporting; overlap with detectors is fine). */
  container: string[];
  /** Accept-all candidate selectors, most specific first. */
  acceptAll: string[];
  /** Deny-all candidate selectors, most specific first. */
  denyAll: string[];
  /**
   * Optional extra selectors used to confirm the banner is actually
   * rendered when the primary detector element exists but reports as
   * not-visible (e.g. shadow-DOM host with display:contents). If any
   * of these are visible, the banner is considered visible and the
   * matched confirm selector is reported instead of the root host.
   */
  bannerConfirm?: string[];
}

/**
 * Built-in CMP profiles. Order matters: profiles earlier in the list
 * win ties when multiple CMP containers are somehow present.
 *
 * Selectors here use plain CSS. Playwright's locator engine pierces
 * open shadow DOM for plain CSS, so Usercentrics v2 data-testid
 * buttons resolve even though they live inside a shadow root.
 */
export const CMP_PROFILES: CmpProfile[] = [
  {
    id: 'onetrust',
    name: 'OneTrust',
    detectors: ['#onetrust-banner-sdk', '#onetrust-consent-sdk'],
    container: ['#onetrust-banner-sdk'],
    acceptAll: [
      '#onetrust-accept-btn-handler',
      'button#accept-recommended-btn-handler',
    ],
    denyAll: ['#onetrust-reject-all-handler'],
  },
  {
    id: 'cookiebot',
    name: 'Cookiebot',
    detectors: ['#CybotCookiebotDialog'],
    container: ['#CybotCookiebotDialog'],
    acceptAll: [
      '#CybotCookiebotDialogBodyLevelButtonLevelOptinAllowAll',
      '#CybotCookiebotDialogBodyButtonAccept',
    ],
    denyAll: ['#CybotCookiebotDialogBodyButtonDecline'],
  },
  {
    id: 'usercentrics',
    name: 'Usercentrics',
    // Usercentrics v2 ("Browser UI v3") renders into a shadow DOM hosted
    // by <usercentrics-root> / #usercentrics-root. v1 ("Browser SDK")
    // uses #uc-main-banner / #uc-center-container in the regular DOM.
    //
    // Ordering is load-bearing: visible banner containers FIRST, shadow-
    // DOM root hosts LAST. The root hosts often exist in the DOM before
    // the banner actually renders and may report as not-visible
    // (display:contents / zero-size) even once it has.
    detectors: [
      // v1 / commonly visible banner containers
      'div[data-testid="uc-default-banner"]',
      '#uc-main-banner',
      '#uc-center-container',
      // v2 / shadow-DOM host fallbacks — identity only, visibility is
      // confirmed via bannerConfirm below.
      '#usercentrics-cmp-ui',
      '#usercentrics-root',
      'usercentrics-root',
    ],
    container: [
      'div[data-testid="uc-default-banner"]',
      '#uc-main-banner',
      '#uc-center-container',
      '#usercentrics-cmp-ui',
      '#usercentrics-root',
      'usercentrics-root',
    ],
    acceptAll: [
      '[data-testid="uc-accept-all-button"]',
      'button[data-testid="uc-accept-all-button"]',
      '#uc-btn-accept-banner',
      '[aria-label="Accept All"]',
      '[aria-label="Alles akzeptieren"]',
    ],
    denyAll: [
      '[data-testid="uc-deny-all-button"]',
      'button[data-testid="uc-deny-all-button"]',
      '#uc-btn-deny-banner',
      '[aria-label="Deny All"]',
      '[aria-label="Verweigern"]',
      '[aria-label="Ablehnen"]',
    ],
    // Used when a root-host detector matched but wasn't visible itself.
    // These are elements that only exist when the banner has actually
    // rendered (the shadow-DOM buttons pierce through open shadow roots
    // via Playwright's CSS engine).
    bannerConfirm: [
      '[data-testid="uc-accept-all-button"]',
      '[data-testid="uc-deny-all-button"]',
      '#uc-btn-accept-banner',
      '#uc-btn-deny-banner',
      '#uc-center-container',
      '#uc-main-banner',
      'div[data-testid="uc-default-banner"]',
    ],
  },
  {
    id: 'didomi',
    name: 'Didomi',
    detectors: ['#didomi-host', '#didomi-notice', '.didomi-popup-container'],
    container: ['#didomi-host', '#didomi-notice'],
    acceptAll: [
      '#didomi-notice-agree-button',
      'button[aria-label*="agree" i]',
    ],
    denyAll: [
      '#didomi-notice-disagree-button',
      'button[aria-label*="disagree" i]',
    ],
  },
  {
    id: 'quantcast',
    name: 'Quantcast Choice',
    detectors: ['.qc-cmp2-container', '#qc-cmp2-ui'],
    container: ['.qc-cmp2-container', '#qc-cmp2-ui'],
    acceptAll: ['.qc-cmp2-summary-buttons button[mode="primary"]'],
    denyAll: ['.qc-cmp2-summary-buttons button[mode="secondary"]'],
  },
];

/**
 * Polls the page for a known CMP banner. Returns the first *visible*
 * match or a null detection when nothing familiar shows up in time.
 *
 * Two-phase per profile:
 *   1. Identification — any detector element exists? That names the CMP.
 *   2. Visibility confirmation — walk detectors in their declared order
 *      and also bannerConfirm selectors; the first one that reports
 *      visible is the match we return. We swap matchedDetector to that
 *      selector so the report points at a real banner element rather
 *      than an invisible shadow-DOM root host.
 *
 * We poll rather than using a single waitForSelector so we cope with
 * banners that GTM injects late or that hydrate after a tick.
 */
export async function detectCmp(page: Page, timeoutMs: number): Promise<CmpDetection> {
  const deadline = Date.now() + Math.max(250, timeoutMs);
  let lastSeenHidden: CmpDetection | null = null;

  while (Date.now() < deadline) {
    for (const profile of CMP_PROFILES) {
      // Phase 1: does any detector element exist for this profile?
      // (Collect the first existing detector for later labelling.)
      let identifiedBy: string | null = null;
      for (const selector of profile.detectors) {
        const els = await page.$$(selector).catch(() => []);
        if (els.length > 0) {
          identifiedBy = selector;
          break;
        }
      }
      if (!identifiedBy) continue;

      // Phase 2: is any detector element OR any bannerConfirm element
      // actually visible? Detectors are tried in their declared order
      // (visible-banner-first), then bannerConfirm as a safety net for
      // shadow-DOM hosts.
      const confirmCandidates = [
        ...profile.detectors,
        ...(profile.bannerConfirm ?? []),
      ];
      for (const selector of confirmCandidates) {
        const els = await page.$$(selector).catch(() => []);
        for (const el of els) {
          const visible = await el.isVisible().catch(() => false);
          if (visible) {
            return {
              cmpId: profile.id,
              cmpName: profile.name,
              matchedDetector: selector,
              bannerVisible: true,
            };
          }
        }
      }

      // Identified but nothing rendered yet — remember for reporting
      // fallback and keep polling in case the banner hydrates.
      if (!lastSeenHidden) {
        lastSeenHidden = {
          cmpId: profile.id,
          cmpName: profile.name,
          matchedDetector: identifiedBy,
          bannerVisible: false,
        };
      }
    }
    await page.waitForTimeout(200);
  }

  return (
    lastSeenHidden ?? {
      cmpId: null,
      cmpName: 'Unknown',
      matchedDetector: null,
      bannerVisible: false,
    }
  );
}

export function getProfile(id: string | null | undefined): CmpProfile | null {
  if (!id) return null;
  return CMP_PROFILES.find((p) => p.id === id) ?? null;
}

/**
 * Multi-language text fallbacks for accept buttons. Used when neither a
 * user-supplied selector nor a CMP-profile selector matches.
 *
 * Kept as a flat list (not a map) so getByRole regexes are simple.
 */
export const ACCEPT_TEXTS_MULTILANG: string[] = [
  // English
  'Accept all',
  'Accept All',
  'Allow all',
  'Allow All',
  'I accept',
  'Agree',
  'Agree and continue',
  'Got it',
  'OK',
  // German
  'Alles akzeptieren',
  'Alle akzeptieren',
  'Alle zulassen',
  'Akzeptieren',
  'Einverstanden',
  'Zustimmen',
  'Ich stimme zu',
  // French
  'Tout accepter',
  "J'accepte",
  'Accepter tout',
  'Accepter',
  // Spanish
  'Aceptar todo',
  'Aceptar todas',
  'Aceptar',
  // Italian
  'Accetta tutto',
  'Accetta tutti',
  'Accetta',
  // Dutch
  'Alles accepteren',
  'Alles toestaan',
  'Accepteren',
];

/**
 * Multi-language text fallbacks for deny buttons.
 */
export const DENY_TEXTS_MULTILANG: string[] = [
  // English
  'Reject all',
  'Reject All',
  'Deny all',
  'Decline',
  'Decline all',
  'Only necessary',
  'Necessary only',
  'Reject',
  'No thanks',
  // German
  'Verweigern',
  'Ablehnen',
  'Alle ablehnen',
  'Alles ablehnen',
  'Nur notwendige',
  'Nur notwendige Cookies',
  'Nur erforderliche',
  'Nicht zustimmen',
  // French
  'Tout refuser',
  'Refuser',
  'Refuser tout',
  'Continuer sans accepter',
  // Spanish
  'Rechazar todo',
  'Rechazar todas',
  'Rechazar',
  // Italian
  'Rifiuta tutto',
  'Rifiuta tutti',
  'Rifiuta',
  // Dutch
  'Alles afwijzen',
  'Alles weigeren',
  'Afwijzen',
  'Weigeren',
];
