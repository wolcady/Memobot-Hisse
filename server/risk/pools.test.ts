import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { GuardLimits, GuardMark } from '../../shared/risk-guard.ts'
import { evaluateRiskGuard } from '../../shared/risk-guard.ts'
import { bistModelPool, usPool, minorOf, valueEquity } from './pools.ts'

const NOW = Date.parse('2026-12-25T13:30:00.000Z')
const FRESH = '2026-12-25T13:29:00.000Z'
const DAY = '2026-12-25'

const limits: GuardLimits = {
  maxEvidenceAgeMs: 10 * 60_000,
  dailyLossLatchFraction: 0.03,
  killLossFraction: 0.06,
  cashToleranceMinor: 100,
  maxWeightDrift: 0.2,
  maxMismatchMs: 30 * 60_000,
}

const mark = (priceMinor: number, observedAt = FRESH): GuardMark => ({ priceMinor, observedAt, source: 'archive' })
const clean = { dayOpenEquity: null, latch: null, mismatchSince: null }

function poolOf(pools: ReturnType<typeof bistModelPool>[]) {
  return evaluateRiskGuard({ now: NOW, pools, limits, killSwitches: [], resets: [] }).pools[0]
}

test('major units become minor units, and an unrepresentable amount is refused', () => {
  assert.equal(minorOf(1234.56), 123456)
  assert.equal(minorOf(0), 0)
  assert.equal(minorOf(-50.5), -5050)
  for (const bad of [null, undefined, Number.NaN, Infinity, 1e18]) assert.equal(minorOf(bad), null)
})

test('equity is null unless every held position has a usable mark', () => {
  const positions = [{ symbol: 'AAA', quantity: 10 }, { symbol: 'BBB', quantity: 5 }]
  assert.equal(valueEquity(100_00, positions, { AAA: mark(1_00) }, 's'), null, 'eksik mark')
  assert.equal(valueEquity(100_00, positions, { AAA: mark(1_00), BBB: mark(0) }, 's'), null, 'sıfır fiyat')
  assert.equal(valueEquity(null, positions, { AAA: mark(1_00), BBB: mark(2_00) }, 's'), null, 'okunamayan nakit')
  const ok = valueEquity(100_00, positions, { AAA: mark(1_00), BBB: mark(2_00) }, 's')
  assert.equal(ok?.minor, 100_00 + 10 * 100 + 5 * 200)
})

test('equity is only as fresh as its stalest mark', () => {
  const stale = '2026-12-25T13:00:00.000Z'
  const out = valueEquity(0, [{ symbol: 'AAA', quantity: 1 }, { symbol: 'BBB', quantity: 1 }],
    { AAA: mark(1_00, FRESH), BBB: mark(1_00, stale) }, 's')
  assert.equal(out?.observedAt, stale)
})

test('a zero-quantity position needs no mark', () => {
  const out = valueEquity(500, [{ symbol: 'AAA', quantity: 0 }], {}, 's')
  assert.equal(out?.minor, 500)
})

test('a duplicated or malformed position invalidates the whole ledger rather than part of it', () => {
  const pool = bistModelPool('bist-model', {
    tradingDay: DAY, cashObservedAt: FRESH, marks: {},
    account: { cashMajor: 1000, positions: [{ symbol: 'AAA', quantity: 1 }, { symbol: 'AAA', quantity: 2 }] },
    persisted: clean,
  })
  // Asıl tehlike burada: bozuk liste boş listeye düşerse defter "pozisyonsuz ama nakitli" görünür ve
  // mutabık sayılabilir. Nakdin de okunamaz olması, kaybın sessizce geçmesini engelleyen şey.
  assert.ok(!Number.isSafeInteger(pool.ledger.cashMinor), 'bozuk pozisyon listesi nakdi de geçersiz kılmalı')
  assert.ok(poolOf([pool]).reasons.includes('LEDGER_INVALID'))
})

test('a malformed broker position list invalidates the broker snapshot, not just one row', () => {
  const pool = usPool('us-equity', ['US_EQUITY'], {
    tradingDay: DAY, ledger: usLedger, marks: { AAPL: mark(200_00) },
    broker: { ...usBroker, positions: [{ symbol: 'AAPL', quantity: 10 }, { symbol: '', quantity: 1 }] },
    brokerStartOfDayMajor: 12_000, persisted: clean,
  })
  assert.equal(pool.broker, null)
  assert.ok(poolOf([pool as never]).reasons.includes('BROKER_STATE_UNKNOWN_NO_NEW_RISK'))
})

