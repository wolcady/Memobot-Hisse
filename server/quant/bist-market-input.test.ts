import assert from 'node:assert/strict'
import { test } from 'node:test'
import { DatabaseSync } from 'node:sqlite'
import { buildBistMarketSnapshot } from '../backtest/v6-bqt001-bist-market.ts'
import { buildMarketInputFromArchive } from './bist-market-input.ts'

const DAYS = ['2026-12-18', '2026-12-19', '2026-12-22', '2026-12-23', '2026-12-24']
const AS_OF = new Date('2026-12-25T13:00:00.000Z')

function archive(rows: { symbol: string; day: string; close: number; observed?: string; volume?: number; high?: number; low?: number }[]) {
  const db = new DatabaseSync(':memory:')
  db.exec('CREATE TABLE research_prices(symbol TEXT, day TEXT, value TEXT, observed TEXT, PRIMARY KEY(symbol,day))')
  const insert = db.prepare('INSERT INTO research_prices(symbol,day,value,observed) VALUES (?,?,?,?)')
  for (const r of rows) {
    insert.run(r.symbol, r.day, JSON.stringify({ close: r.close, volume: r.volume ?? 1000, high: r.high, low: r.low }),
      r.observed ?? r.day + 'T15:10:00.000Z')
  }
  return db
}

const series = (symbol: string, closes: number[], over = DAYS) =>
  closes.map((close, i) => ({ symbol, day: over[i], close, volume: 1000 + i }))

const options = (over = {}) => ({
  asOf: AS_OF, days: DAYS, horizon: 1, members: ['AAA', 'BBB'],
  bist100: ['AAA', 'BBB'], bist30: ['AAA'], sectors: { AAA: 'Banka', BBB: 'Sanayi' }, ...over,
})

test('real archive rows become a contract-valid market input', () => {
  const db = archive([
    ...series('AAA', [10, 11, 12, 11.5, 12.5]),
    ...series('BBB', [20, 20.5, 21, 21.5, 22]),
    ...series('XU100', [9000, 9100, 9200, 9150, 9300]),
  ])
  const { input, coverage } = buildMarketInputFromArchive(db, options())
  assert.equal(coverage.symbolsWithBars, 2)
  assert.equal(coverage.barsSkipped, 0)
  assert.equal(input.members.length, 2)
  assert.equal(input.members[0].bars.length, 5)
  // Asil kanit: sozlesmenin kendi dogrulamalarindan gecmeli.
  const snap = buildBistMarketSnapshot(input)
  assert.ok(snap)
  db.close()
})

test('index membership and sector come through', () => {
  const db = archive([...series('AAA', [10, 11, 12, 13, 14]), ...series('BBB', [20, 21, 22, 23, 24])])
  const { input } = buildMarketInputFromArchive(db, options())
  const aaa = input.members.find(m => m.symbol === 'AAA')!
  assert.deepEqual([...aaa.indexes].sort(), ['BIST100', 'BIST30', 'BIST_ALL'])
  assert.equal(aaa.sector, 'Banka')
  const bbb = input.members.find(m => m.symbol === 'BBB')!
  assert.deepEqual([...bbb.indexes].sort(), ['BIST100', 'BIST_ALL'])
})

test('a bar known only after the cutoff is never read — this is the lookahead guard', () => {
  const db = archive([
    ...series('AAA', [10, 11, 12, 13, 14]).map((r, i) =>
      // Son cubuk kesme aninin SONRASINDA gozlenmis: bugunun bilgisiyle dunu degerlendirmek olurdu.
      i === 4 ? { ...r, observed: '2026-12-26T09:00:00.000Z' } : r),
  ])
  const { input } = buildMarketInputFromArchive(db, options({ members: ['AAA'], bist100: ['AAA'], bist30: [] }))
  assert.equal(input.members[0].bars.length, 4, 'kesmeden sonra bilinen çubuk okunmamalı')
  assert.equal(input.members[0].bars.at(-1)!.close, 13)
})

test('a bar observed before its own session is skipped and counted, not clamped', () => {
  const db = archive([
    ...series('AAA', [10, 11, 12, 13, 14]).map((r, i) =>
      i === 2 ? { ...r, observed: '2026-12-21T00:00:00.000Z' } : r),
  ])
  const { input, coverage } = buildMarketInputFromArchive(db, options({ members: ['AAA'], bist100: ['AAA'], bist30: [] }))
  assert.equal(input.members[0].bars.length, 4)
  assert.equal(coverage.barsSkipped, 1)
  assert.equal(coverage.skipReasons.OBSERVED_BEFORE_SESSION, 1)
  // Kirpilsaydi bilinmeyen bir an bilinmis gibi gorunurdu; atlandigi icin sayiliyor.
})

