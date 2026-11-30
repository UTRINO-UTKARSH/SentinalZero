// Documentation: how to use SentinalZero — the dashboard and the CLI — in plain steps with examples.
import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'

const SECTIONS = [
  { id: 'start', label: 'Get started' },
  { id: 'dashboard', label: 'Dashboard', children: [
    { id: 'package-test', label: 'Test your packages' },
    { id: 'profile', label: 'App risk profile' },
    { id: 'results', label: 'Read the results' },
    { id: 'reports', label: 'Vulnerability reports' },
    { id: 'news', label: 'News & early warnings' },
    { id: 'watch', label: 'Background alerts' },
  ] },
  { id: 'cli', label: 'CLI (terminal tool)', children: [
    { id: 'cli-install', label: 'Install' },
    { id: 'cli-login', label: 'Log in' },
    { id: 'cli-use', label: 'Use it in a project' },
    { id: 'cli-commands', label: 'All commands' },
    { id: 'cli-fix', label: 'Fixing a project' },
    { id: 'cli-upload', label: 'Send a report to the dashboard' },
    { id: 'cli-safety', label: 'Is it safe?' },
  ] },
  { id: 'glossary', label: 'Glossary' },
  { id: 'faq', label: 'FAQ & troubleshooting' },
]

const REPO = 'https://github.com/UTRINO-UTKARSH/SentinalZero.git'
const IDS = SECTIONS.flatMap((s) => [s.id, ...(s.children ?? []).map((c) => c.id)])

