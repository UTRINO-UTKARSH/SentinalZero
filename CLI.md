# SentinalZero CLI — targeted fixes for vulnerable dependencies

The CLI runs inside your project. It finds the vulnerable packages your project uses and the **exact code that uses them**. It then fixes **only those spots** and writes a Markdown report of what changed, which also appears in the dashboard under **Reports › Code fixes**.

It is not a general "AI rewrites my code" tool. Every change is tied to a specific vulnerability, confined to the lines that use the vulnerable package, validated, and shown to you as a diff before it's written.

## Install (once)

```bash
cd backend
npm link                 # puts the `sentinalzero` command on your PATH (Node 22+, no dependencies)
sentinalzero login       # saves your Groq key (+ optional dashboard URL/token) in ~/.sentinalzero/config.json
```

Settings live in your user profile, never in a project. Keys from environment variables or `--env-file` override the saved ones. `sentinalzero config` shows what's set (masked), and `sentinalzero logout` removes it.

## Where the AI comes from

`login` asks for two optional things; give one or both:

| | What you enter | How it works |
|---|---|---|
| **A. Your own Groq key** | a key from console.groq.com/keys | The CLI calls Groq directly: fastest, and your code goes straight to Groq. |
| **B. The SentinalZero backend** | backend URL + API token | No Groq account needed. The backend's key answers, but **only for the CLI's three jobs** (code fixes, advisory briefs, questions) with its own fixed instructions. It can't be used as a general chatbot. |

The CLI uses **A first**. If A isn't set or fails (bad key, used-up quota, outage), it switches to **B** and says so. With neither, `scan` and dependency-version fixes still work; only code fixes and questions need AI. Either way, secrets are redacted before code leaves your machine, and every AI edit is validated on your machine. `sentinalzero config` shows which one is in use.

## Use it in any project

```bash
cd path/to/any-project
sentinalzero             # interactive session for this folder
```

The session scans the project, then gives you a prompt:

| Type | What happens |
|---|---|
| `scan` | test every dependency again |
| `fix` | fix vulnerable dependencies + only the code that uses them; asks before each change |
| `fix --dry-run` / `fix --no-ai` | preview only / dependency versions only |
| `explain lodash` | the package's issues, where your code uses it, how to fix it, how to verify |
| `report` / `upload` | where the last report is / send it to the dashboard |
| any question | e.g. *"what should I fix first?"*, *"is my yaml loading safe?"* — answered by AI from the scan facts |
| `exit` | leave |

Or run single commands, for scripts and CI:

```bash
sentinalzero scan                       # exit code 1 if anything is high priority
sentinalzero fix --dry-run              # plan + report, touch nothing
sentinalzero fix                        # approve each change: [y]es / [n]o / [a]ll / [q]uit
sentinalzero fix --yes --upload         # apply all, send the report to the dashboard
sentinalzero explain jsonwebtoken
sentinalzero ask "which files are actually at risk?"
printf 'scan
fix --dry-run
exit
' | sentinalzero --interactive   # scripted session
```

| Option | |
|---|---|
| `--dry-run` | plan only; writes nothing except the report |
| `--yes` | apply without asking (otherwise each change is approved; without a terminal it falls back to a dry run) |
| `--no-ai` | dependency fixes only |
| `--max-ai N` | cap on AI calls (default 16) |
| `--upload` | send the report to the dashboard (needs the URL + token from `login`) |
| `--allow-dirty` | allow changes when git has uncommitted changes (refused by default, so every change is easy to review and undo) |
| `--env-file PATH` | load keys from a file. The project's own `.env` is never read. |

Advanced settings (environment variables):
- `SZ_FIX_MODELS`: the model chain.
- `SZ_FIX_PROMPT_TOKENS` / `SZ_FIX_OUTPUT_TOKENS`: token limits per call (defaults 3000 / 1500).
- `SZ_FIX_PRIMARY_WAIT_MS`: how long to wait for the primary model before falling back (default 25000).

## How it works

1. **Find:** dependency files (npm/yarn/pnpm lockfiles, package.json, requirements, Pipfile/poetry/uv locks, go.mod, Cargo.lock, pom.xml, GitHub workflows) and source files. It skips `node_modules`, build output and anything that looks like a secrets file (`.env`, keys, certificates).
2. **Test:** the same package test as the dashboard (OSV, registry signals, EPSS, CISA KEV), including the safe version for each package on its own release line.
3. **Locate:**
   - every file that imports a vulnerable package
   - every call into it, found through the name it was imported as (`_.template`, `jwt.verify`, `yaml.load`)
   - the vulnerable functions the advisory names
   
   These become small **regions** of code (a few lines of context each).
4. **Dependency fixes (no AI):** the safe version is written into the file that declares it. That means `package.json`, or `overrides` for an indirect npm package, `requirements.txt`, the `pom.xml` version or its `<properties>` entry, `go.mod`, or the workflow's `uses:` line. Lockfiles are never hand-edited, and **installs are never run** (install scripts could execute code); the report lists the commands to run.
5. **Code fixes (AI):** for each region the model decides:
   - **safe:** the upgrade alone fixes it.
   - **fix:** this code uses the vulnerable feature, or an API the upgrade changes.
   - **review:** a human must decide.
6. **Validate:** before an edit is even shown:
   - it must stay inside the region and not overlap another edit
   - it can't change a line that contained a secret (the model only saw `<redacted>`)
   - it can't add imports, shell or eval calls, or network calls
   - size limits apply
   - it is re-indented to match the code (Python-safe)
   - the edited file must still **parse** (`node --check` / `python -m py_compile` on a temp copy; nothing is executed)
7. **Approve and write:** each change is shown as a diff. The original is backed up to `.sentinalzero/backups/<time>/`, and the file is checked for changes during the run before it's written.
8. **Report:** `.sentinalzero/reports/fix-<time>.md` lists the vulnerable packages and where they're used, the dependency diffs and code diffs with reasons, the regions checked and found safe, what needs review (including rejected AI edits and why), and the next commands to run. `--upload` sends it to the dashboard.

## AI models (Groq)

| Order | Model | Notes |
|---|---|---|
| Primary | `openai/gpt-oss-120b` | best analysis; the chain waits up to 25 s for its per-minute token budget |
| Fallback 1 | `openai/gpt-oss-20b` | |
| Fallback 2 | `qwen/qwen3.8-27b` | |
| Fallback 3 | `openai/gpt-oss-safeguard-20b` | |
| Fallback 4 | `allam-2-7b` | 4k context; skipped automatically for larger prompts |

A model is skipped if your Groq account doesn't have it, if the prompt is too big for it, or when it fails or is rate-limited. The report lists which model answered each call. Scraped advisory text and your code are always sent as untrusted data, and the model has no tools: it can only return a JSON answer, which is validated as described above.

## Try it

`test-data/sample-app` is a small project with real vulnerable usages: `_.template` on merchant input, `jwt.verify` without an algorithm list, and `yaml.load` on uploaded files.

```bash
cp -r test-data/sample-app /tmp/sample && cd /tmp/sample && git init -q && git add -A && git commit -qm init
sentinalzero fix . --dry-run --env-file /path/to/backend/.env
```

Expected:
- the 6 packages bumped
- `yaml.load` → `yaml.safe_load`
- `jwt.verify(...)` gains `{ algorithms: ['HS256'] }`
- axios and requests marked safe
- `_.template` on untrusted input flagged for review
