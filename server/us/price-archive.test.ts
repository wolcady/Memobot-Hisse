import { strict as assert } from 'node:assert'
import test from 'node:test'
import { DatabaseSync } from 'node:sqlite'
import {
  recordUsDailyBars, usArchiveAdjustments, usArchiveSpan, usDailySeries, usPriceArchiveSchema,
} from './price-archive.ts'
import type { AlpacaBar } from './alpaca.ts'

function db() {
  const database = new DatabaseSync(':memory:')
  database.exec(usPriceArchiveSchema)
  return database
}

const bar = (t: string, c: number, v = 1000): AlpacaBar => ({ t, o: c, h: c, l: c, c, v })

const opts = { feed: 'iex' as const, adjustment: 'split' as const, observedAt: '2026-12-25T18:00:00.000Z' }

test('cubuklar yazilir ve okunur', () => {
  const database = db()
  const written = recordUsDailyBars(database, [['AAPL', [bar('2026-12-22T05:00:00Z', 100), bar('2026-12-23T05:00:00Z', 101)]]], opts)
  assert.equal(written.inserted, 2)
  assert.equal(written.alreadyPresent, 0)
  const series = usDailySeries(database, 'AAPL', { feed: 'iex', adjustment: 'split' })
  assert.deepEqual(series.map(b => b.day), ['2026-12-22', '2026-12-23'])
  assert.equal(series[1].close, 101)
})

test('ayni satir ikinci kez yazilmaz', () => {
  const database = db()
  const rows = [['AAPL', [bar('2026-12-22T05:00:00Z', 100)]]] as const
  recordUsDailyBars(database, rows as never, opts)
  const again = recordUsDailyBars(database, rows as never, { ...opts, observedAt: '2026-12-26T18:00:00.000Z' })
  // Write-once: gecmis bilgi sonradan yeniden yazilmaz, sessizce de yutulmaz -- sayilir.
  assert.equal(again.inserted, 0)
  assert.equal(again.alreadyPresent, 1)
  const series = usDailySeries(database, 'AAPL', { feed: 'iex', adjustment: 'split' })
  assert.equal(series[0].observedAt, opts.observedAt)
})

test('iki duzeltme esasi ayri seridir ve asla karismaz', () => {
  const database = db()
  // Ayni gun, ayni sembol, farkli esas: bolunme duzeltmesi fiyati yariya indirmis olsun.
  recordUsDailyBars(database, [['AAPL', [bar('2026-12-22T05:00:00Z', 50)]]], { ...opts, adjustment: 'split' })
  recordUsDailyBars(database, [['AAPL', [bar('2026-12-22T05:00:00Z', 100)]]], { ...opts, adjustment: 'raw' })

  const split = usDailySeries(database, 'AAPL', { feed: 'iex', adjustment: 'split' })
  const raw = usDailySeries(database, 'AAPL', { feed: 'iex', adjustment: 'raw' })
  assert.equal(split.length, 1)
  assert.equal(raw.length, 1)
  // Iki esas tek seride birleserek gorunurde tutarli ama sessizce yanlis bir seri uretmez.
  assert.equal(split[0].close, 50)
  assert.equal(raw[0].close, 100)
  assert.deepEqual(usArchiveAdjustments(database, 'AAPL'), ['raw', 'split'])
})

test('esas secmek zorunludur, varsayilan yoktur', () => {
  const database = db()
  recordUsDailyBars(database, [['AAPL', [bar('2026-12-22T05:00:00Z', 50)]]], { ...opts, adjustment: 'split' })
  // Yanlis esasla okuyan bos alir; sessizce digerine dusmez.
  assert.equal(usDailySeries(database, 'AAPL', { feed: 'iex', adjustment: 'raw' }).length, 0)
})

test('feed de ayirir', () => {
  const database = db()
  recordUsDailyBars(database, [['AAPL', [bar('2026-12-22T05:00:00Z', 50)]]], { ...opts, feed: 'iex' })
  recordUsDailyBars(database, [['AAPL', [bar('2026-12-22T05:00:00Z', 51)]]], { ...opts, feed: 'sip' })
  // IEX konsolide hacmin bir kismini gorur; iki feed'i karistirmak hacim faktorunu bozar.
  assert.equal(usDailySeries(database, 'AAPL', { feed: 'iex', adjustment: 'split' })[0].close, 50)
  assert.equal(usDailySeries(database, 'AAPL', { feed: 'sip', adjustment: 'split' })[0].close, 51)
})

