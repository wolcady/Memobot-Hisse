import { strict as assert } from 'node:assert'
import test from 'node:test'
import { DatabaseSync } from 'node:sqlite'
import {
  assertPlanWithinSourceLimits, earliestAvailableDay, maxSymbolsPerRequest, minimumGapMs,
  planBatches, runUsPriceBackfill, type BackfillPlan,
} from './price-backfill.ts'
import { usDailySeries, usPriceArchiveSchema } from './price-archive.ts'
import type { AlpacaBar } from './alpaca.ts'

function db() {
  const database = new DatabaseSync(':memory:')
  database.exec(usPriceArchiveSchema)
  return database
}

const bar = (t: string, c: number): AlpacaBar => ({ t, o: c, h: c, l: c, c, v: 100 })

const plan: BackfillPlan = {
  symbols: ['AAPL', 'MSFT'], start: '2026-12-01', end: '2026-12-24', feed: 'iex', adjustment: 'raw',
}

function stubClient(pages: Record<string, AlpacaBar[]>, onCall?: (symbols: readonly string[]) => void) {
  return {
    async dailyBatch(symbols: readonly string[]) {
      onCall?.(symbols)
      return new Map(symbols.map(symbol => [symbol, pages[symbol] ?? []]))
    },
  } as never
}

test('indirme istenen esasi aynen saglayiciya gecirir, sessizce split-adjusted istemez', async () => {
  // Gercek host hatasi: alpaca.ts'in dailyBatch'i uzun sure 'adjustment' parametresi almiyordu
  // ve Alpaca'ya her zaman sabit 'split' gonderiyordu; arsiv istenen esasla (orn. 'raw')
  // etiketleniyordu ama alinan veri her zaman split-adjusted'ti -- yanlis etiketli kayit.
  const seen: string[] = []
  const client = {
    async dailyBatch(symbols: readonly string[], _feed: string, _start: string, _end: string, adjustment?: string) {
      seen.push(adjustment ?? 'UNDEFINED')
      return new Map(symbols.map(symbol => [symbol, [bar('2026-12-01', 1)]]))
    },
  } as never
  for (const adjustment of ['raw', 'split', 'dividend', 'all'] as const) {
    seen.length = 0
    await runUsPriceBackfill(db(), client, { ...plan, adjustment }, {})
    assert.equal(seen[0], adjustment)
  }
})

test('plan kaynak sinirlarina gore dogrulanir', () => {
  assert.doesNotThrow(() => assertPlanWithinSourceLimits(plan))
  assert.throws(() => assertPlanWithinSourceLimits({ ...plan, symbols: [] }), /names no symbols/)
  assert.throws(() => assertPlanWithinSourceLimits({ ...plan, symbols: ['AAPL', 'AAPL'] }), /repeats a symbol/)
  assert.throws(() => assertPlanWithinSourceLimits({ ...plan, start: '2026-12-24', end: '2026-12-01' }), /ends before/)
  assert.throws(() => assertPlanWithinSourceLimits({ ...plan, start: 'dun' }), /unparseable day/)
})

test('kaynakta veri olmayan aralik sessizce kirpilmaz, reddedilir', () => {
  // 2016 oncesi istemek bos sayfa doner ve kotadan yer; kirpmak bunu gizlerdi.
  assert.throws(() => assertPlanWithinSourceLimits({ ...plan, start: '2010-01-01' }),
    new RegExp('before ' + earliestAvailableDay))
})

test('partiler kaynak sinirinda bolunur', () => {
  const symbols = Array.from({ length: 70 }, (_, i) => 'S' + i)
  const batches = planBatches(symbols)
  assert.equal(batches.length, 3)
  assert.equal(batches[0].length, maxSymbolsPerRequest)
  assert.equal(batches[2].length, 70 - 2 * maxSymbolsPerRequest)
  // Hicbir sembol dusmez ve tekrarlanmaz.
  assert.deepEqual(batches.flat().sort(), [...symbols].sort())
})

test('kota araligi sabit degil, hesaplanir', () => {
  assert.equal(minimumGapMs(200), 300)
  assert.equal(minimumGapMs(60), 1000)
  assert.throws(() => minimumGapMs(0), /must be positive/)
})

