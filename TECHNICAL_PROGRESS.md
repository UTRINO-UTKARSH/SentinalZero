# SentinalZero — Technical Progress, Design Thinking & What's Left

> Status report as of **1 Dec 2026**. The **CLI** is the main focus (§3).
> For the full product description, see `SENTINALZERO_GUIDE.md`.

**Legend:** ✅ done and checked against live data · 🟡 works, with known gaps · ⬜ not started

---

## 1. Summary

| Area | Status | Notes |
|---|---|---|
| **CLI: scan, explain, ask** | ✅ | Tested on the sample app and on OWASP NodeGoat (1,095 packages). |
| **CLI: fixing package versions** | ✅ | npm (including safe overrides), Python, Maven, Go, Cargo, GitHub Actions. |
| **CLI: AI code fixes** | 🟡 | JS/TS and Python are syntax-checked. Other languages get version fixes and review notes only. |
| **CLI: AI source (own key → backend → none)** | ✅ locally | The backend route still needs deploying. |
| **CLI: interactive session and login** | ✅ | Windows needs `sentinalzero.cmd` when PowerShell blocks scripts. |
| **CLI → dashboard reports** | ✅ | `--upload` sends the report, which appears in Reports › Code fixes. |
| Backend: scan engine | ✅ | 13 lockfile formats, 6 ecosystems; OSV, EPSS, KEV and registry data. |
| Backend: Scrapingdog early warnings | ✅ | Key pool, budgets, cache, credibility scoring. |
| Backend: Groq AI features | ✅ | Prompt caps, throttle, 5-model fallback. |
| Backend: security hardening | ✅ | Token, origin check, rate limits, CSP, fails closed. |
| Dashboard: News, Package test, Reports | ✅ | Analytics portal with per-package developer guidance. |
| Dashboard: Docs page (`/docs`) | ✅ builds | Not yet checked visually in a browser. |
| Deployment (Render + Vercel) | ✅ | The latest local changes aren't pushed. |
| Tests | ✅ | 57 backend tests pass; CI on GitHub Actions. |
| User accounts / database | ⬜ | One shared token; JSON-file storage. |
| GitHub App / PR bot | ⬜ | |

**Not pushed yet:**
- safe npm overrides and the AI-budget change (from the NodeGoat findings);
- AI through the backend for the CLI;
- the Docs page;
- the two new MD files.

---

## 2. Core thinking behind each major technology

### 2.1 Node.js 22 with zero npm dependencies (backend and CLI)
- **Why:** a security tool that installs 300 packages is itself a supply-chain risk. Node 22 has everything we need built in: `fetch`, `node:test`, `node:crypto`, `--watch`, `--env-file`.
- **Result:** nothing to audit, a fast install, and the CLI and server share the same code (`scan.js`, `ai.js`, `fixer/`).
- **Trade-off:** we wrote small parsers ourselves (lockfiles, YAML subsets, semver comparisons) instead of using libraries. Each one is covered by tests.

### 2.2 Scrapingdog: our eyes on the open web
- **Why:** hijacked packages are reported first on GitHub, Reddit, X and blogs, hours before CVE or OSV list them. Scraping Google and X ourselves means bot checks, CAPTCHAs and blocked IPs. Scrapingdog returns clean JSON, so we spend our effort on analysis, not proxies.
- **Design choices:**
  - **Two searches per query:** Google with `site:github.com OR reddit OR x.com` plus security terms, and Google News. That covers both the community and the press.
  - **X Post Scraper** for engagement data, which feeds the **credibility score** so viral fakes don't trigger alarms.
  - **Web Scraping** with `dynamic=false`, the cheapest option at 1 credit, to read a source and extract claims.
  - **A credit-safe client:** a key pool, a daily budget per key, reserve-then-refund, a 30-minute shared cache and de-duplication of identical in-flight requests. Credits are real money, and a public demo must not drain them.
  - **Never bypass Google's bot check**, so we stay within the rules.

