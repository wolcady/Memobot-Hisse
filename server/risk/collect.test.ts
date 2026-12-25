import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { UsOptionBrokerSnapshot, UsOptionPortfolioView, UsPaperPortfolio } from '../../shared/us-market.ts'
import { alpacaEquityBroker, alpacaOptionBroker, bistModelInput, marksFrom, optionLedgerInput } from './collect.ts'

const AT = '2026-12-25T13:29:00.000Z'

const account: UsPaperPortfolio['account'] = {
  accountStatus: 'ACTIVE', blocked: false, cashUsd: 10_000, buyingPowerUsd: 20_000,
  equityUsd: 12_000, priorEquityUsd: 12_000,
  session: { open: true, at: AT, nextOpen: AT, nextClose: AT },
}

const equityPortfolio: UsPaperPortfolio = {
  account,
  positions: [{ symbol: 'AAPL', side: 'long', quantity: 10, marketValueUsd: 2_000, unrealizedUsd: 0 }],
  orders: [], orderLimitReached: false, hasOtherAssets: false,
}

test('a long position keeps its positive quantity', () => {
  const broker = alpacaEquityBroker(equityPortfolio)
  assert.deepEqual(broker?.positions, [{ symbol: 'AAPL', quantity: 10 }])
  assert.equal(broker?.cashMajor, 10_000)
})

test('a short position keeps its negative sign rather than being read as a long one', () => {
  const broker = alpacaEquityBroker({ ...equityPortfolio,
    positions: [{ symbol: 'AAPL', side: 'short', quantity: -10, marketValueUsd: -2_000, unrealizedUsd: 0 }] })
  // İşaret atılsaydı bu, defterdeki 10 adetlik UZUN pozisyonla mutabık görünürdü: tam ters maruziyet.
  assert.deepEqual(broker?.positions, [{ symbol: 'AAPL', quantity: -10 }])
})

test('a quantity whose sign contradicts its side invalidates the whole snapshot', () => {
  for (const row of [
    { symbol: 'AAPL', side: 'short', quantity: 10, marketValueUsd: 0, unrealizedUsd: 0 },
    { symbol: 'AAPL', side: 'long', quantity: -10, marketValueUsd: 0, unrealizedUsd: 0 },
    { symbol: 'AAPL', side: 'long', quantity: 0, marketValueUsd: 0, unrealizedUsd: 0 },
    { symbol: 'AAPL', side: 'unknown', quantity: 10, marketValueUsd: 0, unrealizedUsd: 0 },
    { symbol: '', side: 'long', quantity: 10, marketValueUsd: 0, unrealizedUsd: 0 },
    { symbol: 'AAPL', side: 'long', quantity: null, marketValueUsd: 0, unrealizedUsd: 0 },
  ]) {
    assert.equal(alpacaEquityBroker({ ...equityPortfolio, positions: [row] }), null, JSON.stringify(row))
  }
})

test('one unreadable row rejects the snapshot instead of dropping that position', () => {
  const broker = alpacaEquityBroker({ ...equityPortfolio, positions: [
    { symbol: 'AAPL', side: 'long', quantity: 10, marketValueUsd: 0, unrealizedUsd: 0 },
    { symbol: 'MSFT', side: 'long', quantity: null, marketValueUsd: 0, unrealizedUsd: 0 },
  ] })
  assert.equal(broker, null, 'kalanı kabul etmek, MSFT pozisyonunu yok göstermek olurdu')
})

test('a truncated order list is refused, because a partial list reconciles wrongly', () => {
  assert.equal(alpacaEquityBroker({ ...equityPortfolio, orderLimitReached: true }), null)
})

test('a blocked account yields no broker snapshot', () => {
  assert.equal(alpacaEquityBroker({ ...equityPortfolio, account: { ...account, blocked: true } }), null)
})

