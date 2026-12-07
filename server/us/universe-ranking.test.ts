import assert from 'node:assert/strict'
import test from 'node:test'
import { rankUsDaily } from './universe-ranking.ts'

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