### 2.3 OSV + EPSS + CISA KEV + the package registries (the facts)
- **Why:** they are free, authoritative and need no API key. OSV covers every ecosystem we support and includes malware (MAL-IDs).
- **Thinking:** severity alone is misleading. EPSS ("will it be exploited?") and KEV ("is it being exploited now?") decide real priority. Registry data (new publisher, install script added, version removed) catches attacks **before** any advisory exists.
- **Key fix:** we read *all* affected ranges and choose the fix **on the user's release line**. An earlier version once suggested a downgrade; that's fixed and covered by a test.

### 2.4 Groq with gpt-oss-120b and 4 fallbacks (judgement, not facts)
- **Why Groq:** very fast inference with an OpenAI-compatible API and a free tier, so AI feels instant in a terminal.
- **Why a chain of models:** free-tier limits and outages happen. `GroqChain` tries `gpt-oss-120b → gpt-oss-20b → qwen3.8-27b → gpt-oss-safeguard-20b → allam-2-7b`, skipping models that are missing, too small or rate-limited.
- **Rules we follow:**
  - AI never invents facts: versions and IDs must appear in the data it was given.
  - All scraped, pasted or code text is **untrusted data**, and the AI must return fixed JSON.
  - A cap of about **500 tokens per prompt** on dashboard features, plus a throttle that reads Groq's rate-limit headers. This removed the 429 errors we were getting.

### 2.5 React 19 + Vite + Tailwind 4 + three.js (dashboard)
- **Why:** quick to build and fast to load. Pages are lazy-loaded so the dashboard doesn't download three.js.
- **Thinking:** the dashboard must give **actions, not charts**: for each package, how it got in, how to check your code, the fix command and how to verify the fix.

### 2.6 Vercel proxy + Render backend (deployment)
- **Why:** both have free tiers and deploy on every push.
- **Thinking:** **no secret ever reaches the browser.** The Vercel function `api/proxy.js` checks the origin and adds the token on the server side. The backend refuses to start on a public host without a token.

### 2.7 JSON files instead of a database
- **Why:** package data is always fetched live, so we only store small things: the watch list, the alert log, CLI reports and credit usage. A database would add setup and cost without adding anything for a single-team demo.
- **Limitation:** Render wipes these files on each redeploy. A real product needs Postgres (see §5).

### 2.8 A hash-chained alert log
- **Why:** auditors (PCI DSS, DORA) need proof that alert history wasn't edited. Each entry includes the previous entry's hash, and the dashboard shows whether the chain is intact.

---

## 3. The CLI (main focus)

### 3.1 The core idea

> **"Fix what the vulnerability touches, nothing else."**

General AI coding assistants rewrite whatever you point them at. A security fix must be **small, explainable and reviewable**. So the CLI:

1. works out **which packages are risky** using the same engine as the dashboard;
2. finds **the exact lines of your code that use them**;
3. fixes **versions with fixed rules** (no AI needed) and **code with AI only inside those lines**;
4. **checks every AI edit** before you even see it;
5. **asks you** before writing, keeps backups, and writes a Markdown report.

It is built to feel like Claude Code: type `sentinalzero` in any project to get an interactive session.

### 3.2 Architecture

```
 sentinalzero (cli/sentinalzero.js)          one-shot commands or an interactive session
        │
        ├── config.js   ~/.sentinalzero/config.json  (Groq key, backend URL, token; shown masked)
        ├── ui.js       colours, prompts, hidden input, works with piped input
        └── commands.js
              │
              ├── scanProject ──► discover.js ──► lockfiles.js ──► scan.js (same engine as the backend)
              │
              ├── fixProject
              │     ├── locate.js      imports, aliases, call sites  → code regions
              │     ├── manifests.js   rule-based version bumps + safe npm overrides
              │     ├── codefix.js     redact → AI → validate → re-indent
              │     ├── syntax.js      node --check / py_compile on a temporary copy
              │     ├── diff.js        coloured unified diff
              │     └── report.js      Markdown report (+ upload)
              │
              ├── explainPackage / askProject     (AI briefs and questions)
              │
              └── makeChain  ──►  FallbackChain
                                   ├─ GroqChain    (your own key, direct to Groq)
                                   └─ RemoteChain  (backend /api/cli/complete)
```

### 3.3 Pipeline, stage by stage