test('an unusable close is skipped with its reason rather than defaulted', () => {
  const db = archive([...series('AAA', [10, 0, 12, -5, 14])])
  const { input, coverage } = buildMarketInputFromArchive(db, options({ members: ['AAA'], bist100: ['AAA'], bist30: [] }))
  assert.equal(input.members[0].bars.length, 3)
  assert.equal(coverage.skipReasons.INVALID_CLOSE, 2)
})

test('a skipped day leaves a visible gap in seq, so the gap cannot be hidden', () => {
  const db = archive([...series('AAA', [10, 0, 12, 13, 14])])
  const { input } = buildMarketInputFromArchive(db, options({ members: ['AAA'], bist100: ['AAA'], bist30: [] }))
  const seqs = input.members[0].bars.map(b => b.seq)
  // Gün indeksi: 1 numaralı gün atlandı ve boşluk duruyor. Artan bir sayaç [0,1,2,3] verirdi ve
  // modülün kendi boşluk kontrolü (now.seq - past.seq === horizon) 4 çubukluk bir getiriyi 5 takvim
  // günü üzerinden hesaplayıp geçerli sayardı.
  assert.deepEqual(seqs, [0, 2, 3, 4])
  assert.ok(input.members[0].bars.every((b, i, a) => i === 0 || b.at > a[i-1].at))
  assert.ok(input.members[0].bars.every((b, i, a) => i === 0 || b.seq > a[i-1].seq))
})

test('a gapped series yields no horizon return rather than a wrong one', () => {
  // 5 günün ortasından biri düşük: 4 günlük ufuk için now.seq - past.seq === 4 tutmaz.
  const gapped = archive([...series('AAA', [10, 0, 12, 13, 14]), ...series('XU100', [9000, 9100, 9200, 9300, 9400])])
  const { input } = buildMarketInputFromArchive(gapped, options({ members: ['AAA'], bist100: ['AAA'], bist30: [], horizon: 4 }))
  const snap = buildBistMarketSnapshot(input) as { breadth?: { BIST_ALL?: { covered: number } } }
  // Kapsam sıfır: boşluklu seriden ufuk getirisi üretilmedi, yanlış bir sayı üretilmedi.
  assert.equal(snap.breadth?.BIST_ALL?.covered ?? 0, 0)
})

test('a half-written range is dropped rather than passed through broken', () => {
  const db = archive([
    { symbol: 'AAA', day: DAYS[0], close: 10, high: 11 },
    { symbol: 'AAA', day: DAYS[1], close: 10, high: 11, low: 9 },
  ])
  const { input } = buildMarketInputFromArchive(db, options({ members: ['AAA'], bist100: ['AAA'], bist30: [] }))
  assert.equal(input.members[0].bars[0].high, undefined, 'yarım aralık taşınmamalı')
  assert.equal(input.members[0].bars[1].high, 11)
  buildBistMarketSnapshot(input)
})

test('coverage is reported, because a partial universe is not the full one', () => {
  const db = archive([...series('AAA', [10, 11, 12, 13, 14])])
  const { coverage } = buildMarketInputFromArchive(db, options({ members: ['AAA', 'BBB', 'CCC'] }))
  assert.equal(coverage.symbolsRequested, 3)
  assert.equal(coverage.symbolsWithBars, 1, 'veri olmayan semboller sessizce tam sayılmamalı')
})

test('macro series stay empty rather than invented, and the snapshot still builds', () => {
  const db = archive([...series('AAA', [10, 11, 12, 13, 14]), ...series('XU100', [9000, 9100, 9200, 9300, 9400])])
  const { input } = buildMarketInputFromArchive(db, options({ members: ['AAA'], bist100: ['AAA'], bist30: [] }))
  assert.deepEqual(input.usdtry, [])
  assert.deepEqual(input.cpi, [])
  const snap = buildBistMarketSnapshot(input) as Record<string, unknown>
  assert.ok(snap, 'eksik makro anlık görüntüyü engellemez; modül bunu UNKNOWN olarak raporlar')
})

test('the same archive yields the same source hash, and different data does not', () => {
  const rows = [...series('AAA', [10, 11, 12, 13, 14])]
  const a = buildMarketInputFromArchive(archive(rows), options({ members: ['AAA'], bist100: ['AAA'], bist30: [] }))
  const b = buildMarketInputFromArchive(archive(rows), options({ members: ['AAA'], bist100: ['AAA'], bist30: [] }))
  assert.equal(a.input.sourceHash, b.input.sourceHash)
  const c = buildMarketInputFromArchive(archive([...series('AAA', [10, 11, 12, 13, 99])]),
    options({ members: ['AAA'], bist100: ['AAA'], bist30: [] }))
  assert.notEqual(a.input.sourceHash, c.input.sourceHash)
  assert.match(a.input.sourceHash, /^[0-9a-f]{64}$/)
})

// --- FAC-001 faktör serisi ------------------------------------------------------------------

