import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  optionTradeExcursion, optionImplementationShortfall, summarizeOptionExitExperiments,
} from '../../shared/option-exit-experiment.ts'
import type { OptionExitExperimentRecord } from '../../shared/option-exit-experiment.ts'

// --- optionTradeExcursion (MFE/MAE) -------------------------------------------------------------

test('MFE/MAE match the same risk-normalized formula the equity ledger already uses', () => {
  // entry 2.00, stop 1.50 -> risk 0.50. Bids: 2.00, 2.50 (up 1R), 1.75 (down -0.5R), 2.25 (up 0.5R)
  const result = optionTradeExcursion({
    entry: 2.0, stop: 1.5,
    quotes: [
      { at: '2026-12-23T15:00:00Z', bid: 2.0 },
      { at: '2026-12-23T15:05:00Z', bid: 2.5 },
      { at: '2026-12-23T15:10:00Z', bid: 1.75 },
      { at: '2026-12-23T15:15:00Z', bid: 2.25 },
    ],
  })
  assert.equal(result.status, 'READY')
  assert.equal(result.mfeR, 1)
  assert.equal(result.maeR, -0.5)
  assert.equal(result.sampleCount, 4)
})

test('a single quote at entry yields zero MFE and MAE', () => {
  const result = optionTradeExcursion({ entry: 3.0, stop: 2.0, quotes: [{ at: '2026-12-23T15:00:00Z', bid: 3.0 }] })
  assert.equal(result.status, 'READY')
  assert.equal(result.mfeR, 0)
  assert.equal(result.maeR, 0)
})

test('non-positive risk (stop at or above entry), empty quotes, or invalid prices are blocked, never estimated', () => {
  assert.equal(optionTradeExcursion({ entry: 2.0, stop: 2.0, quotes: [{ at: '2026-12-23T15:00:00Z', bid: 2.0 }] }).status, 'BLOCKED')
  assert.equal(optionTradeExcursion({ entry: 2.0, stop: 2.5, quotes: [{ at: '2026-12-23T15:00:00Z', bid: 2.0 }] }).status, 'BLOCKED')
  assert.equal(optionTradeExcursion({ entry: 2.0, stop: 1.5, quotes: [] }).status, 'BLOCKED')
  assert.equal(optionTradeExcursion({ entry: -1, stop: 1.5, quotes: [{ at: '2026-12-23T15:00:00Z', bid: 2.0 }] }).status, 'BLOCKED')
})

test('out-of-order or negative-bid quotes are rejected rather than silently sorted or clamped', () => {
  const outOfOrder = optionTradeExcursion({
    entry: 2.0, stop: 1.5,
    quotes: [{ at: '2026-12-23T15:10:00Z', bid: 2.1 }, { at: '2026-12-23T15:00:00Z', bid: 2.2 }],
  })
  assert.equal(outOfOrder.status, 'BLOCKED')
  const negativeBid = optionTradeExcursion({ entry: 2.0, stop: 1.5, quotes: [{ at: '2026-12-23T15:00:00Z', bid: -0.1 }] })
  assert.equal(negativeBid.status, 'BLOCKED')
})

// --- optionImplementationShortfall --------------------------------------------------------------

test('a fill worse than the decided exit reference is a positive cost', () => {
  const result = optionImplementationShortfall({ decisionReferencePrice: 2.0, realizedFillPrice: 1.9, quantity: 3, multiplier: 100 })
  assert.equal(result.status, 'READY')
  assert.equal(result.shortfallUsd, 30) // (2.00-1.90)*100*3
  assert.equal(result.shortfallPercent, 5)
})

test('a fill better than the decided exit reference is a negative shortfall (price improvement)', () => {
  const result = optionImplementationShortfall({ decisionReferencePrice: 2.0, realizedFillPrice: 2.1, quantity: 1, multiplier: 100 })
  assert.equal(result.status, 'READY')
  assert.equal(result.shortfallUsd, -10)
})

test('an exact fill at the decision reference is zero shortfall', () => {
  const result = optionImplementationShortfall({ decisionReferencePrice: 2.0, realizedFillPrice: 2.0, quantity: 2, multiplier: 100 })
  assert.equal(result.shortfallUsd, 0)
})

test('an unverified multiplier, invalid reference price, or invalid quantity blocks rather than guesses', () => {
  assert.equal(optionImplementationShortfall({ decisionReferencePrice: 2.0, realizedFillPrice: 1.9, quantity: 1, multiplier: 1 }).status, 'BLOCKED')
  assert.equal(optionImplementationShortfall({ decisionReferencePrice: 0, realizedFillPrice: 1.9, quantity: 1, multiplier: 100 }).status, 'BLOCKED')
  assert.equal(optionImplementationShortfall({ decisionReferencePrice: 2.0, realizedFillPrice: 1.9, quantity: 0, multiplier: 100 }).status, 'BLOCKED')
})

// --- summarizeOptionExitExperiments --------------------------------------------------------------

function record(overrides: Partial<OptionExitExperimentRecord> = {}): OptionExitExperimentRecord {
  return {
    reason: 'TRAILING_STOP',
    excursion: { status: 'READY', reasons: [], mfeR: 1, maeR: -0.2, sampleCount: 3 },
    shortfall: { status: 'READY', reasons: [], shortfallUsd: 5, shortfallPercent: 1 },
    returnPercent: 10,
    ...overrides,
  }
}

test('trades are bucketed by exit reason with simple averages, comparing policy variants', () => {
  const buckets = summarizeOptionExitExperiments([
    record({ reason: 'TRAILING_STOP', returnPercent: 20, excursion: { status: 'READY', reasons: [], mfeR: 2, maeR: -0.1, sampleCount: 2 } }),
    record({ reason: 'TRAILING_STOP', returnPercent: -10, excursion: { status: 'READY', reasons: [], mfeR: 0.5, maeR: -0.5, sampleCount: 2 } }),
    record({ reason: 'BREAK_EVEN', returnPercent: 0 }),
  ])
  const trailing = buckets.find(b => b.reason === 'TRAILING_STOP')!
  assert.equal(trailing.trades, 2)
  assert.equal(trailing.averageMfeR, 1.25)
  assert.equal(trailing.averageMaeR, -0.3)
  assert.equal(trailing.winRate, 50)
  const breakEven = buckets.find(b => b.reason === 'BREAK_EVEN')!
  assert.equal(breakEven.trades, 1)
  assert.equal(breakEven.winRate, 0)
})

test('a BLOCKED (unverifiable) excursion or shortfall is excluded from its bucket average, never estimated', () => {
  const buckets = summarizeOptionExitExperiments([
    record({ excursion: { status: 'BLOCKED', reasons: ['X'], mfeR: null, maeR: null, sampleCount: 0 } }),
    record(),
  ])
  const bucket = buckets[0]!
  assert.equal(bucket.trades, 2)
  assert.equal(bucket.averageMfeR, 1) // only the one READY excursion counted, not estimated for the blocked one
})

test('a record with no exit reason is bucketed as UNKNOWN rather than dropped', () => {
  const buckets = summarizeOptionExitExperiments([record({ reason: null })])
  assert.equal(buckets[0]!.reason, 'UNKNOWN')
})

test('an empty record set yields no buckets, never a fabricated zero-trade bucket', () => {
  assert.deepEqual(summarizeOptionExitExperiments([]), [])
})
