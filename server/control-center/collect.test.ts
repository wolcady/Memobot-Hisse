import assert from 'node:assert/strict'
import { test } from 'node:test'
import { buildControlCenterSnapshot } from '../../shared/control-center-contract.ts'
import type { MonitorView } from '../../shared/monitor.ts'
import type { UsOptionPortfolioView, UsPaperPortfolio } from '../../shared/us-market.ts'
import { bistConnectionState, collectControlCenter, feedState, type ControlCenterSources } from './collect.ts'

const NOW = Date.parse('2026-12-25T13:30:00.000Z')
const FRESH = '2026-12-25T13:29:00.000Z'

const base: ControlCenterSources = {
  now: NOW, monitor: null, model: null, usPaper: null, usConfigured: false, options: null,
  bistStaleAfterMs: 30 * 60_000, usStaleAfterMs: 5 * 60_000,
}

const monitor = (over: Partial<MonitorView> = {}): MonitorView => ({
  status: 'READY', source: 'borsapy', fundamentalSource: 'İş Yatırım',
  preparedAt: FRESH, preparedThrough: FRESH, preparedCoverage: null, delayMinutes: null,
  session: { date: '2026-12-25', halfDay: false } as MonitorView['session'],
  lastScanAt: FRESH, nextScanAt: null, retryAt: null, coverage: null,
  candidates: [], evaluations: [], reports: [], ...over,
} as MonitorView)

const usPaper = (over: Partial<UsPaperPortfolio> = {}): UsPaperPortfolio => ({
  account: {
    accountStatus: 'ACTIVE', blocked: false, cashUsd: 10_000, buyingPowerUsd: 20_000,
    equityUsd: 12_000, priorEquityUsd: 12_000,
    session: { open: true, at: FRESH, nextOpen: FRESH, nextClose: FRESH },
  },
  positions: [], orders: [], orderLimitReached: false, hasOtherAssets: false, ...over,
})

const optionView = (over: Record<string, unknown> = {}) => ({
  state: 'READY', observedAt: FRESH, openCount: 2, realizedPnlUsd: 120, unrealizedPnlUsd: -30,
  staleMarks: 0, unresolvedExpiries: 0, ...over,
}) as unknown as UsOptionPortfolioView

/** Sözleşmeyi gerçekten çalıştırır: toplanan anlık görüntü onun doğrulamalarından geçmeli. */
function build(s: ControlCenterSources) {
  return buildControlCenterSnapshot(collectControlCenter(s))
}

test('an empty runtime still produces a contract-valid snapshot, with everything unknown', () => {
  const snap = build(base)
  assert.equal(snap.engineStatuses.length, 3)
  for (const row of snap.opportunities) assert.equal(row.count, null)
  for (const row of snap.positions) assert.equal(row.quantity, null)
  assert.ok(snap.marketRegimes.every(r => r.regime === 'UNKNOWN' && r.state === 'UNKNOWN'))
})

test('a scan that has never run is UNKNOWN, not an empty opportunity list', () => {
  const never = build({ ...base, monitor: monitor({ lastScanAt: null }) })
  const bist = never.opportunities.find(o => o.engine === 'BIST')!
  assert.equal(bist.state, 'UNKNOWN')
  assert.equal(bist.count, null, 'taranmamış evren sıfır aday diye gösterilemez')

  // Taradı ve hiç aday bulamadı: bu doğrulanmış bir sıfırdır.
  const ran = build({ ...base, monitor: monitor({ candidates: [] }) })
  const empty = ran.opportunities.find(o => o.engine === 'BIST')!
  assert.equal(empty.state, 'EMPTY')
  assert.equal(empty.count, 0)
})

test('candidates carry through with their symbols', () => {
  const snap = build({ ...base, monitor: monitor({ candidates: [{ symbol: 'THYAO' }, { symbol: 'GARAN' }] as MonitorView['candidates'] }) })
  const bist = snap.opportunities.find(o => o.engine === 'BIST')!
  assert.equal(bist.state, 'AVAILABLE')
  assert.equal(bist.count, 2)
  assert.deepEqual(bist.candidateIds, ['THYAO', 'GARAN'])
})

test('monitor states map without optimism', () => {
  assert.equal(bistConnectionState('READY'), 'AVAILABLE')
  assert.equal(bistConnectionState('PARTIAL'), 'AVAILABLE')
  assert.equal(bistConnectionState('CLOSED'), 'EMPTY')
  assert.equal(bistConnectionState('WAITING'), 'LOADING')
  assert.equal(bistConnectionState('SOURCE_REQUIRED'), 'DISABLED')
  for (const bad of ['ACCESS_DENIED', 'RATE_LIMITED', 'SOURCE_UNAVAILABLE', 'STORAGE_ERROR'] as const) {
    assert.equal(bistConnectionState(bad), 'ERROR', bad)
  }
  assert.equal(bistConnectionState('CALENDAR_UNKNOWN'), 'UNKNOWN')
  assert.equal(bistConnectionState(null), 'UNKNOWN')
})