test('an unreadable BIST account produces no cash figure the guard would accept', () => {
  const pool = bistModelPool('bist-model', { tradingDay: DAY, cashObservedAt: FRESH, marks: {}, account: null, persisted: clean })
  assert.ok(!Number.isSafeInteger(pool.ledger.cashMinor), 'okunamayan nakit sıfır gibi görünmemeli')
  assert.equal(pool.equity.currentMinor, null)
  assert.ok(poolOf([pool]).reasons.includes('LEDGER_INVALID'))
})

test('a BIST pool is independent, TRY, and has no broker path', () => {
  const pool = bistModelPool('bist-model', {
    tradingDay: DAY, cashObservedAt: FRESH,
    account: { cashMajor: 5000, positions: [{ symbol: 'THYAO', quantity: 100 }] },
    marks: { THYAO: mark(300_00) },
    persisted: { dayOpenEquity: { equityMinor: 3_500_000, source: 'bist-model', observedAt: FRESH }, latch: null, mismatchSince: null },
  })
  assert.equal(pool.currency, 'TRY')
  assert.deepEqual(pool.engines, ['BIST'])
  assert.equal(pool.broker, 'NOT_APPLICABLE')
  const result = poolOf([pool])
  assert.equal(result.reconciliation, 'NOT_APPLICABLE')
  assert.equal(result.mode, 'ALLOW')
  // 5.000 TL nakit + 100 × 300 TL = 35.000 TL; gün başı da 35.000 TL → zarar yok.
  assert.equal(pool.equity.currentMinor, 3_500_000)
  assert.equal(result.lossFraction, 0)
})

test('a persisted day-open equity is what makes the loss fraction computable at all', () => {
  const base = {
    tradingDay: DAY, cashObservedAt: FRESH,
    account: { cashMajor: 0, positions: [{ symbol: 'THYAO', quantity: 100 }] },
    marks: { THYAO: mark(280_00) },
  }
  const without = poolOf([bistModelPool('bist-model', { ...base, persisted: clean })])
  assert.equal(without.lossFraction, null)
  assert.ok(without.reasons.includes('EQUITY_EVIDENCE_UNKNOWN_OR_STALE'))
  assert.equal(without.mode, 'NO_NEW_RISK')

  const withOpen = poolOf([bistModelPool('bist-model', { ...base,
    persisted: { dayOpenEquity: { equityMinor: 3_000_000, source: 'bist-model', observedAt: FRESH }, latch: null, mismatchSince: null } })])
  // 28.000 TL / 30.000 TL → %6,67 zarar: latch eşiğinin de kill eşiğinin de üstünde.
  assert.ok(withOpen.lossFraction! > 0.06)
  assert.equal(withOpen.mode, 'HALT')
  assert.ok(withOpen.latch, 'guard kalıcılaştırılacak latch kaydını döndürmeli')
})

test('a stale mark is not accepted as current equity', () => {
  const pool = bistModelPool('bist-model', {
    tradingDay: DAY, cashObservedAt: FRESH,
    account: { cashMajor: 0, positions: [{ symbol: 'THYAO', quantity: 100 }] },
    marks: { THYAO: mark(300_00, '2026-12-25T10:00:00.000Z') },
    persisted: { dayOpenEquity: { equityMinor: 3_000_000, source: 'bist-model', observedAt: FRESH }, latch: null, mismatchSince: null },
  })
  const result = poolOf([pool])
  assert.ok(result.reasons.includes('EQUITY_EVIDENCE_UNKNOWN_OR_STALE'))
  assert.notEqual(result.mode, 'ALLOW')
})

const usLedger = {
  cashMajor: 10_000, positions: [{ symbol: 'AAPL', quantity: 10 }], openOrderIds: [],
  equityMajor: 12_000, source: 'alpaca-paper', observedAt: FRESH,
}
const usBroker = {
  positions: [{ symbol: 'AAPL', quantity: 10 }], cashMajor: 10_000,
  openOrders: [] as { id: string; symbol: string; side: 'buy' | 'sell'; quantity: number }[],
  source: 'alpaca', observedAt: FRESH,
}

