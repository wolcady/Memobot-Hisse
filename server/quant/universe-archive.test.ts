import assert from 'node:assert/strict'
import { test } from 'node:test'
import { DatabaseSync } from 'node:sqlite'
import { membershipIntervals, recordUniverseObservation, universeArchiveSpan } from './universe-archive.ts'

const db = () => new DatabaseSync(':memory:')
const at = (day: string) => day + 'T16:00:00.000Z'

test('a day is recorded once and never rewritten', () => {
  const d = db()
  const first = recordUniverseObservation(d, { day: '2026-12-22', observedAt: at('2026-12-22'),
    rows: [{ symbol: 'AAA', indexes: ['BIST100', 'BIST30'] }] })
  assert.equal(first.written, 2)
  const again = recordUniverseObservation(d, { day: '2026-12-22', observedAt: at('2026-12-22'),
    rows: [{ symbol: 'AAA', indexes: ['BIST100', 'BIST30'] }] })
  assert.equal(again.written, 0)
  assert.equal(again.reasons.ALREADY_RECORDED, 2)
  d.close()
})

test('a symbol in no index is still recorded, so absence is an observation', () => {
  const d = db()
  recordUniverseObservation(d, { day: '2026-12-22', observedAt: at('2026-12-22'), rows: [{ symbol: 'AAA', indexes: [] }] })
  const rows = membershipIntervals(d, { symbol: 'AAA' })
  assert.equal(rows.length, 1)
  assert.equal(rows[0].index, 'BIST_ALL', 'hiçbir endekste olmamak da kaydedilmeli')
  d.close()
})

test('consecutive observed days form one interval', () => {
  const d = db()
  for (const day of ['2026-12-21', '2026-12-22', '2026-12-23']) {
    recordUniverseObservation(d, { day, observedAt: at(day), rows: [{ symbol: 'AAA', indexes: ['BIST100'] }] })
  }
  const [row] = membershipIntervals(d, { symbol: 'AAA', index: 'BIST100' })
  assert.equal(row.from, '2026-12-21')
  assert.equal(row.until, '2026-12-23')
  assert.equal(row.observedDays, 3)
  d.close()
})

test('a gap splits the interval rather than being bridged', () => {
  const d = db()
  // AAA 21 ve 22'de BIST100'de, 23'te degil, 24'te yeniden.
  for (const day of ['2026-12-21', '2026-12-22']) {
    recordUniverseObservation(d, { day, observedAt: at(day), rows: [{ symbol: 'AAA', indexes: ['BIST100'] }] })
  }
  recordUniverseObservation(d, { day: '2026-12-23', observedAt: at('2026-12-23'), rows: [{ symbol: 'BBB', indexes: ['BIST100'] }] })
  recordUniverseObservation(d, { day: '2026-12-24', observedAt: at('2026-12-24'), rows: [{ symbol: 'AAA', indexes: ['BIST100'] }] })

  const rows = membershipIntervals(d, { symbol: 'AAA', index: 'BIST100' })
  assert.equal(rows.length, 2, 'boşluk köprülenmemeli')
  assert.deepEqual(rows.map(r => [r.from, r.until]), [['2026-12-21', '2026-12-22'], ['2026-12-24', '2026-12-24']])
  // Köprülenseydi AAA'nın 23'te de endekste olduğu varsayılırdı; oysa o gün tarandı ve yoktu.
  d.close()
})

test('a day nobody scanned is not treated as a gap', () => {
  const d = db()
  for (const day of ['2026-12-21', '2026-12-24']) {
    recordUniverseObservation(d, { day, observedAt: at(day), rows: [{ symbol: 'AAA', indexes: ['BIST100'] }] })
  }
  const rows = membershipIntervals(d, { symbol: 'AAA', index: 'BIST100' })
  // 22 ve 23 hic kaydedilmedi: tarama kosmamis olabilir, bu uyelik boslugu degildir.
  assert.equal(rows.length, 1)
  assert.deepEqual([rows[0].from, rows[0].until], ['2026-12-21', '2026-12-24'])
  d.close()
})

test('two indexes for one symbol stay separate', () => {
  const d = db()
  recordUniverseObservation(d, { day: '2026-12-22', observedAt: at('2026-12-22'),
    rows: [{ symbol: 'AAA', indexes: ['BIST100', 'BIST30'] }] })
  recordUniverseObservation(d, { day: '2026-12-23', observedAt: at('2026-12-23'),
    rows: [{ symbol: 'AAA', indexes: ['BIST100'] }] })
  const rows = membershipIntervals(d, { symbol: 'AAA' })
  const bist30 = rows.find(r => r.index === 'BIST30')!
  const bist100 = rows.find(r => r.index === 'BIST100')!
  assert.equal(bist30.until, '2026-12-22', 'BIST30 üyeliği 22 sonunda bitmiş görünmeli')
  assert.equal(bist100.until, '2026-12-23')
  d.close()
})

test('malformed input is counted by reason, not dropped silently', () => {
  const d = db()
  assert.equal(recordUniverseObservation(d, { day: 'bozuk', observedAt: at('2026-12-22'), rows: [] }).reasons.BAD_DAY, 1)
  assert.equal(recordUniverseObservation(d, { day: '2026-12-22', observedAt: 'bozuk', rows: [] }).reasons.BAD_OBSERVED_AT, 1)
  const out = recordUniverseObservation(d, { day: '2026-12-22', observedAt: at('2026-12-22'),
    rows: [{ symbol: 'a b c', indexes: ['BIST100'] }, { symbol: 'AAA', indexes: ['bozuk endeks'] }] })
  assert.equal(out.reasons.BAD_SYMBOL, 1)
  assert.equal(out.reasons.BAD_INDEX, 1)
  d.close()
})

test('the archive reports how far back it goes, so a backtest knows where it becomes honest', () => {
  const d = db()
  assert.deepEqual(universeArchiveSpan(d), { firstDay: null, lastDay: null, days: 0 })
  for (const day of ['2026-12-21', '2026-12-22', '2026-12-24']) {
    recordUniverseObservation(d, { day, observedAt: at(day), rows: [{ symbol: 'AAA', indexes: ['BIST100'] }] })
  }
  assert.deepEqual(universeArchiveSpan(d), { firstDay: '2026-12-21', lastDay: '2026-12-24', days: 3 })
  d.close()
})

test('a whole universe is written in one pass', () => {
  const d = db()
  const rows = Array.from({ length: 575 }, (_, i) => ({ symbol: 'S' + i, indexes: i < 100 ? ['BIST100'] : ['BIST_ALL'] }))
  const out = recordUniverseObservation(d, { day: '2026-12-22', observedAt: at('2026-12-22'), rows })
  assert.equal(out.written, 575)
  assert.equal(membershipIntervals(d, { index: 'BIST100' }).length, 100)
  d.close()
})
