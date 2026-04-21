import { chromium, type Browser, type BrowserContext, type Page } from 'playwright';
import type { SiteConfig } from '../types.js';

/**
 * Launches a fresh Chromium browser per scenario. We deliberately use a
 * brand-new context with no stored state so every scenario sees a
 * "first-visit" user.
 */
export async function launchFreshContext(
  config: SiteConfig,
): Promise<{ browser: Browser; context: BrowserContext; page: Page }> {
  const browser = await chromium.launch({
    headless: config.headless ?? true,
    args: [
      // Keep Chromium reasonably quiet and deterministic for audits.
      '--disable-blink-features=AutomationControlled',
    ],
  });

  const context = await browser.newContext({
    userAgent: config.userAgent,
    viewport: config.viewport ?? { width: 1366, height: 820 },
    locale: config.locale,
    timezoneId: config.timezoneId,
    // Start with a clean slate.
    storageState: undefined,
    acceptDownloads: false,
    bypassCSP: false,
  });

  const page = await context.newPage();
  return { browser, context, page };
}

export async function closeContext(
  browser: Browser,
  context: BrowserContext,
): Promise<void> {
  try {
    await context.close();
  } catch {
    /* ignore */
  }
  try {
    await browser.close();
  } catch {
    /* ignore */
  }
}

/**
 * Small helper used between "before interaction" and "after interaction".
 */
export async function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
