import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  buildStockDetailSnapshot,
  assertEligibilityFromAuthoritativeLink,
  assertNoCrossSymbolMixing,
  assertBotPlanDistinctFromAnalystTargets,
  assertOriginalPlanKeptSeparateFromUpdates,
  type StockDetailSnapshotInput,
  type RecommendationSummaryView,
  type PlanLevels,
  type AnalystTargetsView,
} from '../../shared/stock-detail-contract.ts'

const emptyPlan: PlanLevels = { entry: null, target: null, stop: null, horizonSessions: null, invalidation: null }

function baseInput(overrides: Partial<StockDetailSnapshotInput> = {}): StockDetailSnapshotInput {
  return {
    generatedAt: '2026-12-23T12:00:00.000Z',
    instrumentId: 'BIST:THYAO',
    engine: 'BIST',
    tradeDataClass: 'PAPER',
    recommendationLink: { linkType: 'NONE', signalId: null },
    recommendation: null,
    price: { state: 'EMPTY', source: null, currency: null, asOf: null, hasAdequateCoverage: null, week52High: null, week52Low: null, lastPrice: null },
    technicals: [],
    fundamental: { state: 'EMPTY', asOf: null, peerSector: null, peerPeriod: null, score: null, metrics: {} },
    analystTargets: { state: 'EMPTY', source: null, asOf: null, mean: null, min: null, max: null, count: null },
    news: [],
    levels: { state: 'EMPTY', signalLevels: null, computedSupport: null, computedResistance: null, week52High: null, week52Low: null, currentRiskRewardRatio: null },
    volumeProfile: { state: 'EMPTY', source: null, window: null, method: null, vah: null, poc: null, val: null },
    quant: { state: 'EMPTY', factorEvidence: [], calibratedConfidence: null, oosNetEv: null, sampleSize: null, reliabilityGate: 'UNKNOWN' },
    risk: { state: 'EMPTY', regimeLabel: null, atr: null, volatility: null, vetoActive: null, vetoReason: null, invalidation: null, horizonSessions: null },
    ...overrides,
  }
}

function eligibleRecommendation(overrides: Partial<RecommendationSummaryView> = {}): RecommendationSummaryView {
  return {
    signalId: 'SIG-001',
    signalVersion: 1,
    decidedAt: '2026-12-20T09:00:00.000Z',
    direction: 'LONG',
    confidence: 0.7,
    scoreEvidence: ['technical breakout', 'fundamental PIT score 72'],
    originalPlan: { entry: 100, target: 120, stop: 90, horizonSessions: 10, invalidation: 'close below 90' },
    updates: [],
    ...overrides,
  }
}

test('packages a clean non-eligible (unlinked) snapshot', () => {
  const snap = buildStockDetailSnapshot(baseInput())
  assert.equal(snap.eligible, false)
  assert.equal(snap.recommendation, null)
  assert.equal(snap.instrumentId, 'BIST:THYAO')
})

test('packages a clean eligible snapshot with an authoritative signal link', () => {
  const snap = buildStockDetailSnapshot(baseInput({
    recommendationLink: { linkType: 'AUTHORITATIVE_SIGNAL', signalId: 'SIG-001' },
    recommendation: eligibleRecommendation(),
    price: { state: 'AVAILABLE', source: 'exchange-feed', currency: 'TRY', asOf: '2026-12-23T11:59:00.000Z', hasAdequateCoverage: true, week52High: 130, week52Low: 80, lastPrice: 105 },
  }))
  assert.equal(snap.eligible, true)
  assert.equal(snap.recommendation?.signalId, 'SIG-001')
  assert.equal(snap.price.lastPrice, 105)
})

test('rejects invalid generatedAt', () => {
  assert.throws(() => buildStockDetailSnapshot(baseInput({ generatedAt: 'not-a-date' })), /invalid generatedAt/)
})

test('rejects US_OPTIONS engine (out of scope: options_detail targets V6-UIX-003)', () => {
  assert.throws(() => buildStockDetailSnapshot(baseInput({ engine: 'US_OPTIONS' as any })), /invalid engine/)
})

test('accepts US_EQUITY engine', () => {
  const snap = buildStockDetailSnapshot(baseInput({ instrumentId: 'US:AAPL', engine: 'US_EQUITY' }))
  assert.equal(snap.engine, 'US_EQUITY')
})

test('rejects invalid field state', () => {
  assert.throws(() => buildStockDetailSnapshot(baseInput({ price: { ...baseInput().price, state: 'HEALTHY' as any } })), /invalid price state/)
})

// --- assertEligibilityFromAuthoritativeLink ---

test('eligibility: authoritative link with signalId returns true', () => {
  assert.equal(assertEligibilityFromAuthoritativeLink({ linkType: 'AUTHORITATIVE_SIGNAL', signalId: 'SIG-9' }), true)
})

test('eligibility: NONE link with null signalId returns false', () => {
  assert.equal(assertEligibilityFromAuthoritativeLink({ linkType: 'NONE', signalId: null }), false)
})

