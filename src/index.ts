import fs from 'node:fs/promises';
import path from 'node:path';
import type { AuditReport, ScenarioResult, SiteConfig } from './types.js';
import { resolveConfig } from './config/default.config.js';
import { ensureDir, runScenario } from './scenarios/index.js';
import { writeAllReports } from './reporting/index.js';

export interface AuditOptions {
  config: SiteConfig;
  /** Where to write output files. Defaults to ./output/run-<timestamp>. */
  outputRoot?: string;
}

export async function runAudit(opts: AuditOptions): Promise<AuditReport> {
  const site = resolveConfig(opts.config);
  const runId = makeRunId(site.name);
  const outputRoot = opts.outputRoot ?? path.resolve(process.cwd(), 'output');
  const outputDir = path.join(outputRoot, runId);
  await ensureDir(outputDir);

  const startedAt = new Date();
  const scenarios: ScenarioResult[] = [];

  for (const scenario of site.scenarios) {
    log(`▶ Running scenario: ${scenario}`);
    try {
      const res = await runScenario({ scenario, config: site, outputDir });
      scenarios.push(res);
      const failed = res.checks.filter((c) => c.status === 'fail').length;
      const warned = res.checks.filter((c) => c.status === 'warn').length;
      const interactionNote = res.interactionMatchedBy
        ? ` via ${res.interactionMatchedBy}`
        : '';
      log(
        `  ${scenario}: CMP=${res.cmp.cmpName}, banner=${res.bannerDetected ? 'yes' : 'no'} (${res.bannerMatchedVia})${interactionNote}`,
      );
      log(
        `  ${scenario}: ${res.checks.length} checks (${failed} failed, ${warned} warned)`,
      );
    } catch (err) {
      log(`  ✗ ${scenario} failed: ${(err as Error).message}`);
    }
  }

  const summary = scenarios.reduce(
    (acc, s) => {
      for (const c of s.checks) {
        if (c.status === 'pass') acc.passed++;
        else if (c.status === 'fail') acc.failed++;
        else if (c.status === 'warn') acc.warnings++;
        else acc.skipped++;
      }
      return acc;
    },
    { passed: 0, failed: 0, warnings: 0, skipped: 0 },
  );

  const report: AuditReport = {
    site,
    runId,
    outputDir,
    startedAt: startedAt.toISOString(),
    finishedAt: new Date().toISOString(),
    scenarios,
    summary,
  };

  const paths = await writeAllReports(report);
  log('');
  log(`✔ Audit complete. Reports:`);
  log(`  JSON:     ${paths.json}`);
  log(`  Markdown: ${paths.md}`);
  log(`  HTML:     ${paths.html}`);

  return report;
}

export async function loadConfigFile(file: string): Promise<SiteConfig> {
  const abs = path.resolve(process.cwd(), file);
  const raw = await fs.readFile(abs, 'utf8');
  const parsed = JSON.parse(raw) as SiteConfig;
  if (!parsed.url) {
    throw new Error(`Config at ${abs} is missing required field "url"`);
  }
  if (!parsed.name) parsed.name = new URL(parsed.url).hostname;
  return parsed;
}

function makeRunId(siteName: string): string {
  const safe = siteName.replace(/[^a-z0-9]+/gi, '-').toLowerCase();
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  return `run-${stamp}-${safe}`;
}

function log(msg: string): void {
  // One central log helper so CLI consumers can capture / redirect if needed.
  // eslint-disable-next-line no-console
  console.log(msg);
}
