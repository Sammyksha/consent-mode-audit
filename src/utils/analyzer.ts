import type {
  CheckResult,
  CookieRecord,
  NetworkRequestRecord,
  ScenarioName,
  ScenarioResult,
  StorageSnapshot,
} from '../types.js';
import { hasCookie } from './cookies.js';
import { gcdLooksGranted } from './network.js';

/**
 * Runs the pass/fail logic for one scenario. Checks are deliberately
 * conservative — we describe what we observed and flag the common
 * misconfigurations that bite Google Ads readiness after June 15, 2026.
 */
export function runChecks(scenario: ScenarioName, r: Partial<ScenarioResult>): CheckResult[] {
  const checks: CheckResult[] = [];
  const before = (r.networkRequests ?? []).filter((n) => n.beforeInteraction);
  const after = (r.networkRequests ?? []).filter((n) => !n.beforeInteraction);

  const adsVendors = new Set(['google-ads', 'doubleclick', 'google-syndication']);
  const gaVendors = new Set(['ga4', 'universal-analytics']);

  const adsBefore = before.filter((n) => adsVendors.has(n.vendor));
  const adsAfter = after.filter((n) => adsVendors.has(n.vendor));
  const gaBefore = before.filter((n) => gaVendors.has(n.vendor));
  const gaAfter = after.filter((n) => gaVendors.has(n.vendor));

  // Did we send analytics hits at all?
  const anyGaHits = gaBefore.length + gaAfter.length > 0;

  // --- Shared check: banner detection
  checks.push({
    id: 'banner-detected',
    title: 'Consent banner detected',
    status: r.bannerDetected ? 'pass' : 'warn',
    detail: r.bannerDetected
      ? 'A consent banner was visible on load.'
      : 'No banner detected within the configured timeout. The site may have no CMP, auto-dismiss, or use a selector we could not match. Update bannerSelectors in your config if you expected one.',
  });

  // --- Check: ad_storage effectively granted before interaction
  const grantedGcdBefore = before.some(
    (n) => gaVendors.has(n.vendor) && gcdLooksGranted(n.params.gcd),
  );
  checks.push({
    id: 'ad-storage-not-granted-pre-consent',
    title: 'ad_storage should not appear effectively granted before interaction',
    status: grantedGcdBefore ? 'fail' : 'pass',
    detail: grantedGcdBefore
      ? 'One or more GA4 hits fired before the user interacted with the banner and carried a gcd signal that heuristically looks like granted ads consent. Confirm your Consent Mode defaults are set to denied for ad_storage before the page loads tags.'
      : 'No pre-interaction GA4 hits carried a granted-looking gcd signal.',
  });

  // --- Check: ads-related requests before interaction
  checks.push({
    id: 'ads-traffic-before-consent',
    title: 'Ads-related tracking should not fully fire before consent',
    status: adsBefore.length === 0 ? 'pass' : 'fail',
    detail:
      adsBefore.length === 0
        ? 'No Google Ads / DoubleClick / syndication requests were observed before the user interacted with the banner.'
        : `Observed ${adsBefore.length} ads-related request(s) before interaction. Example: ${adsBefore[0]?.url}`,
  });

  // --- Scenario-specific checks
  if (scenario === 'accept-all') {
    checks.push({
      id: 'ads-traffic-after-accept',
      title: 'Ads-related behavior should begin after Accept All',
      status: adsAfter.length > 0 ? 'pass' : 'warn',
      detail:
        adsAfter.length > 0
          ? `Observed ${adsAfter.length} ads-related request(s) after Accept All.`
          : 'No ads-related requests observed after Accept All. If this site is supposed to run Google Ads, confirm tags are gated on consent and that Accept All updates ad_storage to granted.',
    });

    const hasGcl = hasCookie(r.cookiesAfter ?? [], '_gcl_au');
    checks.push({
      id: 'gcl-au-after-accept',
      title: '_gcl_au (Ads linker) cookie present after Accept All',
      status: hasGcl ? 'pass' : 'warn',
      detail: hasGcl
        ? '_gcl_au cookie was set, consistent with Google Ads conversion linker running.'
        : 'No _gcl_au cookie detected. This is expected if the site does not run Google Ads; otherwise confirm the Conversion Linker tag fires on consent update.',
    });
  }

  if (scenario === 'deny-all') {
    checks.push({
      id: 'ads-traffic-after-deny',
      title: 'Deny All should suppress ads-related behavior',
      status: adsAfter.length === 0 ? 'pass' : 'fail',
      detail:
        adsAfter.length === 0
          ? 'No ads-related requests after Deny All.'
          : `Observed ${adsAfter.length} ads-related request(s) after Deny All. Example: ${adsAfter[0]?.url}. On and after June 15, 2026, Google Ads relies on Consent Mode ad_storage, so tags should not load Ads pixels when consent is denied.`,
    });

    const adsCookiesAfter = (r.cookiesAfter ?? []).filter(
      (c: CookieRecord) => c.category === 'google-ads',
    );
    checks.push({
      id: 'ads-cookies-after-deny',
      title: 'No Ads cookies should be set after Deny All',
      status: adsCookiesAfter.length === 0 ? 'pass' : 'fail',
      detail:
        adsCookiesAfter.length === 0
          ? 'No Google Ads-related cookies after Deny All.'
          : `Observed ads cookies after Deny All: ${adsCookiesAfter.map((c) => c.name).join(', ')}.`,
    });

    // GA4 can still ping in "consent-denied" mode (cookieless pings).
    // We warn only if the gcd parameter heuristically looks granted.
    const grantedAfterDeny = gaAfter.some((n) => gcdLooksGranted(n.params.gcd));
    checks.push({
      id: 'ga4-gcd-after-deny',
      title: 'GA4 gcd signal after Deny All should indicate denied',
      status: grantedAfterDeny ? 'fail' : 'pass',
      detail: grantedAfterDeny
        ? 'GA4 hits after Deny All carried a gcd signal that heuristically looks granted. Inspect your Consent Mode update call.'
        : gaAfter.length === 0
          ? 'No GA4 hits observed after Deny All.'
          : 'GA4 hits after Deny All did not carry a granted-looking gcd signal (cookieless / denied pings are expected).',
    });
  }

  if (scenario === 'fresh-visit') {
    // Extra: check inferred dataLayer consent state
    const inferred = (r.storageBefore as StorageSnapshot | undefined)
      ?.inferredConsentFromDataLayer;
    const adInferred = inferred?.['ad_storage'];
    checks.push({
      id: 'ad-storage-default-denied',
      title: 'Consent Mode default for ad_storage should be denied',
      status:
        adInferred === undefined
          ? 'warn'
          : adInferred === 'denied'
            ? 'pass'
            : 'fail',
      detail:
        adInferred === undefined
          ? 'Could not infer ad_storage default from the dataLayer. Either Consent Mode defaults are not pushed to dataLayer, or the CMP sets them directly via gtag (which we cannot observe internally).'
          : `Inferred ad_storage default: ${adInferred}.`,
    });
  }

  // --- Always: did analytics run at all?
  checks.push({
    id: 'analytics-present',
    title: 'Google Analytics appears to be installed',
    status: anyGaHits ? 'pass' : 'warn',
    detail: anyGaHits
      ? 'GA4 or UA hits observed in this run.'
      : 'No GA4 or UA hits observed. If analytics is expected on this page, confirm the tag is installed and firing.',
  });

  return checks;
}
