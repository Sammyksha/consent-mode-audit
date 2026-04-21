#!/usr/bin/env node
import { loadConfigFile, runAudit } from './index.js';
import type { ScenarioName, SiteConfig } from './types.js';

interface ParsedArgs {
  configFile?: string;
  url?: string;
  scenarios?: ScenarioName[];
  headful?: boolean;
  outputRoot?: string;
  help?: boolean;
}

function parseArgs(argv: string[]): ParsedArgs {
  const out: ParsedArgs = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const next = argv[i + 1];
    switch (a) {
      case '--config':
      case '-c':
        out.configFile = next;
        i++;
        break;
      case '--url':
      case '-u':
        out.url = next;
        i++;
        break;
      case '--scenarios':
      case '-s':
        out.scenarios = (next ?? '')
          .split(',')
          .map((x) => x.trim())
          .filter(Boolean) as ScenarioName[];
        i++;
        break;
      case '--headful':
        out.headful = true;
        break;
      case '--output':
      case '-o':
        out.outputRoot = next;
        i++;
        break;
      case '--help':
      case '-h':
        out.help = true;
        break;
    }
  }
  return out;
}

function printHelp(): void {
  const msg = `
Consent Mode Audit — local Google Consent Mode checker

USAGE
  consent-audit --config <file.json>
  consent-audit --url https://example.com [--scenarios fresh-visit,accept-all,deny-all]

OPTIONS
  -c, --config <file>    Path to a site config JSON file (see examples/)
  -u, --url <url>        Audit a URL directly with defaults (no per-site selectors)
  -s, --scenarios <list> Comma-separated scenario names to run
                         (fresh-visit, accept-all, deny-all, statistics-only, marketing-only)
      --headful          Show the browser while running (useful for debugging)
  -o, --output <dir>     Output root directory (default: ./output)
  -h, --help             Show this help

EXAMPLES
  # Generic default — auto-detects OneTrust, Cookiebot, Usercentrics, Didomi, Quantcast
  npm run audit -- --config examples/example-site.config.json

  # Optional CMP-specific demo (Usercentrics on a German site)
  npm run audit -- --config examples/demo.usercentrics.config.json

  # No config file — point at any URL directly
  npm run audit -- --url https://example.com --scenarios fresh-visit,accept-all
`;
  // eslint-disable-next-line no-console
  console.log(msg.trim());
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  if (args.help || (!args.configFile && !args.url)) {
    printHelp();
    if (!args.help) process.exitCode = 1;
    return;
  }

  let config: SiteConfig;
  if (args.configFile) {
    config = await loadConfigFile(args.configFile);
  } else {
    config = {
      name: new URL(args.url!).hostname,
      url: args.url!,
      scenarios: [],
      bannerSelectors: {},
    };
  }

  if (args.scenarios && args.scenarios.length > 0) {
    config.scenarios = args.scenarios;
  }
  if (!config.scenarios || config.scenarios.length === 0) {
    config.scenarios = ['fresh-visit', 'accept-all', 'deny-all'];
  }
  if (args.headful) config.headless = false;

  const report = await runAudit({ config, outputRoot: args.outputRoot });

  const hasFailures = report.summary.failed > 0;
  process.exitCode = hasFailures ? 2 : 0;
}

main().catch((err) => {
  // eslint-disable-next-line no-console
  console.error('✗ Audit failed:', err);
  process.exitCode = 1;
});
