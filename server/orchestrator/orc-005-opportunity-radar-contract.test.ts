import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  scoreOpportunity,
  assertNoDuplicateInstruments,
  rankEngineOpportunities,
} from '../../shared/opportunity-radar-contract.ts'
import type { OpportunityCandidate, OpportunityScoringConfig } from '../../shared/opportunity-radar-contract.ts'

const CONFIG: OpportunityScoringConfig = { horizonScaleDays: 5, maxSpreadBps: 100 }

function candidate(overrides?: Partial<OpportunityCandidate>): OpportunityCandidate {
  return {
    engine: 'US_EQUITY',
    instrumentId: 'AAPL',
    ev: { status: 'READY', expectedNetMinor: 1000 },
    riskUnits: 10,
    horizonDays: 5,
    liquidity: { avgDailyVolume: 1_000_000, bidAskSpreadBps: 10 },
    dataAgeMs: 1000,
    maxDataAgeMs: 60_000,
    ...overrides,
  }
}

// --- scoreOpportunity ------------------------------------------------------------------------------

test('ORC-005 scoreOpportunity: scores a clean candidate with risk-adjusted EV, horizon and liquidity factors', () => {
  const result = scoreOpportunity(candidate(), CONFIG)
  assert.equal(result.status, 'SCORED')
  assert.equal(result.riskAdjustedEv, 100) // 1000 / 10
  assert.equal(result.horizonFactor, 0.5) // 5 / (5 + 5)
  assert.equal(result.liquidityFactor, 0.9) // 1 - 10/100
  assert.equal(result.score, 100 * 0.5 * 0.9)
  assert.deepEqual(result.reasons, [])
})

test('ORC-005 scoreOpportunity: nearer horizon scores higher than a farther one, all else equal', () => {
  const near = scoreOpportunity(candidate({ horizonDays: 1 }), CONFIG)
  const far = scoreOpportunity(candidate({ horizonDays: 20 }), CONFIG)
  assert.ok((near.score as number) > (far.score as number))
})

test('ORC-005 scoreOpportunity: a tighter spread scores higher than a wider one, all else equal', () => {
  const tight = scoreOpportunity(candidate({ liquidity: { avgDailyVolume: 1_000_000, bidAskSpreadBps: 5 } }), CONFIG)
  const wide = scoreOpportunity(candidate({ liquidity: { avgDailyVolume: 1_000_000, bidAskSpreadBps: 80 } }), CONFIG)
  assert.ok((tight.score as number) > (wide.score as number))
})

test('ORC-005 scoreOpportunity: liquidity factor floors at 0 when spread meets or exceeds maxSpreadBps', () => {
  const result = scoreOpportunity(candidate({ liquidity: { avgDailyVolume: 1_000_000, bidAskSpreadBps: 150 } }), CONFIG)
  assert.equal(result.liquidityFactor, 0)
  assert.equal(result.score, 0)
})

test('ORC-005 scoreOpportunity: excludes stale data and never produces a score', () => {
  const result = scoreOpportunity(candidate({ dataAgeMs: 61_000, maxDataAgeMs: 60_000 }), CONFIG)
  assert.equal(result.status, 'EXCLUDED')
  assert.deepEqual(result.reasons, ['STALE_DATA'])
  assert.equal(result.score, null)
})

test('ORC-005 scoreOpportunity: excludes an abstaining EV summary', () => {
  const result = scoreOpportunity(candidate({ ev: { status: 'ABSTAIN_INSUFFICIENT_OUTCOMES', expectedNetMinor: null } }), CONFIG)
  assert.equal(result.status, 'EXCLUDED')
  assert.deepEqual(result.reasons, ['ABSTAIN_EV'])
})

test('ORC-005 scoreOpportunity: excludes a READY EV with a null expectedNetMinor as malformed/abstain', () => {
  const result = scoreOpportunity(candidate({ ev: { status: 'READY', expectedNetMinor: null } }), CONFIG)
  assert.equal(result.status, 'EXCLUDED')
  assert.deepEqual(result.reasons, ['ABSTAIN_EV'])
})

test('ORC-005 scoreOpportunity: excludes non-positive risk units', () => {
  const zero = scoreOpportunity(candidate({ riskUnits: 0 }), CONFIG)
  assert.deepEqual(zero.reasons, ['INVALID_RISK_UNITS'])
  const negative = scoreOpportunity(candidate({ riskUnits: -5 }), CONFIG)
  assert.deepEqual(negative.reasons, ['INVALID_RISK_UNITS'])
})

test('ORC-005 scoreOpportunity: excludes invalid liquidity evidence (non-positive volume or negative spread)', () => {
  const noVolume = scoreOpportunity(candidate({ liquidity: { avgDailyVolume: 0, bidAskSpreadBps: 10 } }), CONFIG)
  assert.deepEqual(noVolume.reasons, ['INVALID_LIQUIDITY'])
  const negSpread = scoreOpportunity(candidate({ liquidity: { avgDailyVolume: 1000, bidAskSpreadBps: -1 } }), CONFIG)
  assert.deepEqual(negSpread.reasons, ['INVALID_LIQUIDITY'])
})

test('ORC-005 scoreOpportunity: can accumulate multiple exclusion reasons at once', () => {
  const result = scoreOpportunity(candidate({ riskUnits: 0, dataAgeMs: 999_999 }), CONFIG)
  assert.ok(result.reasons.includes('INVALID_RISK_UNITS'))
  assert.ok(result.reasons.includes('STALE_DATA'))
})