export default function Docs() {
  const active = useActiveSection(IDS)

  return (
    <div className="min-h-screen bg-[#08080a] text-zinc-200">
      <div className="pointer-events-none fixed inset-x-0 top-0 h-80 bg-[radial-gradient(ellipse_at_top,rgba(225,29,46,0.10),transparent_65%)]" />

      {/* top bar */}
      <header className="sticky top-0 z-30 border-b border-white/[0.07] bg-[#08080a]/90 backdrop-blur">
        <div className="mx-auto flex max-w-7xl items-center gap-4 px-4 py-3 sm:px-8">
          <Link to="/" className="flex items-center gap-2.5 font-bold text-white">
            <span className="grid h-8 w-8 place-items-center rounded-full bg-red-600">
              <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="white" strokeWidth="2.2">
                <path d="M12 3l8 3v6c0 4.5-3.4 8-8 9-4.6-1-8-4.5-8-9V6l8-3z" />
                <path d="M8 12h2l1.5-3 2 6 1.5-3h1" />
              </svg>
            </span>
            <span>
              sentinal<span className="text-red-500">zero</span> <span className="font-normal text-zinc-500">docs</span>
            </span>
          </Link>
          <nav className="ml-auto flex items-center gap-2 text-sm">
            <Link to="/" className="hidden rounded-full px-3 py-1.5 text-zinc-400 hover:text-white sm:inline-block">
              Home
            </Link>
            <Link to="/dashboard" className="rounded-full bg-red-600 px-4 py-1.5 font-semibold text-white hover:bg-red-500">
              Open dashboard
            </Link>
          </nav>
        </div>
        {/* contents on small screens */}
        <div className="flex gap-1 overflow-x-auto px-4 pb-2 lg:hidden">
          {SECTIONS.map((s) => (
            <a key={s.id} href={`#${s.id}`} className={`whitespace-nowrap rounded-full px-3 py-1 text-xs ${active === s.id || s.children?.some((c) => c.id === active) ? 'bg-red-600 text-white' : 'bg-white/[0.05] text-zinc-400'}`}>
              {s.label}
            </a>
          ))}
        </div>
      </header>

      <div className="relative mx-auto grid max-w-7xl gap-10 px-4 py-10 sm:px-8 lg:grid-cols-[230px_minmax(0,1fr)]">
        {/* contents */}
        <aside className="hidden lg:block">
          <nav className="sticky top-24 space-y-4 text-sm">
            {SECTIONS.map((s) => (
              <div key={s.id}>
                <a href={`#${s.id}`} className={`block font-semibold ${active === s.id ? 'text-red-400' : 'text-zinc-200 hover:text-white'}`}>
                  {s.label}
                </a>
                {s.children && (
                  <ul className="mt-1.5 space-y-1 border-l border-white/10 pl-3">
                    {s.children.map((c) => (
                      <li key={c.id}>
                        <a href={`#${c.id}`} className={`block text-[13px] ${active === c.id ? 'text-red-400' : 'text-zinc-500 hover:text-zinc-200'}`}>
                          {c.label}
                        </a>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            ))}
          </nav>
        </aside>

        <main className="min-w-0 max-w-3xl space-y-16">
          {/* ------------------------------------------------------------ */}
          <Section id="start" title="Get started">
            <P>
              <B>SentinalZero</B> checks the open-source packages your app uses (from npm, PyPI, Maven, Go, Rust and GitHub Actions) and warns you when one of them is
              vulnerable or has been <B>hijacked by attackers</B> — often before official security databases list it. Then it helps you fix it.
            </P>
            <div className="grid gap-3 sm:grid-cols-2">
              <Choice title="🌐 Dashboard (this website)" to="#dashboard">
                Upload your project's package file, see what's dangerous, read reports and get alerts. Nothing to install.
              </Choice>
              <Choice title="⌨️ CLI (terminal tool)" to="#cli">
                Run <Code>sentinalzero</Code> inside your project. It finds the code that uses risky packages and fixes it, asking you before every change.
              </Choice>
            </div>
            <Note>
              New here? Start with the dashboard: open <Link to="/dashboard/packages" className="text-red-400 underline">Package test</Link>, upload your
              <Code>package-lock.json</Code> (or <Code>requirements.txt</Code>) and click <B>Run test</B>.
            </Note>
          </Section>

          {/* ------------------------------------------------------------ */}
          <Section id="dashboard" title="Dashboard">
            <P>The dashboard has three parts, in the menu on the left:</P>
            <Table
              head={['Page', 'What it is for']}
              rows={[
                ['News & signals', 'Security news about packages from GitHub, X, Reddit, blogs and Hacker News — ranked by how trustworthy it is.'],
                ['Package test', 'Upload your project\'s package file and test every package in it.'],
                ['Vulnerability reports', 'The results: what is dangerous, why, and exactly how to fix it.'],
              ]}
            />
          </Section>

          <Sub id="package-test" title="Test your packages">
            <Steps
              items={[
                <>
                  Open <Link to="/dashboard/packages" className="text-red-400 underline">Package test</Link>.
                </>,
                <>
                  Drag your project's package file onto the upload box (or click it to choose the file). The best file is your <B>lockfile</B>, because it lists every
                  package that is really installed — including the ones your packages pull in.
                </>,
                <>
                  Click <B>Run test</B> (top right). It takes 10–60 seconds.
                </>,
                <>
                  Read the table, then open <B>Vulnerability reports</B> for the full analysis.
                </>,
              ]}
            />
            <P>Which file to upload:</P>
            <Table
              head={['Your project uses', 'Upload this (best first)']}
              rows={[
                ['JavaScript / Node (npm)', <><Code>package-lock.json</Code> · <Code>yarn.lock</Code> · <Code>pnpm-lock.yaml</Code> · or <Code>package.json</Code></>],
                ['Python', <><Code>poetry.lock</Code> · <Code>Pipfile.lock</Code> · <Code>uv.lock</Code> · or <Code>requirements.txt</Code></>],
                ['Java (Maven)', <Code>pom.xml</Code>],
                ['Go', <Code>go.mod</Code>],
                ['Rust', <Code>Cargo.lock</Code>],
                ['GitHub Actions', <>a workflow file, e.g. <Code>.github/workflows/ci.yml</Code></>],
              ]}
            />
            <P>No file? Paste a list into the box instead, one package per line:</P>
            <CodeBlock>{`lodash@4.17.20
axios@0.21.1
requests==2.25.1
express`}</CodeBlock>
            <P>
              A package without a version is tested at its latest version. Messy text (a log, a README, <Code>pip freeze</Code> output, "we use React 18 and axios")
              works too: paste it and click <B>✦ Extract with AI</B>.
            </P>
            <Note>Files are read only to get the package list. Nothing in them is run, and your code is never uploaded by the dashboard.</Note>
          </Sub>

          <Sub id="profile" title="App risk profile">
            <P>
              In Package test, the <B>App risk profile</B> card tells SentinalZero what your app does, so the most important problems for <i>your</i> app come first.
            </P>
            <Steps
              items={[
                <>Tick what your app handles — for example <B>Wallet keys / transaction signing</B> and <B>Card or UPI payments</B>.</>,
                <>Enter how much money the app moves or holds, e.g. <Code>5000000</Code> (₹50 lakh). Optional.</>,
                <>Click <B>Run test</B> again.</>,
              ]}
            />
            <P>
              You'll then see a <B>money at risk</B> estimate and compliance tags (like <B>PCI DSS 6.3.3</B> for payment apps). A bug in a crypto signing library in a
              wallet app ranks higher than the same bug in an internal tool.
            </P>
          </Sub>

          <Sub id="results" title="Read the results">
            <P>Each package in the table gets one status:</P>
            <Table
              head={['Status', 'Meaning', 'What to do']}
              rows={[
                [<Pill c="emerald">✓ Clean</Pill>, 'No known problems.', 'Nothing.'],
                [<Pill c="red">3 issues</Pill>, 'Known vulnerabilities in your version.', 'Upgrade to the safe version shown.'],
                [<Pill c="red">☠ Malware</Pill>, 'This exact version was hijacked and contains malicious code.', 'Treat it as an incident — see the steps in Reports.'],
                [<Pill c="amber">⚑ Suspicious</Pill>, 'No known vulnerability, but the registry shows red flags (e.g. a new publisher or a new install script).', 'Check it before you upgrade or deploy.'],
              ]}
            />
            <P>
              <B>Priority</B> (0–100) tells you what to fix first. It combines how bad the problem is, whether attackers are using it right now, whether the package
              ships to users, and what your app handles.
            </P>
            <P>Use the buttons above the table: <B>Needs attention</B> (only the problems), <B>Direct</B> (packages you added yourself) or <B>All</B>.</P>
          </Sub>

          <Sub id="reports" title="Vulnerability reports">
            <Table
              head={['Tab', 'What you get']}
              rows={[
                ['Analytics', 'The big picture: risk score, charts, a fix plan for every package, an AI summary, and downloads (Markdown report or JSON).'],
                ['Package analysis', 'One card per risky package: how it got into your app, how to check your code, the exact fix command, how to verify the fix, and every vulnerability with its patch.'],
                ['Code fixes', 'Reports sent from the CLI: exactly which files and lines were changed and why.'],
                ['Early warnings', 'Threats reported in the news for your packages, before official databases list them.'],
                ['Official sources', 'The latest official security advisories from GitHub.'],
                ['Alert history', 'Every alert ever raised, with a tamper check that shows if anyone edited the history.'],
              ]}
            />
            <P>Example — a fix plan line for an indirect package:</P>
            <CodeBlock title="Package analysis › qs">{`Check how it gets into your app:  your app › express › qs
Fix it:   npm install express@latest
          or add to package.json:
          "overrides": { "qs": "6.14.0" }
Verify:   npm ls qs`}</CodeBlock>
            <P>
              On any vulnerability, click <B>Explain for developers</B> to get, in plain words: what an attacker can do, when you're actually affected, a search command
              to find the risky code in your project, and a workaround if you can't upgrade yet.
            </P>
          </Sub>

          <Sub id="news" title="News & early warnings">
            <Steps
              items={[
                <>Open <Link to="/dashboard/news" className="text-red-400 underline">News & signals</Link>. It shows the latest security news about open-source packages.</>,
                <>Search for a package, a CVE or a question, e.g. <Code>lodash</Code>, <Code>CVE-2021-23337</Code> or <Code>is axios safe?</Code></>,
                <>Each item has a <B>confidence</B> score. Items under 50% are shown last — treat them as rumours.</>,
                <>In Package test, click <B>Scan news for my packages</B> to get <B>early warnings</B>: news that says one of <i>your</i> package versions is compromised, even if official databases don't list it yet.</>,
              ]}
            />
            <Note>A red early warning needs two independent websites or hard evidence from the package registry. A single post shows as an amber "unconfirmed report", so fake news can't cause a panic.</Note>
          </Sub>

          <Sub id="watch" title="Background alerts">
            <P>SentinalZero can re-test your packages every hour and send new problems to Discord or Slack — no need to open the dashboard.</P>
            <Steps
              items={[
                <>In Package test, open the <B>Background watch</B> card and click <B>Watch these packages</B>.</>,
                <>To get messages in Discord or Slack, the server admin adds a webhook address (<Code>ALERT_WEBHOOK_URL</Code>) to the backend settings.</>,
                <>Click <B>Run now</B> to test it. New alerts also appear in Reports › Alert history.</>,
              ]}
            />
          </Sub>

          {/* ------------------------------------------------------------ */}
          <Section id="cli" title="CLI (terminal tool)">
            <P>
              The CLI runs inside your project, like <Code>git</Code> or <Code>npm</Code>. It finds the risky packages, finds the exact lines of your code that use them, and
              fixes only those — always showing you the change and asking first. When it's done, it writes a report of what changed.
            </P>
            <CodeBlock title="what it looks like">{`> sentinalzero
SentinalZero · C:\\projects\\my-shop
Testing 69 packages against OSV, npm/PyPI, EPSS and CISA KEV…
  [ 80] HIGH lodash@4.17.20 — 4 issue(s) → 4.18.0
  [ 44] MED  pyyaml@5.3 — 2 issue(s) → 5.4
12 vulnerable of 69 · 2 critical · 19 high

sentinalzero › what should I fix first?
Start with pyyaml in app/loader.py — upgrade to 5.4 …`}</CodeBlock>
          </Section>

          <Sub id="cli-install" title="Install">
            <P>You need <B>Node.js 22 or newer</B> and <B>git</B>. Then, once:</P>
            <CodeBlock>{`git clone ${REPO}
cd SentinalZero/backend
npm link`}</CodeBlock>
            <P>Check it works:</P>
            <CodeBlock>{`sentinalzero help`}</CodeBlock>
            <Note>
              On Windows, if PowerShell says <i>"running scripts is disabled"</i>, type <Code>sentinalzero.cmd</Code> instead of <Code>sentinalzero</Code> everywhere.
            </Note>
          </Sub>

          <Sub id="cli-login" title="Log in">
            <P>Scanning works without logging in. Code fixes and questions need AI. Run this once:</P>
            <CodeBlock>{`sentinalzero login`}</CodeBlock>
            <P>It asks three questions. Answer the ones for <B>one</B> of these options (or both) and press Enter to skip the rest:</P>
            <Table
              head={['Option', 'Answer these', 'Good for']}
              rows={[
                [<B>A. Your own Groq key</B>, <>Your key from <a href="https://console.groq.com/keys" target="_blank" rel="noreferrer noopener" className="text-red-400 underline">console.groq.com/keys</a> (free)</>, 'Fastest. Your code goes straight to the AI.'],
                [<B>B. SentinalZero server</B>, <>Server URL, e.g. <Code>https://sentinalzero-s71i.onrender.com</Code>, and the API token from your admin</>, 'No Groq account needed.'],
              ]}
            />
            <P>
              If you give both, your own key is used first and the server takes over if your key stops working. Your settings are saved only on your computer. Check them
              any time:
            </P>
            <CodeBlock>{`sentinalzero config`}</CodeBlock>
          </Sub>

          <Sub id="cli-use" title="Use it in a project">
            <Steps
              items={[
                <>Open your project and its terminal (in VS Code: <B>Ctrl + `</B>).</>,
                <>
                  <B>Save your work in git first</B>, so every change is easy to see and undo:
                  <CodeBlock>{`git add -A
git commit -m "before sentinalzero"`}</CodeBlock>
                </>,
                <>
                  Start SentinalZero:
                  <CodeBlock>{`sentinalzero`}</CodeBlock>
                </>,
                <>
                  At the <Code>sentinalzero ›</Code> prompt, type a command or just ask a question:
                  <CodeBlock>{`explain lodash
what should I fix first?
fix --dry-run
fix
exit`}</CodeBlock>
                </>,
              ]}
            />
          </Sub>

          <Sub id="cli-commands" title="All commands">
            <Table
              head={['Command', 'What it does']}
              rows={[
                [<Code>sentinalzero</Code>, 'Start an interactive session in this folder.'],
                [<Code>sentinalzero scan</Code>, 'Test every package and list the risky ones.'],
                [<Code>sentinalzero fix --dry-run</Code>, 'Show what would be fixed. Changes nothing.'],
                [<Code>sentinalzero fix</Code>, 'Fix things, asking y/n before each change.'],
                [<Code>sentinalzero fix --no-ai</Code>, 'Only update package versions, don\'t touch code.'],
                [<Code>sentinalzero fix --yes</Code>, 'Fix everything without asking (careful!).'],
                [<Code>sentinalzero explain lodash</Code>, 'Explain one package: its problems, where you use it, how to fix it.'],
                [<Code>sentinalzero ask "is my yaml loading safe?"</Code>, 'Ask a question about your project\'s packages.'],
                [<Code>sentinalzero login</Code>, 'Save your AI settings (once).'],
                [<Code>sentinalzero config</Code>, 'Show your settings.'],
                [<Code>sentinalzero logout</Code>, 'Delete your saved settings.'],
              ]}
            />
            <P>Inside a session you type the same words without <Code>sentinalzero</Code> in front: <Code>scan</Code>, <Code>fix</Code>, <Code>explain lodash</Code>, <Code>report</Code>, <Code>upload</Code>, <Code>help</Code>, <Code>exit</Code>.</P>
          </Sub>

          <Sub id="cli-fix" title="Fixing a project">
            <P>When you run <Code>fix</Code>, SentinalZero does two kinds of changes:</P>
            <Table
              head={['Change', 'Example', 'How']}
              rows={[
                ['Package versions', <><Code>"lodash": "4.17.20"</Code> → <Code>"4.18.0"</Code></>, 'Exact rules, no AI.'],
                ['Your code — only where a risky package is used', <><Code>yaml.load(f)</Code> → <Code>yaml.safe_load(f)</Code></>, 'AI, checked by SentinalZero before you see it.'],
              ]}
            />
            <P>For each change you see the difference and answer:</P>
            <CodeBlock title="example">{`Code change: app/loader.py
  lines 8-8 (pyyaml): use safe_load to avoid unsafe code execution
-        return yaml.load(f)
+        return yaml.safe_load(f)
Apply this change? [y]es / [n]o / [a]ll remaining / [q]uit: y
  ✓ applied`}</CodeBlock>
            <P>Afterwards:</P>
            <Steps
              items={[
                <>See everything that changed: <Code>git diff</Code> (or the Source Control panel in VS Code).</>,
                <>Install the new versions yourself — SentinalZero never runs installs: <Code>npm install</Code> or <Code>pip install -r requirements.txt</Code>.</>,
                <>Run your app and tests.</>,
                <>Read the report saved in <Code>.sentinalzero/reports/</Code> in your project.</>,
              ]}
            />
            <P>Don't like a change? Undo everything:</P>
            <CodeBlock>{`git checkout -- .`}</CodeBlock>
            <Note>Some problems need a human: a package with no fix yet, or a risky pattern that needs a design decision. These are listed under "Needs your review" in the report — SentinalZero won't guess.</Note>
          </Sub>

          <Sub id="cli-upload" title="Send a report to the dashboard">
            <P>
              If you logged in with the SentinalZero server (option B, URL + token), add <Code>--upload</Code>. The report then appears in <B>Vulnerability reports ›
              Code fixes</B>, where your team can read it.
            </P>
            <CodeBlock>{`sentinalzero fix --upload`}</CodeBlock>
            <P>In a session, type <Code>upload</Code> to send the last report.</P>
          </Sub>

          <Sub id="cli-safety" title="Is it safe?">
            <ul className="space-y-2 text-sm text-zinc-300">
              {[
                'It reads your files but never runs your code and never installs packages.',
                'It only changes the lines that use a risky package — never "rewrites" your project.',
                'Every change is shown first and needs your "y" (unless you use --yes).',
                'Before writing, it checks the AI\'s change: it must stay in the right lines, can\'t add new imports or run commands, and the file must still be valid code.',
                'Passwords, API keys and tokens in your code are hidden before anything is sent to the AI. Your project\'s .env file is never read.',
                'It refuses to change a project with unsaved git changes, and keeps a backup of every file it changes in .sentinalzero/backups/.',
              ].map((t) => (
                <li key={t} className="flex gap-2">
                  <span className="text-emerald-400">✓</span>
                  {t}
                </li>
              ))}
            </ul>
          </Sub>

          {/* ------------------------------------------------------------ */}
          <Section id="glossary" title="Glossary">
            <Table
              head={['Word', 'Meaning']}
              rows={[
                ['Package / dependency', 'Code written by someone else that your app uses, installed from npm, PyPI, etc.'],
                ['Direct vs indirect', 'Direct: you added it. Indirect: one of your packages pulled it in.'],
                ['Lockfile', 'A file listing the exact version of every installed package, e.g. package-lock.json.'],
                ['Vulnerability', 'A bug that attackers can use to do harm.'],
                ['Malware / hijacked package', 'A version where an attacker added malicious code, usually after stealing the maintainer\'s account.'],
                ['CVE / GHSA', 'Public ID numbers for vulnerabilities, e.g. CVE-2021-23337.'],
                ['Severity / CVSS', 'How bad a vulnerability is, from 0 to 10.'],
                ['EPSS', 'The chance that attackers will use a vulnerability in the next 30 days.'],
                ['KEV', 'A US government list of vulnerabilities attackers are using right now.'],
                ['Safe version', 'The lowest version that fixes all known problems on your version line.'],
                ['Early warning', 'A threat to your exact package version reported in the news before official databases list it.'],
              ]}
            />
          </Section>

          <Section id="faq" title="FAQ & troubleshooting">
            <Faq q="The first test or AI answer is very slow.">The server sleeps when nobody uses it. The first request wakes it up and can take up to a minute. After that it's fast.</Faq>
            <Faq q="My file was not accepted.">SentinalZero recognises files by their name. Make sure it's called exactly e.g. package-lock.json or requirements.txt. Any other .txt file with one package per line also works.</Faq>
            <Faq q='"AI is off" in the dashboard or CLI.'>In the CLI, run sentinalzero login and give a Groq key or the server URL + token. In the dashboard, the server admin needs to set GROQ_API_KEY.</Faq>
            <Faq q='CLI says "uncommitted changes".'>Save your work first: git add -A, then git commit -m "save". Or add --allow-dirty if you know what you're doing.</Faq>
            <Faq q='Windows: "running scripts is disabled".'>Use sentinalzero.cmd instead of sentinalzero.</Faq>
            <Faq q="Does SentinalZero upload my code?">The dashboard never does — it only reads package names. The CLI sends only the few lines around a risky package to the AI (with secrets hidden), and only when you ask for fixes or questions.</Faq>
            <Faq q="A version says 'no fix'.">Nobody has released a fixed version yet. The report tells you how to reduce the risk, or suggests replacing the package.</Faq>
          </Section>

          <footer className="border-t border-white/[0.07] pt-6 text-xs text-zinc-600">
            SentinalZero — early warning for fintech and crypto software supply chains. ·{' '}
            <Link to="/dashboard" className="text-zinc-400 hover:text-white">
              Open the dashboard
            </Link>
          </footer>
        </main>
      </div>
    </div>
  )
}

/* ---------------- building blocks ---------------- */

function useActiveSection(ids) {
  const [active, setActive] = useState(ids[0])
  useEffect(() => {
    const els = ids.map((id) => document.getElementById(id)).filter(Boolean)
    const io = new IntersectionObserver(
      (entries) => {
        const top = entries.filter((e) => e.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top)[0]
        if (top) setActive(top.target.id)
      },
      { rootMargin: '-90px 0px -70% 0px' },
    )
    els.forEach((el) => io.observe(el))
    return () => io.disconnect()
  }, [ids])
  return active
}

function Section({ id, title, children }) {
  return (
    <section id={id} className="scroll-mt-28 space-y-4">
      <h1 className="text-2xl font-bold text-white sm:text-3xl">{title}</h1>
      {children}
    </section>
  )
}

function Sub({ id, title, children }) {
  return (
    <section id={id} className="-mt-8 scroll-mt-28 space-y-4">
      <h2 className="text-lg font-semibold text-white sm:text-xl">{title}</h2>
      {children}
    </section>
  )
}

const P = ({ children }) => <p className="text-sm leading-relaxed text-zinc-300 sm:text-[15px]">{children}</p>
const B = ({ children }) => <strong className="font-semibold text-white">{children}</strong>
const Code = ({ children }) => <code className="rounded bg-white/[0.07] px-1.5 py-0.5 font-mono text-[0.85em] text-emerald-300">{children}</code>

function Note({ children }) {
  return <div className="rounded-xl border border-sky-400/20 bg-sky-400/[0.05] px-4 py-3 text-sm leading-relaxed text-sky-100/90">💡 {children}</div>
}

function Pill({ c, children }) {
  const cls = { emerald: 'bg-emerald-500/15 text-emerald-300', red: 'bg-red-500/15 text-red-300', amber: 'bg-amber-400/15 text-amber-200' }[c]
  return <span className={`whitespace-nowrap rounded-md px-2 py-0.5 text-xs font-semibold ${cls}`}>{children}</span>
}

function Choice({ title, to, children }) {
  return (
    <a href={to} className="block rounded-2xl border border-white/[0.08] bg-zinc-900/50 p-4 transition hover:border-red-500/40 hover:bg-red-500/[0.04]">
      <div className="font-semibold text-white">{title}</div>
      <div className="mt-1 text-sm text-zinc-400">{children}</div>
    </a>
  )
}

function Steps({ items }) {
  return (
    <ol className="space-y-3">
      {items.map((it, i) => (
        <li key={i} className="flex gap-3 text-sm leading-relaxed text-zinc-300 sm:text-[15px]">
          <span className="mt-0.5 grid h-6 w-6 shrink-0 place-items-center rounded-full bg-red-600 text-xs font-bold text-white">{i + 1}</span>
          <div className="min-w-0 flex-1 space-y-2">{it}</div>
        </li>
      ))}
    </ol>
  )
}

function Table({ head, rows }) {
  return (
    <div className="overflow-x-auto rounded-xl border border-white/[0.07]">
      <table className="w-full min-w-[480px] text-left text-sm">
        <thead className="bg-white/[0.03] text-xs uppercase tracking-wider text-zinc-500">
          <tr>
            {head.map((h) => (
              <th key={h} className="px-4 py-2.5 font-semibold">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i} className="border-t border-white/[0.05] align-top">
              {r.map((cell, k) => (
                <td key={k} className={`px-4 py-2.5 ${k === 0 ? 'text-zinc-100' : 'text-zinc-400'}`}>
                  {cell}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

function CodeBlock({ title, children }) {
  const [copied, setCopied] = useState(false)
  return (
    <div className="overflow-hidden rounded-xl border border-white/[0.08] bg-black/60">
      <div className="flex items-center justify-between border-b border-white/[0.06] px-3 py-1.5 text-[11px] text-zinc-500">
        <span>{title ?? 'terminal'}</span>
        <button
          onClick={() => {
            navigator.clipboard.writeText(children)
            setCopied(true)
            setTimeout(() => setCopied(false), 1500)
          }}
          className="rounded px-2 py-0.5 text-zinc-400 hover:bg-white/5 hover:text-white"
        >
          {copied ? 'Copied ✓' : 'Copy'}
        </button>
      </div>
      <pre className="overflow-x-auto p-3 font-mono text-[13px] leading-relaxed text-zinc-200">{children}</pre>
    </div>
  )
}

function Faq({ q, children }) {
  return (
    <details className="group rounded-xl border border-white/[0.07] bg-zinc-900/40 px-4 py-3">
      <summary className="cursor-pointer list-none text-sm font-semibold text-white">
        <span className="mr-2 inline-block text-red-400 transition group-open:rotate-90">›</span>
        {q}
      </summary>
      <p className="mt-2 pl-5 text-sm leading-relaxed text-zinc-400">{children}</p>
    </details>
  )
}
