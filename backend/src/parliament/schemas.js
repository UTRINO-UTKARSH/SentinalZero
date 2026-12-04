// Everything a model returns is rebuilt field by field from what it is allowed to say. No schema
// library (the backend has no dependencies). A reply that doesn't fit throws; one that cites
// evidence, versions or advisory ids we never gave it has those parts removed.
import { advisoryIds } from '../threatmatch.js'

export const ASSESSMENTS = ['supported', 'disputed', 'insufficient']
export const VERDICTS = ['verified', 'contradicted', 'insufficient_evidence']
export const MOVES = ['challenge', 'defend', 'agree', 'concede', 'request']

const text = (v, max = 200) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '')
const list = (v, max = 4) => (Array.isArray(v) ? v : []).slice(0, max)

// versions / advisory ids in a model's sentence must exist in the dossier
export function grounded(sentence, dossier) {
  const ids = advisoryIds(sentence)
  const versions = sentence.match(/\b\d+\.\d+(?:\.\d+)+(?:-[0-9A-Za-z.]+)?/g) ?? []
  return [...ids, ...versions].every((x) => dossier.knownText.includes(x.toUpperCase()))
}

const strings = (v, dossier) => list(v).map((x) => text(x)).filter((x) => x && grounded(x, dossier))
const ids = (v, dossier) => list(v, 6).map(String).filter((id) => dossier.evidenceIds.has(id))
const safe = (v, max, dossier) => (grounded(text(v, max), dossier) ? text(v, max) : '(removed: named a version or advisory that is not in the evidence)')

// [{ text, evidence: ["E1"] }]: at least one real evidence id, or the claim is dropped
const cited = (v, dossier) =>
  list(v)
    .map((c) => ({ text: text(c?.text), evidence: ids(c?.evidence, dossier) }))
    .filter((c) => c.text && c.evidence.length && grounded(c.text, dossier))

export function parseReview(data, seat, dossier) {
  if (!ASSESSMENTS.includes(data?.assessment) || !text(data.summary)) throw new Error('needs "summary" and "assessment": supported|disputed|insufficient')
  return {
    seat,
    assessment: data.assessment,
    summary: safe(data.summary, 300, dossier),
    claims: cited(data.claims, dossier),
    supporting_evidence: ids(data.supporting_evidence, dossier),
    contradicting_evidence: ids(data.contradicting_evidence, dossier),
    concerns: strings(data.concerns, dossier),
    missing_evidence: strings(data.missing_evidence, dossier),
    challenges: strings(data.challenges, dossier),
    would_change_if: text(data.would_change_if),
  }
}

export function parseTurn(data, seat, seats, dossier) {
  if (!ASSESSMENTS.includes(data?.assessment) || !Array.isArray(data.moves)) throw new Error('needs "moves" (array) and "assessment"')
  const moves = list(data.moves)
    .map((m) => ({ type: m?.type, to: seats.includes(m?.to) && m.to !== seat ? m.to : null, text: text(m?.text, 240) }))
    .filter((m) => MOVES.includes(m.type) && m.text && grounded(m.text, dossier))
  return { seat, assessment: data.assessment, moves }
}

export function parseSynthesis(data, dossier) {
  if (!VERDICTS.includes(data?.provisional_verdict)) throw new Error('needs "provisional_verdict": verified|contradicted|insufficient_evidence')
  const s = (v) => strings(v, dossier)
  return {
    consensus: s(data.consensus),
    disagreements: s(data.disagreements),
    verified_claims: s(data.verified_claims),
    unsupported_claims: s(data.unsupported_claims),
    missing_evidence: s(data.missing_evidence),
    required_checks: s(data.required_checks),
    provisional_verdict: data.provisional_verdict,
    reasoning_summary: safe(data.reasoning_summary, 500, dossier),
  }
}
