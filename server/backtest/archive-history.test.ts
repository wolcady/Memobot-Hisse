import assert from 'node:assert/strict'
import { test } from 'node:test'
import { DatabaseSync } from 'node:sqlite'
import { bistPriceArchiveSchema, recordBistDailyBars } from '../bist/price-archive.ts'
import { usPriceArchiveSchema } from '../us/price-archive.ts'
import { bistArchiveHistory, usArchiveHistory } from './archive-history.ts'

function bistDb() {
  const db = new DatabaseSync(':memory:')
  db.exec(bistPriceArchiveSchema)
  return db
}

function usDb() {
  const db = new DatabaseSync(':memory:')
  db.exec(usPriceArchiveSchema)
  return db
}

test('bistArchiveHistory: split-adjusted barlari PIT kesimiyle okur, adjustment dogrulanmis sayilmaz', () => {
  const db = bistDb()
  recordBistDailyBars(db, [
    { symbol: 'THYAO', day: '2026-01-05', open: 100, high: 105, low: 99, close: 102, volume: 1000 },
    { symbol: 'THYAO', day: '2026-01-06', open: 102, high: 106, low: 101, close: 104, volume: 1200 },
  ], { source: 'borsapy', adjustment: 'split', observedAt: '2026-01-06T19:00:00Z' })
  // Kesimden sonra bilinen cubuk: PIT disi, gorunmemeli.
  recordBistDailyBars(db, [
    { symbol: 'THYAO', day: '2026-01-07', open: 104, high: 108, low: 103, close: 107, volume: 1100 },
  ], { source: 'borsapy', adjustment: 'split', observedAt: '2026-01-07T19:00:00Z' })

  const history = bistArchiveHistory(db, ['THYAO'], '2026-01-01', '2026-01-10', '2026-01-06T19:00:00Z',
    { source: 'borsapy' })

  const series = history.equities.get('THYAO')
  assert.ok(series)
  assert.equal(series!.rows.size, 2)
  assert.equal(series!.rows.get('2026-01-07'), undefined)
  // Bedelsiz/ruchan arsivde yok; verified iddia edilemez.
  assert.equal(series!.adjustment, null)
  assert.ok(history.warnings.some((w) => w.includes('BONUS') || w.includes('bedelsiz')))
  assert.equal(history.calendar?.sessions.length, 2)
  assert.deepEqual(history.calendar?.sessions.map((s) => s.date), ['2026-01-05', '2026-01-06'])
})

test('bistArchiveHistory: sembol icin hic bar yoksa seri olusturulmaz', () => {
  const db = bistDb()
  const history = bistArchiveHistory(db, ['ASELS'], '2026-01-01', '2026-01-10', '2026-01-10T00:00:00Z',
    { source: 'borsapy' })
  assert.equal(history.equities.size, 0)
  assert.equal(history.calendar?.sessions.length, 0)
})

test('usArchiveHistory: raw esasta adjustment null, split/all gibi saglayici-duzeltmeli esasta metin olarak dogru etiketlenir', () => {
  const db = usDb()
  const insert = db.prepare('INSERT INTO us_price_daily VALUES(?,?,?,?,?,?)')
  insert.run('AAPL', '2026-01-05', 'iex', 'raw', '2026-01-06T01:00:00Z',
    JSON.stringify({ open: 190, high: 192, low: 189, close: 191, volume: 5000 }))
  insert.run('AAPL', '2026-01-06', 'iex', 'raw', '2026-01-07T01:00:00Z',
    JSON.stringify({ open: 191, high: 193, low: 190, close: 192, volume: 5200 }))

  const raw = usArchiveHistory(db, ['AAPL'], '2026-01-01', '2026-01-10', '2026-01-06T12:00:00Z',
    { feed: 'iex', adjustment: 'raw' })
  assert.equal(raw.equities.get('AAPL')!.rows.size, 1)
  assert.equal(raw.equities.get('AAPL')!.adjustment, null)

  insert.run('AAPL', '2026-01-05', 'iex', 'split', '2026-01-06T01:00:00Z',
    JSON.stringify({ open: 190, high: 192, low: 189, close: 191, volume: 5000 }))
  const split = usArchiveHistory(db, ['AAPL'], '2026-01-01', '2026-01-10', '2026-01-10T00:00:00Z',
    { feed: 'iex', adjustment: 'split' })
  assert.match(split.equities.get('AAPL')!.adjustment ?? '', /split/)
})

test('bistArchiveHistory: raw esas da okunur (indirme varsayilan split degil raw yazabilir)', () => {
  const db = bistDb()
  recordBistDailyBars(db, [
    { symbol: 'ASELS', day: '2026-02-02', open: 50, high: 52, low: 49, close: 51, volume: 800 },
  ], { source: 'borsapy', adjustment: 'raw', observedAt: '2026-02-02T19:00:00Z' })
  const history = bistArchiveHistory(db, ['ASELS'], '2026-02-01', '2026-02-05', '2026-02-02T19:00:00Z', { source: 'borsapy' })
  assert.equal(history.equities.get('ASELS')!.rows.size, 1)
  assert.match(history.source!.version ?? '', /raw/)
})
