// The single evidence file every seat reads. Items are numbered so claims can be checked against it.
// It holds only what concerns this one package: no app name, no other dependencies, no secrets.
import { redact } from '../fixer/redact.js'
import { excerpt } from './sources.js'

const clean = (s, max) => redact([String(s ?? '').replace(/\s+/g, ' ').trim()]).lines[0].slice(0, max)

export function buildDossier({ id, claim, sources, facts, verification, profile, history = [] }) {
  const evidence = []
  const add = (kind, data) => evidence.push({ id: `E${evidence.length + 1}`, kind, ...data })
  for (const s of sources.slice(0, 4)) {
    add('report', {
      tier: s.tier,
      origin: s.origin,
      title: clean(s.title, 140),
      url: String(s.url).slice(0, 200),
      published: s.published ?? null, // when it was published, not when the incident happened
      fullTextRead: Boolean(s.text),
      injectionSuspected: s.injection || undefined,
      excerpt: clean(excerpt(s.text || s.snippet, claim.name, s.text ? 700 : 250), 700),
    })
  }
  add('registry', { ...facts.registry, redFlags: facts.signals.slice(0, 3).map((x) => clean(x.title, 120)) })
  for (const r of facts.matched.slice(0, 3)) {
    const events = (r.affected ?? []).flatMap((a) => a.ranges ?? []).flatMap((x) => x.events ?? [])
    add('advisory', { advisory: r.id, aliases: (r.aliases ?? []).slice(0, 3), summary: clean(r.summary, 160), published: r.published ?? null, ranges: JSON.stringify(events).slice(0, 300) })
  }
  add('code_checks', { status: verification.status, applicability: verification.applicability, severity: verification.severity, otherUnrelatedAdvisories: facts.otherAdvisories, ...verification.components })
  const head = {
    investigation: id,
    package: claim.name,
    ecosystem: claim.ecosystem,
    reportedVersions: claim.specs,
    installedVersion: claim.installed,
    threatTypes: claim.types,
    claim: clean(claim.summary, 220),
    idsNamedByReports: claim.namedIds,
    appHandles: profile?.handles ?? [],
    earlierFindings: history.slice(-3),
  }
  const prompt = JSON.stringify({ case: head, untrusted_evidence: evidence })
  return { ...head, evidence, prompt, evidenceIds: new Set(evidence.map((e) => e.id)), knownText: prompt.toUpperCase() }
}
