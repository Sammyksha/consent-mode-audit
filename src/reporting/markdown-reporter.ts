import fs from 'node:fs/promises';
import path from 'node:path';
import type {
  AuditReport,
  CheckResult,
  CookieRecord,
  NetworkRequestRecord,
  ScenarioResult,
} from '../types.js';
import { countByCategory } from '../utils/cookies.js';

const STATUS_ICON: Record<CheckResult['status'], string> = {
  pass: '[PASS]',
  fail: '[FAIL]',
  warn: '[WARN]',
  skipped: '[SKIP]',
};

export async function writeMarkdownReport(report: AuditReport): Promise<string> {
  const file = path.join(report.outputDir, 'report.md');
  await fs.writeFile(file, renderMarkdown(report), 'utf8');
  return file;
}

export function renderMarkdown(report: AuditReport): string {
  const lines: string[] = [];
  lines.push(`# Consent Mode Audit — ${report.site.name}`);
  lines.push('');
  lines.push(`- **URL:** ${report.site.url}`);
  lines.push(`- **Started:** ${report.startedAt}`);
  lines.push(`- **Finished:** ${report.finishedAt}`);
  lines.push(`- **Run ID:** ${report.runId}`);
  lines.push('');
  lines.push(
    `**Summary:** ${report.summary.passed} passed, ${report.summary.failed} failed, ${report.summary.warnings} warnings, ${report.summary.skipped} skipped.`,
  );
  lines.push('');

  for (const s of report.scenarios) {
    lines.push(renderScenario(s));
    lines.push('');
  }

  lines.push('---');
  lines.push('');
  lines.push(
    '_Limitations:_ This report observes browser behavior only. It infers Consent Mode state from the dataLayer and from network parameters such as `gcd`, and does not read Google\'s internal consent state directly. Treat results as QA signals, not a legal compliance determination.',
  );
  return lines.join('\n');
}

function renderScenario(s: ScenarioResult): string {
  const lines: string[] = [];
  lines.push(`## Scenario: ${s.scenario}`);
  lines.push('');
  lines.push(`- CMP detected: **${s.cmp.cmpName}**${s.cmp.matchedDetector ? ` (matched \`${s.cmp.matchedDetector}\`)` : ''}`);
  lines.push(
    `- Banner detected: **${s.bannerDetected ? 'yes' : 'no'}** — matched via \`${s.bannerMatchedVia}\`${
      s.bannerMatchedSelector ? `: \`${s.bannerMatchedSelector}\`` : ''
    }`,
  );
  lines.push(
    `- Interaction performed: **${s.interactionPerformed ? 'yes' : 'no'}**${
      s.interactionMatchedBy ? ` (via \`${s.interactionMatchedBy}\`)` : ''
    }${s.interactionError ? ` (note: ${s.interactionError})` : ''}`,
  );
  lines.push(`- Duration: ${s.durationMs} ms`);
  if (s.screenshotPath) {
    lines.push(`- Screenshot: \`${path.basename(s.screenshotPath)}\``);
  }
  lines.push('');

  lines.push('### Checks');
  lines.push('');
  for (const c of s.checks) {
    lines.push(`- ${STATUS_ICON[c.status]} **${c.title}** — ${c.detail}`);
  }
  lines.push('');

  lines.push('### Cookies');
  lines.push('');
  lines.push(`Before interaction: ${summarizeCookies(s.cookiesBefore)}`);
  lines.push('');
  lines.push(`After interaction: ${summarizeCookies(s.cookiesAfter)}`);
  lines.push('');

  const googleCookies = s.cookiesAfter.filter((c) =>
    ['google-analytics', 'google-ads', 'google-other'].includes(c.category),
  );
  if (googleCookies.length > 0) {
    lines.push('Google-related cookies after interaction:');
    lines.push('');
    lines.push('| Name | Category | Domain | Expires |');
    lines.push('| --- | --- | --- | --- |');
    for (const c of googleCookies) {
      lines.push(`| \`${c.name}\` | ${c.category} | ${c.domain} | ${formatExpires(c.expires)} |`);
    }
    lines.push('');
  }

  lines.push('### Network (interesting requests)');
  lines.push('');
  const requests = s.networkRequests;
  if (requests.length === 0) {
    lines.push('_No interesting requests observed._');
  } else {
    lines.push('| t (ms) | Phase | Vendor | Method | URL |');
    lines.push('| --- | --- | --- | --- | --- |');
    for (const n of requests.slice(0, 60)) {
      lines.push(
        `| ${n.tMs} | ${n.beforeInteraction ? 'before' : 'after'} | ${n.vendor} | ${n.method} | ${truncate(n.url, 120)} |`,
      );
    }
    if (requests.length > 60) lines.push(`| ... | | | | (${requests.length - 60} more) |`);
  }
  lines.push('');

  const consentLogs = s.consoleLogs.filter((l) =>
    /(consent|gtag|gtm|cmp|cookiebot|onetrust|tcf|ad_storage|analytics_storage)/i.test(l.text),
  );
  if (consentLogs.length > 0) {
    lines.push('### Relevant console logs');
    lines.push('');
    for (const l of consentLogs.slice(0, 25)) {
      lines.push(`- [${l.type}] (t=${l.tMs}ms) ${truncate(l.text, 240)}`);
    }
    lines.push('');
  }

  const inferred = s.storageAfter.inferredConsentFromDataLayer;
  if (inferred) {
    lines.push('### Inferred Consent Mode state from dataLayer');
    lines.push('');
    for (const [k, v] of Object.entries(inferred)) {
      lines.push(`- \`${k}\`: **${v}**`);
    }
    lines.push('');
  }

  return lines.join('\n');
}

function summarizeCookies(cookies: CookieRecord[]): string {
  if (cookies.length === 0) return 'none';
  const by = countByCategory(cookies);
  const parts = Object.entries(by)
    .filter(([, v]) => v > 0)
    .map(([k, v]) => `${k}: ${v}`);
  return `${cookies.length} total (${parts.join(', ')})`;
}

function truncate(s: string, n: number): string {
  return s.length > n ? s.slice(0, n - 1) + '…' : s;
}

function formatExpires(ts: number): string {
  if (!ts || ts < 0) return 'session';
  try {
    return new Date(ts * 1000).toISOString().slice(0, 10);
  } catch {
    return 'unknown';
  }
}

// Export a helper for the HTML reporter.
export { countByCategory };
export type { NetworkRequestRecord };
