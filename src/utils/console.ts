import type { Page } from 'playwright';
import type { ConsoleLogRecord } from '../types.js';

/**
 * Captures console messages and page errors. We filter to "interesting"
 * messages in the analyzer, not here — it's cheaper to keep raw log.
 */
export function createConsoleRecorder(page: Page, startedAtMs: number) {
  const records: ConsoleLogRecord[] = [];
  let beforeInteraction = true;

  const onConsole = (msg: { type: () => string; text: () => string }) => {
    records.push({
      type: msg.type(),
      text: msg.text(),
      tMs: Date.now() - startedAtMs,
      beforeInteraction,
    });
  };

  const onPageError = (err: Error) => {
    records.push({
      type: 'pageerror',
      text: `${err.name}: ${err.message}`,
      tMs: Date.now() - startedAtMs,
      beforeInteraction,
    });
  };

  page.on('console', onConsole);
  page.on('pageerror', onPageError);

  return {
    get all(): ConsoleLogRecord[] {
      return records.slice();
    },
    markInteractionComplete(): void {
      beforeInteraction = false;
    },
    stop(): void {
      page.off('console', onConsole);
      page.off('pageerror', onPageError);
    },
  };
}

/** A light filter useful in reporting. */
export function consentRelevantLogs(logs: ConsoleLogRecord[]): ConsoleLogRecord[] {
  const rx = /(consent|gtag|gtm|cmp|cookiebot|onetrust|quantcast|iubenda|tcf|ad_storage|analytics_storage)/i;
  return logs.filter((l) => rx.test(l.text));
}