test('PIT kesimi: o an bilinmeyen cubuk okunmaz', () => {
  const database = db()
  recordUsDailyBars(database, [['AAPL', [bar('2026-12-22T05:00:00Z', 100)]]],
    { ...opts, observedAt: '2026-12-22T21:00:00.000Z' })
  recordUsDailyBars(database, [['AAPL', [bar('2026-12-23T05:00:00Z', 101)]]],
    { ...opts, observedAt: '2026-12-23T21:00:00.000Z' })

  const early = usDailySeries(database, 'AAPL', { feed: 'iex', adjustment: 'split', knownBy: '2026-12-22T22:00:00Z' })
  assert.deepEqual(early.map(b => b.day), ['2026-12-22'])
  const later = usDailySeries(database, 'AAPL', { feed: 'iex', adjustment: 'split', knownBy: '2026-12-24T00:00:00Z' })
  assert.deepEqual(later.map(b => b.day), ['2026-12-22', '2026-12-23'])
})

test('gecmise indirilen veri kesimde gorunmez', () => {
  const database = db()
  // 2016 cubugu bugun indirildi: bugun bilindi, 2016'da degil.
  recordUsDailyBars(database, [['AAPL', [bar('2016-03-01T05:00:00Z', 20)]]],
    { ...opts, observedAt: '2026-12-25T18:00:00.000Z' })
  // 2016'da kesilen bir backtest bu cubugu GORMEZ, cunku o gun bilinmiyordu. Dogru ve durust sonuc.
  assert.equal(usDailySeries(database, 'AAPL', { feed: 'iex', adjustment: 'split', knownBy: '2016-06-01T00:00:00Z' }).length, 0)
  assert.equal(usDailySeries(database, 'AAPL', { feed: 'iex', adjustment: 'split' }).length, 1)
})

test('cubuk kendi gununden once bilinmis olamaz', () => {
  const database = db()
  const written = recordUsDailyBars(database, [['AAPL', [bar('2026-12-23T05:00:00Z', 100)]]],
    { ...opts, observedAt: '2026-12-22T18:00:00.000Z' })
  assert.equal(written.inserted, 0)
  assert.equal(written.rejected.OBSERVED_BEFORE_SESSION, 1)
})

test('tutarsiz cubuk arsive girmez', () => {
  const database = db()
  const broken: AlpacaBar = { t: '2026-12-22T05:00:00Z', o: 100, h: 90, l: 95, c: 100, v: 10 }
  const written = recordUsDailyBars(database, [['AAPL', [broken]]], opts)
  assert.equal(written.inserted, 0)
  assert.equal(written.rejected.INCONSISTENT_BAR, 1)
})

test('bozuk zaman damgasi sayilir', () => {
  const database = db()
  const written = recordUsDailyBars(database, [['AAPL', [{ t: 'dun', o: 1, h: 1, l: 1, c: 1, v: 1 }]]], opts)
  assert.equal(written.inserted, 0)
  assert.equal(written.rejected.BAD_TIMESTAMP, 1)
})

test('bilinmeyen esas reddedilir', () => {
  const database = db()
  assert.throws(() => recordUsDailyBars(database, [], { ...opts, adjustment: 'yakin' as never }), /unknown adjustment/)
})

test('gecersiz observedAt reddedilir', () => {
  const database = db()
  assert.throws(() => recordUsDailyBars(database, [], { ...opts, observedAt: 'bugun' }), /not a timestamp/)
})

test('gecersiz knownBy reddedilir', () => {
  const database = db()
  assert.throws(() => usDailySeries(database, 'AAPL', { feed: 'iex', adjustment: 'split', knownBy: 'bugun' }),
    /not a timestamp/)
})

test('kapsam olculur', () => {
  const database = db()
  recordUsDailyBars(database, [
    ['AAPL', [bar('2026-12-22T05:00:00Z', 100), bar('2026-12-23T05:00:00Z', 101)]],
    ['MSFT', [bar('2026-12-22T05:00:00Z', 200)]],
  ], opts)
  const span = usArchiveSpan(database, { feed: 'iex', adjustment: 'split' })
  assert.equal(span.bars, 3)
  assert.equal(span.symbols, 2)
  assert.equal(span.firstDay, '2026-12-22')
  assert.equal(span.lastDay, '2026-12-23')
})

test('bos sembol sayilir', () => {
  const database = db()
  const written = recordUsDailyBars(database, [['', [bar('2026-12-22T05:00:00Z', 1)]]], opts)
  assert.equal(written.rejected.EMPTY_SYMBOL, 1)
})
