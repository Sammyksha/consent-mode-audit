import type { BrowserContext } from 'playwright';
import type { CookieCategory, CookieRecord } from '../types.js';

/**
 * Best-effort cookie categorization. The goal is to flag the ones that
 * matter for Google Ads + GA4 audits, not to be an exhaustive cookie scanner.
 */
const GA_COOKIES = new Set(['_ga', '_gid', '_gat']);
const GA_PREFIXES = ['_ga_']; // GA4 client-side cookies
const ADS_COOKIES = new Set([
  '_gcl_au', // Google Ads conversion linker
  '_gcl_aw',
  '_gcl_dc',
  '_gcl_gb',
  '_gcl_gf',
  '_gcl_ha',
  'FPGCLAW',
  'FPGCLDC',
  'FPGCLGB',
]);
const GOOGLE_OTHER_DOMAINS = [
  '.google.com',
  '.doubleclick.net',
  '.googleadservices.com',
  '.googlesyndication.com',
];

export function classifyCookie(
  name: string,
  domain: string,
  pageHost: string,
): CookieCategory {
  if (GA_COOKIES.has(name) || GA_PREFIXES.some((p) => name.startsWith(p))) {
    return 'google-analytics';
  }
  if (ADS_COOKIES.has(name)) return 'google-ads';
  if (GOOGLE_OTHER_DOMAINS.some((d) => domain.endsWith(d))) return 'google-other';
  if (domain === pageHost || domain === `.${pageHost}`) return 'first-party';
  return 'third-party';
}

export async function captureCookies(
  context: BrowserContext,
  pageHost: string,
): Promise<CookieRecord[]> {
  const raw = await context.cookies();
  return raw.map((c) => ({
    name: c.name,
    value: c.value,
    domain: c.domain,
    path: c.path,
    expires: c.expires,
    httpOnly: c.httpOnly,
    secure: c.secure,
    sameSite: c.sameSite,
    category: classifyCookie(c.name, c.domain, pageHost),
  }));
}

export function hasCookie(cookies: CookieRecord[], name: string): boolean {
  return cookies.some((c) => c.name === name || c.name.startsWith(name));
}

export function countByCategory(
  cookies: CookieRecord[],
): Record<CookieCategory, number> {
  const out: Record<CookieCategory, number> = {
    'google-analytics': 0,
    'google-ads': 0,
    'google-other': 0,
    'third-party': 0,
    'first-party': 0,
    unknown: 0,
  };
  for (const c of cookies) out[c.category] = (out[c.category] ?? 0) + 1;
  return out;
}
