import assert from 'node:assert/strict'
import { test } from 'node:test'
import { before, testTechnical } from '../decision/test-fixtures.ts'
import { finalizeBacktest, prepareBacktest, selectedSymbols } from './engine.ts'
import { readHistory } from './history.ts'
import { outcomeCutoff, signalAt, testConfig, testDecision, testEvent, testPriceFile } from './test-fixtures.ts'
import type { ArchiveInputs } from './store.ts'

const sources = (overrides: Partial<ArchiveInputs> = {}): ArchiveInputs => ({
  combined: [], technical: [], fundamental: [], news: [], truncated: false, ...overrides,
})
const closeTo = (actual: number | null | undefined, target: number) =>
  assert.ok(actual != null && Math.abs(actual - target) < 1e-9, `Expected ${target}, got ${actual}`)

test('measures next-session adjusted returns for 1, 5 and 20 trading days with paired benchmarks and separate costs', () => {
  const input = testDecision()
  const config = testConfig()
  const market = readHistory(testPriceFile(), outcomeCutoff)
  const result = prepareBacktest(config, config.symbols, market, sources({ combined: [input] }), outcomeCutoff)
  assert.equal(result.status, 'READY')
  const row = result.rows[0]
  assert.equal(row.score, input.snapshot.combined_score)
  assert.equal(row.label, input.snapshot.label)
  assert.equal(row.outcomes[0].entry?.date, '2026-11-23')
  assert.equal(row.outcomes[0].exit?.date, '2026-11-23')
  assert.equal(row.outcomes[1].exit?.date, '2026-11-27')
  assert.equal(row.outcomes[2].exit?.date, '2026-12-18')
  closeTo(row.outcomes[0].gross, .1)
  closeTo(row.outcomes[0].net, 1.1 * .999 * .998 / (1.001 * 1.002) - 1)
  closeTo(row.outcomes[0].bist100?.excess, .08)
  closeTo(row.outcomes[0].sector?.excess, .07)
  const run = finalizeBacktest(config, result, outcomeCutoff)
  assert.equal(run.rules[0].version, input.snapshot.model.version)
  assert.deepEqual(run.fundamentalModels[0].categories.map((item) => item.weight), [15, 25, 20, 20, 20])
  assert.equal(run.results.all.labels[0].positive, 1)
})

test('never substitutes a later opening for an unknown gap and advances only after a verified no-trade session', () => {
  const config = testConfig({ horizons: [1] })
  const input = testDecision()
  const file = testPriceFile()
  file.equities[0].rows = file.equities[0].rows.filter((item) => item.date !== '2026-11-23')
  const run = (history: ReturnType<typeof testPriceFile>) => prepareBacktest(config, config.symbols,
    readHistory(history, outcomeCutoff), sources({ combined: [input] }), outcomeCutoff)
  const gap = run(file)
  assert.equal(gap.status, 'INSUFFICIENT_DATA')
  assert.equal(gap.readiness.measurable, 0)
  assert.ok(gap.readiness.warnings.some((text) => /Tam tarihsel/.test(text)))
  file.equities[0].noTrade.push('2026-11-23')
  assert.equal(run(file).rows[0].outcomes[0].entry?.date, '2026-11-24')
  file.equities[0].adjustment.verified = false
  assert.equal(run(file).status, 'INSUFFICIENT_DATA')
})

test('excludes replay and future financial, price, or KAP inputs and keeps partial scopes explicit', () => {
  const config = testConfig({ horizons: [1] })
  const input = testDecision()
  input.snapshot.evaluationMode = 'REPLAY'
  const market = readHistory(testPriceFile(), outcomeCutoff)
  const run = (archive: ArchiveInputs) => prepareBacktest(config, config.symbols, market, archive, outcomeCutoff)
  assert.equal(run(sources({ combined: [input] })).status, 'INSUFFICIENT_DATA')
  input.snapshot.evaluationMode = 'LIVE'
  input.snapshot.fundamental!.report!.updatedAt = before(signalAt, -3_600_000)
  assert.equal(run(sources({ combined: [input] })).readiness.symbols[0].completeCombined, 0)

  const fresh = testDecision()
  const future = testEvent('BTTEST', 'Net kâr arttı.', before(signalAt, -4_000))
  fresh.snapshot.news.items = [{ event: future, effect: 'CONTEXT', verified: true, reason: 'Fixture.' }]
  const combined = run(sources({ combined: [fresh] }))
  assert.equal(combined.readiness.canRun, false)
  const technical = fresh.evidence.technical
  delete technical.technical_score
  const tech = prepareBacktest({ ...config, scope: 'technical' }, config.symbols, market,
    sources({ technical: [{ snapshot: technical, cvd: null }] }), outcomeCutoff)
  assert.equal(tech.readiness.canRun, true)
  assert.equal(tech.rows[0].score, null)
  const earlyFile = testPriceFile(config.symbols, '2026-11-21', before(signalAt, -86_400_000))
  assert.throws(() => readHistory(earlyFile, signalAt), /güncellemesi/)
})

