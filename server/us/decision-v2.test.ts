import assert from 'node:assert/strict'
import { test } from 'node:test'
import { usDecisionSignals } from '../../shared/us-market.ts'
import type { UsScanReport, UsTechnicalSignal } from '../../shared/us-market.ts'
import type { Bar } from '../strategy/data.ts'
import { decideUsScan, trackUsDecision } from './decision-v2.ts'

const end = '2026-12-04T15:00:00.000Z'
const bar: Bar = {
  start: '2026-12-04T14:45:00.000Z', end, sourceAt: end, receivedAt: end,
  delaySeconds: 0, open: 100, high: 103, low: 99, close: 102, volume: 1800,
  session: '2026-12-04', sessionSize: 26, sessionIndex: 1,
}
const buy: UsTechnicalSignal = {
  strategy: 'ALPHA_V2', version: 'alpha-example', direction: 'AL', score: 95, reason: 'Tetik',
  entry: 102, stop: 100, target: null, available: true,
}
const input = {
  bar, prior: Array.from({ length: 20 }, () => ({ ...bar, volume: 1000 })),
  support: 99, resistance: 101, signals: [buy], regime: 'ALIM_LEHİNE' as const,
  fundamentalScore: 50, decisionAt: end, marketBarEnd: end,
}

test('ABD Karar V2 ham tetik ile onaylı planı ayırır', () => {
  const decision = decideUsScan(input)
  assert.equal(decision.direction, 'AL')
  assert.equal(decision.score, 85)
  assert.equal(decision.breakdown.statistics, 0)
  assert.deepEqual([decision.plan?.stop, decision.plan?.target, decision.plan?.targetSource], [100, 106, 'RISK_MULTIPLE'])
  const blocked = decideUsScan({ ...input, regime: 'RİSKLİ' })
  const row = { symbol: 'ABC', exchange: 'NYSE', barEnd: end, support: 99, resistance: 101,
    regime: 'RİSKLİ', decision: blocked, signals: [buy] } satisfies UsScanReport['results'][number]
  assert.equal(blocked.direction, 'BEKLE')
  assert.deepEqual(usDecisionSignals(row), [])
  assert.equal(decideUsScan({ ...input, signals: [buy, { ...buy, strategy: 'EMA_V2', direction: 'SAT' }] }).plan, null)
})

test('ABD Karar V2 yeniden girişi yeni kapanışa bağlar', () => {
  const report: UsScanReport = { id: 'test', at: end, marketBarEnd: end, policyVersion: 'sec-example',
    settings: { feed: 'iex', maxSymbols: 1, strategies: ['ALPHA_V2'], automatic: false }, eligible: 1, results: [] }
  function at(barEnd: string, triggered: boolean) {
    const signals = triggered ? [buy] : [{ ...buy, direction: 'BEKLE' as const }]
    const decision = decideUsScan({ ...input, bar: { ...bar, end: barEnd, receivedAt: barEnd, sourceAt: barEnd }, signals, decisionAt: barEnd, marketBarEnd: barEnd })
    return { symbol: 'ABC', exchange: 'NYSE', barEnd, support: 99, resistance: 101,
      regime: 'ALIM_LEHİNE', decision, signals } satisfies UsScanReport['results'][number]
  }
  const first = at(end, true)
  const opened = trackUsDecision(first, report, undefined)
  assert.equal(first.decision.episode?.state, 'FIRST')
  const secondAt = '2026-12-04T15:15:00.000Z'
  const next = at(secondAt, true)
  const continued = trackUsDecision(next, { ...report, marketBarEnd: secondAt }, opened)
  assert.equal(next.decision.episode?.id, first.decision.episode?.id)
  assert.equal(next.decision.episode?.state, 'CONTINUES')
  const resetAt = '2026-12-04T15:30:00.000Z'
  const reset = trackUsDecision(at(resetAt, false), { ...report, marketBarEnd: resetAt }, continued)
  assert.equal(trackUsDecision(at(resetAt, true), { ...report, marketBarEnd: resetAt }, reset), undefined)
  const reentryAt = '2026-12-04T15:45:00.000Z'
  const reentry = at(reentryAt, true)
  trackUsDecision(reentry, { ...report, marketBarEnd: reentryAt }, reset)
  assert.equal(reentry.decision.episode?.state, 'REENTRY')
  assert.notEqual(reentry.decision.episode?.id, first.decision.episode?.id)
})

test('ABD Karar V2 geç veya geçersiz gözlemleri ve sayısal verileri reddeder', () => {
  const future = '2026-12-04T15:01:00.000Z'
  for (const changed of [
    { ...input, bar: { ...bar, receivedAt: future } },
    { ...input, prior: input.prior.map(candle => ({ ...candle, receivedAt: future })) },
    { ...input, bar: { ...bar, volume: NaN } },
    { ...input, bar: { ...bar, volume: Infinity } },
    { ...input, prior: input.prior.map(candle => ({ ...candle, volume: Infinity })) },
    { ...input, support: NaN },
    { ...input, resistance: 98 },
    { ...input, decisionAt: 'invalid' },
  ]) {
    const decision = decideUsScan(changed)
    assert.equal(decision.direction, 'BEKLE')
    assert.equal(decision.plan, null)
  }
  assert.equal(decideUsScan(input).direction, 'AL')
})

 test('Combined shadow score is normalized and cannot override a risk veto', () => {
  const result = decideUsScan(input)
  assert.equal(result.combinedPreview?.score, 85)
  assert.equal(result.combinedPreview?.normalizedTechnical, 100)
  assert.equal(decideUsScan({ ...input, fundamentalScore: 100, regime: 'RİSKLİ' }).direction, 'BEKLE')
  assert.equal(decideUsScan({ ...input, fundamentalScore: NaN }).combinedPreview, undefined)
  assert.equal(decideUsScan({ ...input, fundamentalScore: 101 }).combinedPreview, undefined)
})
