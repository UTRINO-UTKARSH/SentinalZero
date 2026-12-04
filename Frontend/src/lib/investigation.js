export const INVESTIGATION_STATUS = {
  verified: { label: 'Verified', tone: 'red' },
  early_warning: { label: 'Early warning', tone: 'red' },
  insufficient_evidence: { label: 'Insufficient evidence', tone: 'amber' },
  contradicted: { label: 'Contradicted', tone: 'default' },
  source_unavailable: { label: 'Could not verify', tone: 'amber' },
  not_applicable: { label: 'Does not apply to you', tone: 'default' },
}

// The status to show for a news suspect: a finished review overrides the first-pass status
const AS_SUSPECT = {
  verified: 'confirmed',
  early_warning: 'early-warning',
  insufficient_evidence: 'single-source',
  contradicted: 'contradicted',
  source_unavailable: 'source-unavailable',
  not_applicable: 'other-version',
}
export const shownStatus = (s) => (s.investigation?.state === 'done' ? (AS_SUSPECT[s.investigation.status] ?? s.status) : s.status)

export const seatName = (seat) => String(seat).replaceAll('_', ' ')
