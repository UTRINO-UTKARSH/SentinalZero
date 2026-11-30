# SentinalZero: Project Overview

> **Early warning for fintech and crypto software supply chains.**
> SentinalZero tells a team that a package they depend on has been compromised or found vulnerable,
> often **before official vulnerability databases list it**, and tells them what it means in money for their app.

This document covers the idea, how the system works, its architecture, the security model and the key terms. The last section is a slide-by-slide outline for a presentation.

**Live deployment**
| Part | Host | URL |
|---|---|---|
| Frontend (dashboard) | Vercel | `https://sentinal-zero-tawny.vercel.app` |
| Backend (API) | Render | `https://sentinalzero-s71i.onrender.com` (token-protected; `/api/health` is public) |
| Code | GitHub | `UTRINO-UTKARSH/SentinalZero` |

---

## Contents
1. [The problem](#1-the-problem)
2. [The core idea](#2-the-core-idea)
3. [What the product does (features)](#3-what-the-product-does)
4. [How it works, step by step](#4-how-it-works-step-by-step)
5. [Architecture](#5-architecture)
6. [Data sources and APIs](#6-data-sources-and-apis)
7. [The detection engine](#7-the-detection-engine)
8. [The AI layer (Groq)](#8-the-ai-layer-groq)
9. [Fintech risk model](#9-fintech-risk-model)
10. [Security of SentinalZero itself](#10-security-of-sentinalzero-itself)
11. [Tech stack](#11-tech-stack)
12. [Deployment](#12-deployment)
13. [Testing and quality](#13-testing-and-quality)
14. [Demo flow](#14-demo-flow)
15. [Limitations and roadmap](#15-limitations-and-roadmap)
16. [Glossary](#16-glossary)
17. [PPT outline (slide by slide)](#17-ppt-outline-slide-by-slide)

---

## 1. The problem

Modern apps are mostly other people's code. A typical JavaScript app installs **hundreds to thousands** of open-source packages, most of them *indirect* (packages pulled in by your packages).

Attackers know this. Supply-chain attacks on npm and PyPI are now routine:

- **Hijacked maintainers.** An attacker steals a maintainer's login and publishes a malicious version of a popular package. Example: the **September 2025 npm hijack**, where `chalk`, `debug` and other widely used packages shipped code that rewrote crypto wallet addresses in the browser.
- **Moved tags.** In the 2025 **tj-actions/changed-files** attack, a GitHub Action's version tag was pointed at malicious code, leaking secrets from CI pipelines.
- **Typosquats.** Look-alike names (`lodahs` instead of `lodash`) catch developers who mistype a name.

**The timing gap is the real problem.** When a malicious version is published:
1. Developers notice odd behaviour and post on GitHub, X, Reddit and Hacker News: **minutes to hours**.
2. Security blogs and news pick it up: **hours**.
3. Official databases (OSV, GitHub Advisories, NVD) publish an advisory: **hours to days**.

Tools like Dependabot and `npm audit` only work from step 3. During the gap, teams keep installing the bad version.

**Why fintech and crypto care most:** a malicious package in a wallet, payments or trading app leads directly to stolen money. Regulators (PCI DSS, RBI, India's DPDP Act) also expect patching and breach reporting on fixed timelines.

---

## 2. The core idea

> **Listen where attacks are discussed first, verify with hard facts, and translate the result into money at risk.**

SentinalZero combines three kinds of evidence:

| Layer | Source | Speed | Trust |
|---|---|---|---|
| **Community chatter** | GitHub issues, X, Reddit, blogs, news, Hacker News (via Scrapingdog + HN API) | Fastest | Low, needs verification |
| **Registry signals** | npm / PyPI metadata: new publisher, new install script, missing provenance, removed version | Fast, often before any article | Medium–high, hard facts |
| **Official databases** | OSV.dev, GitHub Advisories, CISA KEV, EPSS | Slowest | Highest |

**Core design rule: "The AI suggests, the APIs confirm."**
An LLM reads the noisy news and extracts *claims* ("chalk 5.6.1 is compromised"). Every claim is then checked against the npm/PyPI registries and OSV. The model never decides on its own that something is vulnerable.

**Early warning** = a threat that is reported in the community, matches **your** package version, and is **not yet** in OSV. This is SentinalZero's main alert.

---

## 3. What the product does

The dashboard has three sections, plus a background service.

### 3.1 News & signals
- A live feed of security news about open-source packages from Google Search, Google News, X, Reddit, GitHub, blogs, Hacker News and GitHub Advisories.
- Every item gets a **confidence score**: source trust + relevance + recency + evidence, plus corroboration and the AI verdict. Items under 50% go to the bottom.
- **Smart search (AI):** ask a question like *"is our wallet library safe?"* and it becomes the right query for each source.
- **AI filter:** each story is labelled (compromised release, malware, vulnerability, exploit, typosquat, or not a threat) and linked to the packages it names.
- "Analyze source" scrapes a page and extracts package versions, CVE IDs and red flags.

### 3.2 Package test
- Upload a **lockfile** (npm, yarn, pnpm, poetry, Pipfile, uv, Cargo, go.mod), a manifest (`package.json`, `requirements.txt`, `pom.xml`) or a **GitHub Actions workflow**, or paste a list.
- **Smart paste (AI):** extract packages from messy text such as logs, a Dockerfile, a README or "we use React 18 and axios". Every name is verified on npm/PyPI.
- Tests **every installed package, including indirect ones**, against:
  - OSV.dev (known vulnerabilities and malware)
  - live registry signals
  - CVSS, EPSS and CISA KEV for prioritisation
- Each package gets a **priority (0–100)**, plus an **estimated money at risk** based on the app profile.
- **App risk profile:** what the app handles (wallet keys, payments, KYC data, trading, admin only) and how much value it moves.
- **Background watch:** the backend re-tests the packages on a schedule and pushes new findings to Discord or Slack.

### 3.4 CLI: targeted code fixes
The `sentinalzero fix` command runs inside a project. It finds the code that uses each vulnerable package (imports, calls through the imported name, and the functions the advisory names), and makes only the changes needed:
- **Dependency versions:** written without AI.
- **Affected lines of code:** changed with AI (`openai/gpt-oss-120b` with 4 fallback models).

Every edit is validated: it must stay inside the affected region, can't touch secrets, add imports or execution calls, and the file must still parse. You approve each change as a diff, and the original file is backed up. The Markdown report of what changed is uploaded to **Reports › Code fixes**. See [CLI.md](CLI.md).

### 3.3 Vulnerability reports
An analytics portal for the last package test (each view has its own link, e.g. `?tab=packages&pkg=…`):
- **Analytics:**
  - Headline figures: risk score, vulnerable packages, issues by severity, exploited now, fixable-by-upgrade %, money at risk.
  - **AI analysis (Groq):** risk level, headline, summary, a "do this first" action list and what an attacker could do. It is checked against the scan, and the AI never sets versions.
  - Charts: issues by severity, flaw types (CWE categories), riskiest packages, where the risk comes from (direct / indirect / dev, ecosystem, fix availability).
  - A **fix plan** table with the right command per ecosystem.
  - Export as a Markdown report or JSON.
- **Package analysis:** one card per vulnerable package.
  - **The safe version:** the lowest version that fixes every issue on its release line.
  - **How to fix it:** an npm command, an `overrides` snippet for indirect packages, a `pom.xml` change, `go get`, `cargo update`, or pinning a GitHub Action to a SHA.
  - **The flaws:** flaw types (CWE), with the **vulnerable code** (modules and functions, where the database names them) and the **patch** (fix commits).
  - **Every vulnerability**, with its affected range, the fix on your release line, CVSS, EPSS, KEV, money at risk and compliance tags.
- **Early warnings:** the AI scan of community news for your stack.
- **Official sources:** the latest GitHub-reviewed advisories.
- **Alert history:** an append-only, **tamper-evident** log of every alert, with a live integrity check.

---

## 4. How it works, step by step

### 4.1 Package test flow
```
User uploads package-lock.json
        │
        ▼
1. PARSE      backend reads the lockfile → every installed package (direct + indirect),
              exact versions, dev/prod, "pulled in by" path
        │
        ▼
2. RESOLVE    ranges (^5.6.0) → the version npm would install today; no version → latest
        │
        ▼
3. OSV        querybatch (500 per call) → known vulnerability & malware IDs per package@version
        │
        ▼
4. ENRICH     CVSS score from the vector · EPSS (exploit probability) · CISA KEV (exploited now)
        │
        ▼
5. SIGNALS    npm/PyPI metadata for up to 200 packages (direct first):
              removed version, new install script, new publisher, dropped provenance, size jump,
              very new release, typosquat, unpinned GitHub Action
        │
        ▼
6. ASSESS     priority 0-100 + money at risk + compliance tags, using the app profile
        │
        ▼
7. SHOW       table sorted by priority ("Needs attention" first) → Reports
```

### 4.2 Early-warning flow (News → Package test)
```
Scrapingdog (Google, News, X) + Hacker News   →  latest items about your packages
        │
        ▼
Groq LLM (AI filter): per item → is_threat, type, packages {name, versions}, summary, confidence
        │                (untrusted text in, fixed JSON out, ~500 tokens per prompt)
        ▼
VERIFY  npm/PyPI: does the package exist? (made-up names dropped)
        Your stack: do you use it? which version?
        OSV: is your version already listed?
        │
        ▼
CORROBORATE  red only if ≥ 2 independent sites OR hard registry evidence; otherwise "unconfirmed"
        │
        ▼
STATUS  early-warning · confirmed · single-source · unknown-version · other-version · watch
        │
        ▼
Shown on News, Package test, Reports, sidebar badge · recorded in alert history · pushed to webhook
```

### 4.3 Background watcher
```
every 60 min (configurable)           every 6th run
     │                                     │
     ▼                                     ▼
package test of watched packages    AI news scan (costs credits)
     └──────────────┬──────────────────────┘
                    ▼
     new findings only (fingerprint)  →  hash-chained alert log  →  Discord / Slack webhook
```

---

## 5. Architecture

### 5.1 System diagram
```mermaid
flowchart LR
  U[User's browser<br/>React dashboard] -->|/api/* same-origin| V[Vercel<br/>static site + api/proxy.js]
  U -->|search words only| HN[Hacker News API]
  V -->|adds API token server-side| B[SentinalZero backend<br/>Node 22 on Render]

  subgraph Backend
    B --> SEC[security.js<br/>token · origin · rate limit]
    B --> SCAN[scan.js<br/>package test]
    B --> AI[ai.js + groq.js<br/>AI features]
    B --> SIG[signals.js<br/>news & chatter]
    B --> W[watcher.js<br/>scheduler]
    W --> AL[alerts.js<br/>hash-chained log]
    W --> N[notify.js<br/>webhooks]
    B --> ST[(store.js<br/>data/*.json)]
  end

  SCAN --> OSV[OSV.dev]
  SCAN --> REG[npm / PyPI registries]
  SCAN --> EPSS[FIRST EPSS]
  SCAN --> KEV[CISA KEV]
  SIG --> SD[Scrapingdog APIs<br/>Google · News · X · Scrape]
  AI --> GQ[Groq LLM]
  B --> GH[GitHub Advisories]
  N --> DS[Discord / Slack]
```

### 5.2 Why this shape
- **Every key stays on the server.** The Scrapingdog, Groq and GitHub keys exist only on the backend; the browser never sees them.
- **One exit point for the user's data.** The dependency list goes to the backend, which queries OSV and the registries. It doesn't go from the browser to every service. Only Hacker News is called from the browser, and it only sees search words.
- **The frontend proxy adds the token.** On Vercel, `api/proxy.js` forwards `/api/*` to the backend and adds `SZ_API_TOKEN` server-side, so the token is never in browser code.
- **No database needed.** A tiny file store keeps the watch list, the alert history and daily credit usage.
- **The backend has no dependencies.** It uses only Node's standard library, so its own supply-chain attack surface is close to zero.

### 5.3 Backend modules (`backend/src`)
| Module | Responsibility |
|---|---|
| `server.js` | HTTP routes, body limits, startup checks, wiring |
| `security.js` | API token, origin allow-list, per-client rate limits, security headers |
| `lockfiles.js` | Parses 13 dependency-file formats into one package list |
| `semver.js` | npm-style version ranges (`^`, `~`, `x`, `||`, hyphen ranges) |
| `scan.js` | The package test pipeline (resolve → OSV → enrich → signals → assess) |
| `registry.js` | npm/PyPI metadata, registry signals, typosquat detection |
| `enrich.js` | CVSS v3 calculator, EPSS client, CISA KEV client |
| `risk.js` | Priority, money at risk, compliance tags |
| `signals.js` | Community signals via Scrapingdog (Google, News, X) |
| `evidence.js` | "Analyze source": scrape a page, extract claims |
| `scrapingdog.js` | Multi-key pool: credit budgets, failover, caching |
| `groq.js` | LLM client: token limits, rate-limit throttle, JSON-only output |
| `ai.js` | AI filter, smart parser, smart search, corroboration rule |
| `verify.js` | Fact checks for AI output (registry existence, OSV) |
| `watcher.js` | Background scheduler |
| `alerts.js` | Hash-chained alert log |
| `notify.js` | Discord/Slack/JSON webhooks |
| `store.js` | Atomic JSON file storage |

### 5.4 Frontend (`Frontend/src`)
| Part | Responsibility |
|---|---|
| `Pages/Home.jsx` + `three/guardianScene.js` | 3D landing page (three.js) |
| `Pages/Dashboard.jsx` | Sidebar shell, search, workspace card, "Forget my data" |
| `Pages/dashboard/News.jsx` | News & signals |
| `Pages/dashboard/PackageTest.jsx` | Upload, profile, watch, results table |
| `Pages/dashboard/Reports.jsx` | Your packages, early warnings, official sources, alert history |
| `lib/workspace.jsx` | Workspace state (packages, profile, results), saved in the browser |
| `lib/news.js` | Feed merging, confidence scoring, ranking |
| `lib/packages.js`, `lib/ai.js`, `lib/watch.js`, `lib/backend.js` | API clients |
| `api/proxy.js` | Vercel function: `/api/*` → backend, token added server-side |
| `server.js` | Alternative production server (for Render or any Node host) |

### 5.5 API routes (backend)
| Route | Purpose |
|---|---|
| `GET /api/health` | Public liveness check: `{ok:true}` only |
| `GET /api/status` | Key pool and AI status (token required) |
| `GET /api/signals` | Community signals for a query or stack |
| `GET /api/evidence?url=` | Analyze one source |
| `GET /api/advisories` | GitHub Advisories (proxied) |
| `POST /api/manifest` | Parse a lockfile or manifest |
| `POST /api/scan` | Full package test |
| `GET/POST /api/watch`, `POST /api/watch/run` | Background watcher |
| `GET /api/alerts` | Alert history and integrity check |
| `POST /api/ai/filter` · `/api/ai/parse` · `/api/ai/search` | The three AI features |
| `GET /api/ai/status` | Whether AI is configured, and which model |

---

## 6. Data sources and APIs

| API | Provider | Used for | Cost |
|---|---|---|---|
| Google Search API | Scrapingdog | Early chatter on GitHub, Reddit, X | 5 credits |
| Google News API | Scrapingdog | Security news and blogs | 5 credits |
| X Post Scraper | Scrapingdog | Likes, views and author reach for credibility | 5 credits |
| Web Scraping API | Scrapingdog | "Analyze source" | 1 credit |
| Account API | Scrapingdog | Remaining credits per key | free |
| OSV.dev | Google / OpenSSF | Vulnerabilities and malware per exact version | free |
| GitHub Advisory Database | GitHub | Official reviewed advisories | free (60/h, 5,000/h with a token) |
| npm registry + downloads API | npm | Versions, metadata for signals, typosquat check | free |
| PyPI JSON API | PSF | Versions, yanked releases, signals | free |
| EPSS | FIRST.org | Chance of exploitation in 30 days | free |
| Known Exploited Vulnerabilities | CISA | "Exploited in the wild" | free |
| Hacker News search | Algolia | Developer discussion | free |
| Chat Completions | Groq | AI filter, smart parser, smart search | Groq plan |

**Scrapingdog key pool:** several API keys are used together. Each call goes to the key with the most credits left. A key that fails (invalid, out of credits, rate-limited) is parked and the call retries on the next key. Credits are reserved before a call and refunded on failure. A shared cache means the same search is never paid twice. Each key has a daily budget.

---

## 7. The detection engine

### 7.1 Registry signals: catching attacks before databases do
| Signal | Severity | What it means | Real-world pattern |
|---|---|---|---|
| `version-removed` | high | The installed version was pulled from the registry | Malicious releases are usually unpublished |
| `install-script-added` | high | New `preinstall`/`postinstall` script | Most npm malware runs at install time |
| `new-publisher` | high | Published by an account that never published this package | Hijacked maintainer |
| `provenance-dropped` | high | The previous release was signed by CI; this one wasn't | Published from a stolen token |
| `deprecated-security` | high | Deprecated with a security message | Maintainers warning users |
| `size-jump` | medium | Package more than 2× bigger | Injected payload |
| `very-new-release` | low, high next to other red flags | Under 72 hours old | Most hijacks are caught within days |
| `typosquat` | medium/high | One typo from a popular name, with far fewer downloads | Name confusion |
| `unpinned-action` | medium | GitHub Action used by tag, not commit SHA | tj-actions 2025 |
| `yanked` (PyPI) | medium/high | Release yanked | Bad release |

**Tuned against real data:** the first live run flagged 9 legitimate packages. Most had moved to npm **trusted publishing**, where CI publishes with signed provenance, which is safer, not suspicious. Now a publisher change is ignored when the new release uses trusted publishing or the new account shares the old ones' company email domain. Size jumps compare against the same major version line. After tuning, the self-scan of SentinalZero's own 294 packages produced **0 false "suspicious"** results.

### 7.2 Confidence scoring for news (0–100%)
- **35%** source trust (GitHub Advisory 0.98 → Reddit 0.45)
- **35%** relevance to the query or your packages
- **15%** recency
- **15%** evidence (CVE ID, version numbers, official advisory)
- **+8%** corroboration (shared IDs across sources)
- **−20%** for generic or profile pages
- **AI verdict:** +12% for a confirmed threat, −20% for "not a threat"
- **Contested claims** are capped at 30%
- **Below 50%** = low confidence, shown at the end

### 7.3 Anti-panic rule
A single article, or a planted fake post, can't trigger a red alert. A red **early warning** needs **2 independent websites** or **hard registry evidence** (removed version, new install script, new publisher, dropped provenance) for that exact version. Otherwise it shows amber as "Unconfirmed report".

### 7.4 Early-warning statuses
| Status | Meaning |
|---|---|
| `early-warning` | Reported, your version, corroborated, **not yet in OSV**: the core alert |
| `confirmed` | Reported and already in OSV |
| `single-source` | Reported by one site only, no registry evidence yet |
| `unknown-version` | You use the package but your version is unknown |
| `other-version` | Reported only for versions you don't use |
| `watch` | Not in your stack (context only) |

---

## 8. The AI layer (Groq)

**Four features:**
1. **AI filter:** classifies news items and extracts affected packages and versions. This connects News to Package test.
2. **Smart input parser:** messy text becomes a verified package list.
3. **Smart search:** a question becomes an optimised query per source.
4. **Report analysis:** in Reports, an executive summary and "do this first" plan for the whole package test. Any package or version not in the scan is dropped.
5. **Developer brief:** "Explain for developers" on any vulnerability. It reads the advisory and returns what an attacker can do, the conditions under which you're affected, `rg` commands to find the vulnerable usage in your code, and a workaround. Search terms must appear in the advisory itself.

**Developer checklist (no AI)**, for every vulnerable package:
- **Malware incident steps:** stop deploys, reinstall cleanly, rotate secrets, check CI.
- **① Check:** the dependency chain (your app › express › qs), a search for your imports of the package and the vulnerable functions, and the command that shows who pulls it in.
- **② Fix:** the per-ecosystem fix, how big the version jump is (patch / minor / major, with a breaking-change warning), and changelog links. For malware it prefers a clean release on the same major line.
- **③ Verify:** the command to confirm the installed version.

**Rules enforced in code:**
1. **The AI suggests, the APIs confirm.** Names and versions are checked on npm/PyPI; "vulnerable or not" comes only from OSV.
2. **Untrusted input.** Scraped or pasted text goes in as quoted data under a system prompt that says to ignore any instructions inside it. The model has no tools and can take no actions (prompt-injection defence).
3. **Fixed JSON output.** Every field is validated; invented IDs, unknown ecosystems and off-schema values are dropped.
4. **Cost and rate-limit control:**
   - each prompt is capped at about 500 tokens in and 500 out
   - one call at a time
   - a per-minute token budget learned from Groq's rate-limit headers
   - results cached per item
   - when the limit is hit, the rest is checked on the next refresh

**Model:** picked automatically from what the Groq account offers (e.g. `llama-3.1-8b-instant`, `gpt-oss-20b`), or fixed with `GROQ_MODEL`.

---

## 9. Fintech risk model

The user fills in an **app risk profile**:
- What the app handles: wallet keys/signing · card/UPI payments · KYC/personal data · trading · internal admin only
- The value it moves or exposes (₹ or $)

For each issue SentinalZero computes:

```
impact      = malware 1.0 · critical 0.6 · high 0.35 · medium 0.12 · low 0.04
likelihood  = malware 1.0 · KEV 0.95 · otherwise EPSS (or a default by severity)
exposure    = direct 1.0 · indirect 0.7 · dev-only 0.15 (malware in dev tools 0.8)
sensitivity = 1.6 for a signing/crypto library in a wallet app · 1.2 in a money-moving app
              · 1.15 with personal data · 0.6 internal tools

risk        = impact × likelihood × exposure × sensitivity            (capped at 1)
priority    = 100 × (0.6·impact + 0.4·likelihood) × exposure × sensitivity
              (KEV → at least 85 · malware → 100)
money at risk ≈ value × risk   (shown as a range: ×0.5 to ×1.5, total capped at the value)
```

**Compliance tags** on serious issues:
- **PCI DSS 4.0 §6.3.3** (payments): critical and high patches within one month
- **India DPDP Act 2023** (KYC data): breach reporting duty
- **CISA KEV**: exploited in the wild, with the federal remediation due date

The money figure is a **transparent estimate** from the user's own inputs, not an actuarial model. Every factor is shown in the UI.

---

## 10. Security of SentinalZero itself

A security tool must be secure itself. What is in place:

| Area | Control |
|---|---|
| Secrets | All keys server-side only; never in code, logs or responses (keys shown as `…last4`); `.env` git-ignored |
| API access | `SZ_API_TOKEN` required on every route except `/api/health`; the server **refuses to start** on a public address without it |
| Cross-site abuse | Origin allow-list (403), CORS preflights refused, JSON-only POSTs |
| Credit draining | Per-client rate limits: 120/min, 20/min for routes that spend credits |
| Data exposure | Public health check returns only `{ok:true}`; the dependency list leaves from the backend only |
| Browser | Content-Security-Policy, `X-Frame-Options: DENY`, `nosniff`, `no-referrer`; every link filtered to `http(s)` only (blocks `javascript:` URLs from scraped data) |
| SSRF | The webhook URL comes from the environment only; redirects are only followed for Google redirect links; Google bot checks are never bypassed |
| LLM | Prompt-injection defence, schema validation, facts verified by APIs |
| Integrity | Hash-chained alert log; any edit or deletion is detected |
| Own supply chain | Zero backend dependencies; CI pins GitHub Actions to commit SHAs, installs with `--ignore-scripts`, and runs a **self-scan** that fails the build on malware, KEV or critical issues |
| Privacy | "Forget my data" wipes the browser workspace and the watch list |

---

## 11. Tech stack

| Layer | Technology |
|---|---|
| Frontend | React 19, Vite 8, Tailwind CSS 4, React Router 7, three.js (landing page) |
| Backend | Node.js 22, standard library only (`node:http`, `fetch`, `crypto`, `fs`) |
| AI | Groq (OpenAI-compatible Chat Completions) |
| Data APIs | Scrapingdog, OSV.dev, npm, PyPI, GitHub, FIRST EPSS, CISA KEV, Hacker News |
| Hosting | Vercel (frontend + proxy function), Render (backend) |
| CI | GitHub Actions: tests, lint, build, self-scan |
| Tests | `node:test` (backend, 41 tests), Vitest (frontend) |

---

## 12. Deployment

```
Browser ──► Vercel (sentinal-zero-tawny.vercel.app)
              ├─ static React build (CSP + security headers via vercel.json)
              └─ api/proxy.js  ── adds SZ_API_TOKEN ──► Render (sentinalzero-s71i.onrender.com)
                                                          └─ Node backend → external APIs
```

**Render (backend):** root `backend`, start command `npm start`, health check `/api/health`. Environment variables: `SZ_API_TOKEN`, `SCRAPINGDOG_API_KEYS`, `GROQ_API_KEY`, and optionally `ALERT_WEBHOOK_URL`, `GITHUB_TOKEN`, `SZ_DATA_DIR`.

**Vercel (frontend):** root `Frontend`. Environment variables: `SZ_BACKEND_URL` and `SZ_API_TOKEN`, without a `VITE_` prefix so they never reach the browser bundle.

**Local:** `cd backend && npm run dev`, then `cd Frontend && npm run dev`. `Frontend/.env.local` can point the dev proxy at the deployed backend.

---

## 13. Testing and quality

- **Backend: 41 unit tests** with fake APIs, so no credits are spent. They cover:
  - lockfile parsing for every format
  - semver ranges
  - registry signals on a simulated hijack
  - the CVSS calculator against official values
  - the risk model
  - alert-chain tamper detection
  - the watcher, webhooks, the security guard
  - AI output validation, including a prompt-injection case
  - the Groq token limits
- **Frontend: Vitest** for safe links, money formatting and list parsing.
- **End-to-end run** against the live APIs: 18 of 18 checks passed (security headers, origin blocking, lockfile parsing, a full scan finding malware in chalk/debug, watcher deduplication, alert integrity).
- **Self-scan:** `npm run selfscan` runs SentinalZero on its own lockfiles; CI runs it on every push.

---

## 14. Demo flow

1. **Landing page:** the 3D guardian, "Enter dashboard".
2. **Package test:** upload `test-data/package.json`, a crypto-wallet style app.
3. Set the **app risk profile**: Wallet + Payments, value ₹5 Cr.
4. **Run test.** Results include:
   - `chalk@5.6.1` and `debug@4.4.2` flagged as **malware**: the real September 2025 hijack
   - `chalk` also shows "**no longer on npm**", a registry signal
   - vulnerable `lodash`, `axios`, `jsonwebtoken`, `express`, `ws`, ranked by priority
   - money at risk and PCI DSS tags
5. **Reports › Your packages:** expand an issue to show CVSS, EPSS, KEV, why it ranks where it does, and the fix command.
6. **Scan news for my packages:** AI early warnings, with how each one was corroborated.
7. **Background watch → Run now:** the alert arrives in Discord, then **Alert history** shows "Integrity verified".
8. *(Optional)* Edit one alert in the data file and refresh: the page shows **"Tampering detected"**.
9. **Smart paste:** paste `test-data/messy-paste.txt`; the AI extracts real packages and rejects the made-up one.

---

## 15. Limitations and roadmap

**Current limitations (stated honestly)**
- Registry signals cover up to 200 packages per scan, direct dependencies first.
- No reachability analysis: it doesn't check whether your code actually calls the vulnerable function.
- No tarball or code inspection for obfuscated payloads yet.
- Docker images are not scanned.
- EPSS can be unreachable on some networks; ranking then falls back to CVSS and KEV.
- The free hosting tier sleeps when idle, so the first request can take up to a minute, and saved data resets on redeploy without a persistent disk.
- Login is a shared API token, not per-user accounts yet.

**Roadmap**
1. User accounts and teams (login/signup), with per-team workspaces.
2. Tarball diffing: decompile new releases and flag obfuscated or network-calling code.
3. Reachability: check whether the vulnerable function is actually imported.
4. Container images (Docker) and SBOM import (CycloneDX/SPDX).
5. Smart-contract and on-chain checks for crypto projects.
6. Ticketing integrations (Jira, GitHub Issues) and one-click fix PRs.
7. A database for multi-tenant history and long-term trend analytics.

---

## 16. Glossary

| Term | Meaning |
|---|---|
| **Supply-chain attack** | Attacking software through a dependency it uses instead of attacking it directly |
| **Dependency / package** | Reusable code installed from a registry (npm for JavaScript, PyPI for Python) |
| **Direct vs indirect dependency** | Direct: listed in your `package.json`. Indirect (transitive): pulled in by your dependencies |
| **Lockfile** | File recording the exact installed version of every package (e.g. `package-lock.json`) |
| **Version range** | Rule like `^5.6.0` meaning "any compatible 5.x version", resolved at install time |
| **Semver** | Semantic versioning: `MAJOR.MINOR.PATCH` |
| **Maintainer hijack** | Attacker takes over a maintainer's account and publishes malicious versions |
| **Typosquatting** | Publishing a look-alike package name to catch typos |
| **Install script** | Code that runs automatically during `npm install` (`preinstall`/`postinstall`) |
| **Provenance / trusted publishing** | Signed proof of which CI build produced a package; trusted publishing means CI publishes without a personal token |
| **CVE** | Common Vulnerabilities and Exposures: a public ID for a vulnerability (e.g. CVE-2021-23337) |
| **GHSA / MAL / PYSEC** | GitHub, malware and Python advisory IDs used in OSV |
| **OSV.dev** | Open-source vulnerability database (Google / OpenSSF) covering many ecosystems |
| **CVSS** | Common Vulnerability Scoring System: severity from 0 to 10 |
| **EPSS** | Exploit Prediction Scoring System: probability a CVE is exploited in the next 30 days |
| **CISA KEV** | US agency list of vulnerabilities known to be exploited in real attacks |
| **Early warning** | A community-reported threat to your exact version that official databases don't list yet |
| **Corroboration** | Independent confirmation (two sites, or registry evidence) before a red alert |
| **Registry signal** | A red flag in npm/PyPI metadata (new publisher, install script, removed version…) |
| **Money at risk** | Estimated financial exposure: the value the app moves × the risk of the issue |
| **Priority (0–100)** | Combined ranking of severity, exploitation likelihood, exposure and app sensitivity |
| **Hash chain** | Each record stores the hash of the previous one, so any change breaks the chain |
| **Webhook** | A URL the server posts alerts to (Discord, Slack) |
| **Prompt injection** | Hidden instructions in text that try to hijack an AI model |
| **SSRF** | Server-Side Request Forgery: tricking a server into calling addresses it shouldn't |
| **CSP** | Content-Security-Policy: browser rule limiting which scripts and connections a page may use |
| **CORS / Origin check** | Browser rules about which websites may call an API |
| **Rate limiting** | Capping requests per client per minute |
| **Scrapingdog** | Scraping API provider used for Google, News, X and page scraping |
| **Groq** | Fast LLM inference API used for the AI features |
| **PCI DSS** | Payment Card Industry Data Security Standard |
| **DPDP Act** | India's Digital Personal Data Protection Act, 2023 |
| **SBOM** | Software Bill of Materials: a list of everything in an app |

---

## 17. PPT outline (slide by slide)

| # | Slide | Key content | Visual |
|---|---|---|---|
| 1 | **Title** | SentinalZero: early warning for fintech and crypto software supply chains · team · hackathon | Landing-page screenshot (3D guardian) |
| 2 | **The problem** | Most of a modern app is open-source code (hundreds–thousands of packages); hijacked packages steal money; Sept 2025 chalk/debug hijack | One headline + a dependency "iceberg" (direct on top, indirect below) |
| 3 | **The timing gap** | Chatter (minutes) → news (hours) → official database (hours–days); existing tools wait for the last step | Timeline arrow with the "danger window" highlighted |
| 4 | **Our idea** | Listen early, verify with facts, translate into money | 3 layers: community → registry → official |
| 5 | **Product overview** | News & signals · Package test · Vulnerability reports · Background watch | Dashboard screenshot |
| 6 | **How it works** | 7-step package-test pipeline | Flow diagram (§4.1) |
| 7 | **Early warnings** | AI filter → verify → corroborate → statuses | Flow diagram (§4.2) + example alert card |
| 8 | **Registry signals** | New publisher, install script, provenance dropped, removed version, typosquat | Table (§7.1), with the chalk example highlighted |
| 9 | **AI done safely** | 4 rules: AI suggests/APIs confirm · untrusted input · fixed JSON · token limits | Icons for each rule |
| 10 | **Fintech risk model** | Profile → priority + money at risk + compliance tags | Formula (§9) + Reports screenshot with ₹ figures |
| 11 | **Architecture** | Vercel ↔ Render ↔ APIs; keys server-side | Mermaid diagram (§5.1) |
| 12 | **APIs used** | Scrapingdog (5 APIs), OSV, npm/PyPI, GitHub, EPSS, KEV, HN, Groq | Logo grid / table (§6) |
| 13 | **Security of the tool itself** | Token, origin, rate limits, CSP, hash-chained log, zero dependencies, self-scan in CI | Checklist (§10) |
| 14 | **Live demo** | Upload → malware found → money at risk → Discord alert → integrity check | Demo steps (§14) |
| 15 | **Results** | 41 backend tests, 18/18 live checks, 0 false "suspicious" flags on our own 294 packages after tuning, 13 file formats, 6 ecosystems | Metrics cards |
| 16 | **Why we stand out** | Before-the-database alerts · money not scores · verified AI · tamper-evident | Comparison table vs Dependabot / npm audit |
| 17 | **Roadmap** | Accounts, tarball diffing, reachability, containers, on-chain checks | Roadmap timeline |
| 18 | **Thank you / Q&A** | Live URL, GitHub repo, team | QR code to the live site |

**Suggested comparison table for slide 16**

| | npm audit / Dependabot | SentinalZero |
|---|---|---|
| Waits for an official advisory | Yes | No: community + registry signals |
| Indirect dependencies | Yes | Yes |
| Detects hijack patterns with no CVE yet | No | Yes (registry signals) |
| Prioritises by real exploitation (EPSS/KEV) | Partly | Yes |
| Money at risk for *your* app | No | Yes |
| Compliance mapping (PCI DSS, DPDP) | No | Yes |
| Tamper-evident alert history | No | Yes |
| Push alerts without opening the dashboard | Via GitHub only | Discord / Slack webhook |
