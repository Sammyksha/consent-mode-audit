import fs from 'node:fs/promises';
import path from 'node:path';
import type {
  AuditReport,
  CheckResult,
  CookieRecord,
  ScenarioResult,
} from '../types.js';

const STATUS_CLASS: Record<CheckResult['status'], string> = {
  pass: 'status pass',
  fail: 'status fail',
  warn: 'status warn',
  skipped: 'status skip',
};

export async function writeHtmlReport(report: AuditReport): Promise<string> {
  const file = path.join(report.outputDir, 'report.html');
  await fs.writeFile(file, renderHtml(report), 'utf8');
  return file;
}

export function renderHtml(report: AuditReport): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>Consent Mode Audit — ${escapeHtml(report.site.name)}</title>
<style>
  :root { color-scheme: light dark; }
  body { font: 14px/1.5 -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; margin: 0; padding: 24px; max-width: 1100px; margin-inline: auto; }
  h1 { margin-top: 0; }
  h2 { border-bottom: 1px solid #ddd; padding-bottom: 6px; margin-top: 32px; }
  .meta { color: #666; font-size: 13px; }
  .summary { display: flex; gap: 12px; margin: 12px 0 24px; flex-wrap: wrap; }
  .chip { padding: 6px 10px; border-radius: 14px; font-weight: 600; }
  .chip.pass { background: #dcfce7; color: #166534; }
  .chip.fail { background: #fee2e2; color: #991b1b; }
  .chip.warn { background: #fef3c7; color: #92400e; }
  .chip.skip { background: #e5e7eb; color: #374151; }
  .scenario { border: 1px solid #e5e7eb; border-radius: 10px; padding: 16px; margin-bottom: 20px; }
  .checks { list-style: none; padding: 0; margin: 0; }
  .checks li { padding: 8px 0; border-bottom: 1px dashed #eee; display: flex; gap: 10px; align-items: baseline; }
  .checks li:last-child { border-bottom: none; }
  .status { display: inline-block; font-size: 11px; font-weight: 700; padding: 2px 6px; border-radius: 4px; letter-spacing: 0.02em; text-transform: uppercase; min-width: 54px; text-align: center; }
  .status.pass { background: #dcfce7; color: #166534; }
  .status.fail { background: #fee2e2; color: #991b1b; }
  .status.warn { background: #fef3c7; color: #92400e; }
  .status.skip { background: #e5e7eb; color: #374151; }
  table { border-collapse: collapse; width: 100%; margin-top: 8px; font-size: 12.5px; }
  th, td { border-bottom: 1px solid #eee; padding: 6px 8px; text-align: left; vertical-align: top; }
  th { background: #f9fafb; font-weight: 600; }
  code { background: #f3f4f6; padding: 1px 4px; border-radius: 3px; font-size: 12px; }
  details { margin-top: 12px; }
  details summary { cursor: pointer; font-weight: 600; }
  .screenshot { max-width: 100%; border: 1px solid #e5e7eb; border-radius: 6px; margin-top: 12px; }
  .url { word-break: break-all; }
  @media (prefers-color-scheme: dark) {
    body { background: #0b0f14; color: #e5e7eb; }
    h2 { border-color: #1f2937; }
    .scenario { border-color: #1f2937; }
    th { background: #111827; }
    td, th { border-color: #1f2937; }
    code { background: #111827; }
  }
</style>
</head>
<body>
  <h1>Consent Mode Audit — ${escapeHtml(report.site.name)}</h1>
  <div class="meta">
    <div><strong>URL:</strong> <span class="url">${escapeHtml(report.site.url)}</span></div>
    <div><strong>Run ID:</strong> ${escapeHtml(report.runId)}</div>
    <div><strong>Started:</strong> ${escapeHtml(report.startedAt)}</div>
    <div><strong>Finished:</strong> ${escapeHtml(report.finishedAt)}</div>
  </div>
  <div class="summary">
    <span class="chip pass">${report.summary.passed} passed</span>
    <span class="chip fail">${report.summary.failed} failed</span>
    <span class="chip warn">${report.summary.warnings} warnings</span>
    <span class="chip skip">${report.summary.skipped} skipped</span>
  </div>
  ${report.scenarios.map(renderScenarioHtml).join('\n')}
  <p class="meta" style="margin-top:32px">
    Limitations: this report observes browser behavior only. It infers Consent Mode state from the dataLayer and URL parameters such as <code>gcd</code>, and does not read Google's internal consent state directly. Treat results as QA signals, not a legal compliance determination.
  </p>
</body>
</html>`;
}

function renderScenarioHtml(s: ScenarioResult): string {
  const screenshot = s.screenshotPath
    ? `<img class="screenshot" src="${escapeHtml(path.basename(s.screenshotPath))}" alt="Screenshot of ${escapeHtml(s.scenario)}" />`
    : '';

  const checksHtml = s.checks
    .map(
      (c) =>
        `<li><span class="${STATUS_CLASS[c.status]}">${c.status}</span><div><strong>${escapeHtml(c.title)}</strong><br/><span class="meta">${escapeHtml(c.detail)}</span></div></li>`,
    )
    .join('');

  const cookiesAfter = s.cookiesAfter;
  const googleCookies = cookiesAfter.filter((c) =>
    ['google-analytics', 'google-ads', 'google-other'].includes(c.category),
  );

  const requestsHtml = s.networkRequests.length === 0
    ? '<p class="meta">No interesting requests observed.</p>'
    : `<table>
        <thead><tr><th>t (ms)</th><th>Phase</th><th>Vendor</th><th>Method</th><th>URL</th></tr></thead>
        <tbody>
          ${s.networkRequests
            .slice(0, 80)
            .map(
              (n) =>
                `<tr><td>${n.tMs}</td><td>${n.beforeInteraction ? 'before' : 'after'}</td><td>${escapeHtml(n.vendor)}</td><td>${escapeHtml(n.method)}</td><td class="url"><code>${escapeHtml(truncate(n.url, 140))}</code></td></tr>`,
            )
            .join('')}
        </tbody>
      </table>`;

  const cookiesHtml = googleCookies.length === 0
    ? '<p class="meta">No Google-related cookies after interaction.</p>'
    : `<table>
        <thead><tr><th>Name</th><th>Category</th><th>Domain</th><th>Expires</th></tr></thead>
        <tbody>${googleCookies
          .map(
            (c) =>
              `<tr><td><code>${escapeHtml(c.name)}</code></td><td>${escapeHtml(c.category)}</td><td>${escapeHtml(c.domain)}</td><td>${escapeHtml(formatExpires(c.expires))}</td></tr>`,
          )
          .join('')}</tbody>
      </table>`;

  const inferred = s.storageAfter.inferredConsentFromDataLayer;
  const inferredHtml = inferred
    ? `<details open><summary>Inferred Consent Mode state (from dataLayer)</summary>
        <table><tbody>${Object.entries(inferred)
          .map(([k, v]) => `<tr><td><code>${escapeHtml(k)}</code></td><td>${escapeHtml(v)}</td></tr>`)
          .join('')}</tbody></table>
       </details>`
    : '';

  const cmpLine = `CMP: <strong>${escapeHtml(s.cmp.cmpName)}</strong>${
    s.cmp.matchedDetector
      ? ` <code>${escapeHtml(s.cmp.matchedDetector)}</code>`
      : ''
  }`;
  const bannerLine = `Banner: <strong>${s.bannerDetected ? 'yes' : 'no'}</strong> · matched via <code>${escapeHtml(s.bannerMatchedVia)}</code>${
    s.bannerMatchedSelector ? ` → <code>${escapeHtml(s.bannerMatchedSelector)}</code>` : ''
  }`;
  const interactionLine = `Interaction: <strong>${s.interactionPerformed ? 'yes' : 'no'}</strong>${
    s.interactionMatchedBy ? ` · <code>${escapeHtml(s.interactionMatchedBy)}</code>` : ''
  }${s.interactionError ? ` · <em>${escapeHtml(s.interactionError)}</em>` : ''}`;

  return `
    <div class="scenario">
      <h2>${escapeHtml(s.scenario)}</h2>
      <div class="meta">
        ${cmpLine}<br/>
        ${bannerLine}<br/>
        ${interactionLine}<br/>
        Duration: ${s.durationMs} ms
      </div>
      <h3>Checks</h3>
      <ul class="checks">${checksHtml}</ul>
      <h3>Google-related cookies after interaction</h3>
      ${cookiesHtml}
      ${inferredHtml}
      <h3>Network (interesting requests)</h3>
      ${requestsHtml}
      ${screenshot}
    </div>
  `;
}

function escapeHtml(s: string): string {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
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

// Keep unused-var linters happy for the type import.
export type __CookieRef = CookieRecord;
