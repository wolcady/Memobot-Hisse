import { strict as assert } from 'node:assert'
import test from 'node:test'
import { DatabaseSync } from 'node:sqlite'
import {
  bistActionCoverage, bistArchiveAdjustments, bistArchiveSpan, bistDailySeries, bistPriceArchiveSchema,
  recordBistCorporateActions, recordBistDailyBars, type BistBarInput,
} from './price-archive.ts'

function db() {
  const database = new DatabaseSync(':memory:')
  database.exec(bistPriceArchiveSchema)
  return database
}

const bar = (day: string, close: number): BistBarInput =>
  ({ symbol: 'THYAO', day, open: close, high: close, low: close, close, volume: 1000 })

const opts = { source: 'borsapy', adjustment: 'raw' as const, observedAt: '2026-12-25T18:00:00.000Z' }

test('cubuklar yazilir ve okunur', () => {
  const d = db()
  const w = recordBistDailyBars(d, [bar('2026-12-22', 100), bar('2026-12-23', 101)], opts)
  assert.equal(w.inserted, 2)
  const series = bistDailySeries(d, 'THYAO', { source: 'borsapy', adjustment: 'raw' })
  assert.deepEqual(series.map(b => b.day), ['2026-12-22', '2026-12-23'])
  assert.equal(series[1].close, 101)
})

test('iki duzeltme esasi ayri seridir', () => {
  const d = db()
  // Bolunme duzeltmesi gecmis fiyati yariya indirmis olsun.
  recordBistDailyBars(d, [bar('2026-12-22', 100)], { ...opts, adjustment: 'raw' })
  recordBistDailyBars(d, [bar('2026-12-22', 50)], { ...opts, adjustment: 'split' })
  assert.equal(bistDailySeries(d, 'THYAO', { source: 'borsapy', adjustment: 'raw' })[0].close, 100)
  assert.equal(bistDailySeries(d, 'THYAO', { source: 'borsapy', adjustment: 'split' })[0].close, 50)
  assert.deepEqual(bistArchiveAdjustments(d, 'THYAO'), ['raw', 'split'])
})

test('esas secmek zorunlu, sessizce digerine dusmez', () => {
  const d = db()
  recordBistDailyBars(d, [bar('2026-12-22', 100)], { ...opts, adjustment: 'raw' })
  assert.equal(bistDailySeries(d, 'THYAO', { source: 'borsapy', adjustment: 'split' }).length, 0)
})

test('kaynak da ayirir', () => {
  const d = db()
  recordBistDailyBars(d, [bar('2026-12-22', 100)], { ...opts, source: 'borsapy' })
  recordBistDailyBars(d, [bar('2026-12-22', 99)], { ...opts, source: 'burkut' })
  // Iki saglayicinin kapanislari farkli olabilir; karistirmak sessiz bir tutarsizlik olurdu.
  assert.equal(bistDailySeries(d, 'THYAO', { source: 'borsapy', adjustment: 'raw' })[0].close, 100)
  assert.equal(bistDailySeries(d, 'THYAO', { source: 'burkut', adjustment: 'raw' })[0].close, 99)
})

test('PIT kesimi calisir', () => {
  const d = db()
  recordBistDailyBars(d, [bar('2026-12-22', 100)], { ...opts, observedAt: '2026-12-22T16:00:00.000Z' })
  recordBistDailyBars(d, [bar('2026-12-23', 101)], { ...opts, observedAt: '2026-12-23T16:00:00.000Z' })
  const early = bistDailySeries(d, 'THYAO', { source: 'borsapy', adjustment: 'raw', knownBy: '2026-12-22T20:00:00Z' })
  assert.deepEqual(early.map(b => b.day), ['2026-12-22'])
})

test('write-once: var olan satir yeniden yazilmaz', () => {
  const d = db()
  recordBistDailyBars(d, [bar('2026-12-22', 100)], opts)
  const again = recordBistDailyBars(d, [bar('2026-12-22', 100)], { ...opts, observedAt: '2026-12-26T18:00:00.000Z' })
  assert.equal(again.inserted, 0)
  assert.equal(again.alreadyPresent, 1)
  assert.equal(bistDailySeries(d, 'THYAO', { source: 'borsapy', adjustment: 'raw' })[0].observedAt, opts.observedAt)
})

