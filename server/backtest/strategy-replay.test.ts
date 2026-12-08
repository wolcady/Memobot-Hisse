import assert from 'node:assert/strict'
import test from 'node:test'
import { replayPlan, replaySummary } from './strategy-replay.ts'
import type { ReplayBar, ReplayPlan } from './strategy-replay.ts'

const from = Date.parse('2025-11-28T14:30:00Z')
const clock = Date.parse('2025-11-28T17:00:00Z')
const quarter = 15 * 60_000
const iso = (at: number) => new Date(at).toISOString()
const settings = { commissionBps: 10, slippageBps: 20, maxHoldBars: 3 }

function bar(index: number, open: number, high: number, low: number, close: number): ReplayBar {
  return { start: iso(from + index * quarter), end: iso(from + (index + 1) * quarter),
    observedAt: iso(from + (index + 1) * quarter + 1000), open, high, low, close, volume: 1000 }
}

function plan(bars: ReplayBar[], order: ReplayPlan['order'] = 'BREAKOUT'): ReplayPlan {
  return { id: 'signal', symbol: 'TEST', session: '2025-11-28', at: iso(from + 1000), strategy: 'V2', version: '2',
    order, entry: 10, stop: 9, target: 12, regular: { open: from, close: from + quarter * 4 },
    bars, benchmark: [bar(1, 100, 104, 99, 103), bar(2, 103, 104, 101, 102)] }
}

test('Replay karar öncesi mumu kullanmaz ve çift seviye temasında stopu seçer', () => {
  const result = replayPlan(plan([bar(0, 9.5, 15, 6, 12), bar(1, 10.2, 12, 8.9, 11)]), settings, clock)
  assert.equal(result.entryAt, iso(from + quarter))
  assert.equal(result.fillEntry, 10.2)
  assert.equal(result.status, 'STOP')
  assert.equal(result.fillExit, 9)
  assert.equal(result.ambiguous, true)
  assert.ok((result.netPercent ?? 0) < 100 * (9 / 10.2 - 1))
  assert.ok(Math.abs((result.benchmarkPercent ?? 0) - 3) < 1e-9)
})

test('Limit alışı mum içinde oluştuysa aynı mumun hedefine kredi verilmez', () => {
  const result = replayPlan(plan([bar(1, 10.5, 12.5, 9.8, 10.4), bar(2, 10.4, 12.3, 10.1, 12.1)], 'LIMIT'), settings, clock)
  assert.equal(result.status, 'TARGET')
  assert.equal(result.exitAt, iso(from + quarter * 3))
  assert.equal(replaySummary([result]).resolved, 1)
})

test('Karardan sonraki eksik veya değerlendirme anından sonra edinilen mum ölçüme girmez', () => {
  const two = bar(2, 10, 12, 9.5, 11.5)
  const result = replayPlan(plan([bar(0, 9.5, 15, 6, 12), two]), settings, clock)
  assert.equal(result.status, 'DATA_MISSING')
  const delayed = replayPlan(plan([{ ...bar(1, 10, 12, 9.5, 11), observedAt: iso(clock + 1000) }]), settings, clock)
  assert.equal(delayed.status, 'DATA_MISSING')
  assert.equal(replaySummary([result, delayed]).meanNetR, null)
})

test('Replay rejects invalid costs and holding periods and excludes nonfinite summaries', () => {
  const example = plan([bar(1, 10.2, 12.2, 9.5, 12)])
  for (const config of [{ ...settings, commissionBps: -1 }, { ...settings, slippageBps: Infinity },
    { ...settings, maxHoldBars: 0 }, { ...settings, maxHoldBars: 1.5 }]) {
    assert.equal(replayPlan(example, config, clock).status, 'DATA_MISSING')
  }
  const result = replayPlan(example, settings, clock)
  assert.equal(result.status, 'TARGET')
  assert.equal(replaySummary([{ ...result, netR: NaN }, result]).resolved, 1)
  assert.equal(replaySummary([{ ...result, benchmarkPercent: Infinity }]).benchmarkPairs, 0)
})