test('eligibility: authoritative link without signalId throws', () => {
  assert.throws(() => assertEligibilityFromAuthoritativeLink({ linkType: 'AUTHORITATIVE_SIGNAL', signalId: null }), /requires a non-empty signalId/)
})

test('eligibility: unlinked symbol carrying a signalId throws (no inference from symbol or manual origin)', () => {
  assert.throws(() => assertEligibilityFromAuthoritativeLink({ linkType: 'NONE', signalId: 'SIG-1' }), /must not carry a signalId/)
})

test('eligibility: invalid linkType throws', () => {
  assert.throws(() => assertEligibilityFromAuthoritativeLink({ linkType: 'MANUAL' as any, signalId: null }), /invalid recommendationLink.linkType/)
})

// --- eligibility <-> recommendation consistency, end-to-end ---

test('end-to-end: authoritative link requires a recommendation summary', () => {
  assert.throws(() => buildStockDetailSnapshot(baseInput({
    recommendationLink: { linkType: 'AUTHORITATIVE_SIGNAL', signalId: 'SIG-1' },
    recommendation: null,
  })), /authoritative link requires a recommendation summary/)
})

test('end-to-end: unlinked symbol must not carry a recommendation summary', () => {
  assert.throws(() => buildStockDetailSnapshot(baseInput({
    recommendationLink: { linkType: 'NONE', signalId: null },
    recommendation: eligibleRecommendation(),
  })), /no inference from symbol or manual origin/)
})

// --- assertNoCrossSymbolMixing ---

test('cross-symbol: empty root instrumentId throws', () => {
  assert.throws(() => assertNoCrossSymbolMixing('', null), /invalid instrumentId/)
})

test('cross-symbol: valid instrumentId with no recommendation passes', () => {
  assert.doesNotThrow(() => assertNoCrossSymbolMixing('BIST:THYAO', null))
})

test('cross-symbol: recommendation with non-string signalId throws', () => {
  const bad = { ...eligibleRecommendation(), signalId: 123 as unknown as string }
  assert.throws(() => assertNoCrossSymbolMixing('BIST:THYAO', bad), /invalid recommendation.signalId/)
})

// --- assertBotPlanDistinctFromAnalystTargets ---

const availableAnalyst = (mean: number, min: number, max: number): AnalystTargetsView => ({
  state: 'AVAILABLE', source: 'licensed-consensus', asOf: '2026-12-22T00:00:00.000Z', mean, min, max, count: 5,
})

test('bot-plan-vs-analyst: distinct values pass', () => {
  assert.doesNotThrow(() => assertBotPlanDistinctFromAnalystTargets({ entry: 100, target: 120, stop: 90, horizonSessions: 10, invalidation: null }, availableAnalyst(115, 105, 125)))
})

test('bot-plan-vs-analyst: identical entry/target/stop vs mean/min/max throws', () => {
  assert.throws(() => assertBotPlanDistinctFromAnalystTargets({ entry: 100, target: 120, stop: 90, horizonSessions: 10, invalidation: null }, availableAnalyst(100, 120, 90)), /must not be substituted/)
})

test('bot-plan-vs-analyst: null plan is skipped', () => {
  assert.doesNotThrow(() => assertBotPlanDistinctFromAnalystTargets(null, availableAnalyst(100, 120, 90)))
})

test('bot-plan-vs-analyst: non-AVAILABLE analyst state is skipped', () => {
  assert.doesNotThrow(() => assertBotPlanDistinctFromAnalystTargets({ entry: 100, target: 120, stop: 90, horizonSessions: 10, invalidation: null }, { ...availableAnalyst(100, 120, 90), state: 'UNKNOWN' }))
})

test('end-to-end: bot plan substituted with analyst targets is rejected', () => {
  assert.throws(() => buildStockDetailSnapshot(baseInput({
    recommendationLink: { linkType: 'AUTHORITATIVE_SIGNAL', signalId: 'SIG-1' },
    recommendation: eligibleRecommendation({ signalId: 'SIG-1', originalPlan: { entry: 100, target: 120, stop: 90, horizonSessions: 10, invalidation: null } }),
    analystTargets: availableAnalyst(100, 120, 90),
  })), /must not be substituted/)
})

// --- assertOriginalPlanKeptSeparateFromUpdates ---

test('original-vs-updates: an update with a different timestamp passes', () => {
  assert.doesNotThrow(() => assertOriginalPlanKeptSeparateFromUpdates(eligibleRecommendation({
    updates: [{ ...emptyPlan, entry: 102, updatedAt: '2026-12-21T09:00:00.000Z', reason: 'trailing stop raised' }],
  })))
})

test('original-vs-updates: an update with a reason at the same timestamp passes', () => {
  assert.doesNotThrow(() => assertOriginalPlanKeptSeparateFromUpdates(eligibleRecommendation({
    updates: [{ ...emptyPlan, updatedAt: '2026-12-20T09:00:00.000Z', reason: 'same-day correction' }],
  })))
})

test('original-vs-updates: an update duplicating decidedAt with no reason throws', () => {
  assert.throws(() => assertOriginalPlanKeptSeparateFromUpdates(eligibleRecommendation({
    updates: [{ ...emptyPlan, updatedAt: '2026-12-20T09:00:00.000Z', reason: null }],
  })), /must not duplicate the original plan/)
})

