import assert from 'node:assert/strict'
import test from 'node:test'
import { applyUsOpeningRank, rankUsDaily } from './universe-ranking.ts'

const bars = Array.from({ length: 252 }, (_, index) => {
  const close = 100 + index / 2
  return { at: new Date(Date.UTC(2025, 0, 1 + index, 5)).toISOString(),
    open: close, high: close + 1, low: close - 1, close, volume: 500_000 }
})
const day = bars.at(-1)!.at.slice(0, 10)

test('universe ranking needs complete valid recent history and a matching final day', () => {
  const result = rankUsDaily('ABC', bars, day, 0)
  assert.ok(result)
  assert.equal(result.above50, true)
  assert.equal(result.above200, true)
  assert.ok(result.score >= 0 && result.score <= 100)
  assert.equal(rankUsDaily('ABC', bars.slice(-199), day, 0), null)
  assert.equal(rankUsDaily('ABC', bars, '2026-01-01', 0), null)
  assert.equal(rankUsDaily('ABC', bars, day, NaN), null)
  assert.equal(rankUsDaily('ABC', [...bars.slice(0, -1), { ...bars.at(-1)!, volume: NaN }], day, 0), null)
  assert.equal(rankUsDaily('ABC', [...bars.slice(0, -1), bars.at(-2)!], day, 0), null)
})

test('opening overlay uses one exact completed candle and preserves daily evidence', () => {
  const base = rankUsDaily('ABC', bars, day, 0)!
  const open = Date.parse('2026-01-05T14:30:00Z')
  const candle = { t: new Date(open).toISOString(), o: base.close, h: base.close * 1.03, l: base.close * 0.99, c: base.close * 1.02, v: 50000 }
  const result = applyUsOpeningRank(base, [candle], open, 0.01)
  assert.ok(result)
  assert.equal(result.dailyScore, base.score)
  assert.ok(Math.abs(result.openingRelativeReturn! - 0.01) < 1e-9)
  assert.equal(applyUsOpeningRank(base, [candle, candle], open, 0), null)
  assert.equal(applyUsOpeningRank(base, [candle], open + 900000, 0), null)
})
