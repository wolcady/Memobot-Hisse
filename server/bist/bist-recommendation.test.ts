import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import {
  trackBistRecommendations, isTerminal,
} from '../../shared/bist-recommendation.ts'
import type { CandidateSignal, Quote, TrackingInput, Recommendation } from '../../shared/bist-recommendation.ts'

const NOW = Date.parse('2026-12-23T10:00:00Z')
const H = 3_600_000
const POLICY = { realtimeMaxMs: 20_000, delayedMaxMs: 900_000 }

function candidate(over: Partial<CandidateSignal> = {}): CandidateSignal {
  return {
    id: 'c1', instrumentId: 'AKBNK', strategy: 'momentum', horizon: 1,
    entryValidFrom: NOW, expiresAt: NOW + H,
    entryReferenceMinor: 10_000, stopReferenceMinor: 9_500, takeReferenceMinor: 10_800,
    status: 'PAPER_CANDIDATE', activationEligible: false,
    ...over,
  }
}
function quote(over: Partial<Quote> = {}): Quote {
  return { priceMinor: 10_000, observedAt: NOW, source: 'borsapy', feedLatencyMs: 1_000, ...over }
}
function run(over: Partial<TrackingInput> = {}): ReturnType<typeof trackBistRecommendations> {
  return trackBistRecommendations({ now: NOW, policy: POLICY, candidates: [], prior: [], quotes: {}, ...over })
}
function rec(result: ReturnType<typeof trackBistRecommendations>, id = 'c1'): Recommendation {
  return result.recommendations.find(r => r.id === id)!
}

test('a well-formed candidate is admitted PENDING_ENTRY with no prior observation', () => {
  const r = run({ candidates: [candidate()] })
  assert.equal(r.admitted, 1)
  assert.deepEqual(r.reasons, [])
  const row = rec(r)
  assert.equal(row.state, 'PENDING_ENTRY')
  assert.equal(row.delayLabel, 'UNKNOWN')
  assert.equal(row.enteredAt, null)
  assert.equal(row.simulation, null)
  assert.equal(row.execution, 'NO_ORDERS')
})

test('malformed or price-inverted candidates are rejected with a reason and never admitted', () => {
  const malformed = run({ candidates: [candidate({ id: '' })] })
  assert.equal(malformed.admitted, 0)
  assert.ok(malformed.reasons.some(x => x.startsWith('MALFORMED_CANDIDATE')))
  assert.equal(malformed.recommendations.length, 0)

  const activationEligible = run({ candidates: [candidate({ activationEligible: true as unknown as false })] })
  assert.equal(activationEligible.admitted, 0)

  for (const bad of [
    { stopReferenceMinor: 10_000 }, // stop must be strictly below entry
    { takeReferenceMinor: 10_000 }, // take must be strictly above entry
    { expiresAt: NOW }, // window must be non-empty
    { entryReferenceMinor: 0 },
  ]) {
    const r = run({ candidates: [candidate(bad)] })
    assert.equal(r.admitted, 0, JSON.stringify(bad))
    assert.ok(r.reasons.some(x => x.startsWith('INVALID_PRICE_LEVELS')), JSON.stringify(bad))
  }
})

test('duplicate candidate id within one batch admits only the first and records a reason', () => {
  const r = run({ candidates: [candidate(), candidate({ strategy: 'breakout' })] })
  assert.equal(r.admitted, 1)
  assert.ok(r.reasons.includes('DUPLICATE_CANDIDATE_ID:c1'))
})

test('re-supplying an already-tracked id is a no-op, never a reset', () => {
  const first = run({ candidates: [candidate()] })
  const touched = trackBistRecommendations({
    now: NOW + 10, policy: POLICY, candidates: [candidate()], prior: first.recommendations, quotes: {},
  })
  assert.equal(touched.admitted, 0)
  assert.equal(touched.recommendations.length, 1)
})