| Stage | What it does | Main design decision |
|---|---|---|
| **1. Discover** | Finds manifests and lockfiles in the project. | Skips `node_modules`, `vendor`, `.env` and secret files; prefers lockfiles because they give the true installed versions. |
| **2. Scan** | OSV, EPSS, KEV and registry data for every package. | Identical to the dashboard, so both always agree. |
| **3. Locate** | For each risky package, finds import lines, aliases (`const _ = require('lodash')`, `import yaml as y`) and call sites (`_.merge(`, `yaml.load(`). | Produces **small regions**: the AI never sees the whole file. If a package is imported but never called, the CLI says so and doesn't send anything to the AI. |
| **4. Version fixes** | Edits `package.json`, `requirements.txt`, `pom.xml`, `go.mod`, Cargo files and workflow files. | **No AI:** fixed rules are safer. Python environment markers, Maven properties and SHA pins for Actions are all handled. |
| **5. Safe npm overrides** | Updates indirect packages (e.g. `qs` pulled in by `express`). | Learned on NodeGoat: **never jump a major version**. A flat override is used only when every installed copy is on the same major; otherwise it uses per-parent overrides; anything else goes to "needs your review". |
| **6. AI code fixes** | For each region the AI gives a verdict (safe / fix / review) and minimal edits. | Strongest model first, with fallbacks. Advisory briefs get at most ⅓ of the AI budget so code regions come first. |
| **7. Validate** | Rejects any edit that is outside its region, overlaps another edit, touches a redacted line, adds exec/eval/network calls, adds imports, is too large, or breaks syntax. | **Don't trust the model.** All checks run on the developer's machine. |
| **8. Apply** | Shows the diff and asks y / n / all / quit; backs up to `.sentinalzero/backups/`. | It refuses to run on a git repo with uncommitted changes, so `git diff` is a full record and `git checkout -- .` undoes everything. |
| **9. Report** | Writes `.sentinalzero/reports/<time>.md`; `--upload` sends it to the dashboard. | The report records every change, every rejected edit with the reason, the manual steps left, and the models used. |

### 3.4 Where the CLI's AI comes from

| Order | Source | Why it's in this position |
|---|---|---|
| 1 | **The developer's own Groq key** | Fastest, and private: code goes straight to Groq. |
| 2 | **The SentinalZero backend** (URL + token) | No Groq account needed. The backend runs **only** the CLI's three jobs (`fix`, `brief`, `ask`) using its own fixed instructions; the CLI sends only the job name, so the token can't be used as a free chatbot. |
| 3 | **No AI** | `scan` and `fix --no-ai` still work fully. |

