import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { UsForwardRecord } from '../../shared/us-market.ts'
import type { ReplayBar } from '../backtest/strategy-replay.ts'
import { assessUsForward } from './forward.ts'

const first = Date.parse('2026-12-04T15:00:00.000Z')
const step = 15 * 60_000
const iso = (at: number) => new Date(at).toISOString()
const record: UsForwardRecord = {
  id: 'episode', scanId: 'scan', symbol: 'ABC', exchange: 'NYSE', feed: 'iex', session: '2026-12-04',
  publishedAt: iso(first - 40_000), decisionVersion: 'decision', policyVersion: 'policy', strategy: 'EMA_V2',
  strategyVersion: 'strategy', score: 75, entry: 100, stop: 98, target: 104,
  firstBar: first, regular: { open: first - 2 * step, close: first + 4 * step },
  rule: { version: 'test', commissionBps: 2, slippageBps: 5, maxHoldBars: 12 },
  status: 'OPEN', coverage: 'PENDING', outcome: null, resolvedAt: null,
}
const candle = (index: number, high: number, low: number, delay = 60_000): ReplayBar => ({
  start: iso(first + index * step),
  end: iso(first + (index + 1) * step),
  observedAt: iso(first + (index + 1) * step + delay),
  open: 101, high, low, close: 101, volume: 1000,
})

test('original observations are pending until the future exit is observable', () => {
  const bars = [candle(-1, 104, 97), candle(0, 102, 99), candle(1, 105, 100)]
  const pending = assessUsForward(record, bars, [], first + step + 65_000)
  assert.equal(pending.record.status, 'OPEN')
  const result = assessUsForward(record, bars, [], first + 2 * step + 65_000)
  assert.equal(result.record.status, 'TARGET')
  assert.equal(result.record.coverage, 'TIMELY')
  assert.equal(result.record.outcome?.entryAt, iso(first))
  assert.equal(result.record.outcome?.outcomeObservedAt, bars[2].observedAt)
  assert.equal(result.next, null)
})

test('late recovered observations and missing data retain separate coverage', () => {
  const late = assessUsForward(record, [candle(0, 102, 99, 23 * 60_000), candle(1, 105, 100)], [],
    first + 3 * step)
  assert.equal(late.record.status, 'TARGET')
  assert.equal(late.record.coverage, 'LATE')
  const missing = assessUsForward(record, [candle(1, 105, 100)], [], record.regular.close + 24 * 60 * 60_000)
  assert.equal(missing.record.status, 'DATA_MISSING')
  assert.equal(missing.record.outcome?.status, 'DATA_MISSING')
  assert.equal(missing.record.coverage, 'INSUFFICIENT')
})