test('archived exit labels measure ordinary price movement and overlapping signals remain countable', () => {
  const config = testConfig({ horizons: [1, 5], benchmark: 'bist100' })
  const first = testDecision('BTTEST', { f: 39, t: 10 })
  const repeated = testDecision('BTTEST', { at: before(signalAt, -1_000), f: 42, t: 20 })
  assert.equal(first.snapshot.label, 'GÜÇLÜ SAT/YÜKSEK RİSK')
  assert.equal(repeated.snapshot.label, 'SAT/ÇIKIŞ')
  const archive = sources({ combined: [first, repeated] })
  const result = prepareBacktest(config, config.symbols, readHistory(testPriceFile(), outcomeCutoff), archive, outcomeCutoff)
  const saved = finalizeBacktest(config, result, outcomeCutoff)
  assert.ok(saved.observations.every((row) => row.outcomes[0].net === null))
  closeTo(saved.results.all.overall[0].mean, .1)
  assert.equal(saved.results.all.overall[0].overlapping, 1)
  assert.equal(saved.results.unique.overall[0].measured, 1)
  assert.equal(saved.results.unique.overall[0].overlapping, 0)
  assert.equal(saved.results.unique.labels.length, 2)
})

test('there is no silent benchmark substitution and historical membership includes delisted names', () => {
  const config = testConfig({ universe: 'historical', horizons: [1] })
  const file = testPriceFile(['BTTEST', 'FORMER'])
  file.benchmarks = file.benchmarks.filter((value) => value.symbol !== 'XU100')
  const market = readHistory(file, outcomeCutoff)
  const symbols = selectedSymbols(config, market)
  assert.deepEqual(symbols, ['BTTEST', 'FORMER'])
  const result = prepareBacktest(config, symbols, market,
    sources({ combined: symbols.map((symbol) => testDecision(symbol)) }), outcomeCutoff)
  assert.equal(result.status, 'PARTIAL')
  assert.equal(result.readiness.historicalUniverse?.includesDelisted, true)
  assert.equal(result.rows[0].outcomes[0].bist100, null)
  closeTo(result.rows[1].outcomes[0].sector?.excess, .07)
  assert.deepEqual(selectedSymbols(config, { ...market, universe: null }), [])
})

test('technical CVD requires actual side volume and non-BIST strategies never enter the sample', () => {
  const input = testDecision()
  const run = input.evidence.technical
  const signal = run.decisions.find((item) => item.id === 'S04')!
  const from = signal.inputs[0].from!
  const candle = run.market_snapshots!['1d'].candle!
  const summary = { ...signal.inputs[0], frame: '15m' as const, count: 1 }
  const cvd = { ...signal, id: 'S10' as const, name: 'CVD', frame: '15m' as const, inputs: [summary] }
  run.decisions = [cvd, ...run.decisions.filter(({ id }) => id === 'S08' || id === 'S11')]
  const config = testConfig({ scope: 'technical', frame: '15m', horizons: [1], strategy: null })
  const market = readHistory(testPriceFile(), outcomeCutoff)
  const replay = (side?: NonNullable<typeof candle.aggressor>) => prepareBacktest(config, config.symbols, market,
    sources({ technical: [{ snapshot: run, cvd: [{ ...candle, start: from, session: from, sessionSize: 1, sessionIndex: 0, aggressor: side }] }] }),
    outcomeCutoff)
  const missing = replay()
  assert.equal(missing.readiness.matched, 0)
  assert.deepEqual(missing.readiness.unavailableStrategies.map(({ id }) => id).sort(), ['S08', 'S10', 'S11'])
  assert.equal(replay({ source: 'TRADE_SIDE', buyVolume: candle.volume / 2, sellVolume: candle.volume / 2 }).rows[0].ref.strategy, 'S10')
})

test('fundamental and news scopes preserve their recorded observations without generating recommendation labels', () => {
  const config = testConfig({ horizons: [1] })
  const market = readHistory(testPriceFile(), outcomeCutoff)
  const input = testDecision()
  const event = testEvent()
  const archive = sources({ fundamental: [{ snapshot: input.evidence.fundamental, sector: 'Sanayi' }],
    news: [{ snapshot: event, observedAt: event.lastSeenAt }] })
  const f = prepareBacktest({ ...config, scope: 'fundamental' }, config.symbols, market, archive, outcomeCutoff)
  assert.equal(f.rows[0].label, 'TEMEL PUAN')
  assert.equal(f.rows[0].score, input.evidence.fundamental.fundamental.fundamental_score)
  const news = prepareBacktest({ ...config, scope: 'news' }, config.symbols, market, archive, outcomeCutoff)
  assert.equal(news.rows[0].label, 'OLUMLU')
  assert.equal(news.rows[0].score, null)
  assert.equal(news.rows[0].decidedAt, event.lastSeenAt)
  assert.equal(news.rows[0].analysisAsOf, event.publishedAt)
})

test('a technical decision recorded after the open cannot use that opening price', () => {
  const config = testConfig({ scope: 'technical', from: '2026-11-23', through: '2026-11-23', horizons: [1] })
  const run = testTechnical('BTTEST', 80, '1d', '2026-11-23T09:59:50.000Z')
  run.recordedAt = '2026-11-23T10:00:01.000Z'
  const result = prepareBacktest(config, config.symbols, readHistory(testPriceFile(), outcomeCutoff),
    sources({ technical: [{ snapshot: run, cvd: null }] }), outcomeCutoff)
  assert.equal(result.rows[0].decidedAt, run.recordedAt)
  assert.equal(result.rows[0].outcomes[0].entry?.date, '2026-11-24')
})