// --- placeholder enforcement across cards (reusing V6-UIX-001's assertNoPlaceholderForUnknownField) ---

test('placeholder: STALE price carrying a lastPrice throws (do not fabricate last price)', () => {
  assert.throws(() => buildStockDetailSnapshot(baseInput({
    price: { state: 'STALE', source: 'exchange-feed', currency: 'TRY', asOf: null, hasAdequateCoverage: null, week52High: null, week52Low: null, lastPrice: 100 },
  })), /placeholder violation: price/)
})

test('placeholder: non-AVAILABLE news carrying a NEUTRAL sentiment throws (unavailable not neutral)', () => {
  assert.throws(() => buildStockDetailSnapshot(baseInput({
    news: [{ state: 'UNKNOWN', headline: null, sourceName: null, timestamp: null, importance: null, sentiment: 'NEUTRAL' }],
  })), /placeholder violation: news/)
})

test('placeholder: DISABLED risk carrying a vetoActive flag throws', () => {
  assert.throws(() => buildStockDetailSnapshot(baseInput({
    risk: { state: 'DISABLED', regimeLabel: null, atr: null, volatility: null, vetoActive: true, vetoReason: null, invalidation: null, horizonSessions: null },
  })), /placeholder violation: risk/)
})

test('placeholder: AVAILABLE price may carry real values', () => {
  const snap = buildStockDetailSnapshot(baseInput({
    price: { state: 'AVAILABLE', source: 'exchange-feed', currency: 'TRY', asOf: '2026-12-23T11:00:00.000Z', hasAdequateCoverage: true, week52High: 130, week52Low: 80, lastPrice: 105 },
  }))
  assert.equal(snap.price.lastPrice, 105)
})

// --- immutability of returned copies ---

test('immutability: mutating a returned technicals array does not affect a second build', () => {
  const input = baseInput({ technicals: [{ timeframe: '1D', state: 'AVAILABLE', rsi: 55, macd: 1.2, adx: 20, ema: 101, rvol: 1.1 }] })
  const snap1 = buildStockDetailSnapshot(input)
  snap1.technicals.push({ timeframe: '1W', state: 'EMPTY', rsi: null, macd: null, adx: null, ema: null, rvol: null })
  const snap2 = buildStockDetailSnapshot(input)
  assert.equal(snap2.technicals.length, 1)
})

test('immutability: mutating returned recommendation.updates does not affect the source input', () => {
  const rec = eligibleRecommendation()
  const input = baseInput({ recommendationLink: { linkType: 'AUTHORITATIVE_SIGNAL', signalId: 'SIG-001' }, recommendation: rec })
  const snap = buildStockDetailSnapshot(input)
  snap.recommendation!.updates.push({ ...emptyPlan, updatedAt: '2026-12-22T09:00:00.000Z', reason: 'mutation probe' })
  assert.equal(rec.updates.length, 0)
})

test('immutability: mutating returned fundamental.metrics does not affect the source input', () => {
  const input = baseInput({ fundamental: { state: 'AVAILABLE', asOf: '2026-12-01', peerSector: 'Banking', peerPeriod: 'Q3-2026', score: 72, metrics: { pe: 8.5 } } })
  const snap = buildStockDetailSnapshot(input)
  snap.fundamental.metrics.pe = 999
  assert.equal(input.fundamental.metrics.pe, 8.5)
})

test('immutability: levels.signalLevels null stays null, non-null is copied not aliased', () => {
  const signalLevels: PlanLevels = { entry: 100, target: 120, stop: 90, horizonSessions: 10, invalidation: null }
  const input = baseInput({ levels: { state: 'AVAILABLE', signalLevels, computedSupport: [95, 90], computedResistance: [115, 120], week52High: 130, week52Low: 80, currentRiskRewardRatio: 2 } })
  const snap = buildStockDetailSnapshot(input)
  assert.notEqual(snap.levels.signalLevels, signalLevels)
  assert.deepEqual(snap.levels.signalLevels, signalLevels)
})

test('quant: valid reliability gate values accepted', () => {
  const snap = buildStockDetailSnapshot(baseInput({
    quant: { state: 'AVAILABLE', factorEvidence: ['momentum factor positive'], calibratedConfidence: 0.6, oosNetEv: 0.02, sampleSize: 400, reliabilityGate: 'PASS' },
  }))
  assert.equal(snap.quant.reliabilityGate, 'PASS')
})

test('quant: invalid reliability gate throws', () => {
  assert.throws(() => buildStockDetailSnapshot(baseInput({
    quant: { state: 'AVAILABLE', factorEvidence: [], calibratedConfidence: null, oosNetEv: null, sampleSize: null, reliabilityGate: 'MAYBE' as any },
  })), /invalid quant.reliabilityGate/)
})

test('technical: invalid timeframe throws', () => {
  assert.throws(() => buildStockDetailSnapshot(baseInput({
    technicals: [{ timeframe: '2D' as any, state: 'EMPTY', rsi: null, macd: null, adx: null, ema: null, rvol: null }],
  })), /invalid technical.timeframe/)
})
