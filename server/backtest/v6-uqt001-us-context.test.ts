import test from 'node:test'
import assert from 'node:assert/strict'
import { evaluateUsQuantContext, type UsQuantContextInput } from './v6-uqt001-us-context.ts'
import { sectorEtfs } from '../us/market-pulse.ts'

const asOf = '2026-12-18T21:00:00.000Z'
const reading = (value: number, feed = 'IEX') => ({ value, at: asOf, availableAt: asOf, feed })
const base = (): UsQuantContextInput => ({
  asOf, feed: 'IEX',
  universe: { coverage: 'COMPLETE', survivorshipRisk: false,
    listed: Array.from({ length: 10 }, (_, i) => ({ instrumentId: 's' + i, kind: 'STOCK' as const })) },
  benchmarks: { SPY: reading(1), QQQ: reading(2), IWM: reading(0.5) },
  constituents: Array.from({ length: 10 }, (_, i) => ({ ...reading(i < 6 ? 1 : i < 8 ? -1 : 0), instrumentId: 's' + i })),
  sectors: Object.fromEntries(sectorEtfs.map((symbol, i) => [symbol, reading(i < 8 ? i + 1 : -1)])),
  vix: reading(16), macro: [{ id: 'rates', state: 'SUPPORTIVE', ...reading(0) }],
})

test('PIT complete IEX universe computes benchmark, breadth, sector rotation and risk-on context', () => {
  const out = evaluateUsQuantContext(base())
  assert.equal(out.status, 'OK'); assert.equal(out.regime, 'RISK_ON')
  assert.deepEqual(out.benchmarks, { SPY: 1, QQQ: 2, IWM: 0.5 })
  assert.equal(out.breadth.coverage, 1); assert.equal(out.breadth.netPercent, 40)
  assert.ok(out.sectorRotation.leaders.includes('XLB'))
  assert.equal(out.survivorshipRisk, false)
})

test('partial, survivorship-risk and undersampled universe returns UNKNOWN', () => {
  const input = base()
  input.universe = { ...input.universe, coverage: 'PARTIAL', survivorshipRisk: true }
  assert.equal(evaluateUsQuantContext(input).regime, 'UNKNOWN')
  input.universe = { ...input.universe, coverage: 'COMPLETE', survivorshipRisk: false }
  input.constituents = input.constituents.slice(0, 6)
  assert.equal(evaluateUsQuantContext(input).reason, 'BREADTH_COVERAGE_LOW')
})

test('feed mixing, stale timing, missing macro or VIX fails closed to UNKNOWN', () => {
  const input = base()
  input.benchmarks = { ...input.benchmarks, QQQ: reading(2, 'SIP') }
  assert.equal(evaluateUsQuantContext(input).regime, 'UNKNOWN')
  const stale = base(); stale.vix = { ...reading(18), at: '2026-12-18T20:59:59.000Z', availableAt: '2026-12-18T20:59:59.000Z' }
  assert.equal(evaluateUsQuantContext(stale).reason, 'VIX_MISSING_OR_MISALIGNED')
  const noMacro = base(); noMacro.macro = []
  assert.equal(evaluateUsQuantContext(noMacro).reason, 'MACRO_MISSING_OR_MISALIGNED')
})

test('market risk-off vetoes upbeat breadth and missing sector coverage is unknown', () => {
  const input = base(); input.vix = reading(31)
  assert.equal(evaluateUsQuantContext(input).regime, 'RISK_OFF')
  input.sectors = { XLB: reading(1) }
  assert.equal(evaluateUsQuantContext(input).regime, 'UNKNOWN')
})
