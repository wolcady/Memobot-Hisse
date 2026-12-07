import assert from 'node:assert/strict'
import test from 'node:test'
import { closedDailyBars, alpacaPaperClient, AlpacaRequestError } from './alpaca.ts'
import { annualFundamental, startSec, SecRequestError } from './sec.ts'
import { defaultUsFundamentalPolicy, excludedUsFundamentalAsset, needsExpandedUsFundamental, usAnnualMetrics, evaluateUsFundamental, parseUsFundamentalPolicy } from './fundamental-filter.ts'
import { regularUsFrames } from './technical.ts'
import { parseUsPaperLimits, usPaperPreflight } from './paper-risk.ts'

test('ABD günlük arşiv erken kapanışı uygular ve yinelenen mumu dışarıda bırakır', () => {
  const sessions = [
    { date: '2025-11-26', core_start: '2025-11-26T14:30:00Z', core_end: '2025-11-26T21:00:00Z' },
    { date: '2025-11-28', core_start: '2025-11-28T14:30:00Z', core_end: '2025-11-28T18:00:00Z' },
  ]
  const regular = { t: '2025-11-26T05:00:00Z', o: 20, h: 21, l: 19, c: 20, v: 100 }
  const early = { ...regular, t: '2025-11-28T05:00:00Z' }
  const before = closedDailyBars([regular, early], sessions, Date.parse('2025-11-28T17:59:59Z'))
  assert.deepEqual(before.bars.map(bar => bar.at), ['2025-11-26T05:00:00.000Z'])
  const after = closedDailyBars([regular, early, regular], sessions, Date.parse('2025-11-28T18:01:00Z'))
  assert.deepEqual(after.bars.map(bar => bar.at), ['2025-11-28T05:00:00.000Z'])
  assert.equal(after.missingSessions, 1)
})

test('Alpaca varlık listesi PAPER uç noktasında kalır ve çakışan kotasyonu reddeder', async () => {
  const paper = alpacaPaperClient({ key: 'paper-test-key', secret: 'paper-test-secret' }, async input => {
    const url = new URL(String(input))
    assert.equal(url.origin, 'https://paper-api.alpaca.markets')
    assert.equal(url.searchParams.get('exchange'), 'NYSE,NASDAQ')
    const asset = { symbol: 'ACME', name: 'Acme', status: 'active', class: 'us_equity', tradable: true }
    return Response.json([{ ...asset, exchange: 'NYSE' }, { ...asset, exchange: 'NASDAQ' }])
  })
  await assert.rejects(paper.assets(), AlpacaRequestError)
})

test('SEC finansalları karar gününde yayımlanmış olabilecek düzeltmeyi geçmiş kayda taşımaz', () => {
  const reported = { start: '2024-01-01', end: '2024-12-31', filed: '2025-02-03', form: '10-K', val: 500, accn: '0000000010-25-000001' }
  const amended = { ...reported, filed: '2025-03-01', form: '10-K/A', val: 800, accn: '0000000010-25-000002' }
  const source = { cik: 10, facts: { 'us-gaap': { Revenues: { units: { USD: [reported, amended] } } } } }
  const cutoff = annualFundamental('ACME', source, '2025-03-01', '2025-03-01T15:00:00Z')
  assert.equal(cutoff.annual.revenue, 500)
  assert.deepEqual(cutoff.sources.map(row => row.accession), [reported.accn])
  assert.equal(annualFundamental('ACME', source, '2025-03-02', '2025-03-02T15:00:00Z').annual.revenue, 800)
})

