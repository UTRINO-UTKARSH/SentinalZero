// The investigation service: one pipeline for the news scan, the watcher and (through its stored
// results) the package test. Investigations belong to one account and are stored in its space.
// One deliberation runs at a time across all accounts, because they share one Groq key.
import { createHash, randomUUID } from 'node:crypto'
import { advisoryIds } from '../threatmatch.js'
import { deliberate } from './debate.js'
import { buildDossier } from './dossier.js'
import { TIERS, fetchSourceText, groupOrigins, looksInjected, sourceTier } from './sources.js'
import { applicability, applyParliament, collectFacts, verify } from './verifier.js'

const FILE = 'investigations.json'
const KEEP = 50
const WORTH_IT = new Set(['early-warning', 'single-source', 'confirmed', 'source-unavailable'])
const REVIEWABLE = new Set(['verified', 'early_warning', 'insufficient_evidence'])
const sha = (x) => createHash('sha256').update(JSON.stringify(x)).digest('hex').slice(0, 32)

export function createInvestigator({ slots = null, fetchImpl = fetch, sd = null, githubToken = null, maxPerScan = 2, maxQueued = 8, maxQueuedPerAccount = 3, rounds = 1, maxRounds = 2, log = console } = {}) {
  let queue = Promise.resolve()
  const live = new Map() // investigation id -> the running job
  const owners = new Map() // account store -> jobs it has waiting

  const load = (store) => store.read(FILE, [])
  const save = (store, inv) => {
    store.write(FILE, [...load(store).filter((x) => x.id !== inv.id), inv].slice(-KEEP))
    return inv
  }

  // jobs live in this process: after a restart anything unfinished is marked, and redone when seen again
  const list = (store) => {
    const all = load(store)
    let changed = false
    for (const inv of all) {
      if ((inv.state === 'queued' || inv.state === 'running') && !live.has(inv.id)) ((inv.state = 'interrupted'), (changed = true))
    }
    if (changed) store.write(FILE, all)
    return all
  }

  const claimOf = (s, pkg) => ({
    name: s.name,
    ecosystem: s.ecosystem,
    installed: s.yourVersion ?? null,
    inStack: Boolean(s.inStack),
    direct: pkg?.direct,
    dev: pkg?.dev,
    specs: s.versions ?? [],
    types: s.types ?? [],
    summary: s.summary,
    namedIds: [...new Set([...(s.namedIds ?? []), ...(s.sources ?? []).flatMap((x) => advisoryIds(`${x.title} ${x.url}`))])],
  })

  // the same incident: same package, and a shared report link or a shared advisory id
  const sameIncident = (inv, claim, urls) =>
    inv.package === claim.name && inv.ecosystem === claim.ecosystem && (inv.sources.some((s) => urls.includes(s.url)) || claim.namedIds.some((id) => inv.namedIds.includes(id)))

  async function investigate(space, inv, claim, rawSources, { profile, charge, chargeSearch }) {
    inv.state = 'running'
    save(space.store, inv)
    const started = Date.now()
    const sources = rawSources.slice(-5).map((s) => ({ ...s, text: undefined, tier: sourceTier(s.url) }))
    // full text for the two most reliable links
    for (const s of [...sources].sort((a, b) => TIERS.indexOf(a.tier) - TIERS.indexOf(b.tier)).slice(0, 2)) {
      if (!sd?.configured) break
      try {
        chargeSearch()
        s.text = await fetchSourceText(sd, s.url)
      } catch (e) {
        s.readError = String(e.message).slice(0, 120)
      }
    }
    const origins = groupOrigins(sources)
    sources.forEach((s, i) => ((s.origin = origins[i]), (s.injection = looksInjected(`${s.title ?? ''} ${s.snippet ?? ''} ${s.text ?? ''}`))))

    const facts = await collectFacts(claim, { fetchImpl, githubToken })
    const verification = verify(claim, facts, sources, { profile })
    let debate = null
    let evidence = []
    if (slots && REVIEWABLE.has(verification.status)) {
      const dossier = buildDossier({ id: inv.id, claim, sources, facts, verification, profile, history: inv.history.map((h) => ({ at: h.at, status: h.status })) })
      evidence = dossier.evidence
      try {
        debate = await deliberate(dossier, slots, { rounds, maxRounds, charge, critical: verification.severity === 'critical' || claim.types.includes('compromised_release') })
      } catch (e) {
        log.warn?.(`Parliament: ${e.message}`)
      }
    }
    const outcome = applyParliament(verification, debate)

    Object.assign(inv, {
      state: 'done',
      status: outcome.status,
      review: outcome.review,
      reviewNote: outcome.note,
      verification,
      // what was actually looked at, without storing whole pages
      sources: sources.map(({ url, title, source, snippet, published, tier, origin, injection, readError, text }) => ({ url, title, source, snippet, published, tier, origin, injection, readError, fullTextRead: Boolean(text) })),
      evidence,
      parliament: debate && {
        synthesis: debate.synthesis,
        assessments: debate.assessments,
        failed: debate.failed,
        reviews: debate.reviews.map((r) => ({ seat: r.seat, assessment: r.assessment, summary: r.summary, challenges: r.challenges })),
        moves: debate.turns.flatMap((t) => t.moves.map((m) => ({ round: t.round, from: t.seat, ...m }))).slice(0, 36),
      },
      usage: { ...(debate?.usage ?? { calls: 0, estimatedTokens: 0, models: [] }), ms: Date.now() - started },
      verifiedAt: new Date().toISOString(),
    })
    inv.history = [...inv.history, { at: inv.verifiedAt, status: inv.status, review: inv.review }].slice(-10)
    return save(space.store, inv)
  }

  // Queue (or reuse) the investigations for a news scan's suspects.
  // -> { investigations: snapshot for the caller, done: Promise<this scan's finished investigations> }
  function submit({ space, suspects, packages = [], profile = {}, charge = () => {}, chargeSearch = () => {}, onDone = null }) {
    const now = []
    const pending = []
    for (const s of suspects.filter((x) => x.inStack && WORTH_IT.has(x.status)).slice(0, maxPerScan)) {
      const claim = claimOf(s, packages.find((p) => p.name === s.name && p.ecosystem === s.ecosystem))
      const raw = (s.sources ?? []).map((x) => ({ url: x.url, title: x.title, source: x.source, snippet: x.snippet, published: x.published }))
      const urls = raw.map((x) => x.url)
      const previous = list(space.store).filter((inv) => sameIncident(inv, claim, urls)).at(-1)
      const merged = [...new Map([...(previous?.sources ?? []), ...raw].map((x) => [x.url, x])).values()]
      const fingerprint = sha([claim.name, claim.ecosystem, claim.installed, [...claim.specs].sort(), merged.map((x) => x.url).sort(), [...claim.namedIds].sort(), s.status, (s.registrySignals ?? []).map((x) => x.id).sort()])

      // nothing new: reuse. One that couldn't be checked or reviewed is tried again.
      const settled = previous?.state === 'done' && previous.status !== 'source_unavailable' && !(slots && REVIEWABLE.has(previous.status) && previous.review === 'not_reviewed')
      if (previous && previous.fingerprint === fingerprint && (live.has(previous.id) || settled)) {
        now.push(previous)
        pending.push(live.get(previous.id) ?? Promise.resolve(previous))
        continue
      }
      const inv = {
        id: previous?.id ?? randomUUID(),
        incidentId: previous?.incidentId ?? sha([claim.ecosystem, claim.name, [...claim.namedIds].sort(), [...urls].sort()]),
        package: claim.name,
        ecosystem: claim.ecosystem,
        installedVersion: claim.installed,
        affectedVersions: claim.specs,
        types: claim.types,
        claim: claim.summary,
        namedIds: claim.namedIds,
        fingerprint,
        state: 'queued',
        status: previous?.status ?? null,
        sources: merged,
        history: previous?.history ?? [],
        createdAt: previous?.createdAt ?? new Date().toISOString(),
      }
      const mine = owners.get(space.store) ?? 0
      if (live.size >= maxQueued || mine >= maxQueuedPerAccount) {
        now.push({ ...inv, state: 'not_queued' })
        continue
      }
      save(space.store, inv)
      now.push(structuredClone(inv))
      const job = queue
        .then(async () => {
          const done = await investigate(space, inv, claim, merged, { profile, charge, chargeSearch })
          if (onDone) await onDone(done)
          return done
        })
        .catch(async (e) => {
          log.warn?.(`Investigation failed: ${e.message}`)
          const failed = save(space.store, { ...inv, state: 'failed' })
          // the caller still gets told, so a warning is never lost with the review
          await Promise.resolve(onDone?.(failed)).catch(() => {})
          return failed
        })
        .finally(() => {
          live.delete(inv.id)
          owners.set(space.store, owners.get(space.store) - 1)
        })
      owners.set(space.store, mine + 1)
      live.set(inv.id, job)
      queue = job
      pending.push(job)
    }
    return { investigations: now, done: Promise.all(pending).then((all) => all.filter((x) => x.state === 'done')) }
  }

  // For the package test: what is already known about each tested package. The verdict is re-applied
  // to the version in THIS test, which may differ from the one investigated.
  function forResults(store, results) {
    const done = list(store).filter((x) => x.verification)
    return results.map((r) => {
      const mine = done
        .filter((x) => x.package === r.name && x.ecosystem === r.ecosystem)
        .map((x) => {
          const same = x.installedVersion === r.version
          const app = same ? x.verification.applicability : applicability({ name: r.name, installed: r.version, inStack: true, specs: x.affectedVersions }, [])
          const status = same ? x.status : app === 'unaffected' ? 'not_applicable' : 'insufficient_evidence'
          return { id: x.id, incidentId: x.incidentId, status, applicability: app, review: x.review, claim: x.claim, testedVersion: x.installedVersion, verifiedAt: x.verifiedAt }
        })
      return mine.length ? { ...r, investigations: mine } : r
    })
  }

  return { submit, list, forResults }
}
