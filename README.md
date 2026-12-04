# 🛡️ SentinalZero
 
> **A smoke alarm for fintech and crypto apps.** It warns you about risky code before the official databases do, and tells you how much money is at risk.
 
Hackathon theme: **Build on web data** (sponsored by **Scrapingdog**)
 
<!-- 📽️ Demo video: ADD LINK · 🌐 Live demo: ADD LINK · 🖼️ Screenshot: ADD IMAGE -->
 
**Quick links:** [Idea](#1-the-idea-in-10-lines) · [Agents](#5-the-agents) · [Risk engine](#6-the-intelligence-engine-how-sentinalzero-decides-risk) · [Demo](#9-the-demo-one-killer-flow) · [APIs used](#12-apis-used-in-the-app) · [Run locally](#13-running-locally) · [Glossary](#14-glossary-important-terms)
 
---
 
## 1. The idea in 10 lines
 
1. You upload your app's list of software packages (for example `package.json` or `requirements.txt`).
2. New security flaws are found in packages like these every day.
3. Official databases (like NVD) are slow to list them, sometimes by days or weeks.
4. Meanwhile, people are already talking about the flaw on GitHub, blogs, Reddit and X.
5. SentinalZero uses Scrapingdog to search and scrape those web sources nonstop.
6. AI agents read the posts and pull out what's being claimed: which package, which version, whether an exploit exists.
7. It checks whether you actually use that package and version.
8. It ranks how dangerous the flaw is *for you*, in **money at risk**, not just a generic score.
9. It tells you what to do, for example "upgrade lodash to 4.17.21," and shows its evidence.
10. **In short: a smoke alarm that warns you about risky code in your app before the official databases do.**
---
 
## 2. The problems we solve
 
| Problem | What it means |
|---|---|
| **Information overload** | Thousands of new vulnerabilities, advisories and posts each week. Teams can't read them all. |
| **Slow investigation** | Working out whether a threat affects *your* app, and how badly, takes hours of manual work. |
| **Database lag** | NVD has had a large backlog of unprocessed CVEs since 2024. Threats are discussed on the web long before they're formally listed. |
| **Trust and accountability** | Web sources can be wrong or misleading. Teams need to know *why* a finding was made and *who* (which agent or source) made it. |
| **Fintech stakes** | For payment, lending and crypto apps, one unpatched package can mean stolen funds, regulatory fines and lost customer trust. |
 
---
 
## 3. The solution
 
1. A user registers an application or uploads its **dependency manifest / SBOM**.
2. SentinalZero **continuously monitors the web and security intelligence sources**.
3. When a new threat looks relevant, **specialized AI agents work together** to investigate it.
4. The output is a verified, evidence-backed report: **affected packages → money at risk → compliance impact → fix.**
### Core design rule
> **Scrapingdog finds threats early. Authoritative databases confirm them.**
> Scrapingdog discovers early signals on the open web. NVD, OSV, GitHub Advisories and CISA KEV are used to confirm vulnerabilities and match exact package versions.
 
---
 
## 4. The fintech and crypto angle
 
### 4.1 Risk in money, not just scores
Instead of "CVSS 7.5," SentinalZero says:
> "This flaw is in your **payment service**. Estimated exposure: **₹40L – ₹1.2Cr** (breach cost + regulatory fines + downtime)."
 
Executives and judges understand money.
 
### 4.2 Compliance mapping
Each threat is tagged with the rule it could break, for example:
> "Unpatched → affects **PCI-DSS 6.3.3** (security patches) / **RBI cyber security guidelines**."
 
### 4.3 Crypto-specific threats
- Watches crypto and wallet packages such as `ethers`, `web3.js` and wallet SDKs.
- Detects **phishing sites** copying a known exchange or wallet.
- Detects **wallet drainers** and malicious code injected into packages.
### 4.4 Hacked-package (supply-chain) detection
Attackers now take over popular packages and slip in code that steals crypto. Real examples:
- **Dec 2023:** the **Ledger Connect Kit** package was hacked to drain users' wallets.
- **Sept 2025:** popular npm packages like **`chalk`** and **`debug`** were hijacked with code that redirected crypto transactions.
In both cases, developers raised alarms on GitHub and X **before** the formal advisories came out. That is exactly the signal SentinalZero's Scout agent catches.
 
### 4.5 Target segment
| Option | Focus | Notes |
|---|---|---|
| **Crypto / DeFi projects** *(recommended)* | Wallets, smart contracts, crypto packages, phishing | More dramatic demo; the blockchain layer fits naturally |
| Fintech companies in general | Payments, lending, banks | More weight on compliance (PCI-DSS, RBI, DORA) |
 
---
 
## 5. The agents
 
Cut down from 7 to **5 core agents** so the build fits a hackathon:
 
```mermaid
flowchart LR
    U[Manifest / SBOM] --> A
    W[Scrapingdog] --> S[1. Scout]
    D[NVD · OSV · GHSA · KEV · EPSS] --> S
    S --> A[2. Analyst]
    A --> R[3. Risk]
    R --> V[4. Verifier]
    V --> P[5. Responder]
    P --> O[Dashboard + fix plan]
```
 
| # | Agent | Job | Output |
|---|---|---|---|
| 1 | **Scout** | Watches the web with Scrapingdog (GitHub issues and PoC repos, vendor changelogs, security blogs, Reddit, X, news) plus NVD, OSV and CISA KEV | Threat candidates with source URLs, timestamps and identifiers |
| 2 | **Analyst** *(Research + Asset)* | Pulls out the claims (package, versions, exploit) and matches them against the uploaded manifest or SBOM | Structured evidence with source provenance, plus affected packages and exposure status |
| 3 | **Risk** | Combines CVSS, EPSS, KEV status, exposure, exploit evidence and **business criticality** | Risk score, severity, **money at risk**, compliance tags and an explanation |
| 4 | **Verifier** | Independently checks whether the evidence supports the findings, and scores how credible each source is | `Verified` / `Contradicted` / `Insufficient evidence` |
| 5 | **Responder** | Writes upgrade commands, workarounds and incident response steps | A remediation plan (a **proposal only**, never automatic production changes) |
 
**Accountability** is a simple **hash-chained audit log**. Recording it on-chain is a stretch goal (see section 8).
 
### Full flow with the audit log
 
```mermaid
flowchart LR
    U[Upload manifest / SBOM] --> A
    W[Scrapingdog: Search + Scraper API] --> S[1. Scout]
    D[NVD · OSV · GHSA · CISA KEV · EPSS] --> S
    S --> A[2. Analyst]
    A --> R[3. Risk]
    R --> V[4. Verifier]
    V --> P[5. Responder]
    P --> O[Dashboard + remediation plan]
    S -.-> L[(Hash-chained audit log)]
    A -.-> L
    R -.-> L
    V -.-> L
    P -.-> L
```
 
### Example: catching a misleading source
1. The Analyst retrieves three sources, and one contains misleading information.
2. The Verifier detects a contradiction.
3. The investigation is marked **"requires further verification."**
4. The original evidence hashes stay recorded.
5. After human review, the source's and agent's **reliability record** is updated.
---
 
## 6. The intelligence engine: how SentinalZero decides risk
 
**The key insight: a vulnerability's general severity score is not the same as its risk to you.**
 
| | Vulnerability A | Vulnerability B |
|---|---|---|
| CVSS | **9.8** (critical) | 7.5 (high) |
| In your app? | ❌ No | ✅ Yes, in the payment service |
| Exploitation evidence | None | Strong (public PoC, KEV-listed) |
| **SentinalZero priority** | **Low** | **🔴 Urgent** |
 
### Risk inputs
- **CVSS:** how severe the flaw is in general
- **EPSS:** how likely it is to be exploited in the next 30 days
- **CISA KEV:** whether it is already being exploited in the wild
- **Exposure:** whether you actually use the affected package and version
- **Exploit evidence:** public PoC code, active chatter
- **Business criticality:** which service is affected (payments > internal tools)
- **Money at risk:** estimated financial impact (breach cost + fines + downtime)
- **Source credibility:** how trustworthy the evidence is
<!-- TODO: add 2–3 lines on the exact money-at-risk formula / assumptions -->
 
---
 
## 7. Data and API architecture
 
| Source | Type | Used for |
|---|---|---|
| **Scrapingdog Google Search API** | Web search (SERP) | Finding early chatter, advisories, PoCs |
| **Scrapingdog Scraper API** | Web scraping (JS rendering, proxies) | Pulling content from blogs, GitHub pages, vendor changelogs, forums |
| **Scrapingdog MCP server** | AI-agent integration | Letting agents call Scrapingdog directly |
| **NVD** | Official CVE database | Confirmation, CVSS scores |
| **OSV.dev** | Open-source vulnerability database | Exact package and version matching |
| **GitHub Security Advisories** | Advisory database | Package advisories (GHSA IDs) |
| **CISA KEV** | Catalog of actively exploited flaws | "Exploited in the wild" flag |
| **FIRST EPSS** | Exploit prediction scores | Likelihood of exploitation |
 
---
 
## 8. Smart contracts (stretch goal, inspired by ERC-8004)
 
**ERC-8004 ("Trustless Agents")** is a proposed Ethereum standard for AI agent **identity, reputation and validation** registries. SentinalZero uses it as a design reference.
 
| Contract | Holds |
|---|---|
| **AgentIdentityRegistry** | Each agent's wallet address, name, role, version, active/inactive status and registration time |
| **InvestigationRegistry** | Investigation ID, evidence package hash, verdict and timestamps |
| **AgentReputationAndApproval** | **A.** Agent reputation (accuracy over time) · **B.** Human-approved actions (sign-offs on remediation) |
 
**Why on-chain?** Crypto and DeFi users already trust on-chain records. A tamper-proof audit trail shows who found what, on what evidence, and who approved the response.
**MVP fallback:** a local hash-chained log, with on-chain anchoring added only if time allows.
 
---
 
## 9. The demo (one killer flow)
 
**Replay the Sept 2025 npm hijack (`chalk` / `debug`):**
1. Upload a demo crypto app's `package.json`.
2. Scout catches the early web chatter on GitHub and X.
3. The Analyst matches it to the app's dependencies.
4. The Risk agent shows **"₹X at risk,"** a critical priority and compliance tags.
5. The Verifier confirms the evidence and flags one planted misleading source.
6. The Responder gives exact fix commands.
7. **A timeline shows:** "SentinalZero flagged it **X hours/days** before the official advisory."
### Dashboard (one page)
- **Top:** total money at risk
- **Middle:** ranked list of threats affecting your stack
- **Click a threat:** its evidence trail, sources with credibility scores, verdict and fix
---
 
## 10. Why SentinalZero stands out
 
- **Scrapingdog is central:** the early web signals *are* the product's value.
- **The fintech part is real:** money at risk, compliance mapping and crypto threats are built into the core, not a separate app glued on.
- **The blockchain part is justified:** the audience is crypto-native and the audit trail matters.
- **The demo is concrete and true:** it replays a real, recent attack.
- **It beats existing tools:** Dependabot, Snyk, Socket and OSV-Scanner rely on known databases, while SentinalZero catches threats *before* they reach them.
---
 
## 11. Suggested build order
 
- [ ] 1. Scout (Scrapingdog + OSV/NVD)
- [ ] 2. Analyst (manifest parsing + matching)
- [ ] 3. Risk engine (scores + money at risk)
- [ ] 4. Dashboard with the timeline
- [ ] 5. Verifier (contradictions + credibility)
- [ ] 6. Responder (fix commands)
- [ ] 7. Audit log → on-chain anchoring (stretch)
<!-- Tick the boxes ([x]) as each part gets built. -->
 
---
 
## 12. APIs used in the app

**Full details — use case, parameters, fields read, cost, limits and code location for every API — are in [APIS.md](APIS.md).**

| API | Provider | Use case | Cost |
|---|---|---|---|
| Google Search API | Scrapingdog | Early chatter about your packages on GitHub, Reddit and X | 5 credits |
| Google News Search API | Scrapingdog | Security news and blog coverage | 5 credits |
| X Post Scraper API | Scrapingdog | Likes, views and author reach for X posts (credibility) | 5 credits |
| Web Scraping API | Scrapingdog | "Analyze source": extract versions, CVE IDs and red flags from a page | 1 credit |
| Account API | Scrapingdog | Remaining credits per key, for the key pool | free |
| OSV.dev | Google / OpenSSF | Vulnerabilities and malware for exact package versions | free |
| GitHub Advisory Database | GitHub | Official reviewed advisories | free (60/hour) |
| npm registry / PyPI | npm / PSF | Latest versions, range resolution, **registry signals** (removed versions, new install scripts, new publishers, missing provenance, size jumps, typosquats) | free |
| EPSS | FIRST.org | Chance a CVE is exploited in the next 30 days | free |
| Known Exploited Vulnerabilities | CISA | "Exploited in the wild" flag | free |
| Hacker News search | Algolia | Developer community discussion | free |
| Chat Completions (LLM) | Groq | AI news filter (early warnings), smart input parser, smart search | per Groq plan |

Every API except Hacker News is called from the backend, so keys stay in `backend/.env` and your dependency list leaves from one place.

---
 
## 13. Running locally
 
**Backend** (Node 22+, no dependencies):
```bash
cd backend
cp .env.example .env      # then put your key(s) in SCRAPINGDOG_API_KEYS — in .env, never in .env.example
npm run dev               # http://localhost:8787
npm test                  # unit tests (fake APIs, no credits spent)
npm run selfscan          # SentinalZero scans its own lockfiles (CI runs this too)
```
 
**Frontend:**
```bash
cd Frontend
npm install
npm run dev               # http://localhost:5173 — /api is proxied to the backend
npm test                  # frontend unit tests (vitest)
```
 
Optional in `backend/.env`: `ALERT_WEBHOOK_URL` (Discord/Slack alerts from the background watcher), `GITHUB_TOKEN` (more advisory requests), `SZ_API_TOKEN` (required before exposing the API beyond your machine; put the same value in `Frontend/.env.local`). The dashboard also needs `CLERK_PUBLISHABLE_KEY` here: every data and AI route requires a signed-in account. Set `SZ_ADMIN_USER_IDS` to your own account id to receive webhook/email alerts and scheduled news scans. Keep keys **out of cloud-synced folders** like OneDrive, or set them as user environment variables instead of `.env`.

If the backend isn't running or has no key, the News page still works with Hacker News and GitHub Advisories. The Scrapingdog results (GitHub, X, Reddit, news, blogs) are simply missing until the backend runs with a key; there is no dummy data.
 
---
 
## 14. Glossary: important terms
 
| Term | Meaning |
|---|---|
| **CVE** | *Common Vulnerabilities and Exposures*: the unique ID for a publicly known security flaw (e.g. `CVE-2021-44228`). |
| **CVSS** | *Common Vulnerability Scoring System*: a 0–10 severity score for a flaw, in general (not specific to your app). |
| **EPSS** | *Exploit Prediction Scoring System*: the probability (0–1) that a flaw will be exploited in the next 30 days. |
| **CISA KEV** | *Known Exploited Vulnerabilities* catalog from the US agency CISA: flaws confirmed to be actively exploited. |
| **NVD** | *National Vulnerability Database* (US NIST): the official CVE database, enriched with scores. Known for its backlog since 2024. |
| **OSV** | *Open Source Vulnerabilities* (osv.dev): a database that maps flaws to exact open-source package versions. |
| **GHSA** | *GitHub Security Advisory*: GitHub's advisory ID format and database. |
| **Advisory** | An official notice about a vulnerability, usually with affected versions and a fix. |
| **Dependency** | A third-party package your app uses. |
| **Dependency manifest** | The file listing your dependencies (`package.json`, `requirements.txt`, `pom.xml`). |
| **SBOM** | *Software Bill of Materials*: a full inventory of every component in your software (formats: CycloneDX, SPDX). |
| **Semver** | *Semantic versioning* (`MAJOR.MINOR.PATCH`), used to check whether your version falls in the affected range. |
| **Supply-chain attack** | An attack that compromises a package or tool you depend on, instead of attacking you directly. |
| **Package hijack** | An attacker takes over a maintainer's account and publishes a malicious version of a popular package. |
| **PoC** | *Proof of Concept*: public code showing that a flaw can actually be exploited. |
| **Zero-day** | A flaw that is exploited before a fix or public disclosure exists. |
| **Exposure** | Whether your app actually contains the vulnerable package and version. |
| **Remediation** | The fix: an upgrade, patch, workaround or configuration change. |
| **Provenance** | Where a piece of evidence came from (URL, time, author), so it can be traced and checked. |
| **Source credibility** | A trust score for a source, based on its past accuracy. |
| **Money at risk** | SentinalZero's estimate of financial impact (breach cost + fines + downtime) if a threat is exploited. |
| **Business criticality** | How important the affected service is (e.g. the payment service is more critical than an internal tool). |
| **PCI-DSS** | *Payment Card Industry Data Security Standard*: security rules for anyone handling card payments. |
| **RBI cyber security guidelines** | The Reserve Bank of India's cyber security requirements for banks and regulated financial entities. |
| **DORA** | *Digital Operational Resilience Act*: EU regulation on ICT and cyber resilience for financial firms. |
| **Wallet drainer** | Malicious code or site that tricks users into signing transactions that empty their crypto wallet. |
| **Phishing** | Fake sites or messages that copy a real brand to steal credentials or funds. |
| **DeFi** | *Decentralized Finance*: financial apps that run on blockchains via smart contracts. |
| **Smart contract** | A program stored on a blockchain that runs automatically and can't be secretly altered. |
| **ERC-8004** | A proposed Ethereum standard ("Trustless Agents") for AI agent identity, reputation and validation registries. |
| **Hash** | A fixed-length fingerprint of data. Any change to the data changes the hash, which is what makes tampering detectable. |
| **Hash-chained audit log** | A log where each entry includes the previous entry's hash, so past records can't be quietly edited. |
| **Transaction hash** | The unique ID of a transaction recorded on a blockchain. |
| **Multi-agent system** | Several specialized AI agents, each with one job, working together on a task. |
| **Human-in-the-loop** | A person reviews and approves important actions before they happen. |
| **Web scraping** | Automatically extracting data from websites. |
| **SERP** | *Search Engine Results Page*: the results Google returns for a query. Scrapingdog's Search API returns it as structured data. |
| **JS rendering** | Running a page's JavaScript before scraping, so content that loads dynamically is captured. |
| **MCP** | *Model Context Protocol*: a standard way for AI agents to call external tools (Scrapingdog offers an MCP server). |
 
---
 
## Team
 
<!-- Names / GitHub handles -->
 

## AI parliament (news-reported threats)

When a news scan names a package in your stack, SentinalZero investigates it in the background.

```
News scan / watcher
  └─ classify + extract (Groq, fast) ─ suspects checked against registry + OSV
       └─ official match? alert at once
       └─ investigation queue (one at a time, up to 2 per scan)
            1. full text of up to 2 sources (Scrapingdog)
            2. code checks: registry, OSV, GitHub Advisories, CISA KEV, version ranges, source origins
            3. six seats review blind ─ cross-examine ─ chair summarises (Groq)
            4. final status = code checks; the parliament can only hold an early warning back
                 ├─ alert log (hash-chained) ─ webhook / email for verified and early warnings
                 ├─ News / Reports: GET /api/investigations
                 └─ Package test: results[].investigations
```

| Status | Meaning |
|---|---|
| Verified | An official advisory matches this report and your version |
| Early warning | No matching advisory yet, but registry red flags or independent non-community reporting |
| Insufficient evidence | Kept on record, not presented as a finding |
| Contradicted | The registry has no such package |
| Could not verify | A data source was unreachable. Not an all-clear |

Set `GROQ_API_KEY`; model slots and limits are in `backend/.env.example`. One investigation is about 13 model calls and takes a few minutes. `node --env-file=.env scripts/parliament-smoke.js` runs one real investigation.