test('SIC profili ve eleme verisi doğrulanmadan hisseler teknik takibe geçmez', () => {
  const input = parseUsFundamentalPolicy({
    maxReportDays: 550, profiles: [{ sicPrefix: '35', rules: [{ metric: 'netMargin', role: 'gate', threshold: 0.1 }] }],
  })
  const policy = { ...input, version: 'test', savedAt: '2025-05-01T10:00:00Z' }
  const now = Date.parse('2025-05-02T14:30:00Z')
  const row = {
    symbol: 'ACME', cik: '0000000010', sic: '3571', fiscalEnd: '2024-12-31', observedAt: '2025-04-01T10:00:00Z',
    annual: { revenue: 100, revenueGrowth: null, netIncome: 20, operatingCashFlow: null, cashAndEquivalents: null, assets: null, liabilities: null },
    sources: [{ filed: '2025-02-01', accession: '0000000010-25-000001', url: 'https://www.sec.gov' }],
  }
  assert.equal(evaluateUsFundamental('ACME', row, policy, now).state, 'PASS')
  assert.equal(evaluateUsFundamental('ACME', { ...row, sic: '6020' }, policy, now).state, 'REVIEW')
  assert.equal(evaluateUsFundamental('ACME', { ...row, annual: { ...row.annual, netIncome: null } }, policy, now).state, 'REVIEW')
  assert.equal(evaluateUsFundamental('ACME', { ...row, annual: { ...row.annual, netIncome: 5 } }, policy, now).state, 'FAIL')
  assert.equal(evaluateUsFundamental('ACME', { ...row, observedAt: '2025-05-03T10:00:00Z' }, policy, now).state, 'REVIEW')
})

test('ABD teknik taraması seans dışı ve kapanmamış mumları dışarıda bırakır', () => {
  const observedAt = '2025-11-28T15:31:00Z'
  const sessions = [{ date: '2025-11-28', core_start: '2025-11-28T14:30:00Z', core_end: '2025-11-28T18:00:00Z' }]
  const rows = ['14:15', '14:30', '14:45', '15:00', '15:15', '15:30'].map(time =>
    ({ t: '2025-11-28T' + time + ':00Z', o: 10, h: 12, l: 9, c: 11, v: 100 }))
  const frame = regularUsFrames(rows, sessions, Date.parse(observedAt), observedAt)
  assert.equal(frame['15m'].bars.length, 4)
  assert.equal(frame['1h'].bars.length, 1)
  assert.equal(frame['1h'].bars[0].volume, 400)
  assert.equal(frame['15m'].bars.at(-1)?.delaySeconds, 60)
  assert.equal(frame['15m'].bars[0].delaySeconds, 2760)
  assert.equal(frame['1h'].bars[0].delaySeconds, 60)
  assert.equal(frame['1h'].bars[0].receivedAt, observedAt)
  const futureCutoff = regularUsFrames(rows, sessions, Date.parse('2025-11-28T15:46:00Z'), observedAt)
  assert.equal(futureCutoff['15m'].bars.length, 4)
  assert.equal(regularUsFrames(rows, sessions, Date.parse(observedAt), 'invalid')['15m'].bars.length, 0)
  const gap = regularUsFrames(rows.filter(row => !row.t.includes('14:45')), sessions, Date.parse(observedAt), observedAt)
  assert.equal(gap['15m'].bars.length, 2)
  assert.equal(gap['1h'].bars.length, 0)
})

