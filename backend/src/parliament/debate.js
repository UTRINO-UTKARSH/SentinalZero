// Blind review -> cross-examination -> chair. Every turn is its own model call with its own history.
// A seat that fails is recorded as failed; it never counts as agreeing.
import { DEFAULT_FIX_MODELS, estimateTokens, GroqChain } from '../groq.js'
import { CHAIR_PROMPT, MEMBERS, SEATS, challengePrompt, digest, reviewPrompt } from './members.js'
import { parseReview, parseSynthesis, parseTurn } from './schemas.js'

// Model slots, replaceable without touching the seats: comma-separated ids, first available one wins
export function modelSlots(env, { fetchImpl = fetch } = {}) {
  const chain = (value) =>
    new GroqChain({
      apiKey: env.GROQ_API_KEY,
      models: String(value || DEFAULT_FIX_MODELS.join(',')).split(','),
      fetchImpl,
      maxPromptTokens: Number(env.SZ_PARLIAMENT_PROMPT_TOKENS ?? 3500),
      maxOutputTokens: Number(env.SZ_PARLIAMENT_OUTPUT_TOKENS ?? 1500),
      // a background job can afford to wait for the per-minute budget
      maxWaitMs: 65_000,
      primaryWaitMs: 65_000,
      log: {},
    })
  const reasoning = chain(env.GROQ_MODEL_REASONING)
  return { reasoning, chair: env.GROQ_MODEL_CHAIR ? chain(env.GROQ_MODEL_CHAIR) : reasoning }
}

export async function deliberate(dossier, slots, { rounds = 1, maxRounds = 2, maxCalls = 22, charge = () => {}, critical = false } = {}) {
  const usage = { calls: 0, estimatedTokens: 0, models: [] }
  const failed = []

  // one call, validated; an unusable reply gets one retry that says what was wrong
  async function ask(slot, { system, user, history = [] }, parse) {
    let problem = 'no reply'
    for (let attempt = 0; attempt < 2; attempt++) {
      if (usage.calls >= maxCalls) throw new Error('call budget for this investigation is used up')
      charge()
      usage.calls++
      const extra = attempt ? [...history, { role: 'user', content: `Your last reply was rejected (${problem.slice(0, 200)}). Reply again with valid JSON only.` }] : history
      try {
        const r = await slot.json({ system, user, history: extra, maxTokens: 1500 })
        usage.estimatedTokens += estimateTokens(system + user + JSON.stringify(extra) + JSON.stringify(r.data))
        if (r.model && !usage.models.includes(r.model)) usage.models.push(r.model)
        return parse(r.data)
      } catch (e) {
        problem = e.message
        if (e.status === 429 || e.status === 401) break // retrying now only burns budget
      }
    }
    throw new Error(problem)
  }
  const fail = (seat, stage, e) => failed.push({ seat, stage, error: String(e.message).slice(0, 200) })

  const reviews = []
  for (const m of MEMBERS) {
    try {
      reviews.push(await ask(slots.reasoning, { system: reviewPrompt(m), user: dossier.prompt }, (d) => parseReview(d, m.seat, dossier)))
    } catch (e) {
      fail(m.seat, 'review', e)
    }
  }

  const turns = []
  // challenges aimed at this seat that it hasn't had a turn to answer yet
  const unanswered = (seat) => {
    const since = turns.findLastIndex((t) => t.seat === seat)
    return turns.slice(since + 1).flatMap((t) => t.moves.filter((m) => m.type === 'challenge' && m.to === seat).map((m) => ({ from: t.seat, text: m.text })))
  }
  const speak = async (own, round) => {
    const m = MEMBERS.find((x) => x.seat === own.seat)
    const asked = unanswered(own.seat)
    const history = [
      { role: 'assistant', content: JSON.stringify(own) },
      // each seat sees what was said before it, so challenges can be answered in the same round
      { role: 'user', content: challengePrompt(digest(reviews, turns, own.seat), JSON.stringify(asked.slice(0, 5))) },
    ]
    try {
      turns.push({ ...(await ask(slots.reasoning, { system: reviewPrompt(m), user: dossier.prompt, history }, (d) => parseTurn(d, own.seat, SEATS, dossier))), round })
    } catch (e) {
      fail(own.seat, `debate ${round}`, e)
    }
  }
  if (reviews.length >= 2) {
    for (let round = 1; round <= rounds; round++) for (const own of reviews) await speak(own, round)
    // one more round: everyone if something critical is still disputed, otherwise only seats that owe an answer
    for (let round = rounds + 1; round <= maxRounds; round++) {
      const disputed = critical && new Set(turns.filter((t) => t.round === round - 1).map((t) => t.assessment)).size > 1
      const speakers = reviews.filter((r) => disputed || unanswered(r.seat).length)
      if (!speakers.length) break
      for (const own of speakers) await speak(own, round)
    }
  }

  let synthesis = null
  // the chair needs a quorum, including the two seats whose job is to object
  const present = new Set(reviews.map((r) => r.seat))
  if (reviews.length >= 4 && present.has('skeptic') && present.has('evidence_verifier')) {
    try {
      const user = `${dossier.prompt}\nReviews and debate (untrusted opinions):\n${digest(reviews, turns, null)}`
      synthesis = await ask(slots.chair, { system: CHAIR_PROMPT, user }, (d) => parseSynthesis(d, dossier))
    } catch (e) {
      fail('chair', 'synthesis', e)
    }
  }
  const assessments = Object.fromEntries(reviews.map((r) => [r.seat, turns.filter((t) => t.seat === r.seat).at(-1)?.assessment ?? r.assessment]))
  return { reviews, turns, synthesis, failed, assessments, usage }
}