test('cubuklar arsive iner ve okunur', async () => {
  const database = db()
  const outcome = await runUsPriceBackfill(database, stubClient({
    AAPL: [bar('2026-12-22T05:00:00Z', 100)],
    MSFT: [bar('2026-12-22T05:00:00Z', 200)],
  }), plan, { sleep: async () => {} })
  assert.equal(outcome.inserted, 2)
  assert.deepEqual(outcome.emptySymbols, [])
  assert.equal(outcome.span.symbols, 2)
  assert.equal(usDailySeries(database, 'AAPL', { feed: 'iex', adjustment: 'raw' })[0].close, 100)
})

test('indirilen cubuk indirme anini tasir, kendi gununu degil', async () => {
  const database = db()
  await runUsPriceBackfill(database, stubClient({ AAPL: [bar('2016-03-01T05:00:00Z', 20)] }),
    { ...plan, symbols: ['AAPL'], start: '2016-01-01' },
    { now: () => Date.parse('2026-12-25T18:00:00Z'), sleep: async () => {} })
  const series = usDailySeries(database, 'AAPL', { feed: 'iex', adjustment: 'raw' })
  assert.equal(series[0].day, '2016-03-01')
  // Damga indirme anidir: o cubuk 2016'da degil, bugun bilindi.
  assert.equal(series[0].observedAt, '2026-12-25T18:00:00.000Z')
})

test('bos donen sembol sessizce indirilmis sayilmaz', async () => {
  const database = db()
  const outcome = await runUsPriceBackfill(database,
    stubClient({ AAPL: [bar('2026-12-22T05:00:00Z', 100)] }), plan, { sleep: async () => {} })
  assert.deepEqual(outcome.emptySymbols, ['MSFT'])
  assert.equal(outcome.inserted, 1)
})

test('bir parti coktugunde digerleri durmaz', async () => {
  const database = db()
  const symbols = Array.from({ length: 64 }, (_, i) => 'S' + i)
  let call = 0
  const client = {
    async dailyBatch(batch: readonly string[]) {
      call += 1
      if (call === 1) throw new Error('RATE_LIMITED')
      return new Map(batch.map(s => [s, [bar('2026-12-22T05:00:00Z', 10)]]))
    },
  } as never
  const outcome = await runUsPriceBackfill(database, client, { ...plan, symbols }, { sleep: async () => {} })
  assert.equal(outcome.failedBatches.length, 1)
  assert.equal(outcome.failedBatches[0].reason, 'RATE_LIMITED')
  // Ikinci parti indi: kismi indirme, hic indirmemekten iyidir.
  assert.equal(outcome.inserted, 32)
})

test('tekrar calistirmak eksigi tamamlar, var olani bozmaz', async () => {
  const database = db()
  const first = await runUsPriceBackfill(database,
    stubClient({ AAPL: [bar('2026-12-22T05:00:00Z', 100)] }), plan, { sleep: async () => {} })
  assert.equal(first.inserted, 1)
  const second = await runUsPriceBackfill(database, stubClient({
    AAPL: [bar('2026-12-22T05:00:00Z', 100)],
    MSFT: [bar('2026-12-22T05:00:00Z', 200)],
  }), plan, { sleep: async () => {} })
  // Write-once: var olan satir yeniden yazilmaz, eksik olan iner.
  assert.equal(second.inserted, 1)
  assert.equal(second.alreadyPresent, 1)
})

test('kota araligi partiler arasinda beklenir, ilkinden once degil', async () => {
  const database = db()
  const symbols = Array.from({ length: 96 }, (_, i) => 'S' + i)
  const waits: number[] = []
  await runUsPriceBackfill(database, stubClient({}), { ...plan, symbols },
    { sleep: async (ms) => { waits.push(ms) } })
  // Uc parti, iki bekleme.
  assert.deepEqual(waits, [300, 300])
})

test('reddedilen cubuklar partiler boyunca toplanir', async () => {
  const database = db()
  const outcome = await runUsPriceBackfill(database,
    stubClient({ AAPL: [{ t: 'dun', o: 1, h: 1, l: 1, c: 1, v: 1 }], MSFT: [bar('2026-12-22T05:00:00Z', 2)] }),
    plan, { sleep: async () => {} })
  assert.equal(outcome.rejected.BAD_TIMESTAMP, 1)
  assert.equal(outcome.inserted, 1)
})
