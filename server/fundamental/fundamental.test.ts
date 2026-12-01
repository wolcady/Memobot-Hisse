import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { TechnicalRun } from '../../shared/strategy.ts'
import { initialStrategySelection } from '../../shared/strategy.ts'
import { financialSnapshot, ownSnapshots } from './calculations.ts'
import { combineFundamentals, technicalEvidence } from './combine.ts'
import { readDataset } from './reports.ts'
import { evaluateFundamentals } from './scoring.ts'
import { fixtureCompany, fixtureCutoff as asOf, fixtureDataset } from './test-fixtures.ts'

const normalized = (data = fixtureDataset(), cutoff = asOf) => readDataset(data, data.subject.symbol, cutoff)
const near = (actual: number | null | undefined, expected: number) =>
  assert.ok(actual != null && Math.abs(actual - expected) < 1e-9, `Expected ${expected}, received ${actual}`)

test('20 industrial indicators use independent quarters, average capital, TRY, diluted EPS and dated market data', () => {
  const dataset = normalized()
  const snapshot = financialSnapshot(dataset.subject, asOf)!
  const expected: Record<string, number> = {
    M01: 394 / 370 - 1, M02: 394 / 370 - 1, M03: 7.85 / 7.25 - 1,
    M04: .35, M05: .20, M06: .12, M07: 394 * .12 / 106.5, M08: 394 * .20 * .8 / 155.5,
    M09: .21 / .12, M10: .13, M11: 394 * .13 / 250, M12: 68 / 40, M13: 45 / (394 * .24),
    M14: 5, M15: 60 / 109, M16: 18 / (394 * .12), M17: .6 / 50,
    M18: 250 / (394 * .12), M19: 299 / (394 * .24), M20: 250 / 109,
  }
  const result = evaluateFundamentals(dataset, asOf)
  assert.equal(result.indicators.length, 20)
  assert.equal(result.report?.periodEnd, '2026-09-30')
  assert.equal(result.report?.source, 'KAP')
  assert.equal(result.report?.unit, 'THOUSAND_TRY')
  assert.equal(result.coverage, 100)
  assert.equal(result.status, 'READY')
  assert.deepEqual(result.categories.map((category) => category.weight), [15, 25, 20, 20, 20])
  for (const metric of result.indicators) {
    near(snapshot.values[metric.id].raw, expected[metric.id])
    assert.equal(metric.state, 'SCORED')
  }
})

test('calendar TTM crosses year-end and calculations ignore revisions and quote updates that were not public at the cutoff', () => {
  const data = fixtureDataset()
  const old = data.subject.reports[0]
  const revision = structuredClone(old)
  revision.updatedAt = '2026-11-21T14:00:00.000Z'
  revision.rows[0].incomeYtd.revenue += 100
  data.subject.reports.push(revision)
  data.subject.quotes.push({
    ...data.subject.quotes[0], availableAt: '2026-11-21T14:00:00.000Z', marketCap: 500_000,
  })
  const original = financialSnapshot(normalized(data).subject, asOf)!
  assert.equal(original.report.updatedAt, old.updatedAt)
  near(original.values.M18.raw, 250 / (394 * .12))
  const after = '2026-11-21T16:00:00.000Z'
  const corrected = financialSnapshot(normalized(data, after).subject, after)!
  assert.equal(corrected.report.updatedAt, revision.updatedAt)
  near(corrected.values.M01.raw, 494 / 370 - 1)
  near(corrected.values.M18.raw, 500 / (394 * .12))
  const firstQuarter = '2026-05-02T14:00:00.000Z'
  const q1 = financialSnapshot(normalized(data, firstQuarter).subject, firstQuarter)!
  assert.equal(q1.report.quarter, 1)
  near(q1.values.M01.raw, (100 + 94 * 3) / (94 + 88 * 3) - 1)
})

