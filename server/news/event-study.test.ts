import assert from 'node:assert/strict'
import { test } from 'node:test'
import { eventStudy } from './event-study.ts'

const bars = Array.from({ length: 12 }, (_, index) => {
  const marketReturn = (index % 5 - 2) / 100
  const effect = index === 8 ? 0.03 : index === 9 ? -0.01 : 0
  return {
    at: new Date(Date.parse('2026-01-05T09:00:00.000Z') + index * 60_000).toISOString(),
    marketReturn,
    assetReturn: 0.001 + 1.5 * marketReturn + effect,
  }
})
const base = {
  eventId: 'fixture-earnings-1', kind: 'earnings' as const,
  eventAt: bars[8].at, bars, estimationBars: 8, horizonBars: 2,
}

test('fits market model only on pre-event bars and returns deterministic abnormal returns and CAR', () => {
  const result = eventStudy(base)
  assert.equal(result.estimation.observations, 8)
  assert.equal(result.estimation.to, bars[7].at)
  assert.equal(result.eventWindow.from, bars[8].at)
  assert.ok(Math.abs(result.alpha - 0.001) < 1e-12)
  assert.ok(Math.abs(result.beta - 1.5) < 1e-12)
  assert.ok(Math.abs(result.abnormalReturns[0] - 0.03) < 1e-12)
  assert.ok(Math.abs(result.abnormalReturns[1] + 0.01) < 1e-12)
  assert.ok(Math.abs(result.car - 0.02) < 1e-12)
  assert.equal(result.earningsSurprise, null)
})

test('computes earnings surprise only with a pre-event timestamped consensus', () => {
  const result = eventStudy({ ...base, surprise: {
    actual: 120, consensus: 100, consensusAt: '2026-01-05T08:59:00.000Z',
  } })
  assert.equal(result.earningsSurprise, 0.2)
  assert.throws(() => eventStudy({ ...base, surprise: {
    actual: 120, consensus: 100, consensusAt: '2026-01-05T09:09:00.000Z',
  } }), /point-in-time/)
})

test('rejects missing windows, unordered bars, and zero market variance', () => {
  assert.throws(() => eventStudy({ ...base, horizonBars: 8 }), /insufficient observations/)
  assert.throws(() => eventStudy({ ...base, bars: [...bars.slice(0, 2), bars[1], ...bars.slice(3)] }), /unordered/)
  const flat = bars.map((bar) => ({ ...bar, marketReturn: 0 }))
  assert.throws(() => eventStudy({ ...base, bars: flat }), /variance is zero/)
})