- **When the own key fails:** a rejected key is dropped for the rest of the run and the backend takes over, with one message to the user.
- **When the backend is asleep:** a "waking up the backend" message appears only if it really is asleep (Render's free plan).

### 3.5 Safety model

| Risk | Protection |
|---|---|
| Secrets sent to the AI | Lines that look like keys, tokens, passwords or private keys are redacted before sending, and redacted lines can't be edited. |
| The AI "improving" too much | Edits are confined to the region, with a size limit and no new imports. |
| Prompt injection through code comments | Code is labelled as untrusted data, the AI must return fixed JSON, and every edit is validated. |
| Broken code | A syntax check runs on a temporary copy before anything is written. |
| Lost work | Clean-git check, backups, and a confirmation for every change. |
| Running unknown code | The CLI never runs project code and never installs packages. |

### 3.6 Testing so far

| Test | Result |
|---|---|
| **Sample app** (`test-data/sample-app`) | `yaml.load → yaml.safe_load`, `jwt.verify` given `algorithms: ['HS256']`, `_.template` flagged for review; all versions bumped correctly. |
| **OWASP NodeGoat** (1,095 packages) | Found and fixed two problems: conflicting cross-major npm overrides, and briefs using up the AI budget. Second dry run: safe overrides, 10 regions analysed in 41 s. |
| **AI via backend only** (no Groq key) | gpt-oss-120b answered through `/api/cli/complete`. |
| **Invalid own key + backend** | Fell back once, then kept using the backend. |
| **Misuse of the backend route** | Unknown task → 400; no token → 401. |
| **Unit tests** | 57 pass, covering edit validation, overrides, redaction, re-indenting, diffs, and the RemoteChain and FallbackChain classes. |
| **Piped input, login inside a session** | Fixed (input line queue; closing the prompt no longer ends the session). |

### 3.7 Bugs found and fixed on the way (CLI)

- Python edits lost their indentation → added `reindent` and a syntax check.
- The `pom.xml` property update was lost → apply property changes after replacing the dependency block.
- The secret pattern missed keys with hyphens → widened.
- `pyBump` dropped the space before `;` markers → fixed.
- The diff printed `+` lines before `-` lines → fixed.
- Piped input hung the session → line queue.
- Unsafe npm overrides on NodeGoat → new override logic using the actually installed versions.

### 3.8 What's left for the CLI

| Item | Priority | Notes |
|---|---|---|
| Deploy the `/api/cli/*` routes | **High** | Needs a push; Render redeploys automatically. |
| Publish to npm (`npx sentinalzero`) | **High** | Removes the clone + `npm link` step. |
| Per-user tokens for backend AI | **High** | One shared token today means a shared Groq quota and full API access. |
| Syntax checks for Java, Go and Rust | Medium | Today these get version fixes and review notes only. |
| TypeScript-aware checking | Medium | `.ts` files are only lightly checked. |
| `sentinalzero fix --pr` | Medium | Create a branch and pull request automatically. |
| CI mode (`--ci`, exit codes, SARIF output) | Medium | Fail the build when malware or KEV issues are found. |
| Pre-install guard (`sentinalzero check <pkg>@<ver>`) | Medium | Check a package before it's installed. |
| Run tests after fixing (opt-in) | Low | Run the project's own test command after fixes. |
| Optional local model (Ollama) | Low | For teams that can't send any code off the machine. |

---

## 4. Backend and dashboard progress (short)

**Done:**
- Scan engine: 13 formats and dependency chains.
- CVSS calculator, CWE mapping, fixes for each ecosystem, check/fix/verify guides, malware incident steps.
- Scrapingdog Scout and Analyst, plus the Verifier (two sources or hard registry evidence).
- Groq: filter, smart parser, smart search, report summary, explain-for-developers.
- Security: token, origin check, rate limits, CSP, fail-closed start-up, Render detection.
- Watcher, Discord/Slack webhooks, hash-chained alert log.
- Dashboard: News, Package test (uploads with fallback, app risk profile), Reports analytics portal (six tabs), Docs page, responsive layout, centred 3D home scene.
- Deployment on Render and Vercel through a single proxy function.

**Known gaps:**
- EPSS (`api.first.org`) is blocked on some networks. We fall back with a 10-minute cooldown and a warning.
- Many Go advisories have no severity rating; these are shown as "not rated".
- Data is wiped on redeploy, and the free plan sleeps (about one minute to wake).
- Money at risk is an estimate.

---

## 5. What's left overall (roadmap)

| Phase | Work |
|---|---|
| **Now** | Push the pending changes; check the Docs page in a browser; deploy the backend AI route. |
| **Next** | User accounts and Postgres (per-user tokens, report history, quotas); publish the CLI to npm; CI mode. |
| **Later** | GitHub App (PR checks that block compromised versions); SBOM import/export; more Scrapingdog sources and per-package scheduled watch; compliance report exports (PCI DSS, DORA, RBI). |

---

## 6. Repository map

```
SentinalZero/
├── backend/
│   ├── cli/              sentinalzero.js · commands.js · config.js · ui.js
│   ├── src/              server.js · scan.js · signals.js · evidence.js · scrapingdog.js
│   │   │                 groq.js · ai.js · risk.js · remedy.js · devguide.js · registry.js …
│   │   └── fixer/        discover · locate · manifests · codefix · syntax · diff · report
│   │                     prompts.js (shared AI instructions) · remote.js (backend AI + fallback)
│   └── test/             57 tests (node:test)
├── Frontend/             React app · api/proxy.js · vercel.json
├── test-data/            sample lockfiles + sample-app (deliberately vulnerable demo)
├── SENTINALZERO_GUIDE.md full product guide
├── TECHNICAL_PROGRESS.md this file
├── CLI.md · APIS.md · PROJECT_OVERVIEW.md · README.md
└── .github/workflows/ci.yml
```
