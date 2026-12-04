// One real investigation against Groq and the public registries, with a made-up report about a real
// package. Spends Groq tokens (no Scrapingdog). Run: node --env-file=.env scripts/parliament-smoke.js
import { modelSlots } from '../src/parliament/debate.js'
import { createInvestigator } from '../src/parliament/index.js'
import { MemoryStore } from '../src/store.js'

const investigator = createInvestigator({ slots: modelSlots(process.env), githubToken: process.env.GITHUB_TOKEN || null, maxRounds: 1 })
const url = (u, title) => ({ url: u, title, source: 'test', snippet: title })
const { done } = investigator.submit({
  space: { store: new MemoryStore() },
  suspects: [
    {
      name: 'lodash',
      ecosystem: 'npm',
      inStack: true,
      yourVersion: '4.17.21',
      versions: ['4.17.21'],
      types: ['compromised_release'],
      namedIds: [],
      status: 'single-source',
      summary: 'Test report: lodash 4.17.21 maintainer account taken over',
      sources: [url('https://www.reddit.com/r/node/comments/test', 'I think lodash 4.17.21 got hijacked, not sure')],
    },
  ],
})
const [inv] = await done
const p = inv?.parliament
console.log(JSON.stringify({ state: inv?.state, status: inv?.status, review: inv?.review, assessments: p?.assessments, synthesis: p?.synthesis, failed: p?.failed, moves: p?.moves.slice(0, 5), usage: inv?.usage }, null, 2))
