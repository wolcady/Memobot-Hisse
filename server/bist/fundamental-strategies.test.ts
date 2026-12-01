import assert from 'node:assert/strict'
import test from 'node:test'
import { fundamentalReport, fundamentalScore, startFundamentalStrategies } from '../monitor/fundamental.ts'
import type { FundamentalSnapshot, MonitorSource, ScanSymbol } from '../monitor/source.ts'

const instrument: ScanSymbol = { symbol: 'AAA', name: 'Fixture company', indexes: ['XU100'] }
const bank: ScanSymbol = { symbol: 'BBB', name: 'Fixture bank', indexes: ['XU100', 'XBANK'] }
const cutoff = '2026-11-29T17:00:00.000Z'
const snapshot: FundamentalSnapshot = {
  periodEnd: '2026-09-30', observedAt: '2026-11-29T16:00:00.000Z', finance: false,
  profit: 100, equity: 750, roe: 15, roa: 4, equityRatio: 25, operatingCash: 120,
  currentRatio: 1.2, netDebtToEquity: 100, netProfitMargin: 5,
}

test('scores all ten observed indicators and keeps profitability and equity as hard gates', () => {
  const pass = fundamentalScore(instrument, snapshot, cutoff)
  assert.equal(pass?.value, 100)
  assert.equal(pass?.rules.length, 10)
  assert.equal(pass?.eligible, true)
  const loss = fundamentalReport(instrument, { ...snapshot, profit: -20, roe: -3, roa: -2, netProfitMargin: -3 }, cutoff)
  assert.equal(loss.eligible, false)
  assert.equal(loss.rules.find(rule => rule.id === 'cashConversion')?.status, 'FAIL')
  const balance = fundamentalReport(instrument, { ...snapshot, equity: -10, roe: null, equityRatio: -2, netDebtToEquity: null }, cutoff)
  assert.equal(balance.eligible, false)
  assert.equal(balance.availableWeight, 100)
  assert.equal(balance.rules.find(rule => rule.id === 'roe')?.status, 'FAIL')
})

test('normalizes sector exclusions without rewarding missing data and gates stale periods', () => {
  const partial = fundamentalScore(instrument, { ...snapshot, currentRatio: null, netDebtToEquity: null, netProfitMargin: null }, cutoff)
  assert.equal(partial?.availableWeight, 80)
  assert.equal(partial?.value, 80)
  assert.equal(fundamentalScore(instrument, { ...snapshot, operatingCash: null, currentRatio: null }, cutoff), null)
  const bankReport = fundamentalScore(bank, { ...snapshot, finance: true, roa: 1, equityRatio: 5 }, cutoff)
  assert.equal(bankReport?.value, 100)
  assert.equal(bankReport?.applicableWeight, 60)
  assert.equal(bankReport?.rules.filter(rule => rule.status === 'NOT_APPLICABLE').length, 5)
  assert.equal(fundamentalScore(bank, snapshot, cutoff), null)
  assert.equal(fundamentalScore(instrument, { ...snapshot, periodEnd: '2026-03-31' }, cutoff), null)
  assert.equal(fundamentalScore(instrument, { ...snapshot, periodEnd: '2026-09-31' }, cutoff), null)
})

test('uses the same assessment for the page and only loads a selected member', async () => {
  const reads: string[][] = []
  const source: MonitorSource = {
    async connect() {
      return {
        delayMinutes: 15,
        async symbols() { return [instrument, bank] },
        async daily() { return new Map() },
        async quotes() { return [] },
        async fundamentals(symbols) {
          reads.push(symbols.map(row => row.symbol))
          return new Map(symbols.map(row => [row.symbol, { ...snapshot, finance: row.symbol === bank.symbol }]))
        },
      }
    },
  }
  const runtime = startFundamentalStrategies(source, () => Date.parse(cutoff))
  const [first, second] = await Promise.all([runtime.get(bank.symbol), runtime.get(bank.symbol)])
  assert.deepEqual(first, second)
  assert.equal(first.selected, bank.symbol)
  assert.equal(first.report?.value, 100)
  assert.deepEqual(reads, [[bank.symbol]])
  assert.equal((await runtime.get('UNLISTED')).status, 'INVALID_SYMBOL')
})