test('mismatching TMS 29 bases in official comparison rows are rejected and nominal inputs cannot yield real growth', () => {
  const data = fixtureDataset()
  data.subject.reports[0].rows[1].basisDate = '2026-06-30'
  assert.throws(() => normalized(data), /ortak döneme/)
  for (const report of data.subject.reports) {
    report.basis = { standard: 'NOMINAL', date: null }
    report.rows.forEach((row) => { row.basisDate = null })
  }
  const result = evaluateFundamentals(normalized(data), asOf)
  assert.equal(result.indicators.find((item) => item.id === 'M01')?.state, 'MISSING')
  assert.ok(result.report?.basis.date === null)
})

test('a share count or adjusted share basis mismatch suppresses EPS, while missing and nonpaying dividends differ', () => {
  const data = fixtureDataset()
  data.subject.reports[0].rows[0].eps.dilutedYtd.weightedShares += 100
  data.subject.dividends[0].cashTotal = 0
  data.subject.dividends[0].cashPerShare = 0
  const dividend = financialSnapshot(normalized(data).subject, asOf)!.values
  assert.equal(dividend.M03.state, 'MISSING')
  assert.equal(dividend.M16.state, 'N/A')
  assert.equal(dividend.M17.state, 'N/A')
  data.subject.dividends.shift()
  assert.equal(financialSnapshot(normalized(data).subject, asOf)?.values.M16.state, 'MISSING')
})

test('nonpositive denominators and sign changes produce N/A, with recorded financial risks', () => {
  const data = fixtureDataset()
  const filing = data.subject.reports[0]
  filing.audit = { opinion: 'ADVERSE', materialGoingConcern: true, materialRestatement: true }
  filing.rows[0].balance.parentEquity = -300
  for (const row of filing.rows.slice(0, 4)) {
    for (const key of ['ebit', 'ebitda', 'parentNetProfit'] as const) row.incomeYtd[key] *= -1
    row.cashYtd.operatingCashFlow *= -1
  }
  const result = evaluateFundamentals(normalized(data), asOf)
  for (const id of ['M02', 'M13', 'M15', 'M16', 'M18', 'M19', 'M20']) {
    assert.equal(result.indicators.find((item) => item.id === id)?.state, 'N/A', id)
  }
  assert.match(result.indicators.find((item) => item.id === 'M02')?.reason ?? '', /Kârdan zarara/)
  const flags = new Set(result.risks.map((item) => item.id))
  for (const id of ['NEGATIVE_EQUITY', 'NONPOSITIVE_EBITDA', 'REPEATED_OPERATING_LOSS', 'REPEATED_NEGATIVE_CASH',
    'INTEREST_COVERAGE_LOW', 'DIVIDEND_PROFIT', 'DIVIDEND_FCF', 'AUDIT_OPINION', 'GOING_CONCERN', 'MATERIAL_RESTATEMENT']) {
    assert.ok(flags.has(id), id)
  }
})

test('peer comparison falls back by metric, winsorizes before ranking, and refuses out-of-profile peers', () => {
  const data = fixtureDataset()
  const primary = evaluateFundamentals(normalized(data), asOf)
  const gross = primary.indicators.find((item) => item.id === 'M04')!
  assert.equal(gross.comparison?.level, 'SECTOR')
  assert.equal(gross.comparison?.count, 6)
  near(gross.raw, .35)
  near(gross.comparison?.cutoffs[0], .3625)
  near(gross.comparison?.cutoffs[1], .4075)
  assert.equal(gross.peerPercentile, 8.33)
  assert.ok(gross.historyCount >= 5)
  assert.equal(gross.indicator_score, Math.round((.7 * gross.peerPercentile! + .3 * gross.historyPercentile!) * 100) / 100)
  for (const peer of data.peers.slice(2)) peer.sector = 'Başka sektör'
  assert.equal(evaluateFundamentals(normalized(data), asOf).indicators[3].comparison?.level, 'BIST_GROUP')
  data.peers.splice(2, 4, ...Array.from({ length: 4 }, (_, i) => fixtureCompany(`BANK${i}`, asOf, i, 'bank')))
  const limited = evaluateFundamentals(normalized(data), asOf)
  assert.equal(limited.indicators[3].state, 'INSUFFICIENT_BENCHMARK')
  assert.equal(limited.fundamental_score, null)
})