test('open orders carry through, and a malformed one rejects the snapshot', () => {
  const ok = alpacaEquityBroker({ ...equityPortfolio,
    orders: [{ id: 'abc', symbol: 'AAPL', side: 'buy', status: 'new', quantity: 5, filledQuantity: 0 }] })
  assert.deepEqual(ok?.openOrders, [{ id: 'abc', symbol: 'AAPL', side: 'buy', quantity: 5 }])
  for (const bad of [
    { id: '', symbol: 'AAPL', side: 'buy', status: 'new', quantity: 5, filledQuantity: 0 },
    { id: 'abc', symbol: 'AAPL', side: 'hold', status: 'new', quantity: 5, filledQuantity: 0 },
    { id: 'abc', symbol: 'AAPL', side: 'buy', status: 'new', quantity: 0, filledQuantity: 0 },
  ]) assert.equal(alpacaEquityBroker({ ...equityPortfolio, orders: [bad] }), null, JSON.stringify(bad))
})

const optionSnapshot: UsOptionBrokerSnapshot = {
  observedAt: AT, orderLimitReached: false,
  positions: [{ symbol: 'AAPL260116C00150000', side: 'long', quantity: 2, marketValueUsd: 400 }],
  orders: [],
}

test('option positions convert, and short option exposure keeps its sign', () => {
  assert.deepEqual(alpacaOptionBroker(optionSnapshot, 5_000)?.positions, [{ symbol: 'AAPL260116C00150000', quantity: 2 }])
  const short = alpacaOptionBroker({ ...optionSnapshot,
    positions: [{ symbol: 'AAPL260116C00150000', side: 'short', quantity: -2, marketValueUsd: -400 }] }, 5_000)
  assert.deepEqual(short?.positions, [{ symbol: 'AAPL260116C00150000', quantity: -2 }])
})

test('an option snapshot with no readable cash is refused', () => {
  assert.equal(alpacaOptionBroker(optionSnapshot, null), null)
  assert.equal(alpacaOptionBroker(null, 5_000), null)
  assert.equal(alpacaOptionBroker({ ...optionSnapshot, orderLimitReached: true }, 5_000), null)
})

const ledgerView = {
  state: 'READY', cashUsd: 5_000, equityUsd: 5_400, observedAt: AT,
} as unknown as UsOptionPortfolioView

test('only a READY option ledger carries an equity figure', () => {
  const ready = optionLedgerInput(ledgerView, [{ symbol: 'AAPL260116C00150000', quantity: 2 }], [])
  assert.equal(ready?.equityMajor, 5_400)

  // Bayat markla hesaplanmış bir özkaynak, zarar oranını yanlış hesaplatırdı.
  const incomplete = optionLedgerInput({ ...ledgerView, state: 'INCOMPLETE_VALUATION' } as UsOptionPortfolioView,
    [{ symbol: 'AAPL260116C00150000', quantity: 2 }], [])
  assert.equal(incomplete?.equityMajor, null)
  assert.equal(incomplete?.cashMajor, 5_000, 'nakit yine de okunabilir')
})

test('an option ledger with an integrity error or no account yields nothing', () => {
  for (const state of ['INTEGRITY_ERROR', 'NOT_STARTED']) {
    assert.equal(optionLedgerInput({ ...ledgerView, state } as UsOptionPortfolioView, [], []), null, state)
  }
  assert.equal(optionLedgerInput(ledgerView, null, []), null, 'okunamayan pozisyon listesi')
})

test('a fractional unit count makes the BIST account unreadable rather than rounded', () => {
  const bad = bistModelInput({ cash: 1000, positions: [{ symbol: 'THYAO', units: 10.5 }] }, {}, AT, '2026-12-25',
    { dayOpenEquity: null, latch: null, mismatchSince: null })
  assert.equal(bad.account, null)
  const ok = bistModelInput({ cash: 1000, positions: [{ symbol: 'THYAO', units: 10 }] }, {}, AT, '2026-12-25',
    { dayOpenEquity: null, latch: null, mismatchSince: null })
  assert.deepEqual(ok.account?.positions, [{ symbol: 'THYAO', quantity: 10 }])
})

test('an invalid price is left out rather than recorded as zero', () => {
  const marks = marksFrom([['AAA', 12.5], ['BBB', 0], ['CCC', Number.NaN], ['', 5], ['DDD', -3]], AT, 'archive')
  assert.deepEqual(Object.keys(marks), ['AAA'])
  assert.equal(marks.AAA.priceMinor, 1250)
  // Sıfır fiyat kaydedilseydi BBB değersiz görünür ve özkaynak sessizce düşerdi; eksik mark ise
  // guard tarafında "bilinmiyor" okunup özkaynağı null yapar.
  assert.equal(marks.BBB, undefined)
})
