# Consent Mode Audit

A local-first, open-source tool that audits how a website implements **Google Consent Mode**, with a particular focus on **Google Ads readiness for the June 15, 2026 change** where Google Ads will rely on Consent Mode `ad_storage` (instead of Google Signals) for advertising data control.

The tool drives a real browser via Playwright, runs a set of consent scenarios against your site, and produces a clear pass/fail report (JSON, Markdown, and a self-contained HTML page). It is designed for analysts, implementation consultants, and engineers who need a repeatable QA check before shipping.

> This is a QA assistant, not a legal compliance certifier. See [Limitations](#limitations).

---

## What it checks

For each scenario it runs (fresh visit, Accept All, Deny All), the auditor captures:

- Whether a consent banner is detected
- Cookies set **before** and **after** interaction (with categorization for GA4, Google Ads, other Google, first-party, third-party)
- Presence of `_ga`, `_ga_*`, `_gcl_au`, and related cookies
- Network requests to GA4, GTM, Google Ads, DoubleClick, and AdSense, tagged by whether they fired **before** or **after** the user interacted
- Relevant console and page errors
- `localStorage`, `sessionStorage`, and `dataLayer` state
- Inferred Consent Mode defaults (best-effort, from `dataLayer` and GA4 `gcd` URL parameters)

It then runs logic checks such as:

- `ad_storage` should **not** appear effectively granted before the user interacts
- Ads-related tracking should **not** fully fire before consent
- Ads-related behavior **should** begin after Accept All
- Deny All should **suppress** ads-related behavior and cookies

Each check is marked pass / fail / warn / skipped with a human-readable detail.

---

## Quick start

```bash
# 1. Install
npm install

# 2. Install the Playwright browser (one time)
npx playwright install chromium

# 3. Smoke-test the auditor against the generic example config.
#    This is CMP-agnostic — the tool auto-detects OneTrust, Cookiebot,
#    Usercentrics, Didomi, Quantcast, and falls back to multi-language
#    button-text matching if it can't identify a known CMP.
npm run audit -- --config examples/example-site.config.json

# 4. (Optional) Run the Usercentrics-on-a-German-site demo to see
#    auto-detection in action against a real CMP.
npm run audit -- --config examples/demo.usercentrics.config.json

# 5. Or point the auditor at any URL directly, no config file needed.
npm run audit -- --url https://your-site.example
```

Reports are written to `./output/run-<timestamp>-<site>/`:

```
output/run-2026-04-21T.../
├── report.json
├── report.md
├── report.html
├── fresh-visit.png
├── accept-all.png
└── deny-all.png
```

Open `report.html` in a browser for the nicest view.

---

## CLI options

```
consent-audit --config <file.json>
consent-audit --url <url> [--scenarios fresh-visit,accept-all,deny-all]

  -c, --config <file>    Site config JSON (see examples/)
  -u, --url <url>        Audit a URL directly using defaults only
  -s, --scenarios <list> Comma-separated scenario names
                         fresh-visit, accept-all, deny-all,
                         statistics-only, marketing-only (placeholders)
      --headful          Show the browser (useful for debugging)
  -o, --output <dir>     Output root (default: ./output)
  -h, --help             Show help
```

Exit codes:

- `0` — all checks passed or warned
- `2` — at least one check failed
- `1` — audit itself errored out

---

## Site config

A config file is a plain JSON document. For most sites the minimal example is enough because the auditor auto-detects common CMPs and falls back to multi-language button-text matching. Start from `examples/example-site.config.json`:

```json
{
  "name": "My Site",
  "url": "https://www.mysite.com",
  "scenarios": ["fresh-visit", "accept-all", "deny-all"],
  "bannerTimeoutMs": 10000,
  "postInteractionWaitMs": 5000,
  "headless": true,
  "bannerSelectors": {}
}
```

If auto-detection misses a heavily customized banner, tighten it with explicit selectors. All fields under `bannerSelectors` are optional and can be mixed and matched:

```json
{
  "bannerSelectors": {
    "container": "#my-cmp-banner",
    "acceptAll": "#my-accept-all-btn",
    "denyAll": "#my-deny-all-btn",
    "acceptAllText": ["Accept All"],
    "denyAllText": ["Reject All", "Only necessary"]
  }
}
```

User-supplied selectors are tried first; profile selectors and text fallback run after if needed. The JSON report shows exactly which strategy matched.

### CMP auto-detection (no config required)

The tool ships with a `cmp-detector` module that recognizes common CMPs out of the box. If your config does not provide a `container` selector — or if the one you provide does not match — the auditor automatically probes for:

- **OneTrust** — `#onetrust-banner-sdk`, accept `#onetrust-accept-btn-handler`, deny `#onetrust-reject-all-handler`
- **Cookiebot** — `#CybotCookiebotDialog`, accept `#CybotCookiebotDialogBodyLevelButtonLevelOptinAllowAll`, deny `#CybotCookiebotDialogBodyButtonDecline`
- **Usercentrics** — `#usercentrics-root` / `<usercentrics-root>` / `#uc-main-banner` / `[data-testid="uc-default-banner"]`, accept `[data-testid="uc-accept-all-button"]` / `#uc-btn-accept-banner`, deny `[data-testid="uc-deny-all-button"]` / `#uc-btn-deny-banner` (shadow-DOM friendly)
- **Didomi** — `#didomi-host`, accept `#didomi-notice-agree-button`, deny `#didomi-notice-disagree-button`
- **Quantcast Choice** — `.qc-cmp2-container`, accept `button[mode="primary"]`, deny `button[mode="secondary"]`

As a final fallback the auditor matches button text in **English, German, French, Spanish, Italian, and Dutch** (for example `Alles akzeptieren` / `Verweigern` / `Tout accepter`).

The report always surfaces three pieces of information per scenario so you can trust the result:

1. Which CMP was identified (or "Unknown")
2. Whether the banner was found, and via which strategy (`user-selector`, `cmp-detector`, `text`, or `none`)
3. Which selector or text token actually clicked the button

Adding a new CMP is a one-file change: append a new entry to `CMP_PROFILES` in `src/utils/cmp-detector.ts`. No other file needs to be touched.

---

## Project structure

```
consent-mode-audit/
├── README.md
├── package.json
├── tsconfig.json
├── examples/
│   ├── example-site.config.json        # generic default — start here
│   └── demo.usercentrics.config.json   # optional CMP-specific demo
├── output/                     # generated; one subfolder per run
└── src/
    ├── cli.ts                  # CLI entry point
    ├── index.ts                # runAudit() orchestrator
    ├── types.ts                # shared types
    ├── config/
    │   └── default.config.ts   # defaults + resolveConfig()
    ├── scenarios/
    │   ├── run-scenario.ts     # core scenario engine
    │   └── index.ts
    ├── utils/
    │   ├── browser.ts          # Playwright context / lifecycle
    │   ├── cookies.ts          # capture + classify cookies
    │   ├── storage.ts          # localStorage / sessionStorage / dataLayer
    │   ├── network.ts          # request recorder + vendor classifier
    │   ├── console.ts          # console + pageerror recorder
    │   ├── cmp-detector.ts     # CMP profiles + multi-language text fallbacks
    │   ├── consent.ts          # 3-tier banner detection + click helpers
    │   └── analyzer.ts         # pass/fail logic (all checks live here)
    └── reporting/
        ├── json-reporter.ts
        ├── markdown-reporter.ts
        ├── html-reporter.ts
        └── index.ts
```

---

## How the core checks work

### `ad_storage` must not appear effectively granted pre-consent

GA4 hits carry a `gcd` query parameter encoding Consent Mode signals. The Google spec for `gcd` is not fully published, but granted-looking letters (`r`, `t`, `v`, `h`, `u`) show up consistently when `ad_storage` / `analytics_storage` are granted. We flag any pre-interaction GA4 hit whose `gcd` looks granted. This is heuristic — combine with `dataLayer` inspection for stronger signal.

### Ads traffic before consent

We track requests to `googleadservices.com`, `doubleclick.net`, `googlesyndication.com`, and `google.com/pagead/*`. Any such request observed **before** the banner is interacted with is surfaced as a failure. On and after June 15, 2026, these requests firing without granted `ad_storage` is exactly the misconfiguration you want to catch.

### Deny All suppression

After Deny All, we expect:

- Zero ads-related requests
- Zero Google Ads cookies (`_gcl_au`, etc.)
- GA4 requests, if any, to carry a **denied**-looking `gcd` (cookieless pings)

Any deviation fails the check.

---

## Limitations

This project is deliberately small and honest about what it can see.

- It is **not** a legal compliance tool. It does not evaluate IAB TCF signatures, GPC headers, or regional regulatory nuance. Use a qualified DPO / legal review for compliance sign-off.
- It **does not** read Google's internal consent state. Nothing we ship calls private gtag APIs, reads encrypted internal storage, or inspects Google Tag Manager Preview. We infer from observable browser behavior only.
- The `gcd` decoding is heuristic. Google has not published a complete spec. We favor false warnings over false passes, but you should corroborate suspicious findings with Chrome DevTools / Tag Assistant.
- Selectors for consent banners vary wildly by CMP and by site. Expect to tune `bannerSelectors` per target.
- We run a single Chromium browser in a clean context. We don't currently emulate geo / IP region. Sites that vary their banner by region will need additional config (locale, timezone, and ideally a regional proxy).
- We don't exercise all custom category combinations. `statistics-only` and `marketing-only` are placeholders; implementing them generically is unreliable because CMPs model granular controls differently.
- Reporting focuses on Google Ads + GA4. Other ad networks (Meta, TikTok, LinkedIn, etc.) are not specifically classified.

---

## Future enhancements

- **More CMPs out of the box**: ship a library of `bannerSelectors` presets (OneTrust, Cookiebot, Usercentrics, Quantcast, Didomi, TrustArc, Iubenda) and auto-detect which is in use.
- **IAB TCF 2.2 inspection**: parse `__tcfapi` / `__tcfapiLocator` responses to cross-check vendor consent with Consent Mode.
- **`gtag('consent', 'default'|'update', …)` interception**: inject a shim before page scripts load to record every `gtag` consent call with a full timeline.
- **Server-side tag detection**: flag when GA4 / Ads hits are going to a first-party server-side GTM endpoint so the report distinguishes SGTM from direct hits.
- **Regional emulation**: per-scenario override of locale / timezone / geolocation, plus optional HTTP proxy support for region-gated banners.
- **Parallel scenario runs**: currently sequential for readability; could be made concurrent with throttling.
- **CI mode**: GitHub Actions example, non-zero exit on failures by category, and a JUnit/JSON summary artifact.
- **Diffing between runs**: snapshot last known-good output and surface regressions.
- **Support more ad vendors**: classify Meta (`connect.facebook.net`), TikTok (`analytics.tiktok.com`), LinkedIn (`px.ads.linkedin.com`), Microsoft (`clarity.ms`, `bat.bing.com`), etc.

---

## Development

```bash
npm install
npx playwright install chromium
npm run audit -- --config examples/example-site.config.json
npm run build    # type-check + emit JS to dist/
```

The project targets Node 18.17+ and runs TypeScript directly via `tsx` for development. `npm run build` emits ESM JS to `dist/` if you want a precompiled distribution.

---

## License

MIT.