test('PAPER ön kontrolü nakit ve risk sınırına göre tam pay boyutlandırır ve eski kotasyonu reddeder', () => {
  const at = '2025-11-28T15:31:00Z'
  const end = '2025-11-28T15:30:00Z'
  const asset = { symbol: 'ACME', exchange: 'NYSE' as const, name: 'Acme', paperTradable: true }
  const row = {
    symbol: asset.symbol, exchange: asset.exchange, barEnd: end, support: 9, resistance: 14,
    averageDollarVolume: 120_000,
    regime: 'NÖTR' as const,
    signals: [{ strategy: 'EMA_V2' as const, version: 'v2', direction: 'AL' as const, score: 80, reason: '', entry: 10, stop: 9, target: 14 }],
  }
  const scan = { id: 'scan-1', at, marketBarEnd: end, policyVersion: 'p1', eligible: 1, results: [row],
    settings: { feed: 'iex' as const, maxSymbols: 1, strategies: ['EMA_V2' as const], automatic: false } }
  const portfolio = {
    positions: [], orders: [], orderLimitReached: false, hasOtherAssets: false,
    account: { accountStatus: 'ACTIVE', blocked: false, cashUsd: 35, buyingPowerUsd: 300, equityUsd: 1000,
      priorEquityUsd: 1000, session: { open: true, at, nextOpen: '', nextClose: '2025-11-28T18:00:00Z' } },
  }
  const limits = parseUsPaperLimits({ maxPositionUsd: 500, maxTradeRiskUsd: 5, maxExposureUsd: 1000, maxSectorUsd: 500,
    maxDayLossUsd: 100, maxSpreadPercent: 1, minRewardRisk: 2, minDollarVolumeUsd: 50_000 })
  const confirmedRow = { ...row, decision: {
    version: 'us-decision-v2-pilot-1', direction: 'AL' as const, reason: 'Teyitli', score: 80, threshold: 65,
    breakdown: { setup: 25, statistics: 0, levels: 25, market: 15, liquidity: 15 },
    statisticsStatus: 'UNAPPROVED' as const, fundamentalScore: 80, volumeRatio: 1.5,
    plan: { ...row.signals[0], rewardRisk: 4, targetSource: 'LEVEL' as const },
    episode: { since: end, state: 'FIRST' as const, id: 'test-episode' },
  } }
  const args = { asset, row: confirmedRow, scan: { ...scan, results: [confirmedRow] }, portfolio, limits, currentPolicyVersion: 'p1', sectorOf: () => '35',
    now: Date.parse(at), quote: { bid: 9.98, ask: 10, at } }
  const result = usPaperPreflight(args)
  assert.equal(result.status, 'READY')
  assert.equal(result.plan?.qty, 3)
  assert.equal(usPaperPreflight({ ...args, row }).status, 'BLOCKED')
  assert.equal(usPaperPreflight({ ...args, row: { ...confirmedRow, decision: { ...confirmedRow.decision, episode: undefined } } }).status, 'BLOCKED')
  assert.equal(usPaperPreflight({ ...args, quote: { ...args.quote, at: end } }).status, 'BLOCKED')
})


test('ABD takvimi tarih aralığını ve seans tekilliğini doğrular', async () => {
  const winter = { date: '2025-11-28', core_start: '2025-11-28T14:30:00Z', core_end: '2025-11-28T18:00:00Z' }
  const summer = { date: '2025-07-03', core_start: '2025-07-03T13:30:00Z', core_end: '2025-07-03T17:00:00Z' }
  const client = (calendar: unknown[]) => alpacaPaperClient({ key: 'test', secret: 'test' }, async () => Response.json({ calendar }))
  assert.deepEqual(await client([winter, summer]).calendar('NYSE', '2025-07-01', '2025-11-30'), [summer, winter])
  await assert.rejects(client([winter, winter]).calendar('NYSE', '2025-11-28', '2025-11-28'), AlpacaRequestError)
  await assert.rejects(client([summer]).calendar('NYSE', '2025-11-28', '2025-11-28'), AlpacaRequestError)
  await assert.rejects(client([{ ...winter, core_end: '2025-11-29T18:00:00Z' }]).calendar('NYSE', '2025-11-28', '2025-11-28'), AlpacaRequestError)
})

test('Automatic sector defaults distinguish operating and financial companies', () => {
  const input = defaultUsFundamentalPolicy()
  assert.ok(input.profiles.length > 30)
  assert.deepEqual(parseUsFundamentalPolicy(input), input)
  assert.ok(input.profiles.find(p => p.sicPrefix === '35')?.rules.some(r => r.metric === 'liabilitiesRatio' && r.role === 'gate'))
  assert.ok(!input.profiles.find(p => p.sicPrefix === '60')?.rules.some(r => r.metric === 'liabilitiesRatio'))
})