test('a US pool without a broker snapshot cannot take new risk', () => {
  const pool = usPool('us-equity', ['US_EQUITY'], {
    tradingDay: DAY, ledger: usLedger, broker: null, marks: { AAPL: mark(200_00) },
    brokerStartOfDayMajor: 12_000, persisted: clean,
  })
  assert.equal(pool.broker, null)
  const result = poolOf([pool as never])
  assert.ok(result.reasons.includes('BROKER_STATE_UNKNOWN_NO_NEW_RISK'))
  assert.equal(result.reconciliation, 'UNKNOWN')
  assert.equal(result.mode, 'NO_NEW_RISK')
})

test('a matching broker snapshot reconciles and allows', () => {
  const pool = usPool('us-equity', ['US_EQUITY'], {
    tradingDay: DAY, ledger: usLedger, broker: usBroker, marks: { AAPL: mark(200_00) },
    brokerStartOfDayMajor: 12_000, persisted: clean,
  })
  const result = poolOf([pool as never])
  assert.equal(result.reconciliation, 'MATCHED')
  assert.equal(result.mode, 'ALLOW')
})

test('a quantity difference is reported as a mismatch, not smoothed over', () => {
  const pool = usPool('us-equity', ['US_EQUITY'], {
    tradingDay: DAY, ledger: usLedger, marks: { AAPL: mark(200_00) },
    broker: { ...usBroker, positions: [{ symbol: 'AAPL', quantity: 9 }] },
    brokerStartOfDayMajor: 12_000, persisted: clean,
  })
  const result = poolOf([pool as never])
  assert.equal(result.reconciliation, 'MISMATCH')
  assert.ok(result.reasons.includes('RECONCILIATION_POSITION:AAPL'))
  assert.ok(result.mismatchSince, 'guard kalıcılaştırılacak uyuşmazlık anını döndürmeli')
})

test("the broker's own prior equity is preferred over the stored observation", () => {
  const pool = usPool('us-equity', ['US_EQUITY'], {
    tradingDay: DAY, ledger: usLedger, broker: usBroker, marks: { AAPL: mark(200_00) },
    brokerStartOfDayMajor: 20_000,
    persisted: { dayOpenEquity: { equityMinor: 1_200_000, source: 'stored', observedAt: FRESH }, latch: null, mismatchSince: null },
  })
  assert.equal(pool.equity.startOfDayMinor, 2_000_000)
})

test('with no broker prior equity the stored observation is used', () => {
  const pool = usPool('us-options', ['US_OPTIONS'], {
    tradingDay: DAY, ledger: usLedger, broker: usBroker, marks: { AAPL: mark(200_00) },
    brokerStartOfDayMajor: null,
    persisted: { dayOpenEquity: { equityMinor: 1_200_000, source: 'stored', observedAt: FRESH }, latch: null, mismatchSince: null },
  })
  assert.equal(pool.equity.startOfDayMinor, 1_200_000)
})

test('a ledger that reports no equity (stale or incomplete valuation) carries none', () => {
  const pool = usPool('us-options', ['US_OPTIONS'], {
    tradingDay: DAY, broker: usBroker, marks: { AAPL: mark(200_00) },
    ledger: { ...usLedger, equityMajor: null }, brokerStartOfDayMajor: 12_000, persisted: clean,
  })
  assert.equal(pool.equity.currentMinor, null)
  assert.equal(pool.equity.source, null)
  assert.ok(poolOf([pool as never]).reasons.includes('EQUITY_EVIDENCE_UNKNOWN_OR_STALE'))
})

test('drift is reported as not evaluated rather than invented', () => {
  const pool = usPool('us-equity', ['US_EQUITY'], {
    tradingDay: DAY, ledger: usLedger, broker: usBroker, marks: { AAPL: mark(200_00) },
    brokerStartOfDayMajor: 12_000, persisted: clean,
  })
  assert.equal(pool.targets, null)
  const result = poolOf([pool as never])
  assert.ok(result.reasons.includes('DRIFT_TARGETS_NOT_SUPPLIED'))
  assert.equal(result.maxWeightDrift, null)
})

