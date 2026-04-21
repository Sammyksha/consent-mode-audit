import path from 'node:path';
import fs from 'node:fs/promises';
import type {
  BannerMatchVia,
  CmpDetection,
  ScenarioName,
  ScenarioResult,
  SiteConfig,
} from '../types.js';
import { launchFreshContext, closeContext, sleep } from '../utils/browser.js';
import { captureCookies } from '../utils/cookies.js';
import { captureStorage } from '../utils/storage.js';
import { createNetworkRecorder } from '../utils/network.js';
import { createConsoleRecorder } from '../utils/console.js';
import {
  clickConsent,
  detectBanner,
  type InteractionKind,
} from '../utils/consent.js';
import { runChecks } from '../utils/analyzer.js';

export interface ScenarioContext {
  scenario: ScenarioName;
  config: SiteConfig;
  outputDir: string;
}

/**
 * Core scenario engine. The scenario name decides which (if any) banner
 * interaction to perform. Returns a ScenarioResult ready for reporting.
 */
export async function runScenario(ctx: ScenarioContext): Promise<ScenarioResult> {
  const { scenario, config, outputDir } = ctx;
  const startedAt = new Date();
  const startedAtMs = Date.now();

  const { browser, context, page } = await launchFreshContext(config);
  const url = config.url;
  const host = new URL(url).hostname;

  const network = createNetworkRecorder(page, startedAtMs);
  const consoleRec = createConsoleRecorder(page, startedAtMs);

  page.setDefaultNavigationTimeout(30_000);

  let interactionPerformed = false;
  let interactionError: string | undefined;
  let interactionMatchedBy: string | undefined;
  let bannerDetected = false;
  let bannerMatchedVia: BannerMatchVia = 'none';
  let bannerMatchedSelector: string | null = null;
  let cmp: CmpDetection = {
    cmpId: null,
    cmpName: 'Unknown',
    matchedDetector: null,
    bannerVisible: false,
  };
  let storageBefore = {
    localStorage: {},
    sessionStorage: {},
    dataLayer: [] as unknown[],
  };
  let storageAfter = storageBefore;
  let cookiesBefore: Awaited<ReturnType<typeof captureCookies>> = [];
  let cookiesAfter: Awaited<ReturnType<typeof captureCookies>> = [];
  let screenshotPath: string | undefined;

  try {
    await page.goto(url, { waitUntil: config.navigationWaitUntil ?? 'load' });

    // Wait a beat so Consent Mode defaults + initial tags have a chance to run.
    await sleep(Math.min(3_000, config.postInteractionWaitMs ?? 3_000));

    // Snapshot "before interaction" state.
    cookiesBefore = await captureCookies(context, host);
    storageBefore = await captureStorage(page);

    // Banner detection — three-tier strategy with CMP auto-identification.
    const detection = await detectBanner(
      page,
      config.bannerSelectors,
      config.bannerTimeoutMs ?? 8_000,
    );
    bannerDetected = detection.detected;
    bannerMatchedVia = detection.matchedVia;
    bannerMatchedSelector = detection.matchedSelector;
    cmp = detection.cmp;

    const interaction = interactionForScenario(scenario);
    if (interaction) {
      const result = await clickConsent(page, config.bannerSelectors, interaction, cmp);
      interactionPerformed = result.clicked;
      interactionError = result.error;
      interactionMatchedBy = result.matchedBy;
    }

    // Mark boundary for "before" vs "after" on our recorders.
    network.markInteractionComplete();
    consoleRec.markInteractionComplete();

    // Give the page time to react to the consent update.
    await sleep(config.postInteractionWaitMs ?? 4_000);

    cookiesAfter = await captureCookies(context, host);
    storageAfter = await captureStorage(page);

    screenshotPath = path.join(outputDir, `${scenario}.png`);
    try {
      await page.screenshot({ path: screenshotPath, fullPage: false });
    } catch {
      screenshotPath = undefined;
    }
  } catch (err) {
    interactionError = (err as Error).message;
  } finally {
    network.stop();
    consoleRec.stop();
    await closeContext(browser, context);
  }

  const partial: Partial<ScenarioResult> = {
    scenario,
    bannerDetected,
    bannerMatchedVia,
    bannerMatchedSelector,
    cmp,
    interactionPerformed,
    interactionError,
    interactionMatchedBy,
    cookiesBefore,
    cookiesAfter,
    networkRequests: network.all,
    consoleLogs: consoleRec.all,
    storageBefore,
    storageAfter,
    screenshotPath,
  };

  const checks = runChecks(scenario, partial);

  return {
    scenario,
    startedAt: startedAt.toISOString(),
    durationMs: Date.now() - startedAtMs,
    bannerDetected,
    bannerMatchedVia,
    bannerMatchedSelector,
    cmp,
    interactionPerformed,
    interactionError,
    interactionMatchedBy,
    cookiesBefore,
    cookiesAfter,
    networkRequests: partial.networkRequests ?? [],
    consoleLogs: partial.consoleLogs ?? [],
    storageBefore,
    storageAfter,
    screenshotPath,
    checks,
  };
}

function interactionForScenario(s: ScenarioName): InteractionKind | null {
  switch (s) {
    case 'accept-all':
      return 'accept';
    case 'deny-all':
      return 'deny';
    case 'fresh-visit':
      return null;
    // Placeholders: wired into the CLI but not yet implemented because
    // CMPs expose custom-category controls in too many shapes to match
    // reliably without per-site config.
    case 'statistics-only':
    case 'marketing-only':
      return null;
    default:
      return null;
  }
}

// Small helper so callers don't need to import node:fs themselves.
export async function ensureDir(dir: string): Promise<void> {
  await fs.mkdir(dir, { recursive: true });
}