test('cubuk kendi gununden once bilinmis olamaz', () => {
  const d = db()
  const w = recordBistDailyBars(d, [bar('2026-12-23', 100)], { ...opts, observedAt: '2026-12-22T18:00:00.000Z' })
  assert.equal(w.rejected.OBSERVED_BEFORE_SESSION, 1)
  assert.equal(w.inserted, 0)
})

test('tutarsiz cubuk girmez', () => {
  const d = db()
  const w = recordBistDailyBars(d, [{ symbol: 'THYAO', day: '2026-12-22', open: 100, high: 90, low: 95, close: 100 }], opts)
  assert.equal(w.rejected.INCONSISTENT_OHLC, 1)
})

test('gecersiz girdiler sayilir', () => {
  const d = db()
  const w = recordBistDailyBars(d, [
    { symbol: '', day: '2026-12-22', open: 1, high: 1, low: 1, close: 1 },
    { symbol: 'THYAO', day: 'dun', open: 1, high: 1, low: 1, close: 1 },
    { symbol: 'THYAO', day: '2026-12-22', open: 0, high: 1, low: 1, close: 1 },
  ], opts)
  assert.equal(w.rejected.EMPTY_SYMBOL, 1)
  assert.equal(w.rejected.BAD_DAY, 1)
  assert.equal(w.rejected.INVALID_OHLC, 1)
  assert.equal(w.inserted, 0)
})

test('bilinmeyen esas ve bozuk damga reddedilir', () => {
  const d = db()
  assert.throws(() => recordBistDailyBars(d, [], { ...opts, adjustment: 'yakin' as never }), /unknown adjustment/)
  assert.throws(() => recordBistDailyBars(d, [], { ...opts, observedAt: 'bugun' }), /not a timestamp/)
  assert.throws(() => recordBistDailyBars(d, [], { ...opts, source: '' }), /source is required/)
})

test('sermaye islemleri yazilir', () => {
  const d = db()
  const w = recordBistCorporateActions(d, [
    { symbol: 'THYAO', effectiveDay: '2024-05-10', kind: 'SPLIT', amount: 2 },
    { symbol: 'THYAO', effectiveDay: '2024-06-01', kind: 'CASH_DIVIDEND', amount: 1.75 },
  ], { source: 'borsapy', observedAt: opts.observedAt })
  assert.equal(w.inserted, 2)
})

test('desteklenmeyen islem turu ve gecersiz tutar sayilir', () => {
  const d = db()
  const w = recordBistCorporateActions(d, [
    { symbol: 'THYAO', effectiveDay: '2024-05-10', kind: 'BONUS' as never, amount: 1 },
    { symbol: 'THYAO', effectiveDay: '2024-05-11', kind: 'SPLIT', amount: 0 },
  ], { source: 'borsapy', observedAt: opts.observedAt })
  assert.equal(w.rejected.UNSUPPORTED_KIND, 1)
  assert.equal(w.rejected.INVALID_AMOUNT, 1)
})

test('kapsam asla COMPLETE demez ve eksigi adlandirir', () => {
  const d = db()
  recordBistCorporateActions(d, [{ symbol: 'THYAO', effectiveDay: '2024-05-10', kind: 'SPLIT', amount: 2 }],
    { source: 'borsapy', observedAt: opts.observedAt })
  const coverage = bistActionCoverage(d, 'borsapy')
  assert.equal(coverage.actions, 1)
  // Kaynak dort turden ikisini veriyor; COMPLETE demek BistPit'i yanlis doyurmak olurdu.
  assert.equal(coverage.state, 'PARTIAL')
  assert.deepEqual([...coverage.missingKinds], ['BONUS', 'RIGHTS'])
})

test('kapsam olculur', () => {
  const d = db()
  recordBistDailyBars(d, [bar('2026-12-22', 100), bar('2026-12-23', 101)], opts)
  const span = bistArchiveSpan(d, { source: 'borsapy', adjustment: 'raw' })
  assert.equal(span.bars, 2)
  assert.equal(span.symbols, 1)
  assert.equal(span.firstDay, '2026-12-22')
})