test('historical comparisons use early public snapshots and require observations from the last five years', () => {
  const data = fixtureDataset()
  const selected = data.subject.reports[2]
  const revision = structuredClone(selected)
  revision.updatedAt = '2026-11-11T14:00:00.000Z'
  revision.rows[0].incomeYtd.grossProfit *= 3
  data.subject.reports.push(revision)
  const dataset = normalized(data)
  const snapshot = financialSnapshot(dataset.subject, asOf)!
  const own = ownSnapshots(dataset.subject, snapshot)
  assert.equal(own.find((item) => item.report.id === selected.id)?.report.updatedAt, selected.updatedAt)
  assert.ok(own.length >= 5 && own.length <= 20)
  data.subject.reports = data.subject.reports.slice(0, 5)
  const sparse = evaluateFundamentals(normalized(data), asOf)
  assert.equal(sparse.status, 'INSUFFICIENT_DATA')
  assert.equal(sparse.indicators[3].historyCount, 4)
  assert.equal(sparse.indicators[3].state, 'INSUFFICIENT_BENCHMARK')
  assert.equal(sparse.indicators[3].indicator_score, null)
  data.subject.classifiedAt = '2026-11-21T00:00:00.000Z'
  assert.equal(evaluateFundamentals(normalized(data), asOf).status, 'SECTOR_PROFILE_REQUIRED')
})

test('category coverage counts full nominal weights, handles exactly 75%, and rejects a wholly missing category', () => {
  const data = fixtureDataset()
  for (const report of data.subject.reports) for (const row of report.rows) {
    Object.assign(row, { eps: {} })
    Object.assign(row.incomeYtd, { grossProfit: null, pretaxProfit: null, interestExpense: null })
    Object.assign(row.balance, { currentAssets: null })
  }
  const exact = evaluateFundamentals(normalized(data), asOf)
  assert.equal(exact.coverage, 75)
  assert.equal(exact.status, 'READY')
  assert.ok(exact.categories.every((category) => category.score !== null))
  for (const row of data.subject.reports[0].rows) Object.assign(row.balance, { currentLiabilities: null, parentEquity: null })
  const below = evaluateFundamentals(normalized(data), asOf)
  assert.ok(below.coverage < 75)
  assert.equal(below.status, 'INSUFFICIENT_DATA')
  assert.equal(below.fundamental_score, null)

  const missingGrowth = fixtureDataset()
  const rows = missingGrowth.subject.reports[0].rows
  Object.assign(rows[0], { eps: {} })
  Object.assign(rows[6].incomeYtd, { revenue: null, ebit: null })
  const noCategory = evaluateFundamentals(normalized(missingGrowth), asOf)
  assert.equal(noCategory.coverage, 85)
  assert.equal(noCategory.categories[0].score, null)
  assert.equal(noCategory.fundamental_score, null)
})

test('the target bands cap unsupported dividend payments and leave missing market evidence unscored', () => {
  const data = fixtureDataset()
  data.subject.dividends[0].cashTotal = 75_000
  data.subject.dividends[0].cashPerShare = 29
  const result = evaluateFundamentals(normalized(data), asOf)
  for (const id of ['M16', 'M17']) {
    const metric = result.indicators.find((item) => item.id === id)!
    assert.equal(metric.state, 'SCORED')
    assert.ok(metric.targetBand && metric.indicator_score! <= 35)
    assert.match(metric.reason ?? '', /35 ile sınırlı/)
  }
  data.subject.quotes[0].priceAt = '2026-11-11T14:00:00.000Z'
  const noQuote = evaluateFundamentals(normalized(data), asOf)
  for (const id of ['M11', 'M17', 'M18', 'M19', 'M20']) {
    assert.equal(noQuote.indicators.find((item) => item.id === id)?.state, 'MISSING')
  }
  assert.ok(noQuote.risks.find((item) => item.id === 'DIVIDEND_FCF'))
})

