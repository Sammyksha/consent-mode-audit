import type { Page } from 'playwright';
import type { StorageSnapshot } from '../types.js';

/**
 * Reads localStorage, sessionStorage, and window.dataLayer from the page.
 * We also try to infer the current consent state by walking dataLayer for
 * the most recent `['consent', 'default' | 'update', {...}]` command.
 *
 * This is observational only. We do NOT peek into Google's internal
 * consent state machine.
 */
export async function captureStorage(page: Page): Promise<StorageSnapshot> {
  try {
    return await page.evaluate(() => {
      const read = (store: Storage): Record<string, string> => {
        const out: Record<string, string> = {};
        for (let i = 0; i < store.length; i++) {
          const k = store.key(i);
          if (k == null) continue;
          try {
            out[k] = store.getItem(k) ?? '';
          } catch {
            out[k] = '<unreadable>';
          }
        }
        return out;
      };

      // Data layer may be any array-like; normalize to a plain array.
      const dl: unknown[] = Array.isArray((window as any).dataLayer)
        ? ((window as any).dataLayer as unknown[]).slice()
        : [];

      // Walk dataLayer for the latest gtag('consent', ...) call.
      // gtag pushes arguments objects that look like [{'0':'consent','1':'default'|'update','2':{...}}]
      let inferred: Record<string, string> | undefined;
      for (const entry of dl) {
        if (!entry || typeof entry !== 'object') continue;
        const e = entry as Record<string, unknown>;
        const isConsent =
          (e['0'] === 'consent' || (entry as any)[0] === 'consent') &&
          (e['1'] === 'default' || e['1'] === 'update' ||
            (entry as any)[1] === 'default' || (entry as any)[1] === 'update');
        if (!isConsent) continue;
        const payload = (e['2'] ?? (entry as any)[2]) as Record<string, string> | undefined;
        if (payload && typeof payload === 'object') {
          inferred = { ...(inferred ?? {}), ...payload };
        }
      }

      return {
        localStorage: read(window.localStorage),
        sessionStorage: read(window.sessionStorage),
        dataLayer: dl,
        inferredConsentFromDataLayer: inferred,
      };
    });
  } catch {
    return {
      localStorage: {},
      sessionStorage: {},
      dataLayer: [],
    };
  }
}