function ohlc(symbol: string, rows: { open: number; high: number; low: number; close: number }[], over = DAYS) {
  const db = new DatabaseSync(':memory:')
  db.exec('CREATE TABLE research_prices(symbol TEXT, day TEXT, value TEXT, observed TEXT, PRIMARY KEY(symbol,day))')
  const insert = db.prepare('INSERT INTO research_prices(symbol,day,value,observed) VALUES (?,?,?,?)')
  rows.forEach((r, i) => insert.run(symbol, over[i], JSON.stringify({ ...r, volume: 1000 }), over[i] + 'T15:10:00.000Z'))
  return db
}

const good = [
  { open: 10, high: 10.5, low: 9.8, close: 10.2 },
  { open: 10.2, high: 11, low: 10.1, close: 10.9 },
  { open: 10.9, high: 11.2, low: 10.7, close: 11 },
  { open: 11, high: 11.4, low: 10.8, close: 11.3 },
  { open: 11.3, high: 11.6, low: 11.1, close: 11.5 },
]

test('a factor series carries full OHLCV and passes the module untouched', async () => {
  const { buildFactorSeriesFromArchive } = await import('./bist-market-input.ts')
  const { factors } = await import('../backtest/v6-fac001-factors.ts')
  const db = ohlc('AAA', good)
  const { series, expectedSeq, coverage } = buildFactorSeriesFromArchive(db, { symbol: 'AAA', days: DAYS, asOf: AS_OF, feed: 'borsapy' })
  assert.equal(series.bars.length, 5)
  assert.equal(coverage.barsSkipped, 0)
  assert.equal(expectedSeq, 4)
  const out = factors({ series, asOf: AS_OF.getTime(), expectedSeq, sourceHash: 'a'.repeat(64) })
  assert.ok(out, 'modül girdiyi reddetmemeli')
  db.close()
})

test('an inconsistent bar is never emitted, because the module throws rather than skipping', async () => {
  const { buildFactorSeriesFromArchive } = await import('./bist-market-input.ts')
  const { factors } = await import('../backtest/v6-fac001-factors.ts')
  // Yüksek, kapanışın altında: modül bunu görse hata fırlatır ve tüm faktör hesabı düşerdi.
  const broken = [...good]
  broken[2] = { open: 10.9, high: 10.0, low: 10.7, close: 11 }
  const db = ohlc('AAA', broken)
  const { series, expectedSeq, coverage } = buildFactorSeriesFromArchive(db, { symbol: 'AAA', days: DAYS, asOf: AS_OF, feed: 'borsapy' })
  assert.equal(series.bars.length, 4)
  assert.equal(coverage.skipReasons.INCONSISTENT_OHLC, 1)
  assert.deepEqual(series.bars.map(b => b.seq), [0, 1, 3, 4], 'boşluk görünür kalmalı')
  // Asıl kanıt: modül hata fırlatmıyor.
  assert.doesNotThrow(() => factors({ series, asOf: AS_OF.getTime(), expectedSeq, sourceHash: 'a'.repeat(64) }))
  db.close()
})

test('a missing open or high makes the bar unusable rather than half-filled', async () => {
  const { buildFactorSeriesFromArchive } = await import('./bist-market-input.ts')
  const db = new DatabaseSync(':memory:')
  db.exec('CREATE TABLE research_prices(symbol TEXT, day TEXT, value TEXT, observed TEXT, PRIMARY KEY(symbol,day))')
  db.prepare('INSERT INTO research_prices VALUES (?,?,?,?)').run('AAA', DAYS[0], JSON.stringify({ close: 10, volume: 5 }), DAYS[0] + 'T15:10:00.000Z')
  const { series, coverage } = buildFactorSeriesFromArchive(db, { symbol: 'AAA', days: DAYS, asOf: AS_OF, feed: 'borsapy' })
  assert.equal(series.bars.length, 0)
  assert.equal(coverage.skipReasons.INCOMPLETE_OHLC, 1)
  db.close()
})

test('the factor series honours the same point-in-time cutoff', async () => {
  const { buildFactorSeriesFromArchive } = await import('./bist-market-input.ts')
  const db = new DatabaseSync(':memory:')
  db.exec('CREATE TABLE research_prices(symbol TEXT, day TEXT, value TEXT, observed TEXT, PRIMARY KEY(symbol,day))')
  const insert = db.prepare('INSERT INTO research_prices VALUES (?,?,?,?)')
  good.forEach((r, i) => insert.run('AAA', DAYS[i], JSON.stringify({ ...r, volume: 1000 }),
    i === 4 ? '2026-12-26T09:00:00.000Z' : DAYS[i] + 'T15:10:00.000Z'))
  const { series } = buildFactorSeriesFromArchive(db, { symbol: 'AAA', days: DAYS, asOf: AS_OF, feed: 'borsapy' })
  assert.equal(series.bars.length, 4, 'kesmeden sonra bilinen çubuk okunmamalı')
  db.close()
})