test('a stale feed is reported stale, and a future timestamp is an error', () => {
  assert.equal(feedState(FRESH, NOW, 5 * 60_000), 'AVAILABLE')
  assert.equal(feedState('2026-12-25T12:00:00.000Z', NOW, 5 * 60_000), 'STALE')
  assert.equal(feedState('2026-12-25T14:00:00.000Z', NOW, 5 * 60_000), 'ERROR')
  assert.equal(feedState(null, NOW, 5 * 60_000), 'UNKNOWN')
  assert.equal(feedState('bozuk', NOW, 5 * 60_000), 'UNKNOWN')
})

test('an unconfigured US side is DISABLED, which is not the same as an error', () => {
  const snap = build({ ...base, usConfigured: false })
  const us = snap.engineStatuses.find(e => e.engine === 'US_EQUITY')!
  assert.equal(us.connectionState, 'DISABLED')
  // Yapılandırılmış ama okunamıyorsa bu bilinmezliktir, devre dışı değil.
  const unknown = build({ ...base, usConfigured: true })
  assert.equal(unknown.engineStatuses.find(e => e.engine === 'US_EQUITY')!.connectionState, 'UNKNOWN')
  // Hesap bloke ise hata.
  const blocked = build({ ...base, usConfigured: true, usPaper: usPaper({ account: { ...usPaper().account, blocked: true } }) })
  assert.equal(blocked.engineStatuses.find(e => e.engine === 'US_EQUITY')!.connectionState, 'ERROR')
})

test('a truncated order list or foreign assets surface as partial coverage', () => {
  const clean = build({ ...base, usConfigured: true, usPaper: usPaper({ positions: [{ symbol: 'AAPL' }] as UsPaperPortfolio['positions'] }) })
  assert.equal(clean.positions.find(p => p.engine === 'US_EQUITY')!.partialCoverage, false)
  const truncated = build({ ...base, usConfigured: true,
    usPaper: usPaper({ positions: [{ symbol: 'AAPL' }] as UsPaperPortfolio['positions'], orderLimitReached: true }) })
  assert.equal(truncated.positions.find(p => p.engine === 'US_EQUITY')!.partialCoverage, true)
  const foreign = build({ ...base, usConfigured: true,
    usPaper: usPaper({ positions: [{ symbol: 'AAPL' }] as UsPaperPortfolio['positions'], hasOtherAssets: true }) })
  assert.equal(foreign.positions.find(p => p.engine === 'US_EQUITY')!.partialCoverage, true)
})

test('the option ledger states map one to one, and only READY carries numbers', () => {
  const ready = build({ ...base, options: optionView() })
  const row = ready.pnl.find(p => p.engine === 'US_OPTIONS')!
  assert.equal(row.state, 'AVAILABLE')
  assert.equal(row.realized, 120)
  assert.equal(row.unrealized, -30)

  for (const [state, expected] of [['INCOMPLETE_VALUATION', 'STALE'], ['INTEGRITY_ERROR', 'ERROR'], ['NOT_STARTED', 'EMPTY']] as const) {
    const snap = build({ ...base, options: optionView({ state }) })
    const p = snap.pnl.find(x => x.engine === 'US_OPTIONS')!
    assert.equal(p.state, expected, state)
    assert.equal(p.realized, null, state + ' sayı taşımamalı')
    assert.equal(p.unrealized, null, state)
  }
})

test('stale marks or unresolved expiries are disclosed as partial coverage', () => {
  const snap = build({ ...base, options: optionView({ staleMarks: 1 }) })
  assert.equal(snap.positions.find(p => p.engine === 'US_OPTIONS')!.partialCoverage, true)
})

const model = { state: 'RUNNING', account: { cash: 100_000, value: 100_000, startingCash: 100_000, fees: 0,
  positions: [{ symbol: 'THYAO' }] } } as unknown as import('../../shared/model-portfolio.ts').ModelPortfolioView

test('the three engines never share a ledger row', () => {
  const snap = build({ ...base, model, monitor: monitor(), usConfigured: true,
    usPaper: usPaper({ positions: [{ symbol: 'AAPL' }] as UsPaperPortfolio['positions'] }), options: optionView() })
  const keys = snap.positions.map(p => p.engine + '|' + p.ledgerType)
  assert.equal(new Set(keys).size, keys.length)
  assert.equal(new Set(snap.pnl.map(p => p.engine)).size, 3)
  // Sözleşmenin kendi karışım muhafızı zaten build sırasında çalıştı; burada da ayrıldığı sabitleniyor.
  assert.equal(snap.positions.find(p => p.engine === 'BIST')!.currency, 'TRY')
  assert.equal(snap.positions.find(p => p.engine === 'US_EQUITY')!.currency, 'USD')
})

test('a BIST holiday is reported as no session rather than as a working day', () => {
  const holiday = build({ ...base, monitor: monitor({ session: null }) })
  const row = holiday.sessions.find(s => s.market === 'BIST')!
  assert.equal(row.isHoliday, true)
  assert.equal(holiday.engineStatuses.find(e => e.engine === 'BIST')!.sessionState, 'EMPTY')
})

test('performance claims nothing, because nothing produces it yet', () => {
  const snap = build({ ...base, monitor: monitor(), usConfigured: true, usPaper: usPaper(), options: optionView() })
  for (const row of snap.performance) {
    assert.equal(row.state, 'UNKNOWN')
    assert.equal(row.winCount, null)
    assert.equal(row.lossCount, null)
    assert.equal(row.denominatorDisclosed, false, 'açıklanmamış paydayı açıklanmış göstermek yanlış olurdu')
  }
})