test('entry only happens inside the window and only on a trusted quote', () => {
  const admitted = run({ candidates: [candidate()] }).recommendations

  const tooEarly = trackBistRecommendations({
    now: NOW - 1, policy: POLICY, candidates: [], prior: admitted, quotes: { AKBNK: quote() },
  })
  assert.equal(rec(tooEarly).state, 'PENDING_ENTRY')

  const untrusted = trackBistRecommendations({
    now: NOW + 1, policy: POLICY, candidates: [], prior: admitted,
    quotes: { AKBNK: quote({ feedLatencyMs: 2_000_000 }) },
  })
  assert.equal(rec(untrusted).state, 'PENDING_ENTRY')
  assert.equal(rec(untrusted).delayLabel, 'STALE')
  assert.ok(rec(untrusted).reasons.includes('ENTRY_WINDOW_OPEN_QUOTE_UNTRUSTED'))

  const entered = trackBistRecommendations({
    now: NOW + 1, policy: POLICY, candidates: [], prior: admitted, quotes: { AKBNK: quote() },
  })
  assert.equal(rec(entered).state, 'ACTIVE')
  assert.equal(rec(entered).enteredAt, NOW + 1)
  assert.equal(rec(entered).simulation, null)
})

test('a recommendation never entered expires once its entry window elapses', () => {
  const admitted = run({ candidates: [candidate()] }).recommendations
  const expired = trackBistRecommendations({
    now: NOW + H, policy: POLICY, candidates: [], prior: admitted, quotes: {},
  })
  assert.equal(rec(expired).state, 'EXPIRED')
  assert.equal(rec(expired).resolvedAt, NOW + H)
  assert.equal(rec(expired).simulation, null)
  assert.ok(rec(expired).reasons.includes('ENTRY_WINDOW_ELAPSED'))
})

function enter(now = NOW): Recommendation[] {
  const admitted = run({ now, candidates: [candidate({ entryValidFrom: now, expiresAt: now + H })] }).recommendations
  return trackBistRecommendations({
    now: now + 1, policy: POLICY, candidates: [], prior: admitted, quotes: { AKBNK: quote({ observedAt: now + 1 }) },
  }).recommendations
}

test('a trusted quote touching the stop reference resolves STOP_HIT at the stop price, never the raw touch', () => {
  const active = enter()
  const r = trackBistRecommendations({
    now: NOW + 2, policy: POLICY, candidates: [], prior: active,
    quotes: { AKBNK: quote({ observedAt: NOW + 2, priceMinor: 9_200 }) },
  })
  const row = rec(r)
  assert.equal(row.state, 'STOP_HIT')
  assert.ok(isTerminal(row.state))
  assert.equal(row.simulation?.exitMinor, 9_500)
  assert.ok(row.simulation!.grossReturn < 0)
  assert.equal(row.simulation?.note, 'SIMULATION_NOT_REAL_ORDER')
})

test('a trusted quote touching the take reference resolves TARGET_HIT at the take price', () => {
  const active = enter()
  const r = trackBistRecommendations({
    now: NOW + 2, policy: POLICY, candidates: [], prior: active,
    quotes: { AKBNK: quote({ observedAt: NOW + 2, priceMinor: 11_500 }) },
  })
  const row = rec(r)
  assert.equal(row.state, 'TARGET_HIT')
  assert.equal(row.simulation?.exitMinor, 10_800)
  assert.ok(row.simulation!.grossReturn > 0)
})

test('an untrusted quote at or beyond the stop/take level never resolves a touch', () => {
  const active = enter()
  const r = trackBistRecommendations({
    now: NOW + 2, policy: POLICY, candidates: [], prior: active,
    quotes: { AKBNK: quote({ observedAt: NOW + 2, priceMinor: 9_000, feedLatencyMs: 2_000_000 }) },
  })
  const row = rec(r)
  assert.equal(row.state, 'ACTIVE')
  assert.equal(row.delayLabel, 'STALE')
  assert.ok(row.reasons.includes('QUOTE_UNTRUSTED_NO_TOUCH_CHECK'))
})