test('Expanded annual metrics preserve missing values and calculate audited ratios', () => {
  const annual = { revenue: 100, revenueGrowth: 0.1, netIncome: 10, operatingCashFlow: 15,
    cashAndEquivalents: 20, assets: 100, liabilities: 40, grossProfit: 40, operatingIncome: 20,
    equity: 60, currentAssets: 30, currentLiabilities: 15, capitalExpenditure: 5, interestExpense: 4,
    priorAssets: 80, priorEquity: 40, priorNetIncome: 8, priorOperatingIncome: 10, priorOperatingCashFlow: 10 }
  const metrics = usAnnualMetrics(annual)
  assert.equal(Object.keys(metrics).length, 20)
  assert.equal(metrics.returnOnEquity, 0.2)
  assert.equal(metrics.freeCashFlowMargin, 0.1)
  assert.equal(metrics.currentRatio, 2)
  assert.equal(metrics.interestCoverage, 5)
  assert.equal(usAnnualMetrics({ ...annual, capitalExpenditure: undefined }).freeCashFlowMargin, null)
  assert.equal(usAnnualMetrics({ ...annual, priorNetIncome: -5 }).netIncomeGrowth, null)
  const now = Date.parse('2025-05-02T14:30:00Z')
  const row = { symbol: 'ABC', cik: '0000000010', sic: '3571', fiscalEnd: '2024-12-31',
    observedAt: '2025-04-01T10:00:00Z', annual,
    sources: [{ filed: '2025-02-01', accession: '0000000010-25-000001', url: 'https://www.sec.gov' }] }
  const policy = { ...defaultUsFundamentalPolicy(), version: 'test', savedAt: row.observedAt }
  assert.equal(evaluateUsFundamental('ABC', row, policy, now).state, 'PASS')
  assert.equal(needsExpandedUsFundamental(row), false)
  const { grossProfit, ...legacy } = annual
  assert.equal(needsExpandedUsFundamental({ ...row, annual: legacy }), true)
  assert.equal(evaluateUsFundamental('ABC', { ...row, annual: {
    revenue: 100, revenueGrowth: null, netIncome: 10, operatingCashFlow: null,
    cashAndEquivalents: null, assets: 100, liabilities: 40 } }, policy, now).state, 'REVIEW')
})
test('Fundamental universe excludes explicitly named ETFs and warrants without guessing ticker suffixes', () => {
  const asset = { symbol: 'ABC', exchange: 'NYSE' as const, paperTradable: true, name: 'Acme Common Stock' }
  assert.equal(excludedUsFundamentalAsset(asset), null)
  assert.ok(excludedUsFundamentalAsset({ ...asset, name: 'Acme Growth ETF' }))
  assert.ok(excludedUsFundamentalAsset({ ...asset, name: 'Acme Acquisition Warrants' }))
  assert.ok(excludedUsFundamentalAsset({ ...asset, name: 'Acme Acquisition Units' }))
  assert.equal(excludedUsFundamentalAsset({ ...asset, symbol: 'ABC.W', name: 'Acme Common Stock' }), null)
})

test('SEC accepts numeric and zero-padded string CIKs but rejects mismatched issuers', async () => {
  let returnedCik: string | number = '0000000010'
  const sec = startSec(() => 'test@example.com', async input => {
    const url = new URL(String(input))
    if (url.pathname.endsWith('company_tickers.json')) return Response.json({ 0: { cik_str: '0000000010', ticker: 'ABC' }, 1: { cik_str: 11, ticker: 'DEF' } })
    if (url.pathname.includes('/companyfacts/')) return Response.json({ cik: returnedCik, facts: {} })
    if (url.pathname.includes('/submissions/')) return Response.json({ cik: '0000000010', sic: '3571' })
    throw new Error('Unexpected test endpoint')
  })
  const row = await sec.fundamental('ABC')
  assert.equal(row.cik, '0000000010')
  assert.equal(row.sic, '3571')
  returnedCik = 12
  await assert.rejects(sec.fundamental('DEF'), error =>
    error instanceof SecRequestError && error.unavailable && error.message.includes('0000000011') && error.message.includes('0000000012'))
})