test('a persisted latch keeps binding even though the pool is otherwise clean', () => {
  const pool = usPool('us-equity', ['US_EQUITY'], {
    tradingDay: DAY, ledger: usLedger, broker: usBroker, marks: { AAPL: mark(200_00) },
    brokerStartOfDayMajor: 12_000,
    persisted: { dayOpenEquity: null, mismatchSince: null,
      latch: { poolId: 'us-equity', day: DAY, trippedAt: FRESH, lossMinor: 50_000 } },
  })
  const result = poolOf([pool as never])
  assert.equal(result.mode, 'NO_NEW_RISK')
  assert.ok(result.reasons.includes('DAILY_LOSS_LATCHED'))
})

test('three real pools coexist and each engine resolves to exactly one of them', () => {
  const pools = [
    bistModelPool('bist-model', { tradingDay: DAY, cashObservedAt: FRESH, marks: { THYAO: mark(300_00) },
      account: { cashMajor: 0, positions: [{ symbol: 'THYAO', quantity: 100 }] },
      persisted: { dayOpenEquity: { equityMinor: 3_000_000, source: 'bist-model', observedAt: FRESH }, latch: null, mismatchSince: null } }),
    usPool('us-equity', ['US_EQUITY'], { tradingDay: DAY, ledger: usLedger, broker: usBroker,
      marks: { AAPL: mark(200_00) }, brokerStartOfDayMajor: 12_000, persisted: clean }),
    usPool('us-options', ['US_OPTIONS'], { tradingDay: DAY, ledger: usLedger, broker: null,
      marks: { AAPL: mark(200_00) }, brokerStartOfDayMajor: null, persisted: clean }),
  ]
  const result = evaluateRiskGuard({ now: NOW, pools: pools as never, limits, killSwitches: [], resets: [] })
  assert.equal(result.pools.length, 3)
  assert.deepEqual(result.engines.map(e => e.engine).sort(), ['BIST', 'US_EQUITY', 'US_OPTIONS'])
  const byEngine = new Map(result.engines.map(e => [e.engine, e]))
  assert.equal(byEngine.get('BIST')!.poolId, 'bist-model')
  assert.equal(byEngine.get('US_EQUITY')!.mode, 'ALLOW')
  // Broker'ı okunamayan opsiyon havuzu yeni risk alamaz; diğer iki havuz bundan etkilenmez.
  assert.equal(byEngine.get('US_OPTIONS')!.mode, 'NO_NEW_RISK')
})

test('the BIST evidence window spans two candles, so a valid mark is not read as stale', async () => {
  const { BIST_GUARD_LIMITS, GUARD_LIMITS } = await import('./observe.ts')
  const { portfolioRefreshMs } = await import('../../shared/portfolio.ts')
  assert.equal(BIST_GUARD_LIMITS.maxEvidenceAgeMs, 2 * portfolioRefreshMs)
  assert.ok(BIST_GUARD_LIMITS.maxEvidenceAgeMs > GUARD_LIMITS.maxEvidenceAgeMs)
  // Eşikler aynı kalmalı; farklı olan yalnız kanıt yaşı.
  assert.equal(BIST_GUARD_LIMITS.dailyLossLatchFraction, GUARD_LIMITS.dailyLossLatchFraction)
  assert.equal(BIST_GUARD_LIMITS.killLossFraction, GUARD_LIMITS.killLossFraction)

  // 20 dakikalık bir mark: ABD penceresinde bayat, BIST penceresinde geçerli.
  const at = new Date(NOW - 20 * 60_000).toISOString()
  const build = () => bistModelPool('bist-model', {
    tradingDay: DAY, cashObservedAt: at, marks: { THYAO: mark(300_00, at) },
    account: { cashMajor: 0, positions: [{ symbol: 'THYAO', quantity: 100 }] },
    persisted: { dayOpenEquity: { equityMinor: 3_000_000, source: 'bist-model', observedAt: at }, latch: null, mismatchSince: null },
  })
  const tight = evaluateRiskGuard({ now: NOW, pools: [build()], limits: GUARD_LIMITS, killSwitches: [], resets: [] })
  assert.ok(tight.pools[0].reasons.includes('EQUITY_EVIDENCE_UNKNOWN_OR_STALE'))
  const bist = evaluateRiskGuard({ now: NOW, pools: [build()], limits: BIST_GUARD_LIMITS, killSwitches: [], resets: [] })
  assert.equal(bist.pools[0].mode, 'ALLOW')
})