test('ORC-005 scoreOpportunity: a negative risk-adjusted EV is dampened toward zero by the discount factors, never flipped positive', () => {
  const result = scoreOpportunity(candidate({ ev: { status: 'READY', expectedNetMinor: -1000 } }), CONFIG)
  assert.equal(result.riskAdjustedEv, -100)
  assert.ok((result.score as number) < 0)
  assert.ok((result.score as number) > -100) // discounted toward zero by horizonFactor*liquidityFactor < 1
})

test('ORC-005 scoreOpportunity: rejects invalid engine id', () => {
  assert.throws(() => scoreOpportunity(candidate({ engine: 'CRYPTO' as never }), CONFIG), /invalid engine id/)
})

test('ORC-005 scoreOpportunity: rejects blank instrumentId', () => {
  assert.throws(() => scoreOpportunity(candidate({ instrumentId: '  ' }), CONFIG), /invalid instrumentId/)
})

test('ORC-005 scoreOpportunity: rejects invalid scoring config', () => {
  assert.throws(() => scoreOpportunity(candidate(), { horizonScaleDays: 0, maxSpreadBps: 100 }), /invalid horizonScaleDays/)
  assert.throws(() => scoreOpportunity(candidate(), { horizonScaleDays: 5, maxSpreadBps: -1 }), /invalid maxSpreadBps/)
})

// --- assertNoDuplicateInstruments --------------------------------------------------------------

test('ORC-005 assertNoDuplicateInstruments: allows distinct instruments', () => {
  assert.doesNotThrow(() => assertNoDuplicateInstruments([
    candidate({ instrumentId: 'AAPL' }),
    candidate({ instrumentId: 'MSFT' }),
  ]))
})

test('ORC-005 assertNoDuplicateInstruments: rejects a duplicate instrument in the same engine (double counting)', () => {
  assert.throws(() => assertNoDuplicateInstruments([
    candidate({ instrumentId: 'AAPL' }),
    candidate({ instrumentId: 'AAPL' }),
  ]), /duplicate instrument in opportunity batch \(double counting\): US_EQUITY:AAPL/)
})

test('ORC-005 assertNoDuplicateInstruments: the same instrumentId under different engines is not a duplicate', () => {
  assert.doesNotThrow(() => assertNoDuplicateInstruments([
    candidate({ engine: 'US_EQUITY', instrumentId: 'SAME' }),
    candidate({ engine: 'US_OPTIONS', instrumentId: 'SAME' }),
  ]))
})

// --- rankEngineOpportunities ---------------------------------------------------------------------

test('ORC-005 rankEngineOpportunities: ranks scored candidates by score descending, excluded ones last', () => {
  const candidates = [
    candidate({ instrumentId: 'LOW', ev: { status: 'READY', expectedNetMinor: 100 } }),
    candidate({ instrumentId: 'HIGH', ev: { status: 'READY', expectedNetMinor: 5000 } }),
    candidate({ instrumentId: 'STALE', dataAgeMs: 999_999 }),
  ]
  const ranked = rankEngineOpportunities(candidates, CONFIG)
  assert.deepEqual(ranked.map(r => r.instrumentId), ['HIGH', 'LOW', 'STALE'])
  assert.equal(ranked[0].status, 'SCORED')
  assert.equal(ranked[2].status, 'EXCLUDED')
})

test('ORC-005 rankEngineOpportunities: never combines two instruments\' expectedNetMinor into one blended score', () => {
  const candidates = [
    candidate({ instrumentId: 'A', ev: { status: 'READY', expectedNetMinor: 1000 } }),
    candidate({ instrumentId: 'B', ev: { status: 'READY', expectedNetMinor: 2000 } }),
  ]
  const ranked = rankEngineOpportunities(candidates, CONFIG)
  const a = ranked.find(r => r.instrumentId === 'A')!
  const b = ranked.find(r => r.instrumentId === 'B')!
  // Each score is traceable to its own instrument's EV alone (100 and 200 risk-adjusted respectively),
  // never a sum (which would be 300) or any other combination of the two.
  assert.equal(a.riskAdjustedEv, 100)
  assert.equal(b.riskAdjustedEv, 200)
  assert.ok(!ranked.some(r => (r as unknown as { portfolioExpectedNetMinor?: unknown }).portfolioExpectedNetMinor !== undefined))
})

test('ORC-005 rankEngineOpportunities: rejects mixing engines in one batch (motor içi enforcement)', () => {
  assert.throws(() => rankEngineOpportunities([
    candidate({ engine: 'US_EQUITY', instrumentId: 'AAPL' }),
    candidate({ engine: 'US_OPTIONS', instrumentId: 'AAPL-OPT' }),
  ], CONFIG), /rankEngineOpportunities received candidates from more than one engine/)
})

test('ORC-005 rankEngineOpportunities: rejects a duplicate instrument within the batch', () => {
  assert.throws(() => rankEngineOpportunities([
    candidate({ instrumentId: 'AAPL' }),
    candidate({ instrumentId: 'AAPL' }),
  ], CONFIG), /duplicate instrument/)
})

test('ORC-005 rankEngineOpportunities: rejects an empty candidates list', () => {
  assert.throws(() => rankEngineOpportunities([], CONFIG), /invalid candidates list/)
})

test('ORC-005 rankEngineOpportunities: works for a single-candidate BIST batch (recommendation-only engine)', () => {
  const ranked = rankEngineOpportunities([candidate({ engine: 'BIST', instrumentId: 'THYAO' })], CONFIG)
  assert.equal(ranked.length, 1)
  assert.equal(ranked[0].engine, 'BIST')
  assert.equal(ranked[0].status, 'SCORED')
})