test('horizon expiry with a trusted quote marks to last quote; without one the exit stays unknown', () => {
  const active = enter()
  const withQuote = trackBistRecommendations({
    now: NOW + H, policy: POLICY, candidates: [], prior: active,
    quotes: { AKBNK: quote({ observedAt: NOW + H, priceMinor: 10_200 }) },
  })
  const marked = rec(withQuote)
  assert.equal(marked.state, 'EXPIRED')
  assert.equal(marked.simulation?.exitMinor, 10_200)
  assert.ok(marked.reasons.includes('HORIZON_EXPIRED_MARKED_TO_LAST_QUOTE'))

  const withoutQuote = trackBistRecommendations({
    now: NOW + H, policy: POLICY, candidates: [], prior: active, quotes: {},
  })
  const unknownExit = rec(withoutQuote)
  assert.equal(unknownExit.state, 'EXPIRED')
  assert.equal(unknownExit.simulation, null)
  assert.ok(unknownExit.reasons.includes('HORIZON_EXPIRED_EXIT_PRICE_UNKNOWN'))
})

test('terminal states never reopen regardless of later quotes or time', () => {
  const active = enter()
  const hit = trackBistRecommendations({
    now: NOW + 2, policy: POLICY, candidates: [], prior: active,
    quotes: { AKBNK: quote({ observedAt: NOW + 2, priceMinor: 11_500 }) },
  }).recommendations
  assert.equal(rec({ recommendations: hit, admitted: 0, reasons: [] }).state, 'TARGET_HIT')
  const after = trackBistRecommendations({
    now: NOW + 3, policy: POLICY, candidates: [], prior: hit,
    quotes: { AKBNK: quote({ observedAt: NOW + 3, priceMinor: 1 }) },
  })
  assert.deepEqual(after.recommendations, hit)
})

test('an invalid evaluation time or delay policy fails closed and does not advance any recommendation', () => {
  const admitted = run({ candidates: [candidate()] }).recommendations
  const badTime = trackBistRecommendations({
    now: NaN, policy: POLICY, candidates: [], prior: admitted, quotes: { AKBNK: quote() },
  })
  assert.ok(badTime.reasons.includes('INVALID_EVALUATION_TIME'))
  assert.equal(rec(badTime).state, 'PENDING_ENTRY')

  const badPolicy = trackBistRecommendations({
    now: NOW + 1, policy: { realtimeMaxMs: 10, delayedMaxMs: 5 }, candidates: [], prior: admitted,
    quotes: { AKBNK: quote() },
  })
  assert.ok(badPolicy.reasons.includes('DELAY_POLICY_INVALID'))
  assert.equal(rec(badPolicy).state, 'PENDING_ENTRY')
})

test('delay label reflects both declared feed latency and observation age, and missing data is unknown', () => {
  const admitted = run({ candidates: [candidate()] }).recommendations
  const label = (q: Quote | null, now = NOW + 1) =>
    rec(trackBistRecommendations({ now, policy: POLICY, candidates: [], prior: admitted, quotes: { AKBNK: q } })).delayLabel
  assert.equal(label(null), 'UNKNOWN')
  assert.equal(label(quote({ observedAt: NOW + 1, feedLatencyMs: 5_000 })), 'REALTIME')
  assert.equal(label(quote({ observedAt: NOW + 1, feedLatencyMs: 300_000 })), 'DELAYED')
  assert.equal(label(quote({ observedAt: NOW + 1, feedLatencyMs: 2_000_000 })), 'STALE')
  assert.equal(label(quote({ observedAt: NOW - 2_000_000, feedLatencyMs: 1_000 })), 'STALE')
  assert.equal(label(quote({ priceMinor: 0 })), 'UNKNOWN')
  assert.equal(label(quote({ observedAt: NOW + 1_000 })), 'UNKNOWN') // future observation rejected
})

test('duplicate ids in the prior set are reported, not silently merged', () => {
  const admitted = run({ candidates: [candidate()] }).recommendations
  const r = trackBistRecommendations({
    now: NOW, policy: POLICY, candidates: [], prior: [admitted[0]!, admitted[0]!], quotes: {},
  })
  assert.ok(r.reasons.includes('DUPLICATE_PRIOR_ID'))
})

test('the recommendation surface has no coupling with the user\'s manual trade history, by source', () => {
  const source = readFileSync(fileURLToPath(new URL('../../shared/bist-recommendation.ts', import.meta.url)), 'utf8')
  for (const forbidden of ['portfolio', 'Portfolio', 'accounting', 'RecordedTrade', 'botAdvice', 'PortfolioTrade', 'manual']) {
    assert.ok(!source.includes(forbidden), 'forbidden coupling token found: ' + forbidden)
  }
})