test('bank, insurance, GYO and holding profiles compute their own indicators and do not inherit the industrial model', () => {
  for (const [profile, id, value] of [
    ['bank', 'B09', .30], ['insurance', 'I04', (.38 + .17) / .75],
    ['reit', 'R02', 83_000 / 90_000], ['holding', 'H05', 9 / 327],
  ] as const) {
    const result = evaluateFundamentals(normalized(fixtureDataset('FNDTEST', asOf, profile)), asOf)
    assert.equal(result.profile, profile)
    assert.equal(result.status, 'READY')
    assert.equal(result.indicators.find((item) => item.id === 'M01'), undefined)
    near(result.indicators.find((item) => item.id === id)?.raw, value)
  }
  const unsupported = evaluateFundamentals(normalized(fixtureDataset('FNDTEST', asOf, 'unsupported')), asOf)
  assert.equal(unsupported.status, 'SECTOR_PROFILE_REQUIRED')
  assert.deepEqual(unsupported.indicators, [])
  assert.equal(unsupported.fundamental_score, null)
})

test('combined classification requires two recorded scores and preserves the technical score and reason', () => {
  const base = evaluateFundamentals(normalized(), asOf)
  const run: TechnicalRun = {
    id: '1331529f-0c75-42bd-89ab-1809a0fa1bff', symbol: 'FNDTEST', decidedAt: asOf,
    ruleVersion: 'test', scope: { universe: 'bist100', watchlist: [] }, selection: initialStrategySelection(), decisions: [],
  }
  const classify = (f: number, t: number, holding = false) => combineFundamentals(
    { ...base, fundamental_score: f }, technicalEvidence({ ...run, technical_score: t, technical_reason: 'Kayıtlı gerekçe.' }), holding)
  const missingT = combineFundamentals(base, technicalEvidence(run), false)
  assert.equal(missingT.technical_score, null)
  assert.equal(missingT.combined_score, null)
  assert.equal(missingT.label, null)
  const missingF = combineFundamentals({ ...base, status: 'INSUFFICIENT_DATA', fundamental_score: null },
    technicalEvidence({ ...run, technical_score: 79.1234 }), false)
  assert.equal(missingF.technical_score, 79.1234)
  assert.equal(missingF.combined_score, null)
  assert.equal(missingF.label, null)
  assert.equal(classify(80, 80).label, 'GÜÇLÜ AL')
  assert.equal(classify(80, 79.999).label, 'AL')
  assert.equal(classify(75, 50).label, 'NÖTR')
  const buy = classify(75, 50.5)
  near(buy.combined_score, 65.2)
  assert.equal(buy.label, 'AL')
  assert.match(buy.explanation, /Kayıtlı gerekçe/)
  const sell = classify(44, 44)
  assert.equal(sell.label, 'SAT/ÇIKIŞ')
  assert.match(sell.explanation, /Yeni alım önerisi yok/)
  const zero = classify(0, 0)
  assert.equal(zero.combined_score, 0)
  assert.equal(zero.technical_score, 0)
  assert.equal(zero.label, 'GÜÇLÜ SAT/YÜKSEK RİSK')
  assert.equal(classify(60, 20).label, 'NÖTR')
  assert.equal(technicalEvidence({ ...run, technical_score: 101 }).technical_score, null)
  const evidence = technicalEvidence({ ...run, technical_score: 82 })
  const negative = { ...base, fundamental_score: 85, risks: [
    { id: 'TEST', message: 'Doğrulanmış risk.', severity: 'CRITICAL' as const, verifiedSerious: true, effect: 'LABEL' as const },
  ] }
  assert.equal(combineFundamentals(negative, evidence, true).label, 'GÜÇLÜ SAT/YÜKSEK RİSK')
  assert.equal(combineFundamentals(negative, technicalEvidence(run), true).label, null)
  const warning = { ...negative, risks: negative.risks.map((item) => ({ ...item, verifiedSerious: false })) }
  assert.equal(combineFundamentals(warning, evidence, false).label, 'NÖTR')
  const exit = { ...evidence, exits: [{ id: 'S02', name: 'EMA', explanation: 'Kayıtlı çıkış' }] }
  assert.equal(combineFundamentals({ ...base, fundamental_score: 85 }, exit, true).label, 'SAT/ÇIKIŞ')
  assert.equal(combineFundamentals({ ...base, fundamental_score: 85 }, exit, false).label, 'GÜÇLÜ AL')
})
