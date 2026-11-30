# SentinalZero — APIs used

Every external API the app calls: **what it is for, how we call it, what we read back, what it costs, and where it lives in the code.**
Keep this file updated whenever an API is added, removed or changed.

> Last verified against live responses: **30 Nov 2026**.

---

## Contents
1. [At a glance](#1-at-a-glance)
2. [Which page uses which API](#2-which-page-uses-which-api)
3. [Scrapingdog APIs](#3-scrapingdog-apis) (via our backend)
   - [3.1 Google Search API](#31-google-search-api)
   - [3.2 Google News Search API](#32-google-news-search-api)
   - [3.3 X Post Scraper API](#33-x-post-scraper-api)
   - [3.4 Web Scraping API](#34-web-scraping-api)
   - [3.5 Account API](#35-account-api)
   - [3.6 Key pool and credit safety](#36-key-pool-and-credit-safety)
4. [Public APIs](#4-public-apis) (called from the browser, no key)
   - [4.1 OSV.dev](#41-osvdev)
   - [4.2 GitHub Advisory Database](#42-github-advisory-database)
   - [4.3 npm registry](#43-npm-registry)
   - [4.4 PyPI](#44-pypi)
   - [4.5 Hacker News (Algolia)](#45-hacker-news-algolia)
4b. [Groq AI](#4b-groq-ai-via-our-backend) — AI filter (early warnings), smart input parser, smart search
5. [Other outbound requests](#5-other-outbound-requests)
6. [Our backend routes](#6-our-backend-routes)
7. [Planned, not yet called](#7-planned-not-yet-called)

---

## 1. At a glance

| # | API | Provider | Called from | Used on | Cost per call |
|---|---|---|---|---|---|
| 1 | Google Search API | Scrapingdog | Backend | News | 5 credits |
| 2 | Google News Search API | Scrapingdog | Backend | News | 5 credits |
| 3 | X Post Scraper API | Scrapingdog | Backend | News (engagement), Analyze source | 5 credits |
| 4 | Web Scraping API | Scrapingdog | Backend | Analyze source | 1 credit |
| 5 | Account API | Scrapingdog | Backend | Key pool / health | free |
| 6 | OSV.dev (`querybatch`, `vulns`) | Google / OpenSSF | Browser | Package test, Reports | free |
| 7 | GitHub Advisory Database | GitHub | Browser | News, Reports › Official sources | free (60 req/hour) |
| 8 | npm registry | npm | Browser | Package test | free |
| 9 | PyPI JSON API | PyPI | Browser | Package test | free |
| 10 | Hacker News search | Algolia | Browser | News | free |
| 11 | Chat Completions (LLM) | Groq | Backend | News (AI filter, smart search), Package test (AI parser, early warnings) | per Groq plan |
| 12 | Models list | Groq | Backend | Picks the model at startup | free |

**Why two places?** Scrapingdog and Groq need secret API keys, so they are only ever called from our backend (`backend/`); the keys never reach the browser. All other APIs are public, CORS-enabled and keyless, so the browser calls them directly (the backend also calls npm/PyPI/OSV to verify AI output).

---

## 2. Which page uses which API

```
News & signals ─┬─ /api/signals ─┬─ Scrapingdog Google Search      (GitHub, Reddit, X chatter)
                │                ├─ Scrapingdog Google News Search (news & blogs)
                │                └─ Scrapingdog X Post Scraper     (likes / views / author reach)
                ├─ /api/evidence ─┬─ Scrapingdog Web Scraping       ("Analyze source" button)
                │                 └─ Scrapingdog X Post Scraper     (when the source is an X post)
                ├─ Hacker News (Algolia)
                └─ GitHub Advisory Database

Package test ───┬─ npm registry / PyPI   (latest versions)
                └─ OSV.dev               (vulnerabilities + malware for exact versions)

Vulnerability ──┬─ OSV.dev               (Your packages tab — results of the package test)
reports         └─ GitHub Advisory DB    (Official sources tab)

Backend start ──── Scrapingdog Account API (remaining credits per key, every 30 min)
              └─── Groq models list (pick a model)

AI (Groq) ──────┬─ ① AI filter   News items → threats → verified with npm/PyPI + OSV → early warnings
                │                 (News page automatically; Package test "Scan news for my packages")
                ├─ ② AI parser   pasted text → packages → verified with npm/PyPI → Package test list
                └─ ③ Smart search question → query per source (Google, Google News, HN, GitHub `affects`)
```

---

## 3. Scrapingdog APIs

Docs: <https://www.scrapingdog.com/documentation/> · Dashboard: <https://api.scrapingdog.com/dashboard>
All Scrapingdog calls go through `backend/src/scrapingdog.js`, which adds the API key, caches, rotates keys and enforces the credit budget.

Scrapingdog has **no Reddit API** and **no X search API**, so Reddit and X posts are found through the Google Search API with `site:` filters.

### 3.1 Google Search API

| | |
|---|---|
| **Use case** | Find **early community chatter** about the user's packages on **GitHub, Reddit and X** — the signals that appear before official advisories. One search covers all three sites. |
| **Endpoint** | `GET https://api.scrapingdog.com/google` |
| **Cost** | 5 credits |
| **Code** | `backend/src/signals.js` → `getSignals()`, `buildQueries()`, `normalizeSearch()` |
| **Triggered by** | Opening News, searching, or pressing Refresh (`GET /api/signals`) |

**Parameters we send**

| Param | Value | Why |
|---|---|---|
| `query` | Default feed: `("chalk" OR "debug" OR …up to 6 packages) npm (malware OR compromised OR hijacked OR vulnerability OR exploit OR CVE OR backdoor OR malicious) (site:github.com OR site:reddit.com OR site:x.com OR site:twitter.com)`<br>Package search: `"lodash" (malware OR …) (site:… )`<br>Free-text search: the text as typed + the site filter | The `npm`/`pypi` word anchors generic names (e.g. `debug`) so they don't match unrelated pages |
| `tbs` | `qdr:m` (last month; `d`/`w`/`y` via `freshness`) | Recent signals only |
| `country` | `us` | |
| `language` | `en` | |
| `page` | `1`, `2`… (omitted for the first page) | **Next →** at the end of the News list |

Also reads `relatedSearches` / `peopleAlsoAskedFor` (when Google returns them) for the **Related searches** shown at the end of the list.

**Fields we read**

| Field | Used as |
|---|---|
| `organic_results[].title` | Title (trailing " - GitHub" / " - Reddit" removed) |
| `organic_results[].link` | Link (may be a Google redirect — see [§5](#5-other-outbound-requests)) |
| `organic_results[].displayed_link` | Source site when `link` is a Google redirect (`https://github.com › …` → GitHub) |
| `organic_results[].snippet` | Snippet |
| `organic_results[].date` | Time (`"Nov 20, 2026"` or `"2 hours ago"`) |
| `discussion_and_forums[].link / title / extensions` | Extra forum results (Reddit, Quora), when present |

**Learned from live responses** (they differ from the docs' examples)
- The date is in a separate **`date`** field, not at the start of the snippet.
- Many `link`s are **Google redirect URLs** (`https://www.google.com/url?…&url=CAES…`); the real site is in `displayed_link`.

### 3.2 Google News Search API

| | |
|---|---|
| **Use case** | **Security news and blog coverage** of attacks on the ecosystem (hijacked packages, malware campaigns) and of a searched package. |
| **Endpoint** | `GET https://api.scrapingdog.com/google_news` |
| **Cost** | 5 credits |
| **Code** | `backend/src/signals.js` → `getSignals()`, `normalizeNews()` |
| **Triggered by** | Same as Google Search (`GET /api/signals`) |

**Parameters we send**

| Param | Value | Why |
|---|---|---|
| `query` | Default feed: `npm malware` (or `pypi malware`)<br>Package search: `lodash vulnerability`<br>Free text: as typed | Plain words only — see below |
| `tbs` | `qdr:m` for the default feed, `qdr:y` for a specific search | |
| `country` / `language` | `us` / `en` | |
| `page` | `1`, `2`… (omitted for the first page) | Next page of results |

**Fields we read**

| Field | Used as |
|---|---|
| `news_results[].title` | Title |
| `news_results[].snippet` | Snippet |
| `news_results[].source` | Publisher name (e.g. "The Hacker News") |
| `news_results[].lastUpdated` | Time (`"2 weeks ago"`, `"Jul 4, 2019"`) |
| `news_results[].url` | Link (note: `url`, not `link`; may be a `google.com/goto?…` redirect) |

**Learned from live responses**
- **Google News ignores `OR` and quotes.** `chalk OR axios OR lodash npm security` returned **0 results**; `npm malware` returned 10 relevant ones. So news queries are always plain words.
- The documented `results` parameter is not sent (default 10 is enough).

### 3.3 X Post Scraper API

| | |
|---|---|
| **Use case** | Add **real engagement** (likes, views, reposts) and **author reach** (followers, verified) to X posts found by search, so credibility is based on data rather than a flat score. Also reads the post text when an X link is analyzed. |
| **Endpoint** | `GET https://api.scrapingdog.com/x/post` |
| **Cost** | 5 credits per post |
| **Code** | `backend/src/signals.js` → `getSignals()` (enrichment), `xCredibility()`; `backend/src/evidence.js` → `analyzeSource()` |
| **Limit** | Only the first `SCRAPINGDOG_MAX_X_ENRICH` X posts per search (default 2) |

**Parameters we send:** `tweetId` — taken from the post URL (`x.com/<user>/status/<id>`).

**Fields we read:** `tweet`, `created_at`, `likes`, `retweets`, `views`, `profile_handle`, `profile_name`, `followers_count`, `is_blue_verified`.

**Credibility formula:** `0.40 + min(0.30, log10(followers + 1) / 20) + 0.05 if verified`.

Only works when we have the real `x.com/…/status/…` URL (not an unresolved Google redirect).

### 3.4 Web Scraping API

| | |
|---|---|
| **Use case** | The **Analyze source** button: fetch one GitHub issue, Reddit thread or blog post and extract the **claims that matter** — which package versions it names, which advisory IDs, and red-flag terms. This is the first step of the Analyst agent. |
| **Endpoint** | `GET https://api.scrapingdog.com/scrape` |
| **Cost** | 1 credit (`dynamic=false`; JavaScript rendering would cost 5) |
| **Code** | `backend/src/evidence.js` → `analyzeSource()`, `htmlToText()`, `extractClaims()` |
| **Triggered by** | User clicks "Analyze source" (`GET /api/evidence?url=…`) |

**Parameters we send:** `url` (the page; http/https only), `dynamic=false`.

**What we read:** the raw HTML. From it we extract:
- `<title>` and meta description
- `package@version` mentions (e.g. `chalk@5.6.1`, `@scope/pkg@1.2.3`)
- Advisory IDs: `CVE-…`, `GHSA-…`, `MAL-…`
- Red-flag terms and counts: malware, obfuscated, postinstall, exfiltrat…, wallet, token, credential, phishing, stealer, RCE…
- Up to 4 sentences containing red flags (shown as quotes)

Scripts and styles are stripped before extraction; nothing from the page is executed.

### 3.5 Account API

| | |
|---|---|
| **Use case** | Know **how many credits each key has left**, so the key pool uses the fullest key first and skips empty or invalid ones. |
| **Endpoint** | `GET https://api.scrapingdog.com/account` |
| **Cost** | free (no credits) |
| **Code** | `backend/src/scrapingdog.js` → `refreshAccounts()` |
| **Triggered by** | Backend startup, every `SCRAPINGDOG_ACCOUNT_REFRESH_MINUTES` (default 30), and `GET /api/status?refresh=1` |

**Parameters we send:** `api_key`.

**Fields we read:** `requestLimit` and `requestUsed` (remaining = limit − used), or `remainingApiCredits` if present; `pack` (plan name).

**Learned from live responses**
- The real response has `requestLimit`, `requestUsed`, `pack`, `pack_type`, `validity`, `concurrency_limit`, `dailyCreditLimit`, `dailyCreditsUsed`, `dailyCreditsRemaining`, `dailyCreditLimitResetsAt` (plus account email/username, which we never read or log). It does **not** contain `remainingApiCredits`, which the docs' code samples use.
- An **unrecognised key returns `400`** (not 401) here; the backend flags it at startup.

### 3.6 Key pool and credit safety

Configured in `backend/.env` (never in `.env.example`, which is committed):

| Setting | Default | Meaning |
|---|---|---|
| `SCRAPINGDOG_API_KEYS` | — | One or more keys, comma-separated |
| `SCRAPINGDOG_DAILY_CREDIT_LIMIT` | 100 | Daily credit budget **per key** |
| `SCRAPINGDOG_CACHE_MINUTES` | 30 | Identical requests are reused (shared across keys) |
| `SCRAPINGDOG_MAX_X_ENRICH` | 2 | X posts enriched per search |
| `SCRAPINGDOG_ACCOUNT_REFRESH_MINUTES` | 30 | How often to check remaining credits |

**Key rotation**
- Each call uses the key with the **most credits left**, then the **least used today**.
- On a key problem, the same request is retried on the next key and the bad key is parked:

  | Scrapingdog status | Meaning | Key parked for |
  |---|---|---|
  | `401` | Invalid key | 24 hours |
  | `402` | Out of credits | 6 hours |
  | `403` | API not in plan / out of credits | 6 hours (that API only) |
  | `429` | Rate limited | 60 seconds |

- Other errors (`400`, `404`, `410`, network) are **not** retried — another key wouldn't help.

**Credit safety**
- Credits are reserved before a call and refunded if it fails (Scrapingdog only charges successful calls).
- Two identical requests at the same moment share one call.
- The Refresh button bypasses the cache (`fresh=1`); normal searches don't.
- Keys appear only as `…last4` in logs, errors and `/api/status` (token-protected).

**Typical cost:** one uncached News load ≈ 10 credits (Search 5 + News 5) + 5 per enriched X post (2 by default) = **~20 credits**. Analyze source = 1 credit (5 for an X post).

---

## 4. Public APIs

No keys needed. **Only Hacker News is called from the browser** (it only sees search words). OSV, GitHub Advisories, npm, PyPI, EPSS and CISA KEV are called by **our backend**, so the user's dependency list and IP address are not sent from their browser to every service. Responses are cached in memory for 5 minutes – 12 hours.

### 4.1 OSV.dev

| | |
|---|---|
| **Use case** | The **official source of truth** for whether an exact package version has a known vulnerability or is **malware** (e.g. `chalk@5.6.1` → `MAL-2025-46969`). Powers Package test and the "Your packages" reports. |
| **Endpoints** | `POST https://api.osv.dev/v1/querybatch` — which vulnerability IDs affect each package version<br>`GET https://api.osv.dev/v1/vulns/{id}` — full details of one record |
| **Cost / limits** | free |
| **Code** | `backend/src/scan.js` → `osvBatch()` (chunks of 500), `osvVuln()`, `normalizeOsv()`; called by `POST /api/scan`, the watcher and `npm run selfscan` |

**Request (querybatch):** `{ "queries": [ { "package": { "name": "lodash", "ecosystem": "npm" | "PyPI" | "Go" | "crates.io" | "Maven" | "GitHub Actions" }, "version": "4.17.20" } ] }`

**Fields we read**
- querybatch: `results[].vulns[].id`
- vulns/{id}: `id`, `summary`, `details`, `aliases`, `published`, `references[].url`, `database_specific.severity`, `severity[]` (CVSS v3 vector → we compute the 0–10 base score), `affected[].package.name`, `affected[].ranges[].type`, `affected[].ranges[].events[].fixed`

**Notes**
- `MAL-…` IDs are malware reports → shown as ☠ Malware, severity critical.
- `fixed` versions from `GIT` ranges are commit hashes, so they are ignored.
- The same issue often appears as `GHSA-…`, `PYSEC-…` and `CVE-…`; duplicates are merged via `aliases`.

### 4.2 GitHub Advisory Database

| | |
|---|---|
| **Use case** | **Official, reviewed advisories** — the latest ones for npm/PyPI (Reports › Official sources) and ones for a searched package (News). Highlights advisories that hit the user's packages. |
| **Endpoint** | `GET https://api.github.com/advisories` |
| **Cost / limits** | free, **60 requests/hour per IP** without a token; set `GITHUB_TOKEN` in `backend/.env` (no scopes needed) for 5,000/hour |
| **Code** | proxied by `GET /api/advisories` (`backend/src/server.js` → `githubAdvisories()`); used via `Frontend/src/lib/sources.js` in News and Reports |

**Parameters we send:** `per_page`, `sort=published`, `direction=desc`, and optionally `ecosystem` (`npm` / `pip`), `affects` (package name), `severity`.

**Note:** this endpoint pages with cursors (`Link` header) and ignores `page`, so in News it only contributes to page 1. It has no keyword search, so free-text searches don't use it (package-name searches use `affects`).

**Fields we read:** `ghsa_id`, `cve_id`, `summary`, `severity`, `type` (`malware`), `cvss_severities.cvss_v3.score`, `published_at`, `html_url`, `vulnerabilities[].package.name`, `vulnerabilities[].package.ecosystem`, `vulnerabilities[].vulnerable_version_range`, `vulnerabilities[].first_patched_version`.

### 4.3 npm registry

| | |
|---|---|
| **Use case** | Latest version; **resolving ranges** (`^5.6.0` → the version npm installs today); and **registry signals** — early signs of a hijack before any database lists it (see below). Also checks AI-suggested names exist. |
| **Endpoints** | `GET https://registry.npmjs.org/{name}` (full packument; scoped: `@scope%2Fname`) · `GET https://registry.npmjs.org/{name}/latest` · `GET https://api.npmjs.org/downloads/point/last-week/{name}` (typosquat check only) |
| **Cost / limits** | free |
| **Code** | `backend/src/registry.js` → `npmInfo()`, `resolveVersion()`, `registrySignals()`; `backend/src/verify.js` (AI fact checks) |
| **Fields we read** | `dist-tags.latest`, `time[version]`, `versions[v]._npmUser` (name, email domain, `trustedPublisher`), `versions[v].scripts` (pre/install/postinstall), `versions[v].dist.attestations`, `versions[v].dist.unpackedSize`, `versions[v].deprecated`; `downloads` |

**Registry signals** (`backend/src/registry.js`), checked for the installed version and for the latest release:

| Signal | Severity | Meaning |
|---|---|---|
| `version-removed` | high | Installed version no longer on the registry (typical after a malicious release is pulled) |
| `install-script-added` | high | This version runs code on install; the previous one didn't |
| `new-publisher` | high (medium for big teams) | Published by an account that never published the package before. Ignored when the release moved to CI **trusted publishing** or the new account shares the old ones' company email domain |
| `provenance-dropped` | high | Previous release had signed build provenance; this one doesn't |
| `deprecated-security` | high | Deprecated with a security message |
| `size-jump` | medium | More than 2× bigger and +100 KB versus the previous release on the same major line |
| `very-new-release` | low (high next to another red flag) | Published in the last 72 hours |
| `typosquat` | medium (high if it has <0.1% of the original's downloads) | One typo from a popular package |
| `unpinned-action` | medium | GitHub Action used by tag instead of commit SHA |
| `yanked` (PyPI) | medium/high | Release was yanked |

### 4.4 PyPI

| | |
|---|---|
| **Use case** | Same as npm, for Python packages (latest version, signals: removed, yanked, size jump, new release, typosquat). |
| **Endpoint** | `GET https://pypi.org/pypi/{name}/json` |
| **Cost / limits** | free |
| **Code** | `backend/src/registry.js` → `pypiInfo()` |
| **Fields we read** | `info.version`, `releases[v][].upload_time_iso_8601`, `.size`, `.yanked`, `.yanked_reason` |

### 4.5 Hacker News (Algolia)

| | |
|---|---|
| **Use case** | **Developer community discussion** of security incidents and packages. |
| **Endpoints** | `GET https://hn.algolia.com/api/v1/search` — user searches (most relevant, all words must match)<br>`GET https://hn.algolia.com/api/v1/search_by_date` — default feed (newest) |
| **Cost / limits** | free |
| **Code** | `Frontend/src/lib/sources.js` → `hackerNews()`; `Frontend/src/lib/news.js` → `defaultHackerNews()` |

**Parameters we send:** `query`, `tags=story`, `hitsPerPage` (25 for a search, 8 per default query), `page` (0-based), `numericFilters=points>2` (default feed only), and `optionalWords` for queries of 3+ keywords.

Filler words are removed first, so a question like *"is axios safe to use in 2026"* searches `axios` (before this it returned 0 results, because every word had to match). `nbPages` tells us whether a Next page exists.
Default feed = 6 queries merged: `npm malware`, `npm compromised`, `pypi malicious`, `supply chain attack`, `zero-day exploit`, `CVE vulnerability`.

**Fields we read:** `objectID`, `title`, `url`, `story_text` (HTML stripped safely with `DOMParser`), `created_at`, `points`, `num_comments`.

### 4.6 FIRST EPSS

| | |
|---|---|
| **Use case** | **Probability a CVE is exploited in the next 30 days** — part of each issue's priority and money-at-risk. |
| **Endpoint** | `GET https://api.first.org/data/v1/epss?cve=CVE-…,CVE-…` (80 per call) |
| **Cost / limits** | free; cached 12 h |
| **Code** | `backend/src/enrich.js` → `epss()` |
| **Fields we read** | `data[].cve`, `epss`, `percentile`, `date` |

Best effort: some networks block `api.first.org`. After a failure it is skipped for 10 minutes, and the scan shows a note that priorities use CVSS and KEV only.

### 4.7 CISA Known Exploited Vulnerabilities (KEV)

| | |
|---|---|
| **Use case** | **"Exploited in the wild"** flag: a KEV CVE gets priority ≥ 85 and is pushed as an alert. |
| **Endpoint** | `GET https://www.cisa.gov/sites/default/files/feeds/known_exploited_vulnerabilities.json` (~2 MB) |
| **Cost / limits** | free; downloaded once per 12 h |
| **Code** | `backend/src/enrich.js` → `kevCatalog()`, `kev()` |
| **Fields we read** | `vulnerabilities[].cveID`, `dateAdded`, `dueDate`, `knownRansomwareCampaignUse`, `vulnerabilityName` |

---

## 4b. Groq AI (via our backend)

Docs: <https://console.groq.com/docs> · Keys: <https://console.groq.com/keys>
OpenAI-compatible API, called **only from the backend** (`GROQ_API_KEY` in `backend/.env`). If the key isn't set, every AI route answers `503` and the app works exactly as without AI.

| | |
|---|---|
| **Endpoints** | `POST https://api.groq.com/openai/v1/chat/completions` (with `response_format: {type: "json_object"}`)<br>`GET https://api.groq.com/openai/v1/models` (pick a model) |
| **Model** | `GROQ_MODEL` if set; otherwise the first available of: gpt-oss-20b, llama-3.1-8b-instant, other Llama/Qwen/Gemma chat models (speech, guard and TTS models are skipped) |
| **Code** | `backend/src/groq.js` (client), `backend/src/ai.js` (features), `backend/src/verify.js` (fact checks) |
| **Settings** | `temperature: 0`; JSON-only answers; identical prompts cached 24 h; **token limits:** each prompt ≤ ~500 tokens in + ≤ 500 out (`GROQ_MAX_PROMPT_TOKENS`, `GROQ_MAX_OUTPUT_TOKENS`), one call at a time, and a 60-second token budget learned from Groq's `x-ratelimit-*` headers — it waits for room instead of getting `429`, and gives up after 20 s with "AI is busy"; one retry on a `429` (honours `retry-after`); falls back to prompt-only JSON if a model rejects JSON mode |

### The three AI features

| Feature | Route | Input → LLM output | Then verified by |
|---|---|---|---|
| **① AI filter** (connects News → Package test) | `POST /api/ai/filter` | News items → per item `{is_threat, type, packages[{name, ecosystem, versions}], summary, confidence}` (2–4 items per prompt to stay under ~500 tokens, short ids, cached per item; if the rate limit is reached the rest is checked on the next refresh) | **npm/PyPI** (package must exist, else dropped) and **OSV** (is *your* version already listed?) |
| **② Smart input parser** | `POST /api/ai/parse` | Any pasted text → `{packages[{name, version, ecosystem}]}` | **npm/PyPI**: name exists (case-corrected, e.g. React → react), version exists |
| **③ Smart search** | `POST /api/ai/search` | A question + your package names → `{packages, topic, web_query, news_query, hn_query}` | Cleaned: no `site:` / `OR` / quotes; invalid names removed |
| **⑤ Developer brief** (Reports › Package analysis › a vulnerability) | `POST /api/ai/vuln` | The advisory text (fetched from OSV by the server, never sent by the browser) → `{attack, affected_if[], how_to_check[{what, search}], workaround, fix_note}` | Each `search` must appear verbatim in the advisory or its listed functions, else it's dropped; versions must appear in the advisory; "upgrade to X" is moved from workaround to fix note |
| **④ Report analysis** (Reports › Analytics) | `POST /api/ai/report` | Facts from a package test (most urgent packages first, whole lines until ~500 tokens) → `{risk_level, headline, summary, actions[{package, action}], explanations[{package, why}]}` | Every package must be in the facts and every version mentioned must be one the scan produced, else that sentence is dropped. Fix versions are computed from OSV, never by the model |

**Early-warning statuses** (from ①, for packages in your stack):

| Status | Meaning |
|---|---|
| `early-warning` | Reported compromised/vulnerable in community news, your version matches (or none stated), and **OSV has no record yet** — the core SentinalZero alert |
| `confirmed` | Reported, and OSV already lists your version |
| `unknown-version` | You use the package but no version is known — run a package test |
| `single-source` | Would be an early warning, but only **one site** reports it and the registry shows no hard evidence — shown amber, not red (anti-panic rule: a red warning needs 2 independent sites or a registry signal such as a removed version, new install script, new publisher or dropped provenance) |
| `other-version` | Reported only for versions you don't use |
| `watch` | Not in your stack (shown as context only) |

**Rules (enforced in code)**
1. **The LLM suggests, the APIs confirm.** Names/versions are checked against npm/PyPI; "vulnerable or not" always comes from OSV, never from the model.
2. **Untrusted input.** Scraped/pasted text is sent only as quoted data under a system prompt that says to ignore instructions inside it. The model has no tools and can't take actions.
3. **Fixed JSON shape.** Every field is validated (enums, name/version formats, 0–1 confidence, length limits); invented IDs, unknown ecosystems and off-schema fields are dropped.
4. **Cost control.** Only items ≥ 30% confidence are sent (max 15 on News, 20 for a scan), in small prompts of ~500 tokens, cached per item; long pastes for the parser are read in up to 8 pieces; smart search only runs for questions / 3+ word queries.

---

## 5. Other outbound requests

### Google redirect resolution (not an API)

| | |
|---|---|
| **Use case** | Scrapingdog's Google results often link to `https://www.google.com/url?…` or `/goto?…` instead of the real page. We follow **one redirect hop** to get the real GitHub/X/news URL, so the source is labelled correctly, X posts can be enriched, and "Analyze source" works. |
| **Request** | `GET` the Google redirect URL with `redirect: manual`; read the `Location` header |
| **Cost** | free (plain HTTP, no Scrapingdog credits) |
| **Code** | `backend/src/signals.js` → `resolveRedirect()`, `isGoogleRedirect()` |
| **Safety** | Only `google.com/url` and `google.com/goto` URLs are ever fetched; only http(s) targets are accepted. |

**Best effort.** Google sometimes answers automated requests with a **"Verifying your request"** bot-check page instead of a redirect. We do **not** try to get around it. The item keeps the Google link (it opens normally when a person clicks it), is still labelled from `displayed_link`, and "Analyze source" is hidden for it. Failed lookups are retried after 10 minutes, and at most 3 run at once.

---

## 6. Our backend routes

The browser only talks to these (proxied by Vite at `/api` in development). Code: `backend/src/server.js`.

| Route | Calls | Returns |
|---|---|---|
| `GET /api/health` | — | `{ok: true}` only (public; used for health checks) |
| `GET /api/status` | Account API (only with `?refresh=1`) | Key pool status: keys, active keys, credits used today, remaining per key (`…last4` labels) |
| `GET /api/signals?q=&packages=a,b&ecosystem=npm\|pypi&freshness=d\|w\|m\|y&page=0..9&fresh=1` | Google Search, Google News Search, X Post Scraper | Community signals: source, title, snippet, url, time, publisher/author, engagement, credibility; `related` searches; `hasMore`; plus meta (queries used, credits, errors) |
| `GET /api/evidence?url=` | Web Scraping API (or X Post Scraper for X links) | Page title, extracted package versions, advisory IDs, red flags, key excerpts |
| `GET /api/ai/status` | Groq models list (once) | `{configured, model}` |
| `POST /api/ai/filter` `{items, packages}` | Groq + npm/PyPI + OSV | Per-item AI verdicts and verified `suspects` (early warnings) |
| `POST /api/ai/parse` `{text, ecosystem}` | Groq + npm/PyPI | Verified `packages` and `rejected` names |
| `POST /api/ai/search` `{q, packages}` | Groq | Query `plan` for each source |
| `POST /api/ai/report` `{appName, handles, total, vulnerable, packages}` | Groq | Executive summary + action plan for a package test (validated against the facts) |
| `GET /api/cli/models` · `POST /api/cli/complete` `{task: fix|brief|ask, user, maxTokens}` | Groq (gpt-oss-120b + 4 fallbacks) | AI for CLI users without their own Groq key. Only the three CLI jobs, with the server's own fixed instructions (no client prompts); max 16,000 chars in and 1,500 tokens out; token required; tighter rate limit |
| `POST /api/fix-reports` `{project, mode, markdown, summary}` · `GET /api/fix-reports` · `GET /api/fix-report?id=` | — | Store / list / read reports uploaded by the CLI (`sentinalzero fix --upload`), shown in Reports › Code fixes. Token required; max 50 reports kept |
| `POST /api/ai/vuln` `{id, name, version, ecosystem}` | OSV (advisory fetched by the server) + Groq | Developer brief for one advisory: what an attacker can do, when you're affected, code searches (`rg`) using only identifiers found in the advisory, workaround, fix note |
| `POST /api/manifest` `{fileName, text}` | — | Every package in a lockfile/manifest, with `direct`, `dev`, `via`, ranges and warnings. Formats: package-lock.json (v1–v3), yarn.lock, pnpm-lock.yaml, package.json, requirements.txt, Pipfile.lock, poetry.lock, uv.lock, go.mod, Cargo.lock, pom.xml, GitHub Actions workflows |
| `POST /api/scan` `{packages, profile}` | npm, PyPI, OSV, EPSS, CISA KEV | Full package test: resolved versions, vulnerabilities (CVSS, EPSS, KEV), registry signals, priority 0–100, money at risk, compliance tags |
| `GET /api/advisories?ecosystem=&severity=&affects=` | GitHub Advisories | Latest reviewed advisories (with `GITHUB_TOKEN` if set) |
| `GET /api/watch` · `POST /api/watch` `{enabled, appName, packages, profile}` · `POST /api/watch/run` | (as `/api/scan`, plus the AI news scan every Nth run) | Background watcher settings and status; run now |
| `GET /api/alerts` | — | Alert history (newest first) + `integrity` check of the hash chain |

POST routes accept JSON only (`Content-Type: application/json`; max 256 KB, 8 MB for `/api/manifest`, `/api/scan` and `/api/watch`), so other websites can't trigger them from a user's browser.

**Protection** (`backend/src/security.js`): if `SZ_API_TOKEN` is set, every route except `/api/health` needs it (`X-SZ-Token` or `Authorization: Bearer`; the Vite proxy adds it from `Frontend/.env.local`). Requests with an `Origin` not in `ALLOWED_ORIGINS` get `403`; CORS preflights are refused. Rate limits per client: 120/min, and 20/min for routes that spend credits or fan out (scan, AI, signals, evidence, watch/run). The server refuses to listen on anything but 127.0.0.1 without a token. Every response carries `nosniff`, `DENY` framing, `no-referrer` and `no-store` headers.
`/api/signals` also accepts `sq` / `nq` (Google / Google News query overrides from smart search).

Errors: `400` bad input · `422` link can't be analyzed · `429` every key out of budget · `502/504` Scrapingdog failed / unreachable · `503` no key configured.

---

## 7. Planned, not yet called

Listed in the project plan (README §7) but **not used by the code yet**:

| API | Planned use |
|---|---|
| NVD (`services.nvd.nist.gov`) | CVSS scores and official CVE confirmation |
| Scrapingdog MCP server | Let the AI agents call Scrapingdog directly |

Move a row into the sections above once the code calls it.
